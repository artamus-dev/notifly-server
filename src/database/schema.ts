import { sql } from 'drizzle-orm';
import { check, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';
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
