import { Injectable, Logger } from '@nestjs/common';
import { and, asc, eq, gt, isNull } from 'drizzle-orm';
import { InjectDatabase, type Database } from '../database/database.js';
import { transactions, type TransactionRow } from '../database/schema.js';
import { ChangeOperation, type TransactionChangeDto } from './dto/sync-changes.dto.js';
import { ChangeOutcome, type ChangeResultDto } from './dto/sync-changes-response.dto.js';
import { accountNames, LedgerService } from '../ledger/ledger.service.js';
import type { SyncTransactionDto } from './dto/sync-transaction.dto.js';
import type { TransactionPageDto } from './dto/transaction-page.dto.js';
import type { TransactionType } from './transaction-type.js';

const TOMBSTONE = {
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

@Injectable()
export class TransactionsService {
  private readonly logger = new Logger(TransactionsService.name);

  constructor(
    @InjectDatabase() private readonly db: Database,
    private readonly ledger: LedgerService,
  ) {}

  /**
   * Applies a batch from the app's pending-change queue atomically.
   *
   * A change is applied when its `changeId` is at least the last one stored for that
   * transaction, so retries are idempotent and a delayed older request cannot overwrite a
   * newer edit or resurrect a deletion. Deletions erase the financial fields and keep a
   * tombstone.
   */
  applyChanges(
    deviceId: string,
    changes: readonly TransactionChangeDto[],
    now = new Date(),
  ): ChangeResultDto[] {
    const results = this.db.transaction(
      (tx) =>
        changes.map(({ changeId, transactionId, operation, transaction }): ChangeResultDto => {
          const key = and(
            eq(transactions.deviceId, deviceId),
            eq(transactions.localId, transactionId),
          );
          const stored = tx
            .select({
              lastChangeId: transactions.lastChangeId,
              accountName: transactions.accountName,
              toAccountName: transactions.toAccountName,
            })
            .from(transactions)
            .where(key)
            .get();
          if (stored && stored.lastChangeId > changeId) {
            return { changeId, transactionId, outcome: ChangeOutcome.SUPERSEDED };
          }

          const values =
            operation === ChangeOperation.UPSERT && transaction
              ? {
                  title: transaction.title,
                  amountMinor: transaction.amountMinor,
                  currency: transaction.currency,
                  type: transaction.type,
                  category: transaction.category,
                  occurredAtMillis: transaction.occurredAtMillis,
                  feeMinor: transaction.feeMinor,
                  ...accountNames(transaction, stored),
                  deletedAt: null,
                }
              : { ...TOMBSTONE, deletedAt: now };
          tx.insert(transactions)
            .values({
              deviceId,
              localId: transactionId,
              lastChangeId: changeId,
              ...values,
              createdAt: now,
              updatedAt: now,
            })
            .onConflictDoUpdate({
              target: [transactions.deviceId, transactions.localId],
              set: { lastChangeId: changeId, ...values, updatedAt: now },
            })
            .run();
          this.ledger.mirrorV1(tx, deviceId, transactionId, changeId, transaction ?? null, now);
          return { changeId, transactionId, outcome: ChangeOutcome.APPLIED };
        }),
      { behavior: 'immediate' },
    );

    const superseded = results.filter((r) => r.outcome === ChangeOutcome.SUPERSEDED).length;
    this.logger.log(
      `Device ${deviceId} synced ${results.length} change(s): ` +
        `${results.length - superseded} applied, ${superseded} superseded`,
    );
    return results;
  }

  /** Live (not deleted) transactions for one device, in local id order. */
  list(deviceId: string, after: number, limit: number): TransactionPageDto {
    const rows = this.db
      .select()
      .from(transactions)
      .where(
        and(
          eq(transactions.deviceId, deviceId),
          isNull(transactions.deletedAt),
          gt(transactions.localId, after),
        ),
      )
      .orderBy(asc(transactions.localId))
      .limit(limit + 1)
      .all();
    const page = rows.slice(0, limit);
    return {
      items: page.map(toSyncTransaction),
      nextAfter: rows.length > limit ? (page.at(-1)?.localId ?? null) : null,
    };
  }
}

/** The CHECK constraint guarantees every payload column is set on a live row. */
function toSyncTransaction(row: TransactionRow): SyncTransactionDto {
  return {
    id: row.localId,
    title: row.title!,
    amountMinor: row.amountMinor!,
    currency: row.currency!,
    type: row.type! as TransactionType,
    category: row.category!,
    occurredAtMillis: row.occurredAtMillis!,
    feeMinor: row.feeMinor!,
    accountName: row.accountName ?? undefined,
    toAccountName: row.toAccountName ?? undefined,
  };
}
