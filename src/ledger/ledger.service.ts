import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleInit,
} from '@nestjs/common';
import { and, asc, eq, gt, isNull, max } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { InjectDatabase, type Database } from '../database/database.js';
import {
  devices,
  ledgerEntries,
  serverMeta,
  syncChanges,
  syncRows,
  transactions,
  type SyncRow,
} from '../database/schema.js';
import { TransactionType } from '../transactions/transaction-type.js';
import {
  TwoWayOutcome,
  type FeedPageDto,
  type LedgerRowDto,
  type LedgerTransactionDto,
  type TwoWayChangeDto,
  type TwoWayResultDto,
} from './dto/two-way-sync.dto.js';

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

const ERASED = {
  title: null,
  amountMinor: null,
  currency: null,
  type: null,
  category: null,
  occurredAtMillis: null,
  feeMinor: null,
  accountName: null,
  toAccountName: null,
} as const;

/** Names a sender left out stay as stored; a row that is no longer a transfer loses its second one. */
export const accountNames = (
  t: Pick<LedgerTransactionDto, 'type' | 'accountName' | 'toAccountName'>,
  stored?: { accountName: string | null; toAccountName: string | null },
) => ({
  accountName: t.accountName ?? stored?.accountName ?? null,
  toAccountName:
    t.type === TransactionType.TRANSFER ? (t.toAccountName ?? stored?.toAccountName ?? null) : null,
});

/** Copies only the allow-listed fields, whatever else the object carries. */
const payload = (t: LedgerTransactionDto, stored?: SyncRow) => ({
  title: t.title,
  amountMinor: t.amountMinor,
  currency: t.currency,
  type: t.type,
  category: t.category,
  occurredAtMillis: t.occurredAtMillis,
  feeMinor: t.feeMinor,
  ...accountNames(t, stored),
});

const content = (t: LedgerTransactionDto | null, now: Date, stored?: SyncRow) =>
  t ? { ...payload(t, stored), deletedAt: null } : { ...ERASED, deletedAt: now };

/** A change the server owner makes on the dashboard. A null `entry` deletes. */
export interface OwnerEdit {
  id: string;
  /** The version the change was made on. */
  revision: number;
  entry: LedgerTransactionDto | null;
}

export interface OwnerEditResult {
  id: string;
  /** `LOCKED`: its phone still syncs one way, so it could neither receive nor accept the change. */
  outcome: 'APPLIED' | 'CONFLICT' | 'LOCKED';
  /** The entry's version now. */
  revision: number;
}

/** The shared ledger behind two-way sync, the dashboard and reports. */
@Injectable()
export class LedgerService implements OnModuleInit {
  private readonly logger = new Logger(LedgerService.name);

  constructor(@InjectDatabase() private readonly db: Database) {}

  onModuleInit(): void {
    this.db.transaction((tx) => this.importPrimary(tx), { behavior: 'immediate' });
  }

  /**
   * Gives rows stored before v3 their permanent sync id: the primary device's v1 rows,
   * tombstones included, and manual/webhook entries. Safe to repeat; imported rows are skipped.
   * A new primary that already syncs both ways keeps its v1 history out of the ledger: rows it
   * edited since then have new sync ids, so importing the old copies would duplicate them.
   */
  importPrimary(tx: Tx, now = new Date()): void {
    const primary = this.primaryId(tx);
    if (!primary) return;
    const twoWay = tx.select().from(devices).where(eq(devices.id, primary)).get()?.twoWaySince;
    const known = new Set(
      tx
        .select({ id: syncRows.originLocalId })
        .from(syncRows)
        .where(eq(syncRows.originDeviceId, primary))
        .all()
        .map((r) => r.id),
    );
    const v1Rows = twoWay
      ? []
      : tx
          .select()
          .from(transactions)
          .where(eq(transactions.deviceId, primary))
          .orderBy(asc(transactions.localId))
          .all();
    for (const row of v1Rows) {
      if (known.has(row.localId)) continue;
      const { title, amountMinor, currency, type, category, occurredAtMillis, feeMinor } = row;
      tx.insert(syncRows)
        .values({
          syncId: randomUUID(),
          revision: this.nextRevision(tx),
          sourceId: `device:${primary}`,
          originDeviceId: primary,
          originLocalId: row.localId,
          lastDeviceId: primary,
          lastChangeId: row.lastChangeId,
          title,
          amountMinor,
          currency,
          type,
          category,
          occurredAtMillis,
          feeMinor,
          accountName: row.accountName,
          toAccountName: row.toAccountName,
          deletedAt: row.deletedAt,
          createdAt: row.createdAt,
          updatedAt: now,
        })
        .run();
    }
    const entries = new Set(
      tx
        .select({ id: syncRows.syncId })
        .from(syncRows)
        .all()
        .map((r) => r.id),
    );
    for (const entry of tx.select().from(ledgerEntries).all()) {
      if (entries.has(entry.id)) continue;
      this.addEntry(
        tx,
        entry.id,
        entry.sourceId,
        { ...entry, type: entry.type as TransactionType },
        entry.createdAt,
      );
    }
  }

  addEntry(
    tx: Tx,
    syncId: string,
    sourceId: string,
    entry: LedgerTransactionDto,
    createdAt: Date,
  ): void {
    tx.insert(syncRows)
      .values({
        syncId,
        revision: this.nextRevision(tx),
        sourceId,
        ...payload(entry),
        createdAt,
        updatedAt: createdAt,
      })
      .run();
  }

  /**
   * Keeps the shared ledger current while the primary device still uploads over v1.
   *
   * @throws ConflictException when another device has changed the row since. v1 names no base
   * revision, so applying would overwrite that change; rejecting keeps it in the app's queue.
   */
  mirrorV1(
    tx: Tx,
    deviceId: string,
    localId: number,
    changeId: number,
    transaction: LedgerTransactionDto | null,
    now: Date,
  ): void {
    if (this.primaryId(tx) !== deviceId) return;
    const row = tx
      .select()
      .from(syncRows)
      .where(and(eq(syncRows.originDeviceId, deviceId), eq(syncRows.originLocalId, localId)))
      .get();
    if (row && row.lastDeviceId !== deviceId)
      throw new ConflictException(
        'Another device changed one of these transactions. Update Notifly to continue.',
      );
    if (row?.lastChangeId === changeId) return;
    const values = {
      revision: this.nextRevision(tx),
      lastDeviceId: deviceId,
      lastChangeId: changeId,
      ...content(transaction, now, row),
      updatedAt: now,
    };
    if (row) tx.update(syncRows).set(values).where(eq(syncRows.syncId, row.syncId)).run();
    else
      tx.insert(syncRows)
        .values({
          syncId: randomUUID(),
          sourceId: `device:${deviceId}`,
          originDeviceId: deviceId,
          originLocalId: localId,
          ...values,
          createdAt: now,
        })
        .run();
  }

  /** Current versions of rows changed after a revision, oldest change first, deletions included. */
  feed(deviceId: string, after: number, limit: number): FeedPageDto {
    return this.db.transaction((tx) => {
      const rows = tx
        .select()
        .from(syncRows)
        .where(gt(syncRows.revision, after))
        .orderBy(asc(syncRows.revision))
        .limit(limit + 1)
        .all();
      const page = rows.slice(0, limit);
      return {
        rows: page.map((row) => toRow(row, deviceId)),
        headRevision: this.head(tx),
        nextAfter: rows.length > limit ? (page.at(-1)?.revision ?? null) : null,
      };
    });
  }

  /**
   * Applies each change only when it was based on the row's current revision. There is no
   * last-write-wins: a stale change gets a CONFLICT with the current row and changes nothing.
   * Only applied changes are remembered. A conflicting one stays a conflict anyway, because
   * revisions only grow, and the app resends its resolution under a new change id.
   */
  apply(
    deviceId: string,
    changes: readonly TwoWayChangeDto[],
    now = new Date(),
  ): TwoWayResultDto[] {
    const results = this.db.transaction(
      (tx) => changes.map((change) => this.applyOne(tx, deviceId, change, now)),
      { behavior: 'immediate' },
    );
    const applied = results.filter((r) => r.outcome === TwoWayOutcome.APPLIED).length;
    this.logger.log(
      `Device ${deviceId} sent ${results.length} change(s): ${applied} applied, ` +
        `${results.length - applied} not applied`,
    );
    return results;
  }

  private applyOne(
    tx: Tx,
    deviceId: string,
    { changeId, syncId, baseRevision, transaction }: TwoWayChangeDto,
    now: Date,
  ): TwoWayResultDto {
    const done = tx
      .select()
      .from(syncChanges)
      .where(and(eq(syncChanges.deviceId, deviceId), eq(syncChanges.changeId, changeId)))
      .get();
    if (done) {
      if (done.syncId !== syncId)
        throw new ConflictException('This changeId was already used for another transaction.');
      return { changeId, syncId, outcome: TwoWayOutcome.APPLIED, revision: done.revision };
    }
    const row = tx.select().from(syncRows).where(eq(syncRows.syncId, syncId)).get();
    if (!row && baseRevision !== 0)
      return { changeId, syncId, outcome: TwoWayOutcome.UNKNOWN_BASE, revision: null };
    if (row && row.revision !== baseRevision)
      return {
        changeId,
        syncId,
        outcome: TwoWayOutcome.CONFLICT,
        revision: null,
        current: toRow(row, deviceId),
      };

    const revision = this.nextRevision(tx);
    const fields = content(transaction ?? null, now, row);
    const values = {
      revision,
      lastDeviceId: deviceId,
      lastChangeId: changeId,
      ...fields,
      updatedAt: now,
    };
    if (row) {
      tx.update(syncRows).set(values).where(eq(syncRows.syncId, syncId)).run();
      this.updateSource(tx, row, fields, now);
    } else
      tx.insert(syncRows)
        .values({ syncId, sourceId: `device:${deviceId}`, ...values, createdAt: now })
        .run();
    tx.insert(syncChanges).values({ deviceId, changeId, syncId, revision }).run();
    return { changeId, syncId, outcome: TwoWayOutcome.APPLIED, revision };
  }

  /**
   * Applies the server owner's changes under the same version check as the phones'. Unlike a phone,
   * the owner sees the account names, so one they leave out is removed.
   *
   * @throws NotFoundException when an entry never existed here; no change is stored then.
   */
  edit(changes: readonly OwnerEdit[], now = new Date()): OwnerEditResult[] {
    const results = this.db.transaction(
      (tx) => {
        const oneWay = this.oneWayDevices(tx);
        return changes.map((change) => this.editOne(tx, change, oneWay, now));
      },
      { behavior: 'immediate' },
    );
    const applied = results.filter((r) => r.outcome === 'APPLIED').length;
    this.logger.log(
      `Dashboard sent ${results.length} change(s): ${applied} applied, ` +
        `${results.length - applied} not applied`,
    );
    return results;
  }

  private editOne(
    tx: Tx,
    { id, revision: base, entry }: OwnerEdit,
    oneWay: ReadonlySet<string>,
    now: Date,
  ): OwnerEditResult {
    const row = tx.select().from(syncRows).where(eq(syncRows.syncId, id)).get();
    if (!row) throw new NotFoundException('An entry is no longer on this server. Refresh.');
    if (oneWay.has(row.originDeviceId ?? ''))
      return { id, outcome: 'LOCKED', revision: row.revision };
    const fields = content(entry, now);
    // Also how a request repeated after a lost reply gets its first answer. A phone's deletion is
    // not the owner's, who could otherwise undo it.
    const { deletedAt, ...values } = fields;
    if (
      Boolean(deletedAt) === Boolean(row.deletedAt) &&
      (!deletedAt || row.lastDeviceId === null || row.revision === base) &&
      Object.entries(values).every(([key, value]) => row[key as keyof SyncRow] === value)
    )
      return { id, outcome: 'APPLIED', revision: row.revision };
    if (row.revision !== base) return { id, outcome: 'CONFLICT', revision: row.revision };
    if (entry && row.currency && entry.currency !== row.currency)
      throw new BadRequestException('The currency of an entry cannot be changed.');
    const revision = this.nextRevision(tx);
    tx.update(syncRows)
      .set({ ...fields, revision, lastDeviceId: null, lastChangeId: null, updatedAt: now })
      .where(eq(syncRows.syncId, id))
      .run();
    this.updateSource(tx, row, fields, now);
    return { id, outcome: 'APPLIED', revision };
  }

  /** What the dashboard needs to change an entry: its version, and whether it may. */
  versions(): Map<string, { revision: number; locked: boolean }> {
    return this.db.transaction((tx) => {
      const oneWay = this.oneWayDevices(tx);
      return new Map(
        tx
          .select()
          .from(syncRows)
          .all()
          .map((r) => [
            r.syncId,
            { revision: r.revision, locked: oneWay.has(r.originDeviceId ?? '') },
          ]),
      );
    });
  }

  /** Paired phones that only upload. A change to their rows would block their next upload. */
  private oneWayDevices(tx: Tx): Set<string> {
    return new Set(
      tx
        .select({ id: devices.id })
        .from(devices)
        .where(and(isNull(devices.revokedAt), isNull(devices.twoWaySince)))
        .all()
        .map((d) => d.id),
    );
  }

  /** The v1 and entry tables hold copies; without this a deletion would leave its details there. */
  private updateSource(tx: Tx, row: SyncRow, fields: ReturnType<typeof content>, now: Date): void {
    if (row.originDeviceId !== null && row.originLocalId !== null)
      tx.update(transactions)
        .set({ ...fields, updatedAt: now })
        .where(
          and(
            eq(transactions.deviceId, row.originDeviceId),
            eq(transactions.localId, row.originLocalId),
          ),
        )
        .run();
    // An edited entry keeps its delivered values, which is what a webhook retry is compared with.
    else if (fields.deletedAt)
      tx.update(ledgerEntries)
        .set({
          title: '',
          amountMinor: 1,
          category: '',
          occurredAtMillis: 0,
          feeMinor: 0,
          deletedAt: now,
        })
        .where(eq(ledgerEntries.id, row.syncId))
        .run();
  }

  private primaryId(tx: Tx): string | undefined {
    return tx.select().from(serverMeta).where(eq(serverMeta.key, 'primary_device_id')).get()?.value;
  }

  private head(tx: Tx): number {
    return (
      tx
        .select({ value: max(syncRows.revision) })
        .from(syncRows)
        .get()?.value ?? 0
    );
  }

  /** Strictly increasing because rows are never removed, only turned into tombstones. */
  private nextRevision(tx: Tx): number {
    return this.head(tx) + 1;
  }
}

function toRow(row: SyncRow, deviceId: string): LedgerRowDto {
  const base = {
    syncId: row.syncId,
    revision: row.revision,
    ownChangeId: row.lastDeviceId === deviceId ? row.lastChangeId : null,
    ownTransactionId: row.originDeviceId === deviceId ? row.originLocalId : null,
  };
  if (row.deletedAt) return { ...base, deleted: true };
  return {
    ...base,
    deleted: false,
    // The CHECK constraint guarantees every payload column is set on a live row.
    transaction: {
      title: row.title!,
      amountMinor: row.amountMinor!,
      currency: row.currency!,
      type: row.type! as TransactionType,
      category: row.category!,
      occurredAtMillis: row.occurredAtMillis!,
      feeMinor: row.feeMinor!,
      accountName: row.accountName ?? undefined,
      toAccountName: row.toAccountName ?? undefined,
    },
  };
}
