# App ↔ server protocol

The contract the notifly Android app implements to sync with a self-hosted notifly server.
Machine-readable schema: [`openapi.json`](../openapi.json) (regenerate with
`npm run build && npm run openapi`). All bodies are JSON; all paths start with `/api`.

| Step      | Endpoint                                   | Auth         |
| --------- | ------------------------------------------ | ------------ |
| Discover  | mDNS `_notifly._tcp`, `GET /api/discovery` | none         |
| Pair      | `POST /api/v1/devices`                     | pairing code |
| Sync      | `POST /api/v1/sync/changes`                | device token |
| Read back | `GET /api/v1/transactions`                 | device token |
| Self      | `GET` / `DELETE /api/v1/devices/me`        | device token |
| Health    | `GET /api/health`                          | none         |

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
{ "serverId": "8ed10052-…", "name": "Notifly", "version": "0.1.0", "apiVersions": ["1"] }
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
| `amountMinor`      | `SyncTransaction.amountMinor`       | integer ≥ 1, centavos                                                                    |
| `currency`         | `SyncTransaction.currency`          | `PHP`                                                                                    |
| `type`             | `SyncTransaction.type`              | `INCOME`, `EXPENSE` or `TRANSFER`                                                        |
| `category`         | `SyncTransaction.category`          | 1–200 characters after trimming                                                          |
| `occurredAtMillis` | `SyncTransaction.occurredAtMillis`  | integer 0–8.64 × 10^15, Unix epoch ms (the JavaScript `Date` range)                      |
| `feeMinor`         | `SyncTransaction.feeMinor`          | integer ≥ 0, only non-zero on `TRANSFER`; may be omitted (kotlinx default), never `null` |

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
- **First pair.** After pairing, the app re-queues every confirmed PHP transaction and uploads
  the queue in batches of at most 100, acknowledging a batch only after its `200`. A queued
  change whose row is gone, or is no longer a confirmed PHP transaction, is sent as `DELETE`.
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
the server. The owner can also revoke a device with `notifly devices revoke <id>`.

## 6. Dashboard administration and shared ledger (v2)

Discovery now advertises versions `1` and `2`. Existing pairing and sync payloads remain v1.
The v2 routes add administration, incoming webhooks, shared manual entries, and reports.

`notifly admin-token` enables managed access and issues/rotates the administrator credential.
Existing device approvals are initially pending; stored transaction data is not deleted.
Without an administrator credential configured, legacy v1 behavior is preserved. In managed
mode a paired device can inspect `/api/v1/devices/me` while waiting, but ledger access requires
approval. Only the first approved (primary) device may use `/api/v1/sync/changes`; secondary
sync attempts return 403. All revocation paths return 409 for the primary device.

The pairing-code response includes `fingerprint`: the certificate fingerprint in display form
(see [Transport security and pinning](#transport-security-and-pinning)), or `null` when the
server has no certificate yet. The dashboard shows it beside the code.

Administrator requests use `Authorization: Bearer nfa_…`; credentials issued for devices or
webhooks never authorize these routes. Responses use `Cache-Control: no-store`.

| Method and path                        | Behavior                                                               |
| -------------------------------------- | ---------------------------------------------------------------------- |
| GET /api/v2/admin                      | Server identity and device approval, role and recent-contact state     |
| POST /api/v2/admin/pairing-code        | Issue a one-time app pairing code; response includes `fingerprint`     |
| POST /api/v2/admin/devices/:id/approve | Approve; the first approval establishes the protected primary          |
| DELETE /api/v2/admin/devices/:id       | Revoke secondary/pending device; keep ledger data                      |
| GET /api/v2/admin/webhooks             | List integrations without credentials or credential hashes             |
| POST /api/v2/admin/webhooks            | `{ "name": "…" }`; return credential and endpoint once                 |
| DELETE /api/v2/admin/webhooks/:id      | Revoke future delivery access                                          |
| GET /api/v2/admin/ledger               | Latest 200 shared entries plus total count and limit                   |
| POST /api/v2/admin/ledger              | Create an idempotent manual entry                                      |
| GET /api/v2/admin/insights             | `period=7/15/30/month/year`, `timeZone=<IANA name>`                    |
| GET /api/v2/admin/ai                   | Provider/model and whether chat is configured; never the key           |
| POST /api/v2/admin/ai/chat             | Question, period/time zone and at most 8 prior turns; read-only answer |
| GET /api/v2/ledger                     | Approved device reads the latest 200 shared entries                    |
| POST /api/v2/ledger                    | Approved device creates a manual entry                                 |
| POST /api/v2/webhooks/:id/transactions | Deliver a transaction with that webhook's bearer credential            |

Manual/webhook bodies contain the existing SyncTransaction fields **except `id`**, plus an
`eventId` of 1–128 ASCII letters, digits, underscores or hyphens. All existing money, type,
fee and unknown-property validations apply. Deduplication is scoped to the sending device,
administrator or webhook. Exact retries return `{ "id": "<UUID>", "duplicate": true }`;
changed payloads reusing that eventId return 409. No primary device yet returns 409.
Webhook credentials use `nfw_…`, are stored hashed, and have write-only access. The LAN socket
filter still runs before routing. These endpoints do not accept arbitrary provider-specific
webhook payloads or provider signatures.

Shared manual/webhook entries use UUIDs in a separate ledger namespace. Android v1 reads and
sync remain device-local Room ids; it must adopt the v2 ledger to download these entries.
Other pre-existing device histories remain stored and readable under their own v1 device token;
the dashboard's shared ledger combines primary sync rows and shared manual/webhook rows only.

Presence is `recentlySeen` when contact occurred within 120 seconds. It is informational,
independent of approval, and does not assert an active connection. All UI reports reflect only
confirmed data received by the server. Category hierarchy, budgets and account balances are
unavailable because their metadata is excluded from the app-facing allow-list.

AI chat POST body: `{ "message": "…", "period": "30", "timeZone": "UTC", "history": [] }`.
Insights and chat accept an optional integer `year` for a full past-year review; the current
year is year-to-date and future years are rejected.
History entries are `{ "role": "user" | "assistant", "content": "…" }`, capped at 6000 chars;
questions at 4000 chars. Calls are limited to 10 per minute per peer address and time out
after 45 seconds. Provider failures return a generic 502, without echoing provider diagnostics.
Only aggregate report data is attached automatically; no tool calls or ledger writes occur.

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
deletion of stored data is a separate action. Multi-device conflict resolution (ADR 0003) and
the wider record scope (ADR 0004) are not implemented. This decision is recorded in the app's
[ADR 0009](https://github.com/kryoware/notifly/blob/master/docs/adr/0009-self-hosted-lan-sync-server.md).
