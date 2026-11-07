// oxlint-disable-next-line import/no-unassigned-import -- tsyringe, loaded by @peculiar/x509, needs the Reflect polyfill outside Nest.
import 'reflect-metadata';
import { X509Certificate, createHash, randomBytes, webcrypto } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import * as x509 from '@peculiar/x509';
import type { AppConfigType } from '../config/app.config.js';

export interface TlsMaterial {
  cert: string;
  key: string;
  fingerprint: string;
}

type TlsConfig = Pick<AppConfigType, 'tls' | 'dataDir'>;

x509.cryptoProvider.set(webcrypto as Crypto);

/** Configured files, or `<dataDir>/tls/cert.pem` + `key.pem`. */
export function tlsFiles(config: TlsConfig): { certFile: string; keyFile: string } {
  return (
    config.tls ?? {
      certFile: join(config.dataDir, 'tls', 'cert.pem'),
      keyFile: join(config.dataDir, 'tls', 'key.pem'),
    }
  );
}

/** Uppercase hex SHA-256 of the DER SubjectPublicKeyInfo (64 chars). */
export function spkiFingerprint(certPem: string): string {
  const spki = new X509Certificate(certPem).publicKey.export({ type: 'spki', format: 'der' });
  return createHash('sha256').update(spki).digest('hex').toUpperCase();
}

/** First 96 bits grouped by 4, e.g. "C721 9433 1618 8673 A89E 1E29". */
export function displayFingerprint(fingerprint: string): string {
  return fingerprint.slice(0, 24).match(/.{4}/g)!.join(' ');
}

function readFile(path: string, variable: string, custom: boolean): string {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    throw new Error(
      custom
        ? `Cannot read ${variable} (${path})`
        : `TLS file ${path} is missing while its counterpart exists; refusing to regenerate (the app has pinned the old key)`,
    );
  }
}

function pem(label: string, der: ArrayBuffer): string {
  const body = Buffer.from(der)
    .toString('base64')
    .match(/.{1,64}/g)!
    .join('\n');
  return `-----BEGIN ${label}-----\n${body}\n-----END ${label}-----\n`;
}

async function generate(certFile: string, keyFile: string): Promise<void> {
  const alg = { name: 'ECDSA', namedCurve: 'P-256' };
  const keys = await webcrypto.subtle.generateKey(alg, true, ['sign', 'verify']);
  const day = 24 * 60 * 60 * 1000;
  const now = Date.now();
  // Hostname is not verified by the app; identity is the pinned public key, because LAN addresses change.
  const cert = await x509.X509CertificateGenerator.create({
    serialNumber: '01' + randomBytes(15).toString('hex'),
    subject: 'CN=notifly server',
    notBefore: new Date(now - day),
    notAfter: new Date(now + 20 * 365 * day),
    signingAlgorithm: { name: 'ECDSA', hash: 'SHA-256' },
    publicKey: keys.publicKey as CryptoKey,
    signingKey: keys.privateKey as CryptoKey,
    extensions: [
      new x509.BasicConstraintsExtension(false, undefined, true),
      new x509.KeyUsagesExtension(x509.KeyUsageFlags.digitalSignature, true),
      new x509.ExtendedKeyUsageExtension([x509.ExtendedKeyUsage.serverAuth], false),
    ],
  });
  const pkcs8 = await webcrypto.subtle.exportKey('pkcs8', keys.privateKey as CryptoKey);
  mkdirSync(dirname(keyFile), { recursive: true, mode: 0o700 });
  writeFileSync(keyFile, pem('PRIVATE KEY', pkcs8), { mode: 0o600, flag: 'wx' });
  writeFileSync(certFile, cert.toString('pem'), { flag: 'wx' });
}

/** Reads the cert/key; generates a self-signed pair at the default location when neither file exists. */
export async function loadOrCreateTls(config: TlsConfig): Promise<TlsMaterial> {
  const { certFile, keyFile } = tlsFiles(config);
  const custom = config.tls !== undefined;
  if (!custom && !existsSync(certFile) && !existsSync(keyFile)) {
    await generate(certFile, keyFile);
  }
  const cert = readFile(certFile, 'NOTIFLY_TLS_CERT_FILE', custom);
  const key = readFile(keyFile, 'NOTIFLY_TLS_KEY_FILE', custom);
  return { cert, key, fingerprint: spkiFingerprint(cert) };
}

/** Sync read for display (CLI/dashboard); null when no cert exists yet. */
export function readFingerprint(config: TlsConfig): string | null {
  const { certFile } = tlsFiles(config);
  return existsSync(certFile) ? spkiFingerprint(readFileSync(certFile, 'utf8')) : null;
}
