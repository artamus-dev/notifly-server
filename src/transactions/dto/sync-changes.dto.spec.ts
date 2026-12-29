import { plainToInstance } from 'class-transformer';
import { validateSync, type ValidationError } from 'class-validator';
import { SyncChangesDto } from './sync-changes.dto.js';

const transaction = {
  id: 7,
  title: '[TEST] Jollibee',
  amountMinor: 25_000,
  currency: 'PHP',
  type: 'EXPENSE',
  category: 'Food',
  occurredAtMillis: 1_761_638_400_000,
};
const upsert = { changeId: 1, transactionId: 7, operation: 'UPSERT', transaction };

/** Same options as the global ValidationPipe. */
function errors(body: unknown): string[] {
  const dto = plainToInstance(SyncChangesDto, body);
  const flatten = (list: ValidationError[], path = ''): string[] =>
    list.flatMap((e) => [
      ...Object.keys(e.constraints ?? {}).map((rule) => `${path}${e.property}:${rule}`),
      ...flatten(e.children ?? [], `${path}${e.property}.`),
    ]);
  return flatten(validateSync(dto, { whitelist: true, forbidNonWhitelisted: true }));
}

const withTransaction = (patch: Record<string, unknown>) => ({
  changes: [{ ...upsert, transaction: { ...transaction, ...patch } }],
});

describe('SyncChangesDto', () => {
  it('accepts the app payload, with feeMinor omitted', () => {
    const body = { changes: [upsert, { changeId: 2, transactionId: 8, operation: 'DELETE' }] };

    expect(errors(body)).toEqual([]);
    expect(plainToInstance(SyncChangesDto, body).changes[0]?.transaction?.feeMinor).toBe(0);
  });

  it('accepts a transfer fee', () => {
    expect(errors(withTransaction({ type: 'TRANSFER', feeMinor: 1_500 }))).toEqual([]);
  });

  it('accepts account names, trimmed, and leaves omitted ones undefined', () => {
    const body = withTransaction({
      type: 'TRANSFER',
      accountName: ' [TEST] BPI ',
      toAccountName: '[TEST] GCash',
    });

    expect(errors(body)).toEqual([]);
    expect(plainToInstance(SyncChangesDto, body).changes[0]?.transaction).toMatchObject({
      accountName: '[TEST] BPI',
      toAccountName: '[TEST] GCash',
    });
    expect(
      plainToInstance(SyncChangesDto, withTransaction({})).changes[0]?.transaction?.accountName,
    ).toBeUndefined();
  });

  it('accepts the largest JS Date timestamp', () => {
    expect(errors(withTransaction({ occurredAtMillis: 8_640_000_000_000_000 }))).toEqual([]);
  });

  it('rejects fields outside the sync allow-list', () => {
    expect(errors(withTransaction({ note: 'device-only', captureId: 5, accountId: 3 }))).toEqual([
      'changes.0.transaction.note:whitelistValidation',
      'changes.0.transaction.captureId:whitelistValidation',
      'changes.0.transaction.accountId:whitelistValidation',
    ]);
  });

  it.each([
    ['zero amount', { amountMinor: 0 }, 'amountMinor:min'],
    ['fractional amount', { amountMinor: 10.5 }, 'amountMinor:isInt'],
    ['amount as a string', { amountMinor: '100' }, 'amountMinor:isInt'],
    ['amount beyond 2^53 - 1', { amountMinor: 2 ** 53 }, 'amountMinor:max'],
    ['an unknown currency', { currency: 'XXX' }, 'currency:isIn'],
    ['unknown type', { type: 'GIFT' }, 'type:isEnum'],
    ['blank title', { title: '   ' }, 'title:isNotEmpty'],
    ['fee on an expense', { feeMinor: 5 }, 'feeMinor:feeOnlyOnTransfers'],
    ['a blank account name', { accountName: '  ' }, 'accountName:isNotEmpty'],
    ['a null account name', { accountName: null }, 'accountName:isString'],
    ['a long account name', { accountName: 'x'.repeat(201) }, 'accountName:maxLength'],
    [
      'a second account on an expense',
      { toAccountName: '[TEST] GCash' },
      'toAccountName:toAccountOnlyOnTransfers',
    ],
    ['negative fee', { type: 'TRANSFER', feeMinor: -1 }, 'feeMinor:min'],
    ['null fee', { type: 'TRANSFER', feeMinor: null }, 'feeMinor:isInt'],
    [
      'a date beyond the JS Date range',
      { occurredAtMillis: 8_640_000_000_000_001 },
      'occurredAtMillis:max',
    ],
    [
      'amount plus fee beyond 2^53 - 1',
      { type: 'TRANSFER', amountMinor: Number.MAX_SAFE_INTEGER, feeMinor: 1 },
      'feeMinor:amountPlusFeeIsSafe',
    ],
  ])('rejects %s', (_, patch, rule) => {
    expect(errors(withTransaction(patch))).toContain(`changes.0.transaction.${rule}`);
  });

  it('requires the payload to match the operation', () => {
    expect(errors({ changes: [{ ...upsert, transaction: undefined }] })).toContain(
      'changes.0.operation:payloadMatchesOperation',
    );
    expect(errors({ changes: [{ ...upsert, operation: 'DELETE' }] })).toContain(
      'changes.0.operation:payloadMatchesOperation',
    );
    expect(errors({ changes: [{ ...upsert, transactionId: 8 }] })).toContain(
      'changes.0.operation:payloadMatchesOperation',
    );
  });

  it('bounds the batch size', () => {
    expect(errors({ changes: [] })).toContain('changes:arrayMinSize');
    expect(errors({ changes: Array.from({ length: 501 }, () => upsert) })).toContain(
      'changes:arrayMaxSize',
    );
  });
});
