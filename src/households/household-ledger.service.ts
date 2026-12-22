import { ConflictException, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { and, asc, eq, gt } from 'drizzle-orm';
import { InjectDatabase, type Database } from '../database/database.js';
import {
  householdChanges,
  householdMembers,
  householdTransactions,
  type HouseholdTransactionRow,
} from '../database/schema.js';
import { ChangeOperation } from '../transactions/dto/sync-changes.dto.js';
import { inHouseholds, requireMember, type Membership, type Tx } from './household-access.js';
import { ERASED, membersOf, nextRevision, toRowDto } from './household-rows.js';
import type {
  HouseholdChangeDto,
  HouseholdChangeResultDto,
  HouseholdFeedDto,
} from './household.dto.js';

@Injectable()
export class HouseholdLedgerService {
  private readonly logger = new Logger(HouseholdLedgerService.name);

  constructor(@InjectDatabase() private readonly db: Database) {}

  /**
   * Applies a batch in one transaction. A change whose base revision is out of date is reported as
   * a conflict and leaves its row alone; a change the caller may not make rejects the whole batch.
   */
  applyChanges(
    deviceId: string,
    householdId: string,
    changes: readonly HouseholdChangeDto[],
    now = new Date(),
  ): HouseholdChangeResultDto[] {
    const results = inHouseholds(this.db, now, (tx) => {
      const membership = requireMember(tx, deviceId, householdId);
      if (membership.me.role === 'VIEWER')
        throw new ForbiddenException('Viewers cannot share, edit or remove transactions.');
      return changes.map((change) => this.apply(tx, membership, change, now));
    });
    const conflicts = results.filter((r) => r.outcome === 'CONFLICT').length;
    this.logger.log(
      `Household ${householdId}: ${results.length} change(s), ${conflicts} conflict(s)`,
    );
    return results;
  }

  /** Rows changed after a revision, oldest change first, removals included. */
  feed(
    deviceId: string,
    householdId: string,
    after: number,
    limit: number,
    now = new Date(),
  ): HouseholdFeedDto {
    return inHouseholds(this.db, now, (tx) => {
      const { household } = requireMember(tx, deviceId, householdId);
      const rows = tx
        .select()
        .from(householdTransactions)
        .where(
          and(
            eq(householdTransactions.householdId, householdId),
            gt(householdTransactions.revision, after),
          ),
        )
        .orderBy(asc(householdTransactions.revision))
        .limit(limit + 1)
        .all();
      const page = rows.slice(0, limit);
      const hasMore = rows.length > limit;
      return {
        revision: household.revision,
        items: page.map(toRowDto),
        nextAfter: hasMore ? page.at(-1)!.revision : household.revision,
        hasMore,
        members: membersOf(tx, householdId),
      };
    });
  }

  private apply(
    tx: Tx,
    { household, me }: Membership,
    { changeId, syncId, baseRevision, operation, transaction }: HouseholdChangeDto,
    now: Date,
  ): HouseholdChangeResultDto {
    const key = and(
      eq(householdTransactions.householdId, household.id),
      eq(householdTransactions.syncId, syncId),
    );
    const row = tx.select().from(householdTransactions).where(key).get();
    const receipt = tx
      .select()
      .from(householdChanges)
      .where(and(eq(householdChanges.memberId, me.id), eq(householdChanges.changeId, changeId)))
      .get();
    if (receipt) {
      if (receipt.syncId !== syncId)
        throw new ConflictException('This changeId was already used for another transaction.');
      const { outcome, revision } = receipt;
      const current = outcome === 'CONFLICT' && row ? toRowDto(row) : null;
      return { changeId, syncId, outcome, revision, current };
    }

    if (row) this.requireMayChange(tx, me, row, operation);
    const record = (outcome: 'APPLIED' | 'CONFLICT', revision: number | null) => {
      tx.insert(householdChanges)
        .values({ memberId: me.id, changeId, syncId, outcome, revision })
        .run();
      const current = outcome === 'CONFLICT' && row ? toRowDto(row) : null;
      return { changeId, syncId, outcome, revision, current };
    };
    if (row?.revision !== baseRevision) return record('CONFLICT', null);

    if (operation === ChangeOperation.DELETE) {
      if (row!.removedAt) return record('APPLIED', row!.revision);
      const revision = nextRevision(tx, household.id);
      tx.update(householdTransactions)
        .set({ ...ERASED, revision, removedAt: now, removedByMemberId: me.id })
        .where(key)
        .run();
      return record('APPLIED', revision);
    }

    if (household.dissolvesAt)
      throw new ConflictException('This household is being dissolved; nothing new can be shared.');
    const values = {
      authorMemberId: me.id,
      revision: nextRevision(tx, household.id),
      title: transaction!.title,
      amountMinor: transaction!.amountMinor,
      currency: transaction!.currency,
      type: transaction!.type,
      category: transaction!.category,
      occurredAtMillis: transaction!.occurredAtMillis,
      feeMinor: transaction!.feeMinor,
      removedAt: null,
      removedByMemberId: null,
    };
    tx.insert(householdTransactions)
      .values({ householdId: household.id, syncId, ...values })
      .onConflictDoUpdate({
        target: [householdTransactions.householdId, householdTransactions.syncId],
        set: values,
      })
      .run();
    return record('APPLIED', values.revision);
  }

  /**
   * Only the author edits a row, and only the author or the owner removes it. A person who came
   * back may share a row from their earlier stay again, which moves it to their new membership.
   */
  private requireMayChange(
    tx: Tx,
    me: Membership['me'],
    row: HouseholdTransactionRow,
    operation: ChangeOperation,
  ): void {
    if (row.authorMemberId === me.id) return;
    if (operation === ChangeOperation.DELETE && me.role === 'OWNER') return;
    if (operation === ChangeOperation.UPSERT) {
      const author = tx
        .select()
        .from(householdMembers)
        .where(eq(householdMembers.id, row.authorMemberId))
        .get();
      if (author?.personId === me.personId) return;
    }
    throw new ForbiddenException('Only the person who shared a transaction can change it.');
  }
}
