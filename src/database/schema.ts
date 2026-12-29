import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  unique,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import { TransactionType } from '../transactions/transaction-type.js';

const timestamp = (name: string) => integer(name, { mode: 'timestamp_ms' });

/** Small key/value store for server-wide state such as the persistent server id. */
export const serverMeta = sqliteTable('server_meta', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

/** A paired phone. Only a SHA-256 hash of its bearer token is stored. */
export const devices = sqliteTable('devices', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  manufacturer: text('manufacturer'),
  model: text('model'),
  osVersion: text('os_version'),
  appVersion: text('app_version').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  createdAt: timestamp('created_at').notNull(),
  lastSeenAt: timestamp('last_seen_at'),
  revokedAt: timestamp('revoked_at'),
  /** First v3 sync. From then on v1 uploads, which carry no base revision, are refused. */
  twoWaySince: timestamp('two_way_since'),
});

/** Single-use pairing codes, stored hashed and expired by time. */
export const pairingCodes = sqliteTable('pairing_codes', {
  codeHash: text('code_hash').primaryKey(),
  createdAt: timestamp('created_at').notNull(),
  expiresAt: timestamp('expires_at').notNull(),
});

/**
 * Confirmed transactions synced from a device, keyed by the device's local Room id.
 * A deleted row keeps only its identity and change id (a tombstone), so a delayed older
 * change cannot bring it back, and its financial fields are erased.
 */
export const transactions = sqliteTable(
  'transactions',
  {
    deviceId: text('device_id')
      .notNull()
      .references(() => devices.id, { onDelete: 'cascade' }),
    localId: integer('local_id').notNull(),
    lastChangeId: integer('last_change_id').notNull(),
    title: text('title'),
    amountMinor: integer('amount_minor'),
    currency: text('currency'),
    type: text('type', { enum: Object.values(TransactionType) as [string, ...string[]] }),
    category: text('category'),
    occurredAtMillis: integer('occurred_at_millis'),
    feeMinor: integer('fee_minor'),
    /** Null when the sender gave no name. Erased on a tombstone like the other fields. */
    accountName: text('account_name'),
    toAccountName: text('to_account_name'),
    deletedAt: timestamp('deleted_at'),
    createdAt: timestamp('created_at').notNull(),
    updatedAt: timestamp('updated_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.deviceId, table.localId] }),
    check(
      'transactions_live_or_tombstone',
      sql`(${table.deletedAt} IS NULL AND ${table.title} IS NOT NULL AND ${table.amountMinor} IS NOT NULL
        AND ${table.currency} IS NOT NULL AND ${table.type} IS NOT NULL AND ${table.category} IS NOT NULL
        AND ${table.occurredAtMillis} IS NOT NULL AND ${table.feeMinor} IS NOT NULL)
      OR (${table.deletedAt} IS NOT NULL AND ${table.title} IS NULL AND ${table.amountMinor} IS NULL
        AND ${table.currency} IS NULL AND ${table.type} IS NULL AND ${table.category} IS NULL
        AND ${table.occurredAtMillis} IS NULL AND ${table.feeMinor} IS NULL)`,
    ),
    check('transactions_amount_positive', sql`${table.amountMinor} > 0`),
    check('transactions_fee_non_negative', sql`${table.feeMinor} >= 0`),
    check('transactions_type_valid', sql`${table.type} IN ('INCOME', 'EXPENSE', 'TRANSFER')`),
    check(
      'transactions_fee_only_on_transfers',
      sql`${table.type} = 'TRANSFER' OR ${table.feeMinor} = 0`,
    ),
  ],
);

export type Device = typeof devices.$inferSelect;
export type TransactionRow = typeof transactions.$inferSelect;

/** `HOUSEHOLD` devices reach household routes only, never the server owner's ledger or sync. */
export type DeviceAccess = 'LEDGER' | 'HOUSEHOLD';

export const deviceApprovals = sqliteTable('device_approvals', {
  deviceId: text('device_id')
    .primaryKey()
    .references(() => devices.id),
  approvedAt: timestamp('approved_at'),
  access: text('access', { enum: ['LEDGER', 'HOUSEHOLD'] })
    .notNull()
    .default('LEDGER'),
});

export const webhooks = sqliteTable('webhooks', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  createdAt: timestamp('created_at').notNull(),
  revokedAt: timestamp('revoked_at'),
  lastSeenAt: timestamp('last_seen_at'),
});

/** Independent UUIDs keep manual/webhook entries out of the app's Room id space. */
export const ledgerEntries = sqliteTable(
  'ledger_entries',
  {
    id: text('id').primaryKey(),
    primaryDeviceId: text('primary_device_id')
      .notNull()
      .references(() => devices.id),
    sourceId: text('source_id').notNull(),
    eventId: text('event_id').notNull(),
    title: text('title').notNull(),
    amountMinor: integer('amount_minor').notNull(),
    currency: text('currency').notNull(),
    type: text('type').notNull(),
    category: text('category').notNull(),
    occurredAtMillis: integer('occurred_at_millis').notNull(),
    feeMinor: integer('fee_minor').notNull(),
    createdAt: timestamp('created_at').notNull(),
    /** Set when the ledger row was deleted; the financial fields above are then placeholders. */
    deletedAt: timestamp('deleted_at'),
  },
  (table) => [
    unique('entries_source_event').on(table.sourceId, table.eventId),
    check(
      'entries_money_valid',
      sql`${table.amountMinor} >= 1 AND ${table.amountMinor} <= 9007199254740991 AND ${table.feeMinor} >= 0 AND ${table.feeMinor} <= 9007199254740991 - ${table.amountMinor}`,
    ),
    check(
      'entries_type_valid',
      sql`${table.type} IN ('INCOME', 'EXPENSE', 'TRANSFER') AND (${table.type} = 'TRANSFER' OR ${table.feeMinor} = 0)`,
    ),
    check('entries_currency_valid', sql`${table.currency} = 'PHP'`),
  ],
);

/** A person taking part in households, acting through the phones linked to them. */
export const householdPeople = sqliteTable('household_people', {
  id: text('id').primaryKey(),
  createdAt: timestamp('created_at').notNull(),
});

export const householdPersonDevices = sqliteTable('household_person_devices', {
  deviceId: text('device_id')
    .primaryKey()
    .references(() => devices.id),
  personId: text('person_id')
    .notNull()
    .references(() => householdPeople.id),
  linkedAt: timestamp('linked_at').notNull(),
});

export const households = sqliteTable('households', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  createdAt: timestamp('created_at').notNull(),
  /** Increases by one for every accepted row change; the newest row holds this value. */
  revision: integer('revision').notNull().default(0),
  /** Membership offered ownership. Cleared whenever that membership stops being a full member. */
  transferToMemberId: text('transfer_to_member_id'),
  ownerChangedAt: timestamp('owner_changed_at'),
  ownerChangedBy: text('owner_changed_by', { enum: ['OWNER', 'ADMINISTRATOR'] }),
  /** Announced end; the household is purged on the first access at or after this time. */
  dissolvesAt: timestamp('dissolves_at'),
});

/** One stay in a household. Rejoining creates a new row, so old shared rows stay with the old one. */
export const householdMembers = sqliteTable(
  'household_members',
  {
    id: text('id').primaryKey(),
    householdId: text('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    personId: text('person_id')
      .notNull()
      .references(() => householdPeople.id),
    name: text('name').notNull(),
    role: text('role', { enum: ['OWNER', 'MEMBER', 'VIEWER'] }).notNull(),
    joinedAt: timestamp('joined_at').notNull(),
    endedAt: timestamp('ended_at'),
  },
  (table) => [
    uniqueIndex('household_members_one_owner')
      .on(table.householdId)
      .where(sql`${table.role} = 'OWNER' AND ${table.endedAt} IS NULL`),
    uniqueIndex('household_members_one_active_stay')
      .on(table.householdId, table.personId)
      .where(sql`${table.endedAt} IS NULL`),
    index('household_members_person').on(table.personId),
    check('household_members_role_valid', sql`${table.role} IN ('OWNER', 'MEMBER', 'VIEWER')`),
  ],
);

/**
 * An open invitation: to a household (with a role), or to link another phone to a person.
 * Declining, rejecting, revoking, expiring and confirming all delete the row.
 */
export const householdInvitations = sqliteTable(
  'household_invitations',
  {
    id: text('id').primaryKey(),
    tokenHash: text('token_hash').notNull().unique(),
    householdId: text('household_id').references(() => households.id, { onDelete: 'cascade' }),
    role: text('role', { enum: ['MEMBER', 'VIEWER'] }),
    personId: text('person_id').references(() => householdPeople.id),
    createdAt: timestamp('created_at').notNull(),
    expiresAt: timestamp('expires_at').notNull(),
    claimedByDeviceId: text('claimed_by_device_id').references(() => devices.id),
    claimedName: text('claimed_name'),
    /** Compared by two people on two screens. It grants nothing by itself, so it is not hashed. */
    verificationCode: text('verification_code'),
  },
  (table) => [
    check(
      'household_invitations_one_target',
      sql`(${table.householdId} IS NOT NULL AND ${table.role} IN ('MEMBER', 'VIEWER') AND ${table.personId} IS NULL)
      OR (${table.householdId} IS NULL AND ${table.role} IS NULL AND ${table.personId} IS NOT NULL)`,
    ),
    check(
      'household_invitations_claim_complete',
      sql`(${table.claimedByDeviceId} IS NULL) = (${table.verificationCode} IS NULL)`,
    ),
  ],
);

/** Rows members chose to share. A tombstone keeps who and when, never the financial fields. */
export const householdTransactions = sqliteTable(
  'household_transactions',
  {
    householdId: text('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    syncId: text('sync_id').notNull(),
    authorMemberId: text('author_member_id')
      .notNull()
      .references(() => householdMembers.id, { onDelete: 'cascade' }),
    revision: integer('revision').notNull(),
    title: text('title'),
    amountMinor: integer('amount_minor'),
    currency: text('currency'),
    type: text('type', { enum: Object.values(TransactionType) as [string, ...string[]] }),
    category: text('category'),
    occurredAtMillis: integer('occurred_at_millis'),
    feeMinor: integer('fee_minor'),
    removedAt: timestamp('removed_at'),
    removedByMemberId: text('removed_by_member_id').references(() => householdMembers.id, {
      onDelete: 'cascade',
    }),
  },
  (table) => [
    primaryKey({ columns: [table.householdId, table.syncId] }),
    unique('household_transactions_revision').on(table.householdId, table.revision),
    index('household_transactions_author').on(table.authorMemberId),
    index('household_transactions_remover').on(table.removedByMemberId),
    check(
      'household_transactions_live_or_tombstone',
      sql`(${table.removedAt} IS NULL AND ${table.removedByMemberId} IS NULL AND ${table.title} IS NOT NULL
        AND ${table.amountMinor} IS NOT NULL AND ${table.currency} IS NOT NULL AND ${table.type} IS NOT NULL
        AND ${table.category} IS NOT NULL AND ${table.occurredAtMillis} IS NOT NULL AND ${table.feeMinor} IS NOT NULL)
      OR (${table.removedAt} IS NOT NULL AND ${table.removedByMemberId} IS NOT NULL AND ${table.title} IS NULL
        AND ${table.amountMinor} IS NULL AND ${table.currency} IS NULL AND ${table.type} IS NULL
        AND ${table.category} IS NULL AND ${table.occurredAtMillis} IS NULL AND ${table.feeMinor} IS NULL)`,
    ),
    check(
      'household_transactions_money_valid',
      sql`${table.amountMinor} >= 1 AND ${table.amountMinor} <= 9007199254740991 AND ${table.feeMinor} >= 0 AND ${table.feeMinor} <= 9007199254740991 - ${table.amountMinor}`,
    ),
    check(
      'household_transactions_type_valid',
      sql`${table.type} IN ('INCOME', 'EXPENSE', 'TRANSFER') AND (${table.type} = 'TRANSFER' OR ${table.feeMinor} = 0)`,
    ),
    check('household_transactions_currency_valid', sql`${table.currency} = 'PHP'`),
  ],
);

/** Replay receipts: the outcome of each change id, without any transaction content. */
export const householdChanges = sqliteTable(
  'household_changes',
  {
    memberId: text('member_id')
      .notNull()
      .references(() => householdMembers.id, { onDelete: 'cascade' }),
    changeId: text('change_id').notNull(),
    syncId: text('sync_id').notNull(),
    outcome: text('outcome', { enum: ['APPLIED', 'CONFLICT'] }).notNull(),
    revision: integer('revision'),
  },
  (table) => [primaryKey({ columns: [table.memberId, table.changeId] })],
);

export type Household = typeof households.$inferSelect;
export type HouseholdMember = typeof householdMembers.$inferSelect;
export type HouseholdInvitation = typeof householdInvitations.$inferSelect;
export type HouseholdTransactionRow = typeof householdTransactions.$inferSelect;

/**
 * The shared ledger every approved device syncs with (v3), one row per transaction keyed by a
 * permanent random sync id. `revision` is ledger-wide and strictly increasing, so it is both the
 * row version an upload must name and the download cursor. Tombstones are never purged: the
 * highest revision must not go down, and a returning device must still learn of the deletion.
 */
export const syncRows = sqliteTable(
  'sync_rows',
  {
    syncId: text('sync_id').primaryKey(),
    revision: integer('revision').notNull().unique(),
    /** `device:<id>`, `webhook:<id>` or `admin`. */
    sourceId: text('source_id').notNull(),
    /** The v1 identity of a row first uploaded over v1; only that device is told about it. */
    originDeviceId: text('origin_device_id').references(() => devices.id),
    originLocalId: integer('origin_local_id'),
    /** Who made the current revision, so a device recognizes its own change after a lost reply. */
    lastDeviceId: text('last_device_id').references(() => devices.id),
    lastChangeId: integer('last_change_id'),
    title: text('title'),
    amountMinor: integer('amount_minor'),
    currency: text('currency'),
    type: text('type', { enum: Object.values(TransactionType) as [string, ...string[]] }),
    category: text('category'),
    occurredAtMillis: integer('occurred_at_millis'),
    feeMinor: integer('fee_minor'),
    /** Null when the sender gave no name. Erased on a tombstone like the other fields. */
    accountName: text('account_name'),
    toAccountName: text('to_account_name'),
    deletedAt: timestamp('deleted_at'),
    createdAt: timestamp('created_at').notNull(),
    updatedAt: timestamp('updated_at').notNull(),
  },
  (table) => [
    unique('sync_rows_origin').on(table.originDeviceId, table.originLocalId),
    check(
      'sync_rows_live_or_tombstone',
      sql`(${table.deletedAt} IS NULL AND ${table.title} IS NOT NULL AND ${table.amountMinor} IS NOT NULL
        AND ${table.currency} IS NOT NULL AND ${table.type} IS NOT NULL AND ${table.category} IS NOT NULL
        AND ${table.occurredAtMillis} IS NOT NULL AND ${table.feeMinor} IS NOT NULL)
      OR (${table.deletedAt} IS NOT NULL AND ${table.title} IS NULL AND ${table.amountMinor} IS NULL
        AND ${table.currency} IS NULL AND ${table.type} IS NULL AND ${table.category} IS NULL
        AND ${table.occurredAtMillis} IS NULL AND ${table.feeMinor} IS NULL)`,
    ),
    check(
      'sync_rows_money_valid',
      sql`${table.amountMinor} >= 1 AND ${table.feeMinor} >= 0 AND ${table.feeMinor} <= 9007199254740991 - ${table.amountMinor}`,
    ),
    check(
      'sync_rows_type_valid',
      sql`${table.type} IN ('INCOME', 'EXPENSE', 'TRANSFER') AND (${table.type} = 'TRANSFER' OR ${table.feeMinor} = 0)`,
    ),
  ],
);

/** Applied v3 changes, so a retried change id returns its first outcome and changes nothing. */
export const syncChanges = sqliteTable(
  'sync_changes',
  {
    deviceId: text('device_id')
      .notNull()
      .references(() => devices.id),
    changeId: integer('change_id').notNull(),
    syncId: text('sync_id')
      .notNull()
      .references(() => syncRows.syncId),
    revision: integer('revision').notNull(),
  },
  (table) => [primaryKey({ columns: [table.deviceId, table.changeId] })],
);

export type SyncRow = typeof syncRows.$inferSelect;

/**
 * How well one uploaded document was read, from the corrections made in review. Counts only: the
 * document, its file name and its transactions are never stored here.
 */
export const importScores = sqliteTable('import_scores', {
  /** Chosen by the dashboard per uploaded file, so a repeated save is scored once. */
  id: text('id').primaryKey(),
  source: text('source').notNull(),
  kind: text('kind', { enum: ['RECEIPT', 'BANK_STATEMENT', 'CARD_STATEMENT', 'OTHER'] }).notNull(),
  format: text('format', { enum: ['PDF', 'IMAGE'] }).notNull(),
  model: text('model').notNull(),
  /** Rows added without correcting anything the model reads. Category is a guess and not counted. */
  correct: integer('correct').notNull(),
  corrected: integer('corrected').notNull(),
  missed: integer('missed').notNull(),
  invented: integer('invented').notNull(),
  fixedDate: integer('fixed_date').notNull(),
  fixedTitle: integer('fixed_title').notNull(),
  fixedAmount: integer('fixed_amount').notNull(),
  fixedFee: integer('fixed_fee').notNull(),
  fixedType: integer('fixed_type').notNull(),
  fixedCategory: integer('fixed_category').notNull(),
  createdAt: timestamp('created_at').notNull(),
});
