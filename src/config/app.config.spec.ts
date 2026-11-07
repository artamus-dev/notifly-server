import { DEFAULT_ALLOWED_NETWORKS, DEFAULT_PORT, loadAppConfig } from './app.config.js';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const invalidEnv = {
  NOTIFLY_PORT: '70000',
  NOTIFLY_MDNS_ENABLED: 'maybe',
  NOTIFLY_ALLOWED_NETWORKS: '192.168.1.0/33',
  NOTIFLY_TLS_CERT_FILE: '/certs/cert.pem',
  NOTIFLY_LOG_LEVEL: 'trace',
  NOTIFLY_DATABASE_KEY: 'too-short',
};

const load = () => loadAppConfig(invalidEnv);

const key = '[TEST]-database-key-0123456789abcdef';
const errorOf = (env: Record<string, string>): string => {
  try {
    loadAppConfig(env);
    return '';
  } catch (error) {
    return (error as Error).message;
  }
};

describe('loadAppConfig', () => {
  it('uses LAN-friendly defaults', () => {
    const config = loadAppConfig({ NOTIFLY_DATA_DIR: '/data', NOTIFLY_DATABASE_KEY: key });

    expect(config).toMatchObject({
      port: DEFAULT_PORT,
      host: undefined,
      serverName: 'Notifly',
      databaseFile: join(resolve('/data'), 'notifly.db'),
      databaseKey: key,
      allowedNetworks: [...DEFAULT_ALLOWED_NETWORKS],
      mdns: { enabled: true, interfaces: [] },
      tls: undefined,
      pairingCodeTtlMinutes: 10,
      apiDocs: false,
      log: { level: 'log', format: 'text' },
    });
  });

  it('parses every variable', () => {
    const config = loadAppConfig({
      NOTIFLY_PORT: '8443',
      NOTIFLY_HOST: '192.168.1.10',
      NOTIFLY_SERVER_NAME: 'Home server',
      NOTIFLY_DATABASE_FILE: ':memory:',
      NOTIFLY_DATABASE_KEY: key,
      NOTIFLY_ALLOWED_NETWORKS: '192.168.1.0/24, 100.64.0.0/10',
      NOTIFLY_MDNS_ENABLED: 'no',
      NOTIFLY_MDNS_INTERFACES: 'eth0,wlan0',
      NOTIFLY_TLS_CERT_FILE: '/certs/cert.pem',
      NOTIFLY_TLS_KEY_FILE: '/certs/key.pem',
      NOTIFLY_PAIRING_CODE_TTL_MINUTES: '5',
      NOTIFLY_API_DOCS: 'true',
      NOTIFLY_LOG_LEVEL: 'DEBUG',
      NOTIFLY_LOG_FORMAT: 'json',
    });

    expect(config).toMatchObject({
      port: 8443,
      host: '192.168.1.10',
      serverName: 'Home server',
      databaseFile: ':memory:',
      databaseKey: key,
      allowedNetworks: ['192.168.1.0/24', '100.64.0.0/10'],
      mdns: { enabled: false, interfaces: ['eth0', 'wlan0'] },
      tls: { certFile: '/certs/cert.pem', keyFile: '/certs/key.pem' },
      pairingCodeTtlMinutes: 5,
      apiDocs: true,
      log: { level: 'debug', format: 'json' },
    });
  });

  it('reports every invalid variable at once', () => {
    expect(load).toThrow(/^Invalid configuration:/);
    const message = (() => {
      try {
        load();
        return '';
      } catch (error) {
        return (error as Error).message;
      }
    })();
    for (const name of [
      'NOTIFLY_PORT',
      'NOTIFLY_MDNS_ENABLED',
      'NOTIFLY_ALLOWED_NETWORKS',
      'NOTIFLY_TLS_CERT_FILE',
      'NOTIFLY_LOG_LEVEL',
      'NOTIFLY_DATABASE_KEY',
    ]) {
      expect(message).toContain(name);
    }
  });

  describe('database key', () => {
    let dir: string;
    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'notifly-key-'));
    });
    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    it('reads the key from NOTIFLY_DATABASE_KEY', () => {
      expect(loadAppConfig({ NOTIFLY_DATABASE_KEY: key }).databaseKey).toBe(key);
    });

    it('reads the key from NOTIFLY_DATABASE_KEY_FILE and trims the trailing newline', () => {
      const file = join(dir, 'key');
      writeFileSync(file, `${key}\r\n`);
      expect(loadAppConfig({ NOTIFLY_DATABASE_KEY_FILE: file }).databaseKey).toBe(key);
    });

    it('reports an unreadable key file by variable name', () => {
      const message = errorOf({ NOTIFLY_DATABASE_KEY_FILE: join(dir, 'missing') });
      expect(message).toContain('NOTIFLY_DATABASE_KEY_FILE');
    });

    it('rejects both sources set', () => {
      const file = join(dir, 'key');
      writeFileSync(file, key);
      const message = errorOf({ NOTIFLY_DATABASE_KEY_FILE: file, NOTIFLY_DATABASE_KEY: key });
      expect(message).toContain('NOTIFLY_DATABASE_KEY_FILE');
      expect(message).toContain('NOTIFLY_DATABASE_KEY');
      expect(message).not.toContain(key);
    });

    it('is required for a file database', () => {
      expect(errorOf({ NOTIFLY_DATA_DIR: '/data' })).toContain(
        'NOTIFLY_DATABASE_KEY_FILE or NOTIFLY_DATABASE_KEY is required; the database is encrypted at rest',
      );
    });

    it('is not required for :memory:', () => {
      expect(loadAppConfig({ NOTIFLY_DATABASE_FILE: ':memory:' }).databaseKey).toBeUndefined();
    });

    it('must be at least 32 characters, naming the variable used', () => {
      const short = '[TEST]-short-secret';
      expect(errorOf({ NOTIFLY_DATABASE_KEY: short })).toContain(
        'NOTIFLY_DATABASE_KEY must be at least 32 characters',
      );
      const file = join(dir, 'key');
      writeFileSync(file, short);
      expect(errorOf({ NOTIFLY_DATABASE_KEY_FILE: file })).toContain(
        'NOTIFLY_DATABASE_KEY_FILE must be at least 32 characters',
      );
    });

    it('never puts the key value in an error message', () => {
      const short = '[TEST]-short-secret';
      expect(errorOf({ NOTIFLY_DATABASE_KEY: short, NOTIFLY_PORT: '0' })).not.toContain(short);
      expect(errorOf({ NOTIFLY_DATABASE_KEY: key, NOTIFLY_PORT: '0' })).not.toContain(key);
    });
  });
});
