# App ↔ server protocol

The contract the notifly Android app implements to sync with a self-hosted notifly server.
Machine-readable schema: [`openapi.json`](../openapi.json) (regenerate with
`npm run build && npm run openapi`). All bodies are JSON; all paths start with `/api`.

| Step      | Endpoint                                                              | Auth         |
| --------- | --------------------------------------------------------------------- | ------------ |
| Discover  | mDNS `_notifly._tcp`, `GET /api/discovery`                            | none         |
| Pair      | `POST /api/v1/devices`                                                | pairing code |
| Sync      | `POST /api/v1/sync/changes`                                           | device token |
| Read back | `GET /api/v1/transactions`                                            | device token |
| Two-way   | `GET` / `POST /api/v3/sync/changes` ([section 8](#8-two-way-sync-v3)) | device token |
| Self      | `GET` / `DELETE /api/v1/devices/me`                                   | device token |
| Health    | `GET /api/health`                                                     | none         |
| Household | `/api/v2/households…` ([section 7](#7-household-ledgers-v2))          | device token |

## 1. Discovery

The server advertises a DNS-SD service on the LAN (Android: `NsdManager`, service type
`_notifly._tcp.`):

| TXT key   | Example                                | Meaning                      |
| --------- | -------------------------------------- | ---------------------------- |
| `id`      | `8ed10052-736a-4eaa-9247-8f92524e3c64` | Stable server id             |
| `version` | `0.1.0`                                | Server release               |
| `api`     | `1`                                    | Comma-separated API versions |
| `path`    | `/api`                                 | Path prefix                  |
| `scheme`  | `https`                                | Always `https`               |

Base URL: `{scheme}://{resolved host}:{port}{path}`. The server only serves HTTPS; plain HTTP is
not offered. Before pairing, confirm the address with `GET /api/discovery` (over TLS, with no
secrets in the request; see [Transport security and pinning](#transport-security-and-pinning)):

```json
{ "serverId": "8ed10052-…", "name": "Notifly", "version": "0.1.0", "apiVersions": ["1", "2", "3"] }
```

Store `serverId` with the pairing. When a saved address stops answering, browse
`_notifly._tcp` again and pick the service whose `id` matches; DHCP may have moved the server.
Offer manual address entry for networks without multicast.

### Transport security and pinning

Without `NOTIFLY_TLS_CERT_FILE` and `NOTIFLY_TLS_KEY_FILE`, the server generates a self-signed
ECDSA P-256 certificate (20-year validity) on first start, stores it at `<data dir>/tls/cert.pem`
and `key.pem` (key mode `0600`), and reuses it. With both variables set it serves the owner's
certificate instead. Either way the client does not rely on a certificate authority or on the
hostname (LAN addresses change); the identity is the certificate's public key.

**Fingerprint.** Uppercase hex SHA-256 of the certificate's DER-encoded SubjectPublicKeyInfo
(64 characters). For display, take the first 96 bits (24 hex characters) in groups of four, for
example `C721 9433 1618 8673 A89E 1E29`. Other clients can compute it from `cert.pem` with
`openssl x509 -in cert.pem -pubkey -noout | openssl pkey -pubin -outform DER | openssl dgst -sha256`
(uppercase the result). The server shows the display form in `notifly pair`, in the dashboard
pairing panel and in the startup log.

**Probe, confirm, pin.**

1. The user enters `https://host:port`. The client calls `GET /api/discovery` over TLS without
   sending any secret and records the certificate the server presents; no trust decision yet.
2. The client shows the server `name` and the display fingerprint. The user confirms it matches
   the one shown by `notifly pair` or the dashboard.
3. The client then sends `POST /api/v1/devices` and, from then on, every request accepting
   **only** a certificate with that SPKI. A different certificate fails the connection.

Check that `server.id` in the pairing response equals the probed `serverId`.

Replacing the server's certificate key breaks the pin. The app reports "certificate does not
match", keeps its queue, and must be paired again. The 96-bit display form is only as strong as
the person comparing it.

## 2. Pairing

The owner runs `notifly pair` on the server and reads the code (`XXXX-XXXX`, Crockford
base32) into the app. Codes are single use, expire after 10 minutes, and issuing a new code
cancels the previous one. Case, spaces and dashes are ignored; `O`, `I` and `L` are read as
`0`, `1`, `1`.

```http
POST /api/v1/devices
Content-Type: application/json

{
  "pairingCode": "7K3M-Q9TD",
  "device": {
    "name": "Pixel 9",
    "manufacturer": "Google",
    "model": "Pixel 9",
    "osVersion": "Android 16",
    "appVersion": "0.12.0"
  }
}
```

`201 Created`:

```json
{
  "token": "nfy_dxvCnMjB1xZUh83ZF-YzuhNixEBWj7rntEorjcSxHdY",
  "device": {
    "id": "6b856807-…",
    "name": "Pixel 9",
    "pairedAt": "2026-10-28T17:26:18.266Z",
    "…": "…"
  },
  "server": { "id": "8ed10052-…", "name": "Notifly", "version": "0.1.0" }
}
```

Keep `token` in encrypted storage; it is shown once. Send it as `Authorization: Bearer <token>`
on every other request. Errors: `400` validation, `403` wrong/used/expired code, `429` more than
5 attempts a minute.

Check that `server.id` equals the probed `serverId` before saving. The request must go over the
connection pinned as described above.

## 3. Sync

The request mirrors the app's `pending_changes` queue (`PendingChangeEntity`) and the
`SyncTransaction` allow-list. Send queued rows in batches of at most 500 (the app uses 100):

```http
POST /api/v1/sync/changes
Authorization: Bearer nfy_…

{
  "changes": [
    {
      "changeId": 42,
      "transactionId": 17,
      "operation": "UPSERT",
      "transaction": {
        "id": 17,
        "title": "Jollibee",
        "amountMinor": 25000,
        "currency": "PHP",
        "type": "EXPENSE",
        "category": "Food",
        "occurredAtMillis": 1761638400000,
        "feeMinor": 0
      }
    },
    { "changeId": 43, "transactionId": 18, "operation": "DELETE" }
  ]
}
```

| Field              | Source in the app                   | Rules                                                                                    |
| ------------------ | ----------------------------------- | ---------------------------------------------------------------------------------------- |
| `changeId`         | `PendingChangeEntity.id`            | integer ≥ 1                                                                              |
| `transactionId`    | `PendingChangeEntity.transactionId` | integer ≥ 1                                                                              |
| `operation`        | `PendingChangeEntity.operation`     | `UPSERT` or `DELETE`                                                                     |
| `transaction`      | `Transaction.toSyncTransaction()`   | UPSERT only; `id` must equal `transactionId`                                             |
| `title`            | `SyncTransaction.title`             | 1–1000 characters after trimming                                                         |
| `amountMinor`      | `SyncTransaction.amountMinor`       | integer ≥ 1, the currency's own minor units (see below)                                  |
| `currency`         | `SyncTransaction.currency`          | a code from `syncCurrencies`, uppercase                                                  |
| `type`             | `SyncTransaction.type`              | `INCOME`, `EXPENSE` or `TRANSFER`                                                        |
| `category`         | `SyncTransaction.category`          | 1–200 characters after trimming                                                          |
| `occurredAtMillis` | `SyncTransaction.occurredAtMillis`  | integer 0–8.64 × 10^15, Unix epoch ms (the JavaScript `Date` range)                      |
| `feeMinor`         | `SyncTransaction.feeMinor`          | integer ≥ 0, only non-zero on `TRANSFER`; may be omitted (kotlinx default), never `null` |
| `accountName`      | account name of `accountId`         | optional; 1–200 characters after trimming, never `null`                                  |
| `toAccountName`    | account name of `toAccountId`       | optional; as `accountName`, and only on `TRANSFER`                                       |

`syncCurrencies` in `GET /api/v1/devices/me` lists the accepted codes: PHP, USD, EUR, GBP, JPY,
KRW, SGD, HKD, AUD, CAD, AED, SAR, QAR, KWD, BHD, CNY, TWD, MYR, THB, NZD and CHF. Amounts and
fees are native minor units at the ISO 4217 scale (no decimals for JPY and KRW, three for KWD and
BHD, two for the rest). The server never converts or rescales them. Clients must:

- never send a code the server did not list: one unsupported row fails the whole batch with `400`.
  Without `syncCurrencies`, assume PHP only;
- set aside a received row whose code they cannot represent, never treat it as pesos;
- after gaining support for a currency, read the v3 feed again from `after=0`, because the cursor
  is already past the rows that were set aside.

Downgrading the server after non-peso rows are stored makes the older build's reports count them as
pesos.

`accountName` is the account the money left or, on `INCOME`, reached. `toAccountName` is the account a
transfer reached. Clients must:

- send them only when `GET /api/v1/devices/me` returns `"syncAccountNames": true`. An older server
  rejects the whole batch with `400`;
- send the name only, never the account id, last four digits or balance, and cut it to 200 characters;
- never send them to household routes, which reject them.

An omitted name keeps the one already stored, so an app version without these fields does not erase
it. That also means such an app cannot report that a transaction moved to another account: the old name
stays until a newer app sends the row. A transaction that is no longer a `TRANSFER` loses its
`toAccountName`, and a deletion erases both. Rows synced before the app supported names have none until
the app sends them again. Replies leave out a name the server does not have.

Integers are capped at 2^53 − 1 because JSON numbers are exact only up to there; larger
values (and `amountMinor + feeMinor` above it) are rejected, never rounded. **Any property not
listed is rejected with `400`**, so notes, notification text, capture ids and account ids cannot
be stored even by a buggy client.

`200 OK`:

```json
{
  "results": [
    { "changeId": 42, "transactionId": 17, "outcome": "APPLIED" },
    { "changeId": 43, "transactionId": 18, "outcome": "SUPERSEDED" }
  ]
}
```

### Semantics

- **Atomic batches.** A `200` means every change in the request was processed; any `400`
  or `5xx` means none was. Acknowledge (delete) each listed `changeId` only after a `200`.
- **Both outcomes are final.** `APPLIED`: stored. `SUPERSEDED`: the server already holds a
  change with a higher `changeId` for that transaction (a newer edit or deletion), so this
  older one was ignored. Acknowledge both.
- **Ordering by `changeId`.** Room's autoincrement ids only grow, and replacing a pending
  change creates a new id. The server applies a change when its `changeId` is ≥ the last one
  stored for that transaction. Retrying after a lost response is therefore safe, and a delayed
  older request cannot overwrite a newer edit or bring back a deleted transaction.
- **Read the row when sending.** As today's queue design implies, serialize the transaction's
  current state at send time. An edit replaces the pending change (new id), so a later sync
  carries the newer state with the higher id.
- **Deletes are tombstones.** `DELETE` erases the stored financial fields and keeps
  `(device, transactionId, changeId)`. A later `UPSERT` with a higher `changeId` (the user
  confirmed the row again) restores it.
- **First pair.** After pairing, the app re-queues every confirmed transaction in a listed currency and uploads
  the queue in batches of at most 100, acknowledging a batch only after its `200`. A queued
  change whose row is gone, or is no longer a confirmed transaction in a listed currency, is sent as `DELETE`.
- **Device scope.** Ids are the app's local Room ids, so each paired device has its own id space
  on the server. Pairing again (for example after clearing app data) starts a new device.

### Errors

| Status | When                                                                                                      | Client action                                    |
| ------ | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| 400    | Validation failed; `message` lists each rule, e.g. `changes.0.transaction.property note should not exist` | Fix the client; do not retry as is               |
| 401    | Missing, unknown or revoked token                                                                         | Ask the user to pair again                       |
| 403    | Client address outside the allowed LAN ranges                                                             | Show "server only accepts local network clients" |
| 429    | More than 300 requests a minute                                                                           | Back off and retry                               |
| 5xx    | Server problem                                                                                            | Retry with backoff; keep the queue               |

## 4. Reading back

`GET /api/v1/transactions?after=0&limit=100` returns the calling device's live transactions in
`id` order: `{ "items": [SyncTransaction…], "nextAfter": 100 }`. Pass `nextAfter` as `after`
until it is `null`. `limit` is 1–500.

## 5. Unpairing

`DELETE /api/v1/devices/me` → `204`. The token stops working immediately; synced data stays on
the server. A device still waiting for approval can unpair too. The owner can also revoke a device
with `notifly devices revoke <id>`.

## 6. Dashboard administration and shared ledger (v2)

Discovery now advertises versions `1` and `2`. Existing pairing and sync payloads remain v1.
The v2 routes add administration, incoming webhooks, shared manual entries, and reports.

`notifly admin-token` enables managed access and issues/rotates the administrator credential.
Existing device approvals are initially pending; stored transaction data is not deleted.
Without an administrator credential configured, legacy v1 behavior is preserved. In managed
mode a paired device can inspect or `DELETE` `/api/v1/devices/me` while waiting, but ledger access requires
approval. Only the primary device (the first approved, unless the administrator moves the role) may use `/api/v1/sync/changes`; secondary
attempts return 403. Every device approved for the ledger may use [two-way sync (v3)](#8-two-way-sync-v3). All revocation paths return 409 for the primary device.

The pairing-code response includes `fingerprint`: the certificate fingerprint in display form
(see [Transport security and pinning](#transport-security-and-pinning)), or `null` when the
server has no certificate yet. The dashboard shows it beside the code.

Administrator requests use `Authorization: Bearer nfa_…`; credentials issued for devices or
webhooks never authorize these routes. Responses use `Cache-Control: no-store`.

| Method and path                        | Behavior                                                                                                                                                                         |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET /api/v2/admin                      | Server identity and device approval, role and recent-contact state                                                                                                               |
| POST /api/v2/admin/pairing-code        | Issue a one-time app pairing code; response includes `fingerprint`                                                                                                               |
| POST /api/v2/admin/devices/:id/approve | Approve; the first ledger approval establishes the protected primary. Optional body `{ "access": "HOUSEHOLD" }` limits the device to [household routes](#7-household-ledgers-v2) |
| POST /api/v2/admin/devices/:id/primary | Make another device primary; it must be approved for the ledger (else 409). The previous primary keeps its access until revoked                                                  |
| DELETE /api/v2/admin/devices/:id       | Revoke secondary/pending device; keep ledger data                                                                                                                                |
| GET /api/v2/admin/webhooks             | List integrations without credentials or credential hashes                                                                                                                       |
| POST /api/v2/admin/webhooks            | `{ "name": "…" }`; return credential and endpoint once                                                                                                                           |
| DELETE /api/v2/admin/webhooks/:id      | Revoke future delivery access                                                                                                                                                    |
| GET /api/v2/admin/ledger               | Latest 200 shared entries plus total count and limit; `all=true` returns every entry. Items add `revision` and `locked`                                                          |
| POST /api/v2/admin/ledger              | Create an idempotent manual entry; also accepts `accountName` and, for transfers, `toAccountName`                                                                                |
| POST /api/v2/admin/ledger/changes      | Edit, delete or restore up to 100 entries                                                                                                                                        |
| GET /api/v2/admin/insights             | `period=7/15/30/month/year`, `timeZone=<IANA name>`                                                                                                                              |
| GET /api/v2/admin/cash-flow            | `from=2026-12-01`, `to=2026-12-31` (both included), `timeZone=<IANA name>`; transfers between accounts and every entry in the range                                              |
| GET /api/v2/admin/ai                   | Provider, model, receiving host and whether chat is configured; never the key                                                                                                    |
| POST /api/v2/admin/ai/chat             | Question, period/time zone and at most 8 prior turns; read-only answer                                                                                                           |
| POST /api/v2/admin/imports/read        | Read one page image into transaction candidates; stores nothing                                                                                                                  |
| POST /api/v2/admin/imports/matches     | Likely duplicates of candidates, in request order                                                                                                                                |
| POST /api/v2/admin/imports             | Add reviewed entries and score their documents, all or nothing                                                                                                                   |
| GET /api/v2/admin/imports/accuracy     | Reading accuracy per document type and model                                                                                                                                     |
| GET /api/v2/ledger                     | Device with ledger access reads the latest 200 shared entries                                                                                                                    |
| POST /api/v2/ledger                    | Device with ledger access creates a manual entry                                                                                                                                 |
| POST /api/v2/webhooks/:id/transactions | Deliver a transaction with that webhook's bearer credential                                                                                                                      |

Manual/webhook bodies contain the existing SyncTransaction fields **except `id`**, plus an
`eventId` of 1–128 ASCII letters, digits, underscores or hyphens. All existing money, type,
fee and unknown-property validations apply, except that
`currency` must be `PHP`. Deduplication is scoped to the sending device,
administrator or webhook. Exact retries return `{ "id": "<UUID>", "duplicate": true }`;
changed payloads reusing that eventId return 409. No primary device yet returns 409.
Webhook credentials use `nfw_…`, are stored hashed, and have write-only access. The LAN socket
filter still runs before routing. These endpoints do not accept arbitrary provider-specific
webhook payloads or provider signatures.

### Editing the ledger

`changes` takes `{ "changes": [{ "id": "<UUID>", "revision": 12, "entry": { … } }] }`. `entry` is the whole
transaction with the v3 fields, and `null` deletes. An account name left out of `entry` is removed. The
currency of an entry cannot change while it exists. An unknown `id` is a 404 and an invalid entry a 400; either stores nothing.

The reply is `{ "results": [{ "id", "outcome", "revision" }] }` in request order, with the entry's version now:

| Outcome    | Meaning                                                                                       |
| ---------- | --------------------------------------------------------------------------------------------- |
| `APPLIED`  | Stored, or already exactly like this, so repeating a request is safe                          |
| `CONFLICT` | The entry is no longer at `revision`, or a phone deleted it. Nothing changed                  |
| `LOCKED`   | A paired phone that has never used v3 uploaded it. A change would block that phone's v1 queue |

Sending an `entry` with the revision of its deletion restores it. Devices receive all of these through v3.

### File imports

`read` takes `{ "image": "data:image/jpeg;base64,…", "today": "2026-12-22" }` (body up to 6 MB) and
optionally the `source`, `period` and `holder` read from an earlier page, and its `kind` when that is a
statement. The reply repeats the first three and adds the `kind`: `RECEIPT`, `BANK_STATEMENT`, `CARD_STATEMENT` or `OTHER`. Each candidate has `date`, `time`,
`title`, `amountMinor`, `feeMinor`, `type` and `category`. Whatever the page does not settle is an
empty string, or `null` for the amount. A cut-off or unreadable answer is a 502, never a partial page.

`matches` takes `{ "candidates": [{ "file": 0, "title": …, "amountMinor": …, "currency": "PHP",
"type": …, "occurredAtMillis": … }] }`. A match has the same amount within 3.5 days (three days, plus
half a day for rows without a time), with or without the `feeMinor` of either side, and an agreeing type; a transfer agrees with any type. Each
ledger entry matches one candidate at most, and rows of several files that show one payment count as one. Entries in other currencies never match. `in` is `LEDGER`, or `UPLOAD` for a row in another `file`.

Saving takes `{ "files": [{ "id": "<UUID v4>", "source": "GCash", "kind": "RECEIPT",
"format": "IMAGE", "rows": […] }] }`. Each row has a `row` number that is stable within its file, an
`outcome` (`READ`, `MISSED` by the model, or `INVENTED`), the corrected fields in `fixed`, and, unless
invented, an `entry` with the manual-entry fields except `eventId`. Repeating a request adds nothing
and scores nothing twice. Leave out skipped rows, since they are not scored. The reply is `{ "added": 1 }`.

Accuracy is `READ` rows with nothing fixed except `category`, divided by all rows, rounded down.
`accuracyPercent` is `null` below 20 rows.

Shared manual/webhook entries use UUIDs, which are also their v3 sync ids. The dashboard, reports
and `GET /api/v2/ledger` show the one shared ledger that v3 syncs. Histories that devices other
than the primary uploaded over v1 stay readable under their own token and are not in that ledger.
Making a device primary adds its v1 history only if the device has not used v3 yet; otherwise rows
it has edited since would appear twice.

Presence is `recentlySeen` when contact occurred within 120 seconds. It is informational,
independent of approval, and does not assert an active connection. All UI reports reflect only
confirmed data received by the server. Category hierarchy, budgets and account balances are
unavailable because their metadata is excluded from the app-facing allow-list.

Cash flow returns `flows` (`[{ "fromAccount", "toAccount", "amountMinor", "feeMinor", "transfers" }]`,
largest first), `otherCurrencies` and `items`. `flows` adds up peso transfers by account name and
direction, so two accounts with the same name count as one. A name is `null` when the server has none,
as for webhook entries. `amountMinor` excludes the fees, which `feeMinor` totals. `items` holds
every transaction of the range in any currency. Invalid or reversed dates return `400`.

AI chat POST body: `{ "message": "…", "period": "30", "timeZone": "UTC", "history": [] }`.
Insights and chat accept an optional integer `year` for a full past-year review; the current
year is year-to-date and future years are rejected.
History entries are `{ "role": "user" | "assistant", "content": "…" }`, capped at 6000 chars;
questions at 4000 chars. Calls are limited to 10 per minute per peer address and time out
after 280 seconds. Provider failures return a generic 502, without echoing provider diagnostics.
Only aggregate report data is attached automatically; no tool calls or ledger writes occur.

The server never adds account names to AI requests, but text typed in chat and page images sent for import can contain them. Insights and AI chat total PHP transactions only. `otherCurrencies` (`[{ "currency", "count" }]`,
empty when there are none) reports the selected period's rows in other currencies that were left out.

Insights and AI summaries include `monthly[].categories` for category-level month-over-month
spending reports. Each monthly bucket retains `month`, `spendingMinor` and `incomeMinor`, and
adds inclusive local-calendar `from`/`to`, `complete`, and category rows with `category`,
`amountMinor`, `previousAmountMinor`, `changeMinor` and `changePercent`. Transfer principal is
excluded; transfer fees use the `Transfer fees` category. Category names match the stored labels.
All money values are safe integer minor units. Percentages are rounded to two decimal places.

Months are chronological and zero-filled within the selected period, including a zero row for
each spending category present elsewhere in that period. The first bucket has a null previous
amount and changes: data outside the selected period is not used as a baseline. Changes are
computed only between adjacent complete calendar months. The current month and clipped months
have `complete=false`, with null changes; their recorded totals remain available. A zero previous
amount also yields a null percentage (an absolute change can still be reported for complete
months). Zero means no recorded spending, not a guarantee of no real spending or complete sync.
Use `period=year` to obtain multiple calendar months. No individual transaction details are
added to AI requests, and missing category/month values must not be inferred from period totals.

## 7. Household ledgers (v2)

A household ledger is a separate place where several people each share confirmed transactions they
choose. It implements the server part of the app's
[ADR 0018](https://github.com/artamus-dev/notifly/blob/master/docs/adr/0018-household-ledgers-share-contributed-transactions.md).
It is not the "shared ledger" of section 6: household rows never appear there, in insights or in AI
chat, and no other row ever appears in a household. The app does not use these routes yet.

**The server owner can read every household row, member or not.** Every member can read every row
too. Clients must say both before anyone creates, joins or shares.

### Access

Household routes need managed access (`notifly admin-token`) and an approved device; otherwise they
return 403. The administrator approves another person's phone with `access: "HOUSEHOLD"`. Such a
device can use only the routes in this section and `/api/v1/devices/me`. Every other device route
returns 403, so approving a family member's phone does not show them the server owner's ledger.
Approval never makes anyone a household member, and membership never approves a device.

**A person** is one or more linked phones that act as one. Creating or joining a household makes the
phone a person. More phones are linked with an invitation that an already linked phone confirms.

Any household or invitation that is unknown, belongs to others, expired, was used, revoked or
rejected, or has been left returns the same `404` body.

| Role   | Reads all rows | Shares and edits own rows | Removes others' rows | Manages members and household |
| ------ | -------------- | ------------------------- | -------------------- | ----------------------------- |
| OWNER  | yes            | yes                       | yes                  | yes                           |
| MEMBER | yes            | yes                       | no                   | no                            |
| VIEWER | yes            | no                        | no                   | no                            |

Limits: 10 members and 5 open invitations per household, 5 households and 10 phones per person.
Reaching one returns 409.

### Routes

All paths start with `/api/v2`. Bodies and responses are in [`openapi.json`](../openapi.json).

| Method and path                                        | Who            | Behavior                                                |
| ------------------------------------------------------ | -------------- | ------------------------------------------------------- |
| POST /households                                       | approved       | Create; `{ name, memberName }`; the caller is the owner |
| GET /households, GET /households/:id                   | member         | Role, members, pending offer, dissolution time          |
| GET /households/:id/changes                            | member         | Change feed; `after`, `limit` 1–500                     |
| POST /households/:id/changes                           | owner, member  | Share, edit, remove; at most 500 changes                |
| POST, GET /households/:id/invitations                  | owner          | Invite `{ role: MEMBER or VIEWER }`; list open ones     |
| POST /households/:id/invitations/:invitationId/confirm | owner          | `{ code }`; admits the person who accepted              |
| DELETE /households/:id/invitations/:invitationId       | owner          | Revoke, or reject the person who accepted               |
| PATCH /households/:id/members/:memberId                | owner          | `{ role, sharedRows? }`                                 |
| DELETE /households/:id/members/:memberId?sharedRows=   | owner or self  | Remove a member, or leave                               |
| POST /households/:id/transfer                          | owner          | `{ memberId }`; offer ownership to a `MEMBER`           |
| POST /households/:id/transfer/accept                   | offered        | Become owner; the old owner becomes a `MEMBER`          |
| DELETE /households/:id/transfer                        | owner, offered | Withdraw or decline the offer                           |
| POST, DELETE /households/:id/dissolution               | owner          | Announce the end, or cancel it                          |
| POST /household-invitations/preview, accept, decline   | token holder   | `{ token }`, and `memberName` to accept a household     |
| GET /household-phones, DELETE /household-phones/:id    | person         | List or unlink the person's phones                      |
| POST, GET /household-phones/invitations                | person         | Create a phone link (cancels the previous one); list it |
| POST /household-phones/invitations/:id/confirm         | person         | `{ code }`; links the phone that accepted               |
| DELETE /household-phones/invitations/:id               | person         | Cancel the link, or reject the phone that accepted      |

### Joining

1. The owner creates an invitation and passes its `token` on outside the app. The token is shown
   once, works for one phone and expires after 24 hours. It goes in request bodies, never in a URL.
2. The invitee's phone calls `preview`, shows the household, owner, role and what members can see,
   then calls `accept` or `decline`.
3. `accept` returns a 6-digit `verificationCode` and reserves the invitation for that phone. It
   grants nothing yet. Accepting again from the same phone returns the same code.
4. The owner's invitation list shows the same code and the name given. The owner compares it with
   the invitee's phone, then confirms with that code, or deletes the invitation to reject.
5. The invitee sees the household in `GET /households` once confirmed. A `404` from `preview` with
   no new household means it was rejected or expired.

Linking a phone works the same way, except that any phone already linked to the person confirms.

### Changes

```json
{
  "changes": [
    {
      "changeId": "3f0c4f0e-…",
      "syncId": "9a1d2b7c-…",
      "baseRevision": 12,
      "operation": "UPSERT",
      "transaction": { "title": "…", "amountMinor": 25000, "currency": "PHP", "…": "…" }
    }
  ]
}
```

`transaction` has the section 3 fields and rules, without `id`. Ids are lowercase UUIDs. `syncId` is
the row's permanent random id and may appear once per batch. `changeId` is new for every edit. Omit
`baseRevision` only for a row never shared in this household; `DELETE` always needs it.

- The household has one revision counter. Each accepted change raises it by one, and the row takes
  that value.
- **`APPLIED`**: `baseRevision` was the row's current revision. `revision` is the new one.
- **`CONFLICT`**: it was not. That row is unchanged and `current` holds the server's version (null
  when the row is unknown). Other changes in the batch still apply. There is no last-write-wins.
- A batch is stored in one transaction. A `400`, `403`, `404` or `409` means nothing in it was.
- Repeating a `changeId` returns its first outcome and changes nothing.
- Only the author edits a row. The author and the owner can remove it. Anything else returns 403.
- Removing erases the financial fields and keeps who removed it and when. An older edit then
  conflicts. Sharing again is an `UPSERT` whose `baseRevision` is the removal's revision; send it
  only when the person asks for it.

### Feed

`GET /households/:id/changes?after=0` returns `{ revision, items, nextAfter, hasMore, members }`,
oldest change first. A removed row has `transaction: null`. Read until `hasMore` is false, store the
page and `nextAfter` in one local transaction, and continue from there. If `revision` is lower than
the stored cursor, the server was replaced or restored: stop and ask the person. `members` includes
former members whose rows remain, with `active: false`. Household entries accept PHP only. The server
returns no totals; clients add amounts per currency in 64-bit integers.

### Leaving, roles and ownership

- Ending a membership blocks reads and writes at once. It cannot erase copies already downloaded.
- `sharedRows` is `KEEP` (default) or `REMOVE`, for leaving, removal and changing to `VIEWER`. Kept
  rows of someone who left get a new revision, so an edit still queued on their phone conflicts.
- Coming back is a new membership. Kept rows stay with the old one until the person shares them
  again at their current revision.
- The owner cannot leave. They transfer ownership or dissolve the household.
- An owner who lost every phone is replaced on the server with
  `notifly households transfer <household id> <member id>` (`notifly households` lists ids). The new
  owner must be a `MEMBER` with an approved phone. Members see `ownerChangedBy: "ADMINISTRATOR"`.
- **Pairing again makes a new person.** Reinstalling the app or replacing an only phone gives a new
  device, which the server cannot tie to the old one. The person needs a new invitation, and an
  `UPSERT` on a `syncId` from their old membership returns 403 for the whole batch, even after that
  row was removed. The owner ends the stale membership with `sharedRows=REMOVE`, then the person
  shares again under new `syncId`s. A second linked phone prevents this: link the new phone from it.
- A household whose owner lost every phone and has no other `MEMBER` with an approved phone cannot
  be recovered. Viewers can still read and leave.
- Dissolving sets `dissolvesAt` 24 hours ahead. Until then members can read and remove rows, nobody
  can join or share, and the owner can cancel. After that every household route answers 404. The
  data is deleted on the next household request or server start.

## 8. Two-way sync (v3)

Every approved device on a managed server reads and writes one shared ledger. The server owner can
read it: this is **not** end-to-end encrypted. The app's
[ADR 0017](https://github.com/artamus-dev/notifly/blob/master/docs/adr/0017-bidirectional-self-hosted-sync-contract.md)
holds the reasoning.

`GET /api/v1/devices/me` returns `syncMode`: `TWO_WAY`, `WAITING` (needs approval for this ledger; a phone approved for households only stays here) or `UPLOAD_ONLY`
(no administrator credential, so no approval step; v3 returns 403). Servers older than v3 omit it.
It also returns `syncCurrencies`, the codes the sync routes accept; a server that omits it accepts
only PHP (see section 3 for the client rules). `syncAccountNames` is `true` when the sync routes accept
account names.
After a device's first v3 request the server refuses its v1 uploads with 409, because v1 carries no
base revision and could overwrite another device's change.

### Reading

`GET /api/v3/sync/changes?after=0&limit=100` (`limit` 1-100):

```json
{
  "rows": [
    {
      "syncId": "3f0c2f5e-8f0b-4b57-9d5a-6a1f1c1f2b3c",
      "revision": 12,
      "deleted": false,
      "transaction": { "title": "Jollibee", "amountMinor": 25000, "currency": "PHP", "…": "…" },
      "ownChangeId": null,
      "ownTransactionId": 17
    }
  ],
  "headRevision": 12,
  "nextAfter": null
}
```

- `revision` is ledger-wide and strictly increasing, so it is the row's version and the cursor.
  Each row appears once, in its current version, ordered by revision. Pass `nextAfter` as `after`
  until it is `null`; then keep the last `revision` for the next sync.
- `transaction` has the v1 fields without `id`, and account names only when the server has them. A deleted row (tombstone) has none.
- `ownChangeId` is set when the calling device made this revision, so a device whose reply was lost
  recognizes its own change instead of reporting a conflict with itself.
- `ownTransactionId` is the calling device's v1 `transactionId` for rows it first uploaded over v1.
  Adopt these sync ids before generating new ones, or old rows upload twice.
- `headRevision` below the stored cursor, or a row below the revision already held, means the
  server was replaced or restored from a backup. Stop, apply nothing and ask the person to re-pair.

### Writing

`POST /api/v3/sync/changes` with 1-100 changes:

```json
{
  "changes": [
    {
      "changeId": 42,
      "syncId": "3f0c2f5e-8f0b-4b57-9d5a-6a1f1c1f2b3c",
      "baseRevision": 12,
      "operation": "UPSERT",
      "transaction": { "title": "Jollibee", "amountMinor": 26000, "…": "…" }
    }
  ]
}
```

`baseRevision` is the row revision the change was made on, or 0 for a new transaction. `syncId` is a
random UUID v4 the device chooses once per transaction. `DELETE` omits `transaction` and needs a
`baseRevision` above 0. Each result has one `outcome`:

| Outcome        | Meaning                                                                                  |
| -------------- | ---------------------------------------------------------------------------------------- |
| `APPLIED`      | Stored as `revision`. Repeating the `changeId` returns the same result.                  |
| `CONFLICT`     | The row is no longer at `baseRevision`. Nothing changed; `current` is the row now.       |
| `UNKNOWN_BASE` | The server has no such row although `baseRevision` is above 0: it was replaced/restored. |

There is no last-write-wins. Changes in a batch succeed or conflict one by one, but any status other
than 200 means none of them was stored. To resolve a conflict, resend with the current revision as
`baseRevision`; naming a tombstone's revision is how a person explicitly restores a deleted row.
Reusing a `changeId` for a different `syncId` returns 409.

Tombstones are kept indefinitely and hold no financial fields. There is no purge.

## Android client notes

- **TLS pinning.** Cleartext stays disabled (`usesCleartextTraffic=false`); the server is
  HTTPS only. Use a client that accepts only the SPKI pinned at pairing and skips hostname
  verification (see Transport security and pinning).
- **Token storage.** The device token, pin and server URL are AES-256-GCM encrypted with an
  Android Keystore key and kept in `noBackupFilesDir`, so they are excluded from backups.
- **Placement.** Per the app's architecture, the HTTP client and `NsdManager` discovery belong
  in `androidMain` behind a domain-level interface; `SyncTransaction` already lives in domain.
- **Serialization.** `SyncTransaction` maps 1:1 to the `transaction` object. With
  kotlinx.serialization, enums serialize by name and `feeMinor = 0` may be omitted.

## Relationship to the app's sync ADRs

The app's ADRs 0001–0005 describe a hosted, end-to-end encrypted sync service where the
operator cannot read financial content. This server takes a different path: the owner runs it
on their own LAN, and it stores the allow-listed fields of confirmed transactions in readable
form so the owner's server can use them. It keeps the ADRs' boundaries that still apply: only
confirmed transactions sync, only `SyncTransaction` fields leave the phone, a queued change is
not delivered until the server acknowledges it, disconnecting a device keeps its data, and
deletion of stored data is a separate action. The wider record scope
(ADR 0004) is not implemented. The two-way contract is recorded in the app's
[ADR 0017](https://github.com/artamus-dev/notifly/blob/master/docs/adr/0017-bidirectional-self-hosted-sync-contract.md).
