# notifly-server

A small server you run at home that receives confirmed transactions from the
[notifly](https://github.com/kryoware/notifly) Android app over your local network.

It follows the Home Assistant model: the server advertises itself on the LAN, the phone finds
it, you pair once with a short code, and the app then syncs on its own. There is no cloud
account and nothing leaves your network.

> [!WARNING]
> Early bootstrap. The notifly app does not ship a client for this server yet; the API
> contract is in [docs/PROTOCOL.md](docs/PROTOCOL.md) and [openapi.json](openapi.json).
> Only LAN deployments are supported.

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
- **Pairing.** A one-time, 10-minute code printed by the server's CLI. Proving you can run a
  command on the server is what authorizes a phone. The app gets a long-lived per-device token;
  the server stores only its SHA-256 hash.
- **Sync.** The app uploads rows from its existing `pending_changes` queue. Only confirmed
  transactions, and only the fields in the app's `SyncTransaction` allow-list, are accepted;
  anything else is rejected. Notification text, notes and capture data never reach the server.
- **LAN only.** Requests from outside private address ranges get `403` before any routing,
  so an accidental port forward does not expose the API.

## Quick start

You need Docker with Compose on an always-on Linux machine (a Raspberry Pi 4/5, NAS or home
server). Images are built for `linux/amd64` and `linux/arm64`.

```sh
git clone https://github.com/kryoware/notifly-server.git
cd notifly-server
docker compose up -d
docker compose logs -f        # wait for "listening on http://*:6684"
```

Pair a phone:

```sh
docker compose exec notifly-server notifly pair
# Pairing code: 7K3M-Q9TD
# Valid once, for 10 minutes. Enter it in the notifly app.
```

Manage devices:

```sh
docker compose exec notifly-server notifly devices
docker compose exec notifly-server notifly devices revoke <device-id>
docker compose exec notifly-server notifly help
```

Revoking stops a device from syncing; transactions it already synced stay on the server.

### Without host networking

mDNS is multicast, so the compose file uses `network_mode: host`, as Home Assistant does.
Docker Desktop on macOS and Windows cannot pass multicast to your LAN. There, publish the port
and disable mDNS; the app connects with a typed address instead:

```yaml
services:
  notifly-server:
    # network_mode: host
    ports:
      - '6684:6684'
    environment:
      NOTIFLY_MDNS_ENABLED: 'false'
```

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

To restore, stop the server, replace `/data/notifly.db` with the backup (and remove any
`notifly.db-wal` / `-shm` files next to it), then start it again. The database holds personal
financial data in plain form; keep backups somewhere private.

## Configuration

Set these in `compose.yaml` or a `.env` file next to it (see [.env.example](.env.example)).
All are optional.

| Variable                              | Default                | Purpose                                                                                     |
| ------------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------- |
| `NOTIFLY_SERVER_NAME`                 | `Notifly`              | Name shown in the app and advertised over mDNS                                              |
| `NOTIFLY_PORT`                        | `6684`                 | API port ("NOTI" on a phone keypad)                                                         |
| `NOTIFLY_HOST`                        | all interfaces         | Bind address                                                                                |
| `NOTIFLY_ALLOWED_NETWORKS`            | private and link-local | Comma-separated client CIDRs; loopback is always allowed. Add `100.64.0.0/10` for Tailscale |
| `NOTIFLY_MDNS_ENABLED`                | `true`                 | Advertise `_notifly._tcp`                                                                   |
| `NOTIFLY_MDNS_INTERFACES`             | all                    | Comma-separated interfaces to advertise on, e.g. `eth0`                                     |
| `NOTIFLY_TLS_CERT_FILE` / `_KEY_FILE` | unset (HTTP)           | Serve HTTPS with your own PEM certificate and key                                           |
| `NOTIFLY_PAIRING_CODE_TTL_MINUTES`    | `10`                   | Pairing code lifetime (1–60)                                                                |
| `NOTIFLY_API_DOCS`                    | `false`                | Serve Swagger UI at `/api/docs`                                                             |
| `NOTIFLY_LOG_LEVEL`                   | `log`                  | `error`, `warn`, `log`, `debug` or `verbose` (one line per request)                         |
| `NOTIFLY_LOG_FORMAT`                  | `text`                 | `text` or `json`                                                                            |
| `NOTIFLY_DATA_DIR`                    | `/data` in the image   | Where `notifly.db` lives                                                                    |

Invalid values stop the server at startup with a list of every problem.

## Security notes

Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md). The threat model
is in [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md).

- **Transport.** Plain HTTP by default, like most LAN appliances. Anyone on the same network
  who can capture traffic could read synced transactions and the device token. Use
  `NOTIFLY_TLS_*` if your network is not trusted (shared Wi-Fi, IoT VLANs).
- **Storage.** Synced transactions are stored unencrypted in SQLite on your server. Deleting a
  transaction in the app erases its financial fields on the server and keeps only an id.
- **Authentication.** 256-bit random device tokens, stored hashed. Pairing is limited to
  5 attempts a minute per address and a code works once; issuing a new code cancels the old one.
- **Container.** Runs as an unprivileged user with a read-only root filesystem, no Linux
  capabilities and `no-new-privileges` in the provided compose file.
- **Logs** contain ids, counts and status codes, never transaction fields or tokens.

## Development

Requires Node.js 26 (see `.node-version`).

```sh
npm ci --ignore-scripts
npm run start:dev                       # http://localhost:6684, data in ./data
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
