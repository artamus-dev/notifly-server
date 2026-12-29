# Work on transactions from the Ledger page

Status: approved 2026-12-30.

## Why

Correcting and finding transactions on a phone is cumbersome. The dashboard's Ledger page can only add
peso entries and search the latest 200, so the server owner still has to use the phone for the rest.

## Goals

- Find: search and combined filters over the whole ledger.
- Fix: edit, duplicate, delete and undo a delete.
- Bulk: set the category or the account of many entries, or delete them.
- Export the filtered list to a spreadsheet.

## Non-goals

- Split purchases, refunds, tags, notes, saved filters, CSV import, and adding entries in other
  currencies.
- Reviewing captured drafts. They never leave the phone.
- Budgets, bills, debts, goals and balances. Each is a later project that needs app and sync work.
- "Accept all" for dashboard changes in the app. It is the next project, in the app's repository.

## Must not happen

- A dashboard change silently overwrites a change made on a phone.
- A dashboard change blocks a phone's sync.
- Account names reach webhooks, household ledgers, AI requests or logs.

## Behavior

### Find

- Search covers title, category and account name. Filters are from and to dates, type, account and
  category. They combine, survive a refresh, and **Clear** resets them.
- A summary shows the number of matching entries and the money in and out, per currency. Transfers are
  left out, but their fees count as money out, as in Insights.
- 200 entries are shown at a time, with **Show more**.

### Add, edit and duplicate

- Title, amount, type, category, date, fee and account names can be edited. The currency cannot. Amounts
  use the decimal places of the entry's own currency.
- An account name is optional, and clearing the field removes it. Only transfers have a second account and
  a fee.
- **Duplicate** opens the add form with the entry's values and the current time. It is offered for peso
  entries only, because the add form accepts only pesos.

### Delete and undo

- Deleting asks for confirmation and says how many entries it covers.
- **Undo** restores the last delete until the page is reloaded, the owner signs out, or something else is
  deleted. The server erases deleted details at once, so only the open tab can restore them.

### Bulk

- **Select all** covers every entry matching the filters, including those not shown yet. Changing a filter
  clears the selection, so nothing out of sight is changed.
- **Set account** skips transfers, which need two accounts, and says how many it skipped.
- Before a bulk change, the page says that each phone will ask to approve every edit and deletion one at a
  time.

### Changes made elsewhere

- Each change names the version of the entry it was made on. If a phone has changed the entry since, the
  server changes nothing and reports a conflict.
- A single edit then shows the current version next to what was typed. In bulk, those entries are skipped
  and listed, and the rest go through.

### Phones on one-way sync

- An entry uploaded by a phone that is still paired and has never used two-way sync is locked, for single
  and bulk changes. The page says to update Notifly on that phone. The server enforces this too.
- Without the lock, the edit would never reach the phone, and the phone's next change to that entry would be
  refused and block its queue.
- Entries from the dashboard, imports and webhooks are never locked.

### Export

- The file holds the filtered list: date, title, type, category, amount, fee, currency, account, to account
  and source. Amounts are decimals such as `250.00`.
- It opens correctly in Excel, and text that a spreadsheet would run as a formula is made harmless.
- The app cannot import it. Two-way sync already carries entries to the phone.

### Layout

The page follows `DESIGN.md`: the existing table, labeled records on mobile, no red for expenses. The
heading "Shared ledger" becomes "Your ledger".

## Approaches

| Decision      | Chosen                                                             | Not chosen                                                                                               |
| ------------- | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| Saving        | The version check two-way sync already uses, behind an admin route | Last change wins: simpler, but loses phone edits                                                         |
|               |                                                                    | Registering the dashboard as a device: needs a fake device and token, which would appear on Devices      |
| Finding       | Send the whole ledger to the page and filter there                 | Filter on the server: scales further, but needs paging, and select all and export need their own queries |
| Phone review  | Dashboard first, then "Accept all" in the app                      | App first: delays the dashboard. Applying without asking: reverses the app's ADR 0017                    |
| Account names | Settable on the dashboard now                                      | Wait for the app: every entry stays "Unknown account"                                                    |
| CSV           | Spreadsheet file                                                   | App format: it needs account types, which the server does not have                                       |

## Rules this changes

- `AGENTS.md` allows account names on v1/v3 sync only. That becomes sync and the administrator's own
  entries. Webhook and household entries still refuse them.
- `docs/PROTOCOL.md`, `openapi.json`, `docs/THREAT_MODEL.md`, `PRODUCT.md` and `README.md` are updated to
  match.
- No database migration is needed. Entries already have a version and account name columns.

## Checks

- Server tests: edit, delete, restore, conflict, one-way lock, clearing an account name, retry of the same
  change, and rejection of account names on webhook and household routes.
- Tests for the totals, the filters and the CSV text, including formulas, quotes and currencies without
  decimals.
- A check in a real browser, on desktop and mobile widths, in both themes, with `[TEST]` data only.

## Left to the builder

Route shape, batch size, wording, and where the page's code lives.
