import { NotFoundException } from '@nestjs/common';
import { and, eq, isNull, lte } from 'drizzle-orm';
import type { Database } from '../database/database.js';
import {
  householdInvitations,
  householdMembers,
  householdPersonDevices,
  households,
  type Household,
  type HouseholdMember,
} from '../database/schema.js';

export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

export interface Membership {
  household: Household;
  me: HouseholdMember;
}

/** One answer for "does not exist", "not yours" and "no longer valid", so ids cannot be probed. */
export const notFound = () => new NotFoundException('No household or invitation matches.');

/** Deletes ended households and expired invitations. Runs on startup and before every use. */
export function purgeExpired(db: Database, now: Date): void {
  db.delete(households).where(lte(households.dissolvesAt, now)).run();
  db.delete(householdInvitations).where(lte(householdInvitations.expiresAt, now)).run();
}

/**
 * Purges first, in its own statements, so a request that ends in 404 does not roll the purge back.
 * The transaction takes the write lock up front because the admin CLI writes from another process.
 */
export function inHouseholds<T>(db: Database, now: Date, work: (tx: Tx) => T): T {
  purgeExpired(db, now);
  return db.transaction(work, { behavior: 'immediate' });
}

export function personOf(tx: Tx, deviceId: string): string | undefined {
  return tx
    .select()
    .from(householdPersonDevices)
    .where(eq(householdPersonDevices.deviceId, deviceId))
    .get()?.personId;
}

export function requireMember(tx: Tx, deviceId: string, householdId: string): Membership {
  const found = tx
    .select({ household: households, me: householdMembers })
    .from(householdPersonDevices)
    .innerJoin(
      householdMembers,
      and(
        eq(householdMembers.personId, householdPersonDevices.personId),
        isNull(householdMembers.endedAt),
      ),
    )
    .innerJoin(households, eq(households.id, householdMembers.householdId))
    .where(and(eq(householdPersonDevices.deviceId, deviceId), eq(households.id, householdId)))
    .get();
  if (!found) throw notFound();
  return found;
}
