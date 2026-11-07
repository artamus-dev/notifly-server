import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { X509Certificate } from 'node:crypto';
import * as tls from 'node:tls';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  displayFingerprint,
  loadOrCreateTls,
  readFingerprint,
  spkiFingerprint,
  tlsFiles,
} from './tls.js';

const VECTOR = `-----BEGIN CERTIFICATE-----
MIIBkzCCATmgAwIBAgIUdCSQ4Mb/hHcyKOh2oUD7huV1tikwCgYIKoZIzj0EAwIw
HjEcMBoGA1UEAwwTbm90aWZseS10ZXN0LXZlY3RvcjAgFw0yNjExMDYxOTQ0Mjda
GA8yMTI2MTAxMzE5NDQyN1owHjEcMBoGA1UEAwwTbm90aWZseS10ZXN0LXZlY3Rv
cjBZMBMGByqGSM49AgEGCCqGSM49AwEHA0IABE44i5fYtJ1DMqX9g1cFr83k1kH6
0wyJ16wdQDdZMOTVmSGLxfQiyuWrjFxiMOpuvhygR6weu/a1BlxjjqPC7oGjUzBR
MB0GA1UdDgQWBBTCcbGdb1PZSC/m+ibHYVOff09jpTAfBgNVHSMEGDAWgBTCcbGd
b1PZSC/m+ibHYVOff09jpTAPBgNVHRMBAf8EBTADAQH/MAoGCCqGSM49BAMCA0gA
MEUCIQDumTupXetHgUakYEyeUdprIvP1czbCQduJRIt1oo9YKgIgBI5FShiU6ggF
pEpzG9tRahsdJqgNBcGkm1t/2cULCoA=
-----END CERTIFICATE-----
`;

describe('tls', () => {
  let dir: string;
  const config = () => ({ dataDir: dir, tls: undefined });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'notifly-tls-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('matches the cross-platform fingerprint test vector', () => {
    const fp = spkiFingerprint(VECTOR);
    expect(fp).toBe('C721943316188673A89E1E29A362114C97B9C56675518E0A137559ABB5EE63EC');
    expect(displayFingerprint(fp)).toBe('C721 9433 1618 8673 A89E 1E29');
  });

  it('generates once, reuses, and serves over https', async () => {
    expect(readFingerprint(config())).toBeNull();
    const first = await loadOrCreateTls(config());
    const second = await loadOrCreateTls(config());
    expect(second.fingerprint).toBe(first.fingerprint);
    expect(first.fingerprint).toMatch(/^[0-9A-F]{64}$/);
    expect(readFingerprint(config())).toBe(first.fingerprint);
    expect(() => tls.createSecureContext({ cert: first.cert, key: first.key })).not.toThrow();

    const server = createServer({ cert: first.cert, key: first.key });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    try {
      const presented = await new Promise<string>((resolve, reject) => {
        const socket = tls.connect(
          {
            port: (server.address() as AddressInfo).port,
            host: '127.0.0.1',
            rejectUnauthorized: false,
          },
          () => {
            const raw = socket.getPeerCertificate().raw;
            socket.end();
            resolve(spkiFingerprint(new X509Certificate(raw).toString()));
          },
        );
        socket.on('error', reject);
      });
      expect(presented).toBe(first.fingerprint);
    } finally {
      server.close();
    }
  });

  it('throws when only one default file exists', async () => {
    const { certFile } = tlsFiles(config());
    mkdirSync(join(dir, 'tls'));
    writeFileSync(certFile, VECTOR);
    await expect(loadOrCreateTls(config())).rejects.toThrow(/key/i);
  });

  it('names the variable when a configured file is missing', async () => {
    const cfg = {
      dataDir: dir,
      tls: { certFile: join(dir, 'nope.pem'), keyFile: join(dir, 'nope.key') },
    };
    await expect(loadOrCreateTls(cfg)).rejects.toThrow('NOTIFLY_TLS_CERT_FILE');
  });
});
