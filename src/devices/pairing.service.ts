import { ForbiddenException, Inject, Injectable, Logger } from '@nestjs/common';
import { eq, lte } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { generateDeviceToken, hashSecret } from '../auth/secrets.js';
import { appConfig, type AppConfigType } from '../config/app.config.js';
import { InjectDatabase, type Database } from '../database/database.js';
import { devices, pairingCodes, type Device } from '../database/schema.js';
import { generatePairingCode, normalizePairingCode } from './pairing-code.js';

export interface DeviceDetails {
  name: string;
  manufacturer?: string;
  model?: string;
  osVersion?: string;
  appVersion: string;
}

export interface IssuedPairingCode {
  code: string;
  expiresAt: Date;
}

export interface PairedDevice {
  device: Device;
  /** Returned once; only its hash is stored. */
  token: string;
}

/**
 * Pairing follows the Home Assistant pattern of a one-time step on the LAN that exchanges an
 * out-of-band secret for a long-lived per-device credential. The owner creates the code on the
 * server (`notifly pair`), so possession of the code proves physical or admin access.
 */
@Injectable()
export class PairingService {
  private readonly logger = new Logger(PairingService.name);

  constructor(
    @InjectDatabase() private readonly db: Database,
    @Inject(appConfig.KEY) private readonly config: AppConfigType,
  ) {}

  /** Issues a new code. Any earlier unused code stops working, so only one is live at a time. */
  createCode(now = new Date()): IssuedPairingCode {
    const code = generatePairingCode();
    const expiresAt = new Date(now.getTime() + this.config.pairingCodeTtlMinutes * 60_000);
    this.db.transaction((tx) => {
      tx.delete(pairingCodes).run();
      tx.insert(pairingCodes)
        .values({ codeHash: hashSecret(code), createdAt: now, expiresAt })
        .run();
    });
    return { code, expiresAt };
  }

  /** Redeems a code (single use) and registers the device. */
  pair(input: string, details: DeviceDetails, now = new Date()): PairedDevice {
    const code = normalizePairingCode(input);
    const token = generateDeviceToken();
    const device = this.db.transaction((tx) => {
      tx.delete(pairingCodes).where(lte(pairingCodes.expiresAt, now)).run();
      const redeemed = code
        ? tx
            .delete(pairingCodes)
            .where(eq(pairingCodes.codeHash, hashSecret(code)))
            .run()
        : { changes: 0 };
      if (redeemed.changes === 0) return undefined;
      return tx
        .insert(devices)
        .values({
          id: randomUUID(),
          name: details.name,
          manufacturer: details.manufacturer ?? null,
          model: details.model ?? null,
          osVersion: details.osVersion ?? null,
          appVersion: details.appVersion,
          tokenHash: hashSecret(token),
          createdAt: now,
          lastSeenAt: now,
        })
        .returning()
        .get();
    });
    if (!device) {
      this.logger.warn('Rejected a pairing attempt with an invalid or expired code');
      throw new ForbiddenException(
        'The pairing code is invalid or has expired. Run `notifly pair` on the server for a new one.',
      );
    }
    this.logger.log(`Paired device ${device.id} (${device.name})`);
    return { device, token };
  }
}
