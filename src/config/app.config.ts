import { ConfigType, registerAs } from '@nestjs/config';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { assertValidNetworks } from '../network/address-matcher.js';

export const DEFAULT_PORT = 6684;

/** Private and link-local ranges: the networks a home LAN uses. Loopback is always allowed. */
export const DEFAULT_ALLOWED_NETWORKS = [
  '10.0.0.0/8',
  '172.16.0.0/12',
  '192.168.0.0/16',
  '169.254.0.0/16',
  'fc00::/7',
  'fe80::/10',
] as const;

export const LOG_LEVELS = ['error', 'warn', 'log', 'debug', 'verbose'] as const;
export type LogLevelName = (typeof LOG_LEVELS)[number];

const LOG_FORMATS = ['text', 'json'] as const;
export type LogFormat = (typeof LOG_FORMATS)[number];

export interface AppConfig {
  port: number;
  /** Bind address. Undefined listens on every interface, IPv6 included when available. */
  host: string | undefined;
  serverName: string;
  dataDir: string;
  /** SQLite file, or `:memory:` for tests. */
  databaseFile: string;
  /** Encryption key, at least 32 characters. Undefined only for `:memory:` databases. */
  databaseKey: string | undefined;
  allowedNetworks: string[];
  mdns: { enabled: boolean; interfaces: string[] };
  tls: { certFile: string; keyFile: string } | undefined;
  pairingCodeTtlMinutes: number;
  apiDocs: boolean;
  log: { level: LogLevelName; format: LogFormat };
}

type Env = Record<string, string | undefined>;

/**
 * Reads `NOTIFLY_*` environment variables. Collects every problem before failing so a
 * self-hoster can fix their compose file in one pass.
 */
export function loadAppConfig(env: Env = process.env): AppConfig {
  const errors: string[] = [];
  const read = (name: string): string | undefined => {
    const value = env[name]?.trim();
    return value ? value : undefined;
  };
  const integer = (name: string, fallback: number, min: number, max: number): number => {
    const raw = read(name);
    if (raw === undefined) return fallback;
    const value = Number(raw);
    if (!Number.isInteger(value) || value < min || value > max) {
      errors.push(`${name} must be an integer from ${min} to ${max}, got "${raw}"`);
      return fallback;
    }
    return value;
  };
  const boolean = (name: string, fallback: boolean): boolean => {
    const raw = read(name)?.toLowerCase();
    if (raw === undefined) return fallback;
    if (['true', '1', 'yes', 'on'].includes(raw)) return true;
    if (['false', '0', 'no', 'off'].includes(raw)) return false;
    errors.push(`${name} must be true or false, got "${raw}"`);
    return fallback;
  };
  const oneOf = <T extends string>(name: string, allowed: readonly T[], fallback: T): T => {
    const raw = read(name)?.toLowerCase();
    if (raw === undefined) return fallback;
    if ((allowed as readonly string[]).includes(raw)) return raw as T;
    errors.push(`${name} must be one of ${allowed.join(', ')}, got "${raw}"`);
    return fallback;
  };
  const list = (name: string): string[] | undefined =>
    read(name)
      ?.split(',')
      .map((item) => item.trim())
      .filter(Boolean);

  const dataDir = resolve(read('NOTIFLY_DATA_DIR') ?? 'data');
  const allowedNetworks = list('NOTIFLY_ALLOWED_NETWORKS') ?? [...DEFAULT_ALLOWED_NETWORKS];
  try {
    assertValidNetworks(allowedNetworks);
  } catch (error) {
    errors.push(`NOTIFLY_ALLOWED_NETWORKS: ${(error as Error).message}`);
  }

  const certFile = read('NOTIFLY_TLS_CERT_FILE');
  const keyFile = read('NOTIFLY_TLS_KEY_FILE');
  if (Boolean(certFile) !== Boolean(keyFile)) {
    errors.push('NOTIFLY_TLS_CERT_FILE and NOTIFLY_TLS_KEY_FILE must be set together');
  }

  const serverName = read('NOTIFLY_SERVER_NAME') ?? 'Notifly';
  if (serverName.length > 63) {
    errors.push('NOTIFLY_SERVER_NAME must be at most 63 characters (a DNS-SD instance name limit)');
  }

  const databaseFile = read('NOTIFLY_DATABASE_FILE') ?? join(dataDir, 'notifly.db');
  const keyPath = read('NOTIFLY_DATABASE_KEY_FILE');
  const keyLiteral = read('NOTIFLY_DATABASE_KEY');
  let databaseKey: string | undefined;
  let keyVariable = 'NOTIFLY_DATABASE_KEY';
  if (keyPath && keyLiteral) {
    errors.push(
      'NOTIFLY_DATABASE_KEY_FILE and NOTIFLY_DATABASE_KEY are mutually exclusive; set only one',
    );
  } else if (keyPath) {
    keyVariable = 'NOTIFLY_DATABASE_KEY_FILE';
    try {
      databaseKey = readFileSync(keyPath, 'utf8').trimEnd();
    } catch {
      errors.push('NOTIFLY_DATABASE_KEY_FILE could not be read');
    }
  } else {
    databaseKey = keyLiteral;
  }
  if (databaseKey !== undefined && databaseKey.length < 32) {
    errors.push(`${keyVariable} must be at least 32 characters`);
  } else if (!keyPath && !keyLiteral && databaseFile !== ':memory:') {
    errors.push(
      'NOTIFLY_DATABASE_KEY_FILE or NOTIFLY_DATABASE_KEY is required; the database is encrypted at rest',
    );
  }

  const config: AppConfig = {
    port: integer('NOTIFLY_PORT', DEFAULT_PORT, 1, 65_535),
    host: read('NOTIFLY_HOST'),
    serverName,
    dataDir,
    databaseFile,
    databaseKey,
    allowedNetworks,
    mdns: {
      enabled: boolean('NOTIFLY_MDNS_ENABLED', true),
      interfaces: list('NOTIFLY_MDNS_INTERFACES') ?? [],
    },
    tls: certFile && keyFile ? { certFile, keyFile } : undefined,
    pairingCodeTtlMinutes: integer('NOTIFLY_PAIRING_CODE_TTL_MINUTES', 10, 1, 60),
    apiDocs: boolean('NOTIFLY_API_DOCS', false),
    log: {
      level: oneOf('NOTIFLY_LOG_LEVEL', LOG_LEVELS, 'log'),
      format: oneOf('NOTIFLY_LOG_FORMAT', LOG_FORMATS, 'text'),
    },
  };

  if (errors.length > 0) {
    throw new Error(`Invalid configuration:\n  - ${errors.join('\n  - ')}`);
  }
  return config;
}

export const appConfig = registerAs('app', () => loadAppConfig());
export type AppConfigType = ConfigType<typeof appConfig>;
