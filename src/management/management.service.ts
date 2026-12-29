import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { hashSecret } from '../auth/secrets.js';
import { InjectDatabase, type Database } from '../database/database.js';
import { devices, ledgerEntries, serverMeta, syncRows, webhooks } from '../database/schema.js';
import { DevicesService } from '../devices/devices.service.js';
import { accountNames, LedgerService } from '../ledger/ledger.service.js';
import type { ManualEntryDto, OwnerEntryDto } from './management.dto.js';

export interface LedgerItem {
  id: string;
  title: string;
  amountMinor: number;
  currency: string;
  type: string;
  category: string;
  occurredAtMillis: number;
  feeMinor: number;
  accountName: string | null;
  toAccountName: string | null;
  source: string;
  sourceId: string;
}

@Injectable()
export class ManagementService {
  constructor(
    @InjectDatabase() private readonly db: Database,
    private readonly devicesService: DevicesService,
    private readonly ledgerService: LedgerService,
  ) {}

  issueAdminToken(): string {
    const token = `nfa_${randomBytes(32).toString('base64url')}`;
    this.db
      .insert(serverMeta)
      .values({ key: 'admin_token_hash', value: hashSecret(token) })
      .onConflictDoUpdate({ target: serverMeta.key, set: { value: hashSecret(token) } })
      .run();
    return token;
  }

  authenticateAdmin(token: string): boolean {
    const stored = this.db
      .select()
      .from(serverMeta)
      .where(eq(serverMeta.key, 'admin_token_hash'))
      .get();
    return Boolean(
      stored && timingSafeEqual(Buffer.from(hashSecret(token)), Buffer.from(stored.value)),
    );
  }

  deviceList() {
    return this.devicesService.list().map((device) => {
      const approved = this.devicesService.approved(device.id);
      const primary = this.devicesService.primaryId() === device.id;
      return {
        id: device.id,
        name: device.name,
        manufacturer: device.manufacturer,
        model: device.model,
        appVersion: device.appVersion,
        pairedAt: device.createdAt,
        lastSeenAt: device.lastSeenAt,
        status: device.revokedAt ? 'revoked' : approved ? 'linked' : 'pending',
        primary,
        permission: !approved
          ? 'none'
          : this.devicesService.access(device.id) === 'HOUSEHOLD'
            ? 'household'
            : 'sync',
        recentlySeen:
          !device.revokedAt &&
          Boolean(device.lastSeenAt && Date.now() - device.lastSeenAt.getTime() < 120_000),
      };
    });
  }

  webhookList() {
    return this.db
      .select({
        id: webhooks.id,
        name: webhooks.name,
        createdAt: webhooks.createdAt,
        revokedAt: webhooks.revokedAt,
        lastSeenAt: webhooks.lastSeenAt,
      })
      .from(webhooks)
      .orderBy(desc(webhooks.createdAt))
      .all();
  }

  createWebhook(name: string) {
    const token = `nfw_${randomBytes(32).toString('base64url')}`;
    const id = randomUUID();
    this.db
      .insert(webhooks)
      .values({ id, name, tokenHash: hashSecret(token), createdAt: new Date() })
      .run();
    return { id, token, endpoint: `/api/v2/webhooks/${id}/transactions` };
  }

  revokeWebhook(id: string): void {
    const result = this.db
      .update(webhooks)
      .set({ revokedAt: new Date() })
      .where(and(eq(webhooks.id, id), isNull(webhooks.revokedAt)))
      .run();
    if (!result.changes) throw new NotFoundException('No active webhook with that id.');
  }

  receiveWebhook(id: string, token: string, body: ManualEntryDto) {
    return this.db.transaction(
      (tx) => {
        const hook = tx
          .select()
          .from(webhooks)
          .where(
            and(
              eq(webhooks.id, id),
              eq(webhooks.tokenHash, hashSecret(token)),
              isNull(webhooks.revokedAt),
            ),
          )
          .get();
        if (!hook || !/^nfw_[A-Za-z0-9_-]{43}$/.test(token))
          throw new UnauthorizedException('A valid webhook credential is required.');
        const result = this.addEntry(`webhook:${id}`, body);
        tx.update(webhooks).set({ lastSeenAt: new Date() }).where(eq(webhooks.id, id)).run();
        return result;
      },
      { behavior: 'immediate' },
    );
  }

  addEntry(sourceId: string, body: ManualEntryDto | OwnerEntryDto) {
    return this.db.transaction(
      (tx) => {
        const primaryDeviceId = this.devicesService.primaryId();
        if (!primaryDeviceId)
          throw new ConflictException('Approve a primary device before creating ledger entries.');
        const existing = tx
          .select()
          .from(ledgerEntries)
          .where(and(eq(ledgerEntries.sourceId, sourceId), eq(ledgerEntries.eventId, body.eventId)))
          .get();
        // A deleted entry keeps no values to compare; its retry must not bring it back.
        if (existing?.deletedAt) return { id: existing.id, duplicate: true };
        if (existing) {
          const same = [
            'title',
            'amountMinor',
            'currency',
            'type',
            'category',
            'occurredAtMillis',
            'feeMinor',
          ].every(
            (key) => existing[key as keyof typeof existing] === body[key as keyof ManualEntryDto],
          );
          // Only the ledger row has the names, and only until its first change are they the added ones.
          const row = tx.select().from(syncRows).where(eq(syncRows.syncId, existing.id)).get();
          const names = accountNames(body);
          const renamed =
            row &&
            row.updatedAt.getTime() === row.createdAt.getTime() &&
            (row.accountName !== names.accountName || row.toAccountName !== names.toAccountName);
          if (!same || renamed)
            throw new ConflictException(
              'This eventId was already used for different transaction data.',
            );
          return { id: existing.id, duplicate: true };
        }
        const id = randomUUID();
        const createdAt = new Date();
        tx.insert(ledgerEntries)
          .values({
            id,
            primaryDeviceId,
            sourceId,
            eventId: body.eventId,
            title: body.title,
            amountMinor: body.amountMinor,
            currency: body.currency,
            type: body.type,
            category: body.category,
            occurredAtMillis: body.occurredAtMillis,
            feeMinor: body.feeMinor,
            createdAt,
          })
          .run();
        this.ledgerService.addEntry(tx, id, sourceId, body, createdAt);
        return { id, duplicate: false };
      },
      { behavior: 'immediate' },
    );
  }

  /** The ledger with what the dashboard needs to change an entry. */
  ownerLedger() {
    const versions = this.ledgerService.versions();
    return this.ledger().map((item) => ({ ...item, ...versions.get(item.id)! }));
  }

  ledger(): LedgerItem[] {
    const primary = this.devicesService.primaryId();
    if (!primary) return [];
    const rows = this.db.select().from(syncRows).where(isNull(syncRows.deletedAt)).all();
    const names = new Map(
      this.db
        .select()
        .from(devices)
        .all()
        .map((d) => [`device:${d.id}`, d.name]),
    );
    for (const hook of this.webhookList()) names.set(`webhook:${hook.id}`, hook.name);
    return rows
      .map((r) => ({
        id: r.syncId,
        title: r.title!,
        amountMinor: r.amountMinor!,
        currency: r.currency!,
        type: r.type!,
        category: r.category!,
        occurredAtMillis: r.occurredAtMillis!,
        feeMinor: r.feeMinor!,
        accountName: r.accountName,
        toAccountName: r.toAccountName,
        source:
          r.sourceId === `device:${primary}`
            ? 'Primary sync'
            : (names.get(r.sourceId) ?? 'Manual entry'),
        sourceId: r.sourceId,
      }))
      .sort((a, b) => b.occurredAtMillis - a.occurredAtMillis || a.id.localeCompare(b.id));
  }
}
