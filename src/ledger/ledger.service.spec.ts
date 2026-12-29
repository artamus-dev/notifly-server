import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { devices, ledgerEntries, serverMeta, syncRows, transactions } from '../database/schema.js';
import { createDatabase, openSqlite, type Database } from '../database/database.js';
import { createTestDatabase } from '../database/testing.js';
import { DevicesService } from '../devices/devices.service.js';
import { ManagementService } from '../management/management.service.js';
import { ChangeOperation } from '../transactions/dto/sync-changes.dto.js';
import { TransactionType } from '../transactions/transaction-type.js';
import { TransactionsService } from '../transactions/transactions.service.js';
import {
  TwoWayOutcome,
  type LedgerTransactionDto,
  type TwoWayChangeDto,
} from './dto/two-way-sync.dto.js';
import { LedgerService } from './ledger.service.js';

const tx = (patch: Partial<LedgerTransactionDto> = {}): LedgerTransactionDto => ({
  title: '[TEST] Lunch',
  amountMinor: 10_000,
  currency: 'PHP',
  type: TransactionType.EXPENSE,
  category: 'Food',
  occurredAtMillis: 1_761_638_400_000,
  feeMinor: 0,
  ...patch,
});
const put = (
  changeId: number,
  syncId: string,
  baseRevision: number,
  transaction = tx(),
): TwoWayChangeDto => ({
  changeId,
  syncId,
  baseRevision,
  operation: ChangeOperation.UPSERT,
  transaction,
});
const remove = (changeId: number, syncId: string, baseRevision: number): TwoWayChangeDto => ({
  changeId,
  syncId,
  baseRevision,
  operation: ChangeOperation.DELETE,
});

describe('LedgerService', () => {
  let db: Database;
  let ledger: LedgerService;
  let a: string;
  let b: string;

  const addDevice = () => {
    const id = randomUUID();
    db.insert(devices)
      .values({
        id,
        name: '[TEST] phone',
        appVersion: '[TEST]',
        tokenHash: id,
        createdAt: new Date(),
      })
      .run();
    return id;
  };
  const makePrimary = (id: string) =>
    db.insert(serverMeta).values({ key: 'primary_device_id', value: id }).run();
  const one = (device: string, change: TwoWayChangeDto) => ledger.apply(device, [change])[0]!;
  const own = (id: string, revision: number, entry: LedgerTransactionDto | null) =>
    ledger.edit([{ id, revision, entry }])[0]!;
  const twoWay = (id: string, patch: object = { twoWaySince: new Date() }) =>
    db.update(devices).set(patch).where(eq(devices.id, id)).run();
  const feed = (device: string, after = 0) => ledger.feed(device, after, 100);

  beforeEach(() => {
    db = createTestDatabase();
    ledger = new LedgerService(db);
    a = addDevice();
    b = addDevice();
  });

  it('shares a new row with the other device at its exact value', () => {
    const id = randomUUID();
    const largest = tx({ amountMinor: Number.MAX_SAFE_INTEGER });
    expect(one(a, put(1, id, 0, largest))).toMatchObject({
      outcome: TwoWayOutcome.APPLIED,
      revision: 1,
    });
    expect(feed(b)).toEqual({
      headRevision: 1,
      nextAfter: null,
      rows: [
        {
          syncId: id,
          revision: 1,
          deleted: false,
          transaction: largest,
          ownChangeId: null,
          ownTransactionId: null,
        },
      ],
    });
    expect(feed(a).rows[0]?.ownChangeId).toBe(1);
  });

  it('refuses a stale edit, even of different fields, and keeps the first', () => {
    const id = randomUUID();
    one(a, put(1, id, 0));
    one(a, put(2, id, 1, tx({ title: '[TEST] A' })));
    expect(one(b, put(1, id, 1, tx({ amountMinor: 5 })))).toMatchObject({
      outcome: TwoWayOutcome.CONFLICT,
      current: { revision: 2, transaction: tx({ title: '[TEST] A' }), ownChangeId: null },
    });
    expect(feed(a).headRevision).toBe(2);
    // Resolving on the current revision is accepted, also under the id that conflicted.
    expect(one(b, put(1, id, 2, tx({ amountMinor: 5 }))).outcome).toBe(TwoWayOutcome.APPLIED);
  });

  it('returns the first outcome for a replayed change without adding a revision', () => {
    const id = randomUUID();
    one(a, put(1, id, 0));
    one(b, put(1, id, 1, tx({ title: '[TEST] B' })));
    expect(one(a, put(1, id, 0))).toMatchObject({ outcome: TwoWayOutcome.APPLIED, revision: 1 });
    expect(feed(a).rows).toHaveLength(1);
    expect(feed(a).headRevision).toBe(2);
    expect(() => one(a, put(1, randomUUID(), 0))).toThrow('already used');
  });

  it('conflicts an edit against a delete and a delete against an edit', () => {
    const id = randomUUID();
    one(a, put(1, id, 0));
    one(a, remove(2, id, 1));
    const lost = one(b, put(1, id, 1));
    expect(lost.outcome).toBe(TwoWayOutcome.CONFLICT);
    expect(lost.current).toMatchObject({ deleted: true, revision: 2 });
    expect(lost.current).not.toHaveProperty('transaction');
    // An explicit re-confirmation names the tombstone's revision.
    expect(one(b, put(2, id, 2)).revision).toBe(3);
    expect(one(a, remove(3, id, 2)).outcome).toBe(TwoWayOutcome.CONFLICT);
    expect(feed(a).rows[0]?.deleted).toBe(false);
  });

  it('reports a base it never issued instead of creating the row', () => {
    expect(one(a, put(1, randomUUID(), 7)).outcome).toBe(TwoWayOutcome.UNKNOWN_BASE);
    expect(feed(a)).toEqual({ rows: [], headRevision: 0, nextAfter: null });
  });

  it('stores nothing when one change in the batch cannot be stored', () => {
    expect(() =>
      ledger.apply(a, [
        put(1, randomUUID(), 0),
        put(2, randomUUID(), 0, tx({ amountMinor: Number.MAX_SAFE_INTEGER, feeMinor: 1 })),
      ]),
    ).toThrow(/CHECK constraint/);
    expect(feed(a).rows).toEqual([]);
  });

  it('pages in revision order and always reports the head revision', () => {
    const ids = [randomUUID(), randomUUID(), randomUUID()];
    ledger.apply(
      a,
      ids.map((id, i) => put(i + 1, id, 0)),
    );
    one(a, put(4, ids[0]!, 1));
    const first = ledger.feed(b, 0, 2);
    expect(first.rows.map((r) => r.revision)).toEqual([2, 3]);
    expect(first).toMatchObject({ nextAfter: 3, headRevision: 4 });
    expect(ledger.feed(b, 3, 2)).toMatchObject({ nextAfter: null, headRevision: 4 });
    expect(ledger.feed(b, 99, 2)).toEqual({ rows: [], nextAfter: null, headRevision: 4 });
  });

  it('keeps account names an older app leaves out, and erases them with the row', () => {
    const id = randomUUID();
    const names = { accountName: '[TEST] BPI', toAccountName: '[TEST] GCash' };
    const transfer = tx({ type: TransactionType.TRANSFER });
    one(a, put(1, id, 0, { ...transfer, ...names }));
    one(b, put(1, id, 1, { ...transfer, title: '[TEST] Old app' }));
    expect(feed(a).rows[0]?.transaction).toMatchObject({ title: '[TEST] Old app', ...names });

    one(b, put(2, id, 2, tx()));
    expect(feed(a).rows[0]?.transaction).toEqual(tx({ accountName: '[TEST] BPI' }));
    one(b, put(3, id, 3, transfer));
    expect(feed(a).rows[0]?.transaction?.toAccountName).toBeUndefined();

    one(a, remove(2, id, 4));
    expect(JSON.stringify(db.select().from(syncRows).all())).not.toContain('BPI');
    // Bringing the row back does not bring its old names back.
    one(b, put(4, id, 5, transfer));
    expect(feed(a).rows[0]?.transaction).toEqual(transfer);
  });

  describe('rows stored before v3', () => {
    let v1: TransactionsService;
    const send = (changeId: number, id: number, transaction?: LedgerTransactionDto) =>
      v1.applyChanges(a, [
        {
          changeId,
          transactionId: id,
          operation: transaction ? ChangeOperation.UPSERT : ChangeOperation.DELETE,
          transaction: transaction && { id, ...transaction },
        },
      ]);

    beforeEach(() => {
      v1 = new TransactionsService(db, ledger);
    });

    it('imports the primary device once and names local ids to that device only', () => {
      send(1, 7, tx());
      send(2, 8, tx());
      send(3, 8);
      expect(feed(a).rows).toEqual([]);
      new DevicesService(db, ledger).approve(a);
      ledger.onModuleInit();
      expect(feed(a).rows).toMatchObject([
        { ownTransactionId: 7, ownChangeId: 1, deleted: false },
        { ownTransactionId: 8, ownChangeId: 3, deleted: true },
      ]);
      expect(feed(b).rows.map((r) => r.ownTransactionId)).toEqual([null, null]);
    });

    it('imports the old v1 rows of a new primary only if it never synced both ways', () => {
      const service = new DevicesService(db, ledger);
      new ManagementService(db, service, ledger).issueAdminToken();
      const old = (device: string) =>
        db
          .insert(transactions)
          .values({
            ...tx(),
            deviceId: device,
            localId: 1,
            lastChangeId: 1,
            createdAt: new Date(),
            updatedAt: new Date(),
          })
          .run();
      const c = addDevice();
      for (const device of [a, b, c]) old(device);
      for (const device of [a, b, c]) service.approve(device);
      expect(feed(a).rows).toHaveLength(1);

      service.requireTwoWay(b);
      service.makePrimary(b);
      ledger.onModuleInit();
      expect(feed(a).rows).toHaveLength(1);
      service.makePrimary(c);
      expect(feed(c).rows.map((r) => r.ownTransactionId)).toEqual([null, 1]);
    });

    it('carries account names from v1 rows into the ledger, and erases every copy', () => {
      const transfer = tx({
        type: TransactionType.TRANSFER,
        accountName: '[TEST] BPI',
        toAccountName: '[TEST] GCash',
      });
      send(1, 7, transfer);
      new DevicesService(db, ledger).approve(a);
      expect(feed(b).rows[0]?.transaction).toEqual(transfer);

      send(2, 7, tx({ type: TransactionType.TRANSFER }));
      expect(feed(b).rows[0]?.transaction).toEqual(transfer);
      expect(v1.list(a, 0, 1).items[0]).toEqual({ id: 7, ...transfer });

      const row = feed(b).rows[0]!;
      one(b, remove(1, row.syncId, row.revision));
      const kept = [db.select().from(transactions).all(), db.select().from(syncRows).all()];
      expect(JSON.stringify(kept)).not.toMatch(/BPI|GCash/);
    });

    it('mirrors v1 uploads without a new revision for a retry', () => {
      makePrimary(a);
      send(1, 7, tx());
      send(1, 7, tx());
      send(2, 7, tx({ title: '[TEST] Edited' }));
      expect(feed(b).rows).toMatchObject([
        { revision: 2, transaction: { title: '[TEST] Edited' } },
      ]);
    });

    it('rejects a v1 batch instead of overwriting another device', () => {
      makePrimary(a);
      send(1, 7, tx());
      const id = feed(a).rows[0]!.syncId;
      one(b, put(1, id, 1, tx({ title: '[TEST] B' })));
      expect(() => send(2, 7, tx({ title: '[TEST] A' }))).toThrow('Another device');
      expect(feed(a).rows[0]?.transaction?.title).toBe('[TEST] B');
      expect(db.select().from(transactions).get()?.lastChangeId).toBe(1);
    });

    it('erases the v1 copy and the delivered entry when their row is deleted', () => {
      makePrimary(a);
      send(1, 7, tx());
      const management = new ManagementService(db, new DevicesService(db, ledger), ledger);
      const entry = { ...tx({ title: '[TEST] Hook' }), eventId: 'e1' };
      const { id } = management.addEntry('admin', entry);
      expect(management.ledger()).toHaveLength(2);
      for (const [i, row] of feed(b).rows.entries())
        one(b, remove(i + 1, row.syncId, row.revision));

      expect(db.select().from(transactions).get()).toMatchObject({
        title: null,
        amountMinor: null,
      });
      expect(JSON.stringify(db.select().from(ledgerEntries).all())).not.toContain('Hook');
      expect(JSON.stringify(db.select().from(syncRows).all())).not.toContain('[TEST] Lunch');
      // A webhook retry must not bring the deleted entry back.
      expect(management.addEntry('admin', entry)).toEqual({ id, duplicate: true });
      expect(management.ledger()).toEqual([]);
    });
  });

  describe('server owner edits', () => {
    it('sends an edit to the phones and refuses one made on an older version', () => {
      const id = randomUUID();
      one(a, put(1, id, 0));
      const mine = tx({ title: '[TEST] Mine' });
      expect(own(id, 1, mine)).toEqual({ id, outcome: 'APPLIED', revision: 2 });
      expect(feed(a, 1).rows).toMatchObject([
        { revision: 2, transaction: mine, ownChangeId: null },
      ]);
      expect(own(id, 1, tx({ title: '[TEST] Late' }))).toEqual({
        id,
        outcome: 'CONFLICT',
        revision: 2,
      });
      expect(own(id, 1, null).outcome).toBe('CONFLICT');
      expect(feed(a).rows[0]?.transaction).toEqual(mine);
    });

    it('answers a repeated request like the first, without a new version', () => {
      const id = randomUUID();
      one(a, put(1, id, 0));
      const mine = tx({ title: '[TEST] Mine', accountName: '[TEST] BPI' });
      for (let i = 0; i < 2; i++)
        expect(own(id, 1, mine)).toMatchObject({ outcome: 'APPLIED', revision: 2 });
      for (let i = 0; i < 2; i++)
        expect(own(id, 2, null)).toMatchObject({ outcome: 'APPLIED', revision: 3 });
      expect(feed(b).headRevision).toBe(3);
    });

    it('does not claim a deletion that a phone made', () => {
      const id = randomUUID();
      one(a, put(1, id, 0));
      one(a, { changeId: 2, syncId: id, baseRevision: 1, operation: ChangeOperation.DELETE });
      expect(own(id, 1, null)).toEqual({ id, outcome: 'CONFLICT', revision: 2 });
    });

    it('erases every copy on delete and brings the entry back on undo', () => {
      makePrimary(a);
      new TransactionsService(db, ledger).applyChanges(a, [
        {
          changeId: 1,
          operation: ChangeOperation.UPSERT,
          transactionId: 7,
          transaction: { id: 7, ...tx() },
        },
      ]);
      twoWay(a);
      const management = new ManagementService(db, new DevicesService(db, ledger), ledger);
      const { id: hook } = management.addEntry('admin', { ...tx(), eventId: 'e1' });
      for (const { id, revision } of management.ownerLedger()) {
        const deleted = own(id, revision, null);
        const stored = [transactions, ledgerEntries].map((t) => db.select().from(t).all());
        expect(JSON.stringify(stored[id === hook ? 1 : 0])).not.toContain('Lunch');
        expect(management.ledger().map((item) => item.id)).not.toContain(id);
        expect(own(id, deleted.revision, tx()).outcome).toBe('APPLIED');
      }
      expect(management.ledger()).toHaveLength(2);
      expect(db.select().from(transactions).get()).toMatchObject({
        title: '[TEST] Lunch',
        deletedAt: null,
      });
    });

    it('removes an account name the owner cleared, in the one-way copy too', () => {
      makePrimary(a);
      new TransactionsService(db, ledger).applyChanges(a, [
        {
          changeId: 1,
          operation: ChangeOperation.UPSERT,
          transactionId: 7,
          transaction: { id: 7, ...tx({ accountName: '[TEST] BPI' }) },
        },
      ]);
      twoWay(a);
      const { syncId, revision } = feed(b).rows[0]!;
      expect(own(syncId, revision, tx()).outcome).toBe('APPLIED');
      expect(db.select().from(syncRows).get()?.accountName).toBeNull();
      expect(db.select().from(transactions).get()?.accountName).toBeNull();
    });

    it('locks what a paired phone uploaded until it syncs both ways or is revoked', () => {
      makePrimary(a);
      new TransactionsService(db, ledger).applyChanges(a, [
        {
          changeId: 1,
          operation: ChangeOperation.UPSERT,
          transactionId: 7,
          transaction: { id: 7, ...tx() },
        },
      ]);
      const { syncId, revision } = feed(b).rows[0]!;
      const management = new ManagementService(db, new DevicesService(db, ledger), ledger);
      const change = tx({ title: '[TEST] Mine' });
      expect(own(syncId, revision, change)).toEqual({ id: syncId, outcome: 'LOCKED', revision });
      expect(own(syncId, revision, null).outcome).toBe('LOCKED');
      expect(management.ownerLedger()).toMatchObject([{ locked: true, revision }]);
      twoWay(a, { revokedAt: new Date() });
      expect(management.ownerLedger()).toMatchObject([{ locked: false }]);
      twoWay(a, { revokedAt: null, twoWaySince: new Date() });
      expect(own(syncId, revision, change).outcome).toBe('APPLIED');
    });

    it('changes nothing when one entry is unknown or would change currency', () => {
      const id = randomUUID();
      one(a, put(1, id, 0));
      const good = { id, revision: 1, entry: tx({ title: '[TEST] Mine' }) };
      expect(() => ledger.edit([good, { ...good, id: randomUUID() }])).toThrow('no longer');
      expect(() => own(id, 1, tx({ currency: 'USD' }))).toThrow('currency');
      expect(feed(b).headRevision).toBe(1);
    });
  });

  it('keeps the admin CLI from writing between the reads and writes of a sync', () => {
    const dir = mkdtempSync(join(tmpdir(), 'notifly-lock-'));
    const [server, cli] = [1, 2].map(() => openSqlite(join(dir, 'notifly.db'), 'k'.repeat(40)));
    try {
      db = createDatabase(server!);
      ledger = new LedgerService(db);
      const device = addDevice();
      cli!.pragma('busy_timeout = 0');
      let blocked: unknown;
      const transaction = {
        ...tx(),
        // Read after the ledger was queried and before the row is written.
        get title() {
          try {
            cli!.prepare("INSERT INTO server_meta VALUES ('test', '[TEST]')").run();
          } catch (error) {
            blocked = error;
          }
          return '[TEST] Lunch';
        },
      };
      expect(one(device, put(1, randomUUID(), 0, transaction)).outcome).toBe('APPLIED');
      expect(String(blocked)).toContain('locked');
    } finally {
      server!.close();
      cli!.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
