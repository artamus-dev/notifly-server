import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, count, eq, isNull, sql } from 'drizzle-orm';
import { hashSecret } from '../auth/secrets.js';
import { InjectDatabase, type Database } from '../database/database.js';
import {
  deviceApprovals,
  devices,
  serverMeta,
  type Device,
  type DeviceAccess,
} from '../database/schema.js';
import { LedgerService } from '../ledger/ledger.service.js';

/** `last_seen_at` is informational; writing it at most once a minute keeps reads cheap. */
const LAST_SEEN_RESOLUTION_MS = 60_000;

export enum SyncMode {
  /** No administrator credential: this device's rows go up and nothing comes down. */
  UPLOAD_ONLY = 'UPLOAD_ONLY',
  WAITING = 'WAITING',
  TWO_WAY = 'TWO_WAY',
}

@Injectable()
export class DevicesService {
  private readonly logger = new Logger(DevicesService.name);

  constructor(
    @InjectDatabase() private readonly db: Database,
    private readonly ledger: LedgerService,
  ) {}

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

  primaryId(): string | undefined {
    return this.db.select().from(serverMeta).where(eq(serverMeta.key, 'primary_device_id')).get()
      ?.value;
  }

  managed(): boolean {
    return Boolean(
      this.db.select().from(serverMeta).where(eq(serverMeta.key, 'admin_token_hash')).get(),
    );
  }

  approved(id: string): boolean {
    return (
      !this.managed() ||
      Boolean(
        this.db.select().from(deviceApprovals).where(eq(deviceApprovals.deviceId, id)).get()
          ?.approvedAt,
      )
    );
  }

  /** What the device may reach. Without managed access every paired device keeps v1 behavior. */
  access(id: string): DeviceAccess {
    return (
      this.db.select().from(deviceApprovals).where(eq(deviceApprovals.deviceId, id)).get()
        ?.access ?? 'LEDGER'
    );
  }

  requireApproved(id: string): void {
    if (!this.approved(id))
      throw new ForbiddenException('This device is waiting for administrator approval.');
  }

  requireLedgerAccess(id: string): void {
    if (this.access(id) !== 'LEDGER')
      throw new ForbiddenException('This device may only use household ledgers.');
  }

  /** Household access always needs an administrator's approval, so it fails closed without one. */
  requireHouseholdAccess(id: string): void {
    if (!this.managed())
      throw new ForbiddenException(
        'Household ledgers need device approvals. Run `notifly admin-token` on the server.',
      );
    this.requireApproved(id);
  }

  requireSync(id: string): void {
    this.requireApproved(id);
    if (this.managed() && this.primaryId() !== id)
      throw new ForbiddenException('Only the primary device may upload sync batches.');
    if (this.db.select().from(devices).where(eq(devices.id, id)).get()?.twoWaySince)
      throw new ConflictException('This device syncs both ways. Update Notifly to continue.');
  }

  /** What the calling device can do, so the app can tell "no administrator" from "not approved". */
  syncMode(id: string): SyncMode {
    if (!this.managed()) return SyncMode.UPLOAD_ONLY;
    // A phone approved for households only still needs approval for this ledger.
    return this.approved(id) && this.access(id) === 'LEDGER' ? SyncMode.TWO_WAY : SyncMode.WAITING;
  }

  /** Two-way sync hands out the whole ledger, so it needs per-device approval to exist. */
  requireTwoWay(id: string): void {
    this.requireApproved(id);
    if (!this.managed())
      throw new ForbiddenException('Two-way sync needs an administrator credential on the server.');
    this.db
      .update(devices)
      .set({ twoWaySince: new Date() })
      .where(and(eq(devices.id, id), isNull(devices.twoWaySince)))
      .run();
  }

  /** The first device approved for the ledger becomes the primary; household approval never does. */
  approve(id: string, access: DeviceAccess = 'LEDGER'): void {
    this.db.transaction(
      (tx) => {
        const device = tx.select().from(devices).where(eq(devices.id, id)).get();
        if (!device || device.revokedAt)
          throw new NotFoundException('No active device with that id.');
        if (access === 'HOUSEHOLD' && id === this.primaryId())
          throw new ConflictException('The primary device keeps its ledger access.');
        tx.insert(deviceApprovals)
          .values({ deviceId: id, approvedAt: new Date(), access })
          .onConflictDoUpdate({
            target: deviceApprovals.deviceId,
            set: { approvedAt: new Date(), access },
          })
          .run();
        if (access === 'HOUSEHOLD') return;
        tx.insert(serverMeta)
          .values({ key: 'primary_device_id', value: id })
          .onConflictDoNothing()
          .run();
        this.ledger.importPrimary(tx);
      },
      { behavior: 'immediate' },
    );
  }

  /** Moves the protected primary role, so a lost primary phone can be revoked afterwards. */
  makePrimary(id: string): void {
    this.db.transaction(
      (tx) => {
        const device = tx.select().from(devices).where(eq(devices.id, id)).get();
        if (!device || device.revokedAt)
          throw new NotFoundException('No active device with that id.');
        const approval = tx
          .select()
          .from(deviceApprovals)
          .where(eq(deviceApprovals.deviceId, id))
          .get();
        if (!approval?.approvedAt || approval.access !== 'LEDGER')
          throw new ConflictException('Approve this device for the ledger first.');
        tx.insert(serverMeta)
          .values({ key: 'primary_device_id', value: id })
          .onConflictDoUpdate({ target: serverMeta.key, set: { value: id } })
          .run();
        this.ledger.importPrimary(tx);
      },
      { behavior: 'immediate' },
    );
    this.logger.log(`Device ${id} is now the primary device`);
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
    if (id === this.primaryId())
      throw new ConflictException(
        'The primary device is protected and cannot be revoked. Make another device primary first.',
      );
    const result = this.db
      .update(devices)
      .set({ revokedAt: now })
      .where(
        and(
          eq(devices.id, id),
          isNull(devices.revokedAt),
          sql`${devices.id} NOT IN (SELECT value FROM server_meta WHERE key = 'primary_device_id')`,
        ),
      )
      .run();
    if (result.changes > 0) this.logger.log(`Revoked device ${id}`);
    return result.changes > 0;
  }
}
