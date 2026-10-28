import { Injectable, Logger } from '@nestjs/common';
import { and, asc, count, eq, isNull } from 'drizzle-orm';
import { hashSecret } from '../auth/secrets.js';
import { InjectDatabase, type Database } from '../database/database.js';
import { devices, type Device } from '../database/schema.js';

/** `last_seen_at` is informational; writing it at most once a minute keeps reads cheap. */
const LAST_SEEN_RESOLUTION_MS = 60_000;

@Injectable()
export class DevicesService {
  private readonly logger = new Logger(DevicesService.name);

  constructor(@InjectDatabase() private readonly db: Database) {}

  /** Resolves an active (not revoked) device from its bearer token. */
  authenticate(token: string, now = new Date()): Device | undefined {
    const device = this.db
      .select()
      .from(devices)
      .where(and(eq(devices.tokenHash, hashSecret(token)), isNull(devices.revokedAt)))
      .get();
    if (!device) return undefined;
    if (
      !device.lastSeenAt ||
      now.getTime() - device.lastSeenAt.getTime() >= LAST_SEEN_RESOLUTION_MS
    ) {
      this.db.update(devices).set({ lastSeenAt: now }).where(eq(devices.id, device.id)).run();
      device.lastSeenAt = now;
    }
    return device;
  }

  list(): Device[] {
    return this.db.select().from(devices).orderBy(asc(devices.createdAt)).all();
  }

  countActive(): number {
    return (
      this.db.select({ value: count() }).from(devices).where(isNull(devices.revokedAt)).get()
        ?.value ?? 0
    );
  }

  /**
   * Stops the device's token from working. Its synced transactions stay on the server;
   * deleting stored data is a separate decision.
   *
   * @returns false when no active device has that id.
   */
  revoke(id: string, now = new Date()): boolean {
    const result = this.db
      .update(devices)
      .set({ revokedAt: now })
      .where(and(eq(devices.id, id), isNull(devices.revokedAt)))
      .run();
    if (result.changes > 0) this.logger.log(`Revoked device ${id}`);
    return result.changes > 0;
  }
}
