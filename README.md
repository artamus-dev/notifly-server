# notifly-server

A small server you run at home that receives confirmed transactions from the
[notifly](https://github.com/kryoware/notifly) Android app over your local network.

It follows the Home Assistant model: the server advertises itself on the LAN, the phone finds
it, you pair once with a short code, and the app then syncs on its own. There is no cloud
account and nothing leaves your network.

> [!WARNING]
> Early bootstrap. The notifly app does not ship a client for this server yet; the API
> contract is in [docs/PROTOCOL.md](docs/PROTOCOL.md) and [openapi.json](openapi.json).
> Use a trusted LAN or explicitly enable access over your private Tailscale network.

For step-by-step phone setup, see [Quick start: LAN or Tailscale](docs/QUICK_START.md),
including native Node.js and Docker instructions.

## How it works

```mermaid
sequenceDiagram
    participant App as notifly app
    participant LAN as LAN (mDNS)
    participant Server as notifly-server
    Server->>LAN: advertise _notifly._tcp (id, version)
    App->>LAN: browse _notifly._tcp
    LAN-->>App: Notifly @ 192.168.1.10:6684
    Note over Server: owner runs `notifly pair` → 7K3M-Q9TD
    App->>Server: POST /api/v1/devices {pairingCode, device}
    Server-->>App: device token
    loop when the pending-change queue has rows
        App->>Server: POST /api/v1/sync/changes (Bearer token)
        Server-->>App: per-change results → app acknowledges
    end
```

- **Discovery.** mDNS/DNS-SD service `_notifly._tcp`, with the server's stable id in a TXT
  record so the app can find it again after its IP changes. Users can also type the address.
- **Pairing.** A one-time, 10-minute code printed by the server's CLI, together with the
  server's certificate fingerprint. Proving you can run a command on the server is what
  authorizes a phone. The app gets a long-lived per-device token;
  the server stores only its SHA-256 hash.
- **Sync.** The app uploads rows from its existing `pending_changes` queue. Only confirmed
  transactions, and only the fields in the app's `SyncTransaction` allow-list, are accepted;
  anything else is rejected. Sync never carries notification text, notes, capture data, account
  numbers or balances. It carries account names if the app sends them.
- **LAN only.** Requests from outside private address ranges get `403` before any routing,
  so an accidental port forward does not expose the API.

## Quick start

You need Docker with Compose 2.24 or later on an always-on Linux machine (a Raspberry Pi 4/5, NAS or home
server). Images are built for `linux/amd64` and `linux/arm64`.

```sh
git clone https://github.com/kryoware/notifly-server.git
cd notifly-server
mkdir -p secrets && openssl rand -base64 48 > secrets/notifly-db.key
docker compose up -d
docker compose logs -f        # wait for "listening on https://*:6684"
```

The database is encrypted at rest and the server will not start without a key. Create the
key once, as above; Compose mounts it as the secret `notifly_db_key`. Keep it outside the
data volume and your backups. If you lose it, the data cannot be recovered.

The server always serves HTTPS. On first start it creates a self-signed certificate in
`<data dir>/tls/` and prints its fingerprint in the startup log.

Pair a phone:

```sh
docker compose exec notifly-server notifly pair
# Certificate fingerprint: C721 9433 1618 8673 A89E 1E29
# Pairing code: 7K3M-Q9TD
# Valid once, for 10 minutes. Enter it in the notifly app.
```

In the app, open Settings, Self-hosted server, and enter `https://<server-ip>:6684`. Choose
Check server and compare the fingerprint it shows with the one above. Only if they match,
enter a device name and the pairing code, then choose Pair. The app uploads all confirmed
transactions and keeps syncing new changes while it runs. The fingerprint is also shown in
the dashboard pairing panel.

Manage devices:

```sh
docker compose exec notifly-server notifly devices
docker compose exec notifly-server notifly devices revoke <device-id>
docker compose exec notifly-server notifly help
```

Revoking stops a device from syncing; transactions it already synced stay on the server.

### Without host networking

mDNS is multicast, so the default compose file uses host networking. On Docker Desktop,
use the supplied desktop configuration instead. It inherits the same storage and security
settings, publishes the API on localhost, and disables mDNS:

```sh
docker compose -f compose.desktop.yaml up -d --build --wait
docker compose -f compose.desktop.yaml exec notifly-server notifly pair
```

For a phone to connect, set `NOTIFLY_BIND_ADDRESS` in `.env` to this machine's LAN IPv4
address, then run the same `up` command and enter that address in the app. Allow the port
only from your trusted LAN in the host firewall. Docker Desktop can replace a client's
source address with a private gateway address, so the server's LAN filter cannot replace
the host firewall. Keep the default localhost binding when LAN access is unnecessary.

Use `-f compose.desktop.yaml` for every subsequent Compose command, including backups and
updates. Both configurations use the same `notifly-data` volume under the same project name;
stop one before switching to the other. Changing the project name selects a different volume.

### Operational checks

```sh
docker compose ps
docker compose exec notifly-server node dist/healthcheck.js
```

`healthy` confirms HTTP and database availability. Health failures alone do not restart a
running container; `restart: unless-stopped` restarts exited processes. Monitor health and
available disk space on the host. Container logs rotate at 10 MB with three files retained.

Run the same Docker validation as CI after building the image:

```sh
docker compose build
npm run test:docker
```

The test needs Node.js and Docker Compose. It uses isolated containers and a temporary volume
with synthetic data, checks sync and recovery, and removes its test data on completion.

Before updating, take an online backup, copy it off the machine, and verify recovery on an
isolated instance. Keep the previous image for rollback; after a schema migration, rolling
back the image may also require restoring its matching pre-update backup. Backups contain
financial data and token hashes; restrict access. They are encrypted with the database key,
so store the key separately from them.

### Updating and backups

```sh
git pull && docker compose up -d --build
```

Database migrations run automatically on start. All state lives in the `notifly-data` volume
(`/data/notifly.db`, SQLite in WAL mode). To back it up while the server runs:

```sh
docker compose exec notifly-server notifly backup /data/backups/notifly.db
docker compose cp notifly-server:/data/backups/notifly.db ./notifly-backup.db
```

`notifly backup` writes an encrypted copy that uses the same key as the live database.
To restore, stop the server, replace `/data/notifly.db` with the backup (and remove any
`notifly.db-wal` / `-shm` files next to it), then start it again with the same key. The
database holds personal financial data; keep backups and the key somewhere private. An existing
plaintext database is encrypted automatically on the first start with a key.

## Configuration

### Web dashboard

The image serves the dashboard at `https://<server>:6684/dashboard/`. A browser warns about
the self-signed certificate unless you supply your own; compare its fingerprint with the one in
the startup log first.
It includes Overview, Devices, Webhooks, Ledger, Insights, Cash flow, and Ask your ledger. All resources
and the Geist font are served locally; the browser needs no third-party CDN.

```sh
docker compose exec notifly-server notifly admin-token
```

This command enables administrator approval and prints a high-entropy administrator token
once. Enter it on the dashboard. It remains in that tab's memory, never browser storage.
Running the command again rotates the token and invalidates the old one. Use HTTPS on a
shared LAN: an administrator token authorizes ledger access and device/integration management.

After enabling administration, **all existing devices need approval**. Their stored data is
retained. The first approved device is the primary sync device and cannot be revoked. If it is
lost, approve another phone, choose "Make primary" for it (or run `notifly devices primary <id>`),
then revoke the lost one. Every approved device can read,
add, edit and delete the whole shared ledger through two-way sync. Until administration is
enabled there is no approval step, so sync stays upload-only and existing v1 behavior is unchanged.

**Approve another person's phone with "Approve for household only".** Plain approval lets a device
read your whole ledger. Household-only approval limits it to the
[household ledgers](docs/PROTOCOL.md#7-household-ledgers-v2) its user joins. You can read every
household ledger on your server, even ones you are not in. To restrict a phone you approved before,
select it on the Devices page and choose "Limit to household only". The Android app does not have household
screens yet.

If a household owner loses every phone, make another full member the owner:

```sh
docker compose exec notifly-server notifly households
docker compose exec notifly-server notifly households transfer <household-id> <member-id>
```

Device presence means contact within the last two minutes, refreshed every 30 seconds on
Overview and Devices, and every 5 seconds while a pairing code is valid. Linked status means approved, not currently connected. No background
phone heartbeat is assumed. Revoking a secondary device retains its ledger entries.

Manual and webhook entries belong to the primary device's shared ledger but have independent
UUIDs, so they never overwrite Android Room ids. They are visible through the dashboard and
v2 ledger API, and two-way sync (v3) offers them to every approved device for review.
Insights totals the PHP entries of the shared ledger and reports how many entries in other
currencies it left out.

### Working on the ledger

The **Ledger** page searches and filters every entry, and edits, duplicates or deletes them. Tick entries
to set their category or account, or to delete them together. **Export CSV** saves the filtered list for a
spreadsheet; the app cannot import that file.

- Phones with two-way sync receive each edit and deletion and ask you to approve it, one entry at a time.
- If a phone changed an entry while you were editing it, nothing is overwritten: you see both versions and choose.
- Entries sent by a phone that still syncs one way are **locked**. Update Notifly on that phone and sync once.
- **Undo delete** restores the last deletion, until you delete something else, reload the page or sign out. The server erases deleted details at once.
- Account names you enter are used here and in Cash flow. Phones ignore them.

### Webhook integrations

Create a connection on Webhooks and save its credential when shown. Send a strict transaction
JSON object with a unique `eventId` to the displayed `/api/v2/webhooks/<id>/transactions`
endpoint using `Authorization: Bearer <credential>`. Amounts are integer centavos, not decimal
pesos. Exact retries return the original id; changed payloads reusing an eventId return 409.
Webhook credentials cannot read the ledger or manage the server. Revocation rejects future
requests immediately. Webhooks remain LAN-only; do not expose this service to public senders.

### Insights

Insights ports the app's 7/15/30-day, month-to-date, year-to-date and full prior-year cash-flow calculations,
category breakdowns, zero-filled daily/monthly spending, largest expenses and year highlights.
Transfer principal is excluded; transfer fees count as spending. Browser-local time zone and
calendar boundaries are used, and money totals exceeding the safe integer range are rejected.
Account balances, budgets, pay schedules and category parent relationships remain on-device.

### Cash flow between accounts

**Cash flow** draws peso transfers between your accounts for the dates you choose, and lists every
transaction in those dates. Select a band to list only the transfers between those two accounts.
Transfers in other currencies are listed but not drawn.

Accounts are known only by the names your phone sends, which needs a Notifly app version that supports
it, or that you enter on the Ledger page. Other entries show **Unknown account**.

### AI reports

AI chat is optional. Set the `NOTIFLY_AI_*` variables below in `.env` and recreate the container.
It supports [OpenAI-compatible Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create)
and [Anthropic-compatible Messages](https://platform.claude.com/docs/en/api/messages/create).
Set the provider, model id, API key and optionally the base URL; provider keys stay server-side.
Remote endpoints must use HTTPS. HTTP without a key is accepted only for a model on the server's own
computer: `localhost`, or `host.docker.internal` from a Docker Desktop container.

`NOTIFLY_AI_REASONING_EFFORT` is optional and passed to OpenAI-compatible providers as is. If answers
fail because the model reached its response limit, it is spending its whole budget on reasoning, so
choose a lower effort. Accepted values depend on the model. For Vultr Serverless Inference:

```
NOTIFLY_AI_PROVIDER=openai
NOTIFLY_AI_MODEL=glm-5.3-flash
NOTIFLY_AI_BASE_URL=https://api.vultrinference.com/v1/
NOTIFLY_AI_API_KEY=<your key>
NOTIFLY_AI_REASONING_EFFORT=medium
```

Requests allow up to 16,384 output tokens, shared between reasoning and the visible answer. Use
`NOTIFLY_AI_REASONING_EFFORT=none` for Vultr's `qwen3.8-flash-next`. Leave it unset for models
without reasoning-effort support. Anthropic requests do not use this setting.

Each send requires explicit UI consent and attaches period aggregates, category names,
the user's question and recent conversation. Individual transactions and merchant titles are
not automatically attached. Questions and chat may still contain sensitive information you
type yourself. The model cannot change ledger entries or permissions. Chat remains in tab
memory and can be downloaded as a plain-text report. Check AI-generated claims against Insights.

### Import transactions from files

On **Ask your ledger**, upload PDF statements, screenshots or app receipts. The configured model
proposes transactions, and you check them against the page before anything is saved. This needs an
OpenAI-compatible model that accepts images.

- Locked PDFs ask for their password, which stays in the browser.
- Dates are the transaction date, not the posting date. A line printed without a day, such as monthly
  interest, is left for you to date.
- Credit card payments and moves between your own accounts are transfers, so they do not count as
  spending or income. BPI's `ELINK PAYMENT` lines, which name no sender, are transfers too. Refunds,
  cashback and interest are income.
- A row with the same amount as a ledger entry within three days is marked as a possible duplicate
  and left unticked. Transactions that are still only on your phone cannot be found.
- **Reading accuracy** shows how often each type of document is read without a correction. Bank and credit
  card statements are counted apart. A
  percentage appears after 20 checked rows. It relies on your corrections, so a mistake you miss
  counts as correct.
- Files are never stored. With a remote model, whole page images leave your network, including
  names, account numbers and balances.
- Pesos only.

Imported entries join the shared ledger. A phone receives them only if its app supports
[two-way sync](docs/PROTOCOL.md#8-two-way-sync-v3).

#### Use a local model with Ollama

On a 16 GB graphics card Ollama gives models a 4,096-token context, which is too small for a
statement page, and its OpenAI-compatible API cannot change that. Create a variant once:

```
FROM qwen3-vl:8b
PARAMETER num_ctx 32768
PARAMETER temperature 0
```

Save that as `Modelfile`, then run `ollama create notifly-vision -f Modelfile`. It uses about 10 GB
of graphics memory. Set these in `.env` and recreate the container:

```
NOTIFLY_AI_PROVIDER=openai
NOTIFLY_AI_MODEL=notifly-vision
NOTIFLY_AI_BASE_URL=http://host.docker.internal:11434/v1/
```

Remove `NOTIFLY_AI_API_KEY` and `NOTIFLY_AI_REASONING_EFFORT` if they are set for another provider.
Without Docker, or with host networking on Linux, use `http://localhost:11434/v1/`.

It is less accurate than a good remote model: on real bank statements it misspelled names, misread an
amount and mixed up rows on dense pages, so check every row. `qwen3-vl:8b` always reasons before it answers. On an RTX 5070 Ti a receipt takes 10 to 25 seconds
and a statement
page or a written report one to two minutes. `glm-5.3-flash` reads the same page in 10 to 20 seconds.

### Server settings

Set these in `compose.yaml` or a `.env` file next to it (see [.env.example](.env.example)).
Compose loads that optional file into the container. All are optional except the database key.
Custom TLS files must be mounted read-only at the configured paths, readable by the
container's `node` user.

| Variable                              | Default                | Purpose                                                                                     |
| ------------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------- |
| `NOTIFLY_SERVER_NAME`                 | `Notifly`              | Name shown in the app and advertised over mDNS                                              |
| `NOTIFLY_PORT`                        | `6684`                 | API port ("NOTI" on a phone keypad)                                                         |
| `NOTIFLY_HOST`                        | all interfaces         | Bind address                                                                                |
| `NOTIFLY_ALLOWED_NETWORKS`            | private and link-local | Comma-separated client CIDRs; loopback is always allowed. Add `100.64.0.0/10` for Tailscale |
| `NOTIFLY_MDNS_ENABLED`                | `true`                 | Advertise `_notifly._tcp`                                                                   |
| `NOTIFLY_MDNS_INTERFACES`             | all                    | Comma-separated interfaces to advertise on, e.g. `eth0`                                     |
| `NOTIFLY_DATABASE_KEY_FILE`           | required (one of two)  | File holding the database encryption key; Compose sets `/run/secrets/notifly_db_key`        |
| `NOTIFLY_DATABASE_KEY`                | required (one of two)  | The key itself, at least 32 characters. Prefer the file                                     |
| `NOTIFLY_TLS_CERT_FILE` / `_KEY_FILE` | self-signed            | Optional. Serve HTTPS with your own PEM certificate and key instead                         |
| `NOTIFLY_PAIRING_CODE_TTL_MINUTES`    | `10`                   | Pairing code lifetime (1–60)                                                                |
| `NOTIFLY_API_DOCS`                    | `false`                | Serve Swagger UI at `/api/docs`                                                             |
| `NOTIFLY_LOG_LEVEL`                   | `log`                  | `error`, `warn`, `log`, `debug` or `verbose` (one line per request)                         |
| `NOTIFLY_LOG_FORMAT`                  | `text`                 | `text` or `json`                                                                            |
| `NOTIFLY_DATA_DIR`                    | `/data` in the image   | Where `notifly.db` lives                                                                    |

Invalid values stop the server at startup with a list of every problem.

## Security notes

Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md). The threat model
is in [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md).

- **Transport.** Always HTTPS. Without `NOTIFLY_TLS_*` the server creates a self-signed
  certificate in `<data dir>/tls/`. The app shows its fingerprint before pairing; pair only if
  it matches the one in the startup log, `notifly pair` or the dashboard. After pairing the app
  pins that certificate key, so replacing `<data dir>/tls/` requires pairing again.
- **Storage.** The SQLite database and its backups are encrypted at rest with a key you
  provide. Keep the key outside the data volume and backups; losing it loses the data.
  Deleting a transaction in the app erases its financial fields on the server and keeps only an id.
- **Authentication.** 256-bit random device tokens, stored hashed. Pairing is limited to
  5 attempts a minute per address and a code works once; issuing a new code cancels the old one.
- **Container.** Runs as an unprivileged user with a read-only root filesystem, no Linux
  capabilities and `no-new-privileges` in the provided compose file.
- **Logs** contain ids, counts and status codes, never transaction fields or tokens.

## Development

Requires Node.js 26 (see `.node-version`).

```sh
npm ci --ignore-scripts
npm run start:dev                       # https://localhost:6684, data in ./data (set NOTIFLY_DATABASE_KEY_FILE)
npm run build && npm run cli -- pair    # admin CLI against ./data
npm run check                           # format, lint, typecheck, unit and e2e tests
```

| Task                               | What it does                                                           |
| ---------------------------------- | ---------------------------------------------------------------------- |
| `npm test` / `npm run test:e2e`    | Vitest unit tests (`src/**/*.spec.ts`) and HTTP tests (`test/`)        |
| `npm run db:generate`              | Write a migration to `drizzle/` after editing `src/database/schema.ts` |
| `npm run build && npm run openapi` | Regenerate `openapi.json`; CI fails if it is stale                     |
| `docker build -t notifly-server .` | Build the image                                                        |

Stack: NestJS 12 (Express), TypeScript 6 (ESM), SQLite via better-sqlite3 and Drizzle ORM,
class-validator, `@homebridge/ciao` for mDNS, Vitest and oxlint.

```
src/
  config/        typed NOTIFLY_* environment parsing
  database/      Drizzle schema, connection, migrations runner
  network/       LAN-only allow-list
  auth/          device-token guard and helpers
  devices/       pairing and device management
  transactions/  sync ingestion and listing
  discovery/     /api/discovery and mDNS advertiser
  health/        /api/health for the container healthcheck
  main.ts        HTTP server     cli.ts  admin CLI     openapi.ts  contract export
drizzle/         SQL migrations, applied on startup
```

Releases: bump `version` in `package.json`, then push a matching `vX.Y.Z` tag. The release
workflow publishes `ghcr.io/kryoware/notifly-server` for amd64 and arm64.

## License

[AGPL-3.0](LICENSE), the same as the notifly app. If you run a modified version for other
people over a network, you must offer them its source.
