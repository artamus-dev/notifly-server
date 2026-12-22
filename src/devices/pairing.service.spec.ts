import { ForbiddenException } from '@nestjs/common';
import { DEVICE_TOKEN_PATTERN } from '../auth/secrets.js';
import { loadAppConfig } from '../config/app.config.js';
import { createTestDatabase } from '../database/testing.js';
import { LedgerService } from '../ledger/ledger.service.js';
import { DevicesService } from './devices.service.js';
import { formatPairingCode } from './pairing-code.js';
import { PairingService } from './pairing.service.js';

const details = { name: '[TEST] Pixel', appVersion: '0.12.0' };

describe('PairingService and DevicesService', () => {
  let pairing: PairingService;
  let devices: DevicesService;

  beforeEach(() => {
    const db = createTestDatabase();
    pairing = new PairingService(
      db,
      loadAppConfig({ NOTIFLY_DATABASE_FILE: ':memory:', NOTIFLY_PAIRING_CODE_TTL_MINUTES: '10' }),
    );
    devices = new DevicesService(db, new LedgerService(db));
  });

  it('pairs a device once per code and authenticates its token', () => {
    const { code } = pairing.createCode();

    const { device, token } = pairing.pair(formatPairingCode(code).toLowerCase(), details);

    expect(token).toMatch(DEVICE_TOKEN_PATTERN);
    expect(devices.authenticate(token)?.id).toBe(device.id);
    expect(() => pairing.pair(code, details)).toThrow(ForbiddenException);
  });

  it('never stores the token itself', () => {
    const { code } = pairing.createCode();
    const { token } = pairing.pair(code, details);

    expect(devices.list()[0]?.tokenHash).not.toContain(token.slice(4));
  });

  it('rejects expired codes', () => {
    const issuedAt = new Date('2026-01-01T00:00:00Z');
    const { code } = pairing.createCode(issuedAt);

    expect(() => pairing.pair(code, details, new Date('2026-01-01T00:10:00Z'))).toThrow(
      ForbiddenException,
    );
  });

  it('invalidates the previous code when a new one is issued', () => {
    const first = pairing.createCode();
    const second = pairing.createCode();

    expect(() => pairing.pair(first.code, details)).toThrow(ForbiddenException);
    expect(pairing.pair(second.code, details).device.name).toBe(details.name);
  });

  it('rejects malformed codes', () => {
    pairing.createCode();

    expect(() => pairing.pair('not a code', details)).toThrow(ForbiddenException);
  });

  it('stops authenticating revoked devices', () => {
    const { device, token } = pairing.pair(pairing.createCode().code, details);

    expect(devices.revoke(device.id)).toBe(true);
    expect(devices.authenticate(token)).toBeUndefined();
    expect(devices.revoke(device.id)).toBe(false);
    expect(devices.countActive()).toBe(0);
  });

  it('records when a device was last seen, at most once a minute', () => {
    const pairedAt = new Date('2026-01-01T00:00:00Z');
    const { token } = pairing.pair(pairing.createCode(pairedAt).code, details, pairedAt);

    expect(devices.authenticate(token, new Date('2026-01-01T00:00:30Z'))?.lastSeenAt).toEqual(
      pairedAt,
    );
    expect(devices.authenticate(token, new Date('2026-01-01T00:01:00Z'))?.lastSeenAt).toEqual(
      new Date('2026-01-01T00:01:00Z'),
    );
  });
});
