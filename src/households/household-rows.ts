import { and, asc, eq, exists, isNull, or, sql } from 'drizzle-orm';
import {
  householdMembers,
  households,
  householdTransactions,
  type HouseholdTransactionRow,
} from '../database/schema.js';
import type { TransactionType } from '../transactions/transaction-type.js';
import type { Tx } from './household-access.js';
import { HouseholdRole, SharedRows, type HouseholdMemberDto } from './household.dto.js';
import type { HouseholdRowDto } from './household.dto.js';

export const ERASED = {
  title: null,
  amountMinor: null,
  currency: null,
  type: null,
  category: null,
  occurredAtMillis: null,
  feeMinor: null,
} as const;

/** The CHECK constraint guarantees every payload column is set on a live row. */
export function toRowDto(row: HouseholdTransactionRow): HouseholdRowDto {
  return {
    syncId: row.syncId,
    authorMemberId: row.authorMemberId,
    revision: row.revision,
    transaction: row.removedAt
      ? null
      : {
          title: row.title!,
          amountMinor: row.amountMinor!,
          currency: row.currency!,
          type: row.type! as TransactionType,
          category: row.category!,
          occurredAtMillis: row.occurredAtMillis!,
          feeMinor: row.feeMinor!,
        },
    removedAt: row.removedAt,
    removedByMemberId: row.removedByMemberId,
  };
}

/** Active members, plus former ones that rows still refer to. */
export function membersOf(tx: Tx, householdId: string): HouseholdMemberDto[] {
  const rowsReferring = (
    column:
      typeof householdTransactions.authorMemberId | typeof householdTransactions.removedByMemberId,
  ) =>
    tx
      .select({ syncId: householdTransactions.syncId })
      .from(householdTransactions)
      .where(eq(column, householdMembers.id));
  return tx
    .select()
    .from(householdMembers)
    .where(
      and(
        eq(householdMembers.householdId, householdId),
        or(
          isNull(householdMembers.endedAt),
          exists(rowsReferring(householdTransactions.authorMemberId)),
          exists(rowsReferring(householdTransactions.removedByMemberId)),
        ),
      ),
    )
    .orderBy(asc(householdMembers.joinedAt), asc(householdMembers.id))
    .all()
    .map((member) => ({
      id: member.id,
      name: member.name,
      role: member.role as HouseholdRole,
      active: member.endedAt === null,
      joinedAt: member.joinedAt,
    }));
}

/**
 * Settles a person's rows when they stop contributing. Kept rows also get a new revision, so an
 * edit still queued on that person's phone conflicts instead of silently taking the row back.
 */
export function settleRows(
  tx: Tx,
  householdId: string,
  authorMemberId: string,
  choice: SharedRows,
  removedByMemberId: string,
  now: Date,
): void {
  const rows = tx
    .select({ syncId: householdTransactions.syncId })
    .from(householdTransactions)
    .where(
      and(
        eq(householdTransactions.householdId, householdId),
        eq(householdTransactions.authorMemberId, authorMemberId),
        isNull(householdTransactions.removedAt),
      ),
    )
    .orderBy(asc(householdTransactions.revision))
    .all();
  for (const { syncId } of rows) {
    tx.update(householdTransactions)
      .set({
        revision: nextRevision(tx, householdId),
        ...(choice === SharedRows.REMOVE ? { ...ERASED, removedAt: now, removedByMemberId } : {}),
      })
      .where(
        and(
          eq(householdTransactions.householdId, householdId),
          eq(householdTransactions.syncId, syncId),
        ),
      )
      .run();
  }
}

export function nextRevision(tx: Tx, householdId: string): number {
  return tx
    .update(households)
    .set({ revision: sql`${households.revision} + 1` })
    .where(eq(households.id, householdId))
    .returning({ revision: households.revision })
    .get().revision;
}
