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

| TXT key   | Example                                | Meaning                        |
| --------- | -------------------------------------- | ------------------------------ |
| `id`      | `8ed10052-736a-4eaa-9247-8f92524e3c64` | Stable server id               |
| `version` | `0.1.0`                                | Server release                 |
| `api`     | `1`                                    | Comma-separated API versions   |
| `path`    | `/api`                                 | Path prefix                    |
| `scheme`  | `http`                                 | `https` when TLS is configured |

Base URL: `{scheme}://{resolved host}:{port}{path}`. Before pairing, confirm the address with
`GET /api/discovery`:

```json
{ "serverId": "8ed10052-…", "name": "Notifly", "version": "0.1.0", "apiVersions": ["1"] }
```

Store `serverId` with the pairing. When a saved address stops answering, browse
`_notifly._tcp` again and pick the service whose `id` matches; DHCP may have moved the server.
Offer manual address entry for networks without multicast.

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

Check that `server.id` equals the id discovered in step 1 before saving.

## 3. Sync

The request mirrors the app's `pending_changes` queue (`PendingChangeEntity`) and the
`SyncTransaction` allow-list. Send queued rows in batches of at most 500:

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

| Field              | Source in the app                   | Rules                                                                      |
| ------------------ | ----------------------------------- | -------------------------------------------------------------------------- |
| `changeId`         | `PendingChangeEntity.id`            | integer ≥ 1                                                                |
| `transactionId`    | `PendingChangeEntity.transactionId` | integer ≥ 1                                                                |
| `operation`        | `PendingChangeEntity.operation`     | `UPSERT` or `DELETE`                                                       |
| `transaction`      | `Transaction.toSyncTransaction()`   | UPSERT only; `id` must equal `transactionId`                               |
| `title`            | `SyncTransaction.title`             | 1–1000 characters after trimming                                           |
| `amountMinor`      | `SyncTransaction.amountMinor`       | integer ≥ 1, centavos                                                      |
| `currency`         | `SyncTransaction.currency`          | `PHP`                                                                      |
| `type`             | `SyncTransaction.type`              | `INCOME`, `EXPENSE` or `TRANSFER`                                          |
| `category`         | `SyncTransaction.category`          | 1–200 characters after trimming                                            |
| `occurredAtMillis` | `SyncTransaction.occurredAtMillis`  | integer ≥ 0, Unix epoch ms                                                 |
| `feeMinor`         | `SyncTransaction.feeMinor`          | integer ≥ 0, only non-zero on `TRANSFER`; may be omitted (kotlinx default) |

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

## Android client notes

- **Cleartext.** Android 9+ blocks plain HTTP by default. A LAN server reached by IP needs a
  network security config that permits cleartext, or the server must use
  `NOTIFLY_TLS_*`. This is a product decision for the app.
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
