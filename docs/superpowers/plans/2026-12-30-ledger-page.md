# Ledger Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Find, edit, duplicate, delete, bulk-change and export transactions from the dashboard's Ledger page.

**Architecture:** One admin route applies edits through `LedgerService`, using the row revisions two-way sync already has. The page loads the whole ledger and filters, totals and exports it in the browser.

**Tech Stack:** NestJS 12, Drizzle on SQLite, plain browser JavaScript, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-30-ledger-page-design.md`

## Global Constraints

- Node 26.11 or later. No new dependency and no migration.
- Money is an integer count of minor units; unknown properties are rejected.
- Account names are accepted from sync and the administrator only, never from webhook, device-entry or household routes, and never logged.
- Database transactions stay synchronous.
- Test data is synthetic and prefixed `[TEST]`.
- The owner has not asked for commits, so tasks end with passing checks instead.

## Review Focus

- Editing only a title must not drop the seconds of the entry's time, which the form cannot show.
- A repeated request after a lost reply must report success, not a conflict, and keep Undo possible.
- A request that omits `entry` must be refused, never treated as a delete.
- Clearing an account name must also clear it in the copy kept from one-way sync.
- Currencies with zero or three decimals must keep their exact amount in the form and the file.

---

### Task 1: Owner edits on the server

**Files:**

- Modify: `src/ledger/ledger.service.ts`, `src/management/management.service.ts`, `src/management/management.controller.ts`, `src/management/management.dto.ts`
- Test: `src/ledger/ledger.service.spec.ts`, `test/management.e2e-spec.ts`

**Interfaces:**

- Produces: `LedgerService.edit(changes: { id: string; revision: number; entry: LedgerTransactionDto | null }[], now?: Date): { id: string; outcome: 'APPLIED' | 'CONFLICT' | 'LOCKED'; revision: number }[]`
- Produces: `POST /api/v2/admin/ledger/changes` with `{ changes }` (1-100), answering `{ results }`
- Produces: `GET /api/v2/admin/ledger?all=true`, whose items add `revision` and `locked`. Without `all` it still returns the latest 200.
- Produces: `POST /api/v2/admin/ledger` accepts `accountName` and `toAccountName`.

- [x] Write failing tests: edit reaches the phones' feed; stale revision gives `CONFLICT` and changes nothing; an identical repeat gives `APPLIED` with the same revision; delete erases every copy; restoring from the delete's revision brings the entry back; omitted account names are cleared, including in the v1 copy; a paired one-way phone's row gives `LOCKED` until it syncs both ways or is revoked; another currency gives 400; a missing `entry` gives 400; webhook and device-entry routes still refuse account names.
- [x] Run them and see them fail.
- [x] Implement, then run unit and e2e tests.

### Task 2: Page logic

**Files:**

- Create: `public/ledger.js`
- Modify: `public/imports.js` (`parseAmount(text, digits = 2)`, `formatAmount(minor, digits = 2)`)
- Test: `src/management/ledger-page.spec.ts`

**Interfaces:**

- Produces: `matchesFilters(item, filters)`, `ledgerTotals(items)`, `ledgerCsv(items)`, `toLedgerEntry(item, patch)`, `readEntry(fields, original)`

- [x] Write failing tests for combined filters, totals per currency with transfer fees as money out, sums above the safe integer, CSV quoting, formulas and 0/2/3 decimals, and an unchanged time keeping its seconds.
- [x] Run them and see them fail, implement, run them again.

### Task 3: Page

**Files:**

- Modify: `public/ledger.js`, `public/app.js` (move `manualForm` and `ledgerPage` out), `public/index.html`, `public/styles.css`

- [x] Build the filters, summary, table, in-row editor, conflict view, bulk bar, Undo and export from the existing helpers (`el`, `table`, `action`, `draft`, `heading`, `money`).
- [x] Check in a real browser against a throwaway server with `[TEST]` data: every flow, desktop and mobile widths, both themes, no console errors.

### Task 4: Documents

**Files:**

- Modify: `AGENTS.md`, `README.md`, `PRODUCT.md`, `DESIGN.md`, `docs/PROTOCOL.md`, `docs/THREAT_MODEL.md`, `openapi.json`

- [x] Update the account-name rule and the route descriptions, regenerate `openapi.json`, then run format, lint, typecheck, unit, e2e and build.
