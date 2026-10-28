import { DEFAULT_ALLOWED_NETWORKS, DEFAULT_PORT, loadAppConfig } from './app.config.js';

const invalidEnv = {
  NOTIFLY_PORT: '70000',
  NOTIFLY_MDNS_ENABLED: 'maybe',
  NOTIFLY_ALLOWED_NETWORKS: '192.168.1.0/33',
  NOTIFLY_TLS_CERT_FILE: '/certs/cert.pem',
  NOTIFLY_LOG_LEVEL: 'trace',
};

const load = () => loadAppConfig(invalidEnv);

describe('loadAppConfig', () => {
  it('uses LAN-friendly defaults', () => {
    const config = loadAppConfig({ NOTIFLY_DATA_DIR: '/data' });

    expect(config).toMatchObject({
      port: DEFAULT_PORT,
      host: undefined,
      serverName: 'Notifly',
      databaseFile: '/data/notifly.db',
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
    ]) {
      expect(message).toContain(name);
    }
  });
});
