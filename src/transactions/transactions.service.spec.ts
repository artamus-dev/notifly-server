import { randomUUID } from 'node:crypto';
import type { Database } from '../database/database.js';
import { devices, transactions } from '../database/schema.js';
import { LedgerService } from '../ledger/ledger.service.js';
import { createTestDatabase } from '../database/testing.js';
import { ChangeOperation, type TransactionChangeDto } from './dto/sync-changes.dto.js';
import { ChangeOutcome } from './dto/sync-changes-response.dto.js';
import type { SyncTransactionDto } from './dto/sync-transaction.dto.js';
import { TransactionType } from './transaction-type.js';
import { TransactionsService } from './transactions.service.js';

function addDevice(db: Database): string {
  const id = randomUUID();
  db.insert(devices)
    .values({
      id,
      name: '[TEST] phone',
      appVersion: '0.12.0',
      tokenHash: id,
      createdAt: new Date(),
    })
    .run();
  return id;
}

const tx = (id: number, patch: Partial<SyncTransactionDto> = {}): SyncTransactionDto => ({
  id,
  title: `[TEST] Transaction ${id}`,
  amountMinor: 10_000,
  currency: 'PHP',
  type: TransactionType.EXPENSE,
  category: 'Food',
  occurredAtMillis: 1_761_638_400_000,
  feeMinor: 0,
  ...patch,
});

const upsert = (changeId: number, transaction: SyncTransactionDto): TransactionChangeDto => ({
  changeId,
  transactionId: transaction.id,
  operation: ChangeOperation.UPSERT,
  transaction,
});

const remove = (changeId: number, transactionId: number): TransactionChangeDto => ({
  changeId,
  transactionId,
  operation: ChangeOperation.DELETE,
});

describe('TransactionsService', () => {
  let db: Database;
  let service: TransactionsService;
  let device: string;

  beforeEach(() => {
    db = createTestDatabase();
    service = new TransactionsService(db, new LedgerService(db));
    device = addDevice(db);
  });

  const stored = (deviceId = device) => service.list(deviceId, 0, 500).items;

  it('stores upserts exactly as sent', () => {
    const transfer = tx(2, {
      type: TransactionType.TRANSFER,
      amountMinor: Number.MAX_SAFE_INTEGER - 15,
      feeMinor: 15,
    });

    const results = service.applyChanges(device, [upsert(1, tx(1)), upsert(2, transfer)]);

    expect(results.map((r) => r.outcome)).toEqual([ChangeOutcome.APPLIED, ChangeOutcome.APPLIED]);
    expect(stored()).toEqual([tx(1), transfer]);
  });

  it('treats a retried change as applied without changing the result', () => {
    service.applyChanges(device, [upsert(5, tx(1))]);

    expect(service.applyChanges(device, [upsert(5, tx(1))])[0]?.outcome).toBe(
      ChangeOutcome.APPLIED,
    );
    expect(stored()).toEqual([tx(1)]);
  });

  it('ignores an older change that arrives after a newer one', () => {
    service.applyChanges(device, [upsert(6, tx(1, { amountMinor: 200 }))]);

    const [result] = service.applyChanges(device, [upsert(5, tx(1, { amountMinor: 100 }))]);

    expect(result?.outcome).toBe(ChangeOutcome.SUPERSEDED);
    expect(stored()[0]?.amountMinor).toBe(200);
  });

  it('erases financial fields on delete and keeps the deletion against older edits', () => {
    service.applyChanges(device, [upsert(1, tx(1))]);
    service.applyChanges(device, [remove(2, 1)]);

    expect(stored()).toEqual([]);
    expect(service.applyChanges(device, [upsert(1, tx(1))])[0]?.outcome).toBe(
      ChangeOutcome.SUPERSEDED,
    );
    const row = db.select().from(transactions).get();
    expect(row).toMatchObject({ localId: 1, lastChangeId: 2, title: null, amountMinor: null });
  });

  it('records a delete that arrives before the upsert it replaces', () => {
    service.applyChanges(device, [remove(9, 3)]);

    expect(service.applyChanges(device, [upsert(8, tx(3))])[0]?.outcome).toBe(
      ChangeOutcome.SUPERSEDED,
    );
    expect(stored()).toEqual([]);
  });

  it('restores a transaction re-confirmed after deletion', () => {
    service.applyChanges(device, [upsert(1, tx(1)), remove(2, 1)]);

    service.applyChanges(device, [upsert(3, tx(1, { title: '[TEST] Again' }))]);

    expect(stored()).toEqual([tx(1, { title: '[TEST] Again' })]);
  });

  it('keeps each device in its own id space', () => {
    const other = addDevice(db);
    service.applyChanges(device, [upsert(1, tx(1, { title: '[TEST] Mine' }))]);
    service.applyChanges(other, [upsert(1, tx(1, { title: '[TEST] Theirs' }))]);

    expect(stored(device)[0]?.title).toBe('[TEST] Mine');
    expect(stored(other)[0]?.title).toBe('[TEST] Theirs');
  });

  it('rolls back the whole batch when one change cannot be stored', () => {
    const invalid = upsert(2, tx(2, { amountMinor: 0 }));

    expect(() => service.applyChanges(device, [upsert(1, tx(1)), invalid])).toThrow(
      /CHECK constraint/,
    );
    expect(stored()).toEqual([]);
  });

  it('pages through live transactions in local id order', () => {
    service.applyChanges(device, [
      upsert(1, tx(3)),
      upsert(2, tx(1)),
      upsert(3, tx(2)),
      remove(4, 2),
    ]);

    const first = service.list(device, 0, 1);
    const second = service.list(device, first.nextAfter!, 1);

    expect(first).toEqual({ items: [tx(1)], nextAfter: 1 });
    expect(second).toEqual({ items: [tx(3)], nextAfter: null });
  });
});
