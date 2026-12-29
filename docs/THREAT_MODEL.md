# Threat model

What notifly-server protects, from whom, and where protection stops. The server runs on the
owner's own LAN (app ADR 0009); there is no hosted version. Update this file when an endpoint,
stored field or deployment option changes. Last reviewed for v0.1.0; no external security
review has been done yet.

## Assets

| Asset                                                                                   | Where it lives                                                  | Why it matters                       |
| --------------------------------------------------------------------------------------- | --------------------------------------------------------------- | ------------------------------------ |
| Synced transactions (title, amount, currency, type, category, time, fee, account names) | `transactions` table, SQLite encrypted at rest                  | Personal financial history           |
| Device tokens                                                                           | Phone only; server keeps SHA-256 hashes                         | Write and read access as that device |
| Pairing codes                                                                           | Printed by the CLI; server keeps SHA-256 hash, 10-minute expiry | Lets a new phone pair                |
| Server id and device list                                                               | `server_meta`, `devices`                                        | Identifies the server to phones      |
| Household ledgers (shared rows, member names, roles)                                    | `household_*` tables, SQLite encrypted at rest                  | Several people's financial history   |
| Invitation tokens                                                                       | Inviter's and invitee's phones; server keeps SHA-256 hashes     | First of two steps to join           |
| Backups                                                                                 | `/data/backups` and wherever the owner copies them              | Full copy of the database            |
| Database key and TLS private key                                                        | Env or secret file; `<data dir>/tls/key.pem`                    | Decrypt data; impersonate the server |

Never stored, by design: notes, notification text, capture ids, account ids, last four digits, account
balances, OCR content. The sync API rejects requests that contain them.

Account names, from sync or typed by the administrator, are stored so the owner can see transfers between accounts. They reveal which banks and
wallets the owner uses, and more if a name itself contains an account number. The administrator and
every device approved for the ledger can read them. Household, webhook and device-entry routes reject them, and deleting a
transaction erases them. The server never adds them to AI requests, but text typed in chat and page
images sent for import can contain them.

## Actors

- **Paired phone**: holds a token; trusted for its own data only.
- **Household member**: another person whose phone is approved for household routes only. Trusted
  with the rows of households they are in, and nothing else.
- **Other device on the LAN**: a guest phone, smart TV or compromised IoT device. Can reach the
  port and observe mDNS; on shared Wi-Fi may try to impersonate the server or intercept traffic.
- **Internet attacker**: reaches the server only if the owner forwards the port.
- **Host administrator**: whoever has shell or Docker access on the server machine. Trusted:
  they can read the database and create pairing codes.
- **Supply chain**: npm dependencies, the Node base image, GitHub Actions.

## Trust boundaries

Tailscale access is opt-in through `NOTIFLY_ALLOWED_NETWORKS`; see
[the setup guide](QUICK_START.md). Adding `100.64.0.0/10` accepts that source range,
not proof of Tailscale identity. The socket-peer check still applies and does not trust
forwarded headers. Tailscale encrypts traffic between its peers; tailnet access policies
and the host firewall must restrict TCP 6684 to intended devices. Pairing and bearer
authentication remain required. Direct LAN traffic relies on the server's own TLS, not on
Tailscale. Do not expose the service using public port forwarding or Tailscale Funnel.

```mermaid
flowchart LR
    Phone[Paired phone] -->|HTTPS, pinned key + bearer token| L{LAN-only check}
    Other[Other LAN device] --> L
    Net[Internet, if port-forwarded] --> L
    L -->|private source address| API[NestJS API]
    API --> DB[(Encrypted SQLite in /data volume)]
    Admin[Host admin] -->|docker exec notifly ...| CLI[Admin CLI] --> DB
    API -. mDNS _notifly._tcp .-> LANcast[Whole LAN]
```

## Threats

Status: **Mitigated** (a control exists), **Partial** (reduced, gap documented),
**Accepted** (known and tolerated).

| Threat                                                   | Status    | Controls and residual risk                                                                                                                                                                                                                                                                                                                                    |
| -------------------------------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pairing by guessing a code                               | Mitigated | 40-bit code, single use, 10-minute expiry, new code cancels the old one, 5 attempts per minute per address.                                                                                                                                                                                                                                                   |
| Using a stolen or guessed token                          | Partial   | 256-bit tokens stored hashed; revocable with `notifly devices revoke` or unpairing. A token held by a compromised phone stays valid until revoked; tokens do not expire.                                                                                                                                                                                      |
| Reading or writing another device's data                 | Mitigated | Every query is scoped to the authenticated device id.                                                                                                                                                                                                                                                                                                         |
| Storing data the app keeps on-device                     | Mitigated | DTOs reject unknown properties; database CHECK constraints enforce row shape.                                                                                                                                                                                                                                                                                 |
| Corrupting amounts                                       | Mitigated | Integers only, capped at 2^53 − 1 and rejected beyond; positive amounts, fees only on transfers, enforced in validation and the schema.                                                                                                                                                                                                                       |
| Stale or replayed sync request overwriting newer data    | Mitigated | Per-transaction `changeId` ordering; deletes leave a tombstone.                                                                                                                                                                                                                                                                                               |
| Two devices overwriting each other (v3)                  | Mitigated | An upload names the row revision it was based on; a stale one gets a conflict and changes nothing.                                                                                                                                                                                                                                                            |
| Deleted details surviving in a copy                      | Mitigated | Deleting a ledger row also erases its v1 and webhook copies. Tombstones keep ids and revisions only and are never purged.                                                                                                                                                                                                                                     |
| Interleaved concurrent writes                            | Mitigated | Synchronous SQLite transactions.                                                                                                                                                                                                                                                                                                                              |
| Access from the internet                                 | Mitigated | Requests from non-private addresses get 403 before routing, by socket address (not `X-Forwarded-For`). A reverse proxy on the LAN would make every client look local.                                                                                                                                                                                         |
| Eavesdropping or tampering on the LAN                    | Mitigated | HTTPS only. The app pins the certificate's public key after the owner confirms the fingerprint at pairing and accepts nothing else. Residual: the 96-bit display fingerprint is only as good as the person comparing it.                                                                                                                                      |
| mDNS spoofing: a rogue device advertises `_notifly._tcp` | Mitigated | The pairing probe sends no secrets; the owner confirms the fingerprint, and the app checks the pairing response's server id against the probed one. A rogue device can still cause failed pairing or a pin mismatch.                                                                                                                                          |
| mDNS reveals the server on the LAN                       | Accepted  | Advertises name, id, version and port only; can be turned off.                                                                                                                                                                                                                                                                                                |
| Request flooding                                         | Partial   | 300 requests a minute per address, 1 MB bodies, 500 changes per batch. Not a defence against a determined LAN attacker.                                                                                                                                                                                                                                       |
| Secrets or financial data in logs                        | Mitigated | Logs carry ids, counts and statuses; bodies, tokens and codes are never logged.                                                                                                                                                                                                                                                                               |
| Database copied from the host or a backup                | Mitigated | SQLite is encrypted (SQLite3MultipleCiphers, ChaCha20-Poly1305) with a key of at least 32 characters from `NOTIFLY_DATABASE_KEY_FILE` or `NOTIFLY_DATABASE_KEY`; `notifly backup` copies stay encrypted with it. Holds only while the key is stored apart from the database and backups. Losing the key loses the data.                                       |
| TLS key or database key stolen from the host             | Accepted  | The database key sits in the environment or a secret file, and the TLS private key is unencrypted in the data dir (file permissions only). Anyone with root on the host can read both: decrypt the data or impersonate the server to paired phones until the certificate is replaced and phones re-pair. A compromised paired phone also holds a valid token. |
| Container breakout or privilege escalation               | Partial   | Non-root user, read-only root filesystem, all capabilities dropped, `no-new-privileges` in the compose file. Host networking (for mDNS) shares the host's network namespace.                                                                                                                                                                                  |
| Malicious dependency or base image                       | Partial   | Exact version pins and lockfile, `--ignore-scripts` installs, Actions pinned to SHAs, Dependabot, release images with SBOM and provenance. No automated vulnerability gate yet.                                                                                                                                                                               |

## Known gaps and next steps

### Dashboard administration, shared entries and AI

The dashboard shell is public to allowed LAN peers; every management data/action endpoint
requires a separate high-entropy administrator bearer token. `notifly admin-token` displays it
once and stores only its SHA-256 hash; rotation invalidates the previous credential. The browser
keeps it in memory, not cookies or local/session storage. Bearer authentication avoids ambient
cookie/CSRF authority. Dashboard assets have a self-only CSP, and protected responses are
non-cacheable. The dashboard is served over HTTPS only; compare the certificate fingerprint
before accepting a browser warning, since an intercepted admin token controls the ledger.

Enabling administration explicitly switches existing devices to pending approval without
deleting stored data. The first approval for the ledger pins the primary device; service-level checks block its
revocation by dashboard, device self-unpairing and CLI. Only an administrator (dashboard, API or CLI) can move that
role to another device approved for the ledger; the previous primary can then be revoked. Over v1 only the primary may upload. Over v3 every
device approved for the ledger may read, add, edit and delete the whole ledger, so approving a device for it
grants full access; a device approved for households only has none. Pending/revoked devices cannot sync, and
v3 is refused on a server without an administrator credential because it has no approval step. Presence is
inferred from contact time and is not proof of a persistent session.

Webhook credentials are independent, SHA-256 hashed, write-only and immediately revocable.
The dashboard keeps new credentials in that tab's memory, never browser storage, until each is
dismissed or the administrator signs out.
Strict DTO validation rejects private fields and unsafe/fractional money. Event ids are unique
per sender; exact retries do not add rows, and changed event-id reuse returns 409. Entries use
separate UUIDs so a webhook cannot overwrite a phone's local transaction ids. Hooks remain
LAN-only; internet service callbacks require a different explicitly designed deployment.

Optional AI integration is an explicit outbound data boundary. Only the configured provider
receives the selected period's aggregates, counts of entries per non-PHP currency, category names,
question and recent chat; merchant
titles and individual transactions are not automatically attached. Aggregates include monthly
spending by category and computed MoM changes; calendar coverage and partial-month flags prevent
presenting incomplete months as full-month comparisons. A recorded zero is not evidence of sync
completeness. UI consent is required before
each send. User-written questions/chat may themselves contain sensitive data. Provider API keys
stay in the server environment and are never returned to the browser or logged. Remote endpoints
require HTTPS. A model on the server's own computer (loopback or `host.docker.internal`) may use HTTP
without a key. Redirects are rejected, calls time out and rate-limit separately. Provider failures do
not echo diagnostic bodies. Chat messages are untrusted Markdown rendered locally with a pinned
markdown-it parser. Raw HTML and images are disabled, and the parser's unsafe-link validation remains
enabled. No third-party scripts or images are loaded to render chat. AI has no tools, write
authority, or permission-management access. No chat is stored
in SQLite. Downloaded reports may contain personal information and need private storage.

File imports send whole page images to the configured model. A statement shows names, account
numbers and balances, so the dashboard names the recipient first and requires consent when the model
is remote. Ollama forwards models named `…cloud` from a local address to its own service, so those count as
remote. A renamed copy of such a model cannot be recognized. The browser opens PDFs and keeps their passwords; the server receives one JPEG per page,
passes it on, and neither stores nor logs it or the text read from it. Only what the administrator
adds in review reaches the ledger, through the same validation as manual entries. The accuracy
records hold a document type, a model name and counts.

A document can contain text aimed at the model. The model has no tools, its answer is parsed against
fixed limits, and every row waits for review, so the worst case is a wrong row that a person
approves. PDF.js runs under the dashboard's self-only content security policy, without WebAssembly. The one addition is
`data:` images, which show the pages in review and cannot reach the network.

The read route accepts bodies up to 6 MB instead of 1 MB. As on every route, the body is parsed
before the administrator token is checked, so an allowed LAN peer can make the server parse that
much. `host.docker.internal` is trusted by name: someone who controls name resolution in the
container could receive the pages, but they would already control the server.

Residual risks: an administrator or compromised host can read the ledger; a stolen administrator
credential remains valid until rotation; external models can make unsupported claims or retain
submitted data according to their own policies. A lost primary phone keeps full ledger
access until the administrator makes another phone primary and revokes the lost one.

### Household ledgers

Several people share one server here, so a paired phone is no longer always the server owner's.

- **Approval scope.** Before this feature every approved device could read the server owner's
  ledger. Approval now records `LEDGER` or `HOUSEHOLD`. The authentication guard refuses
  `HOUSEHOLD` devices on every device route not marked for them, so a new route is closed to them by
  default. A test derives the route list from the OpenAPI document. Existing approvals stay
  `LEDGER`. Residual: the administrator must choose the right button.
- **Role checks** run on the server for each request, inside the transaction that reads or writes.
  Household routes fail closed when device approvals are off.
- **Probing.** Unknown, foreign, former, expired, used and revoked all return one 404 body. Ids are
  random UUIDs.
- **Joining.** Tokens carry 256 random bits, are stored hashed, expire after 24 hours, work once and
  travel only in bodies because request paths are logged. A copied token lets a thief accept first,
  but the owner sees the thief's name and a code that differs from the invitee's phone. Residual:
  an owner who confirms without comparing admits the wrong person.
- **Verification codes** are stored readable, an exception to hashing codes. Two people compare
  them; the code alone grants nothing, and only the inviter can use it.
- **Removal.** Tombstones and replay receipts hold no financial fields. Removing a member stops
  future access only; their phone, server backups and other members' phones keep earlier copies.
- **Administrator recovery** can change a household's owner from the server's shell, which already
  controls the database. The command prints the change in that shell, not in the server's log. The
  lasting record is `ownerChangedAt` and `ownerChangedBy`, which members see.
- **Accepted:** the server owner and all members can read every shared row and member name. A
  dissolved household's data stays in the encrypted file until the next household request or restart
  after its 24-hour notice.

### Docker Desktop deployment

The desktop Compose configuration publishes on `127.0.0.1` by default and disables mDNS.
Enabling phone access requires an explicit host LAN bind address and host firewall rules.
Docker Desktop's port forwarding may replace the original peer address with a private gateway
address. In that case the application's socket-based LAN check cannot distinguish a public
client from a local one; the host firewall must enforce the boundary. Do not port-forward this
deployment from the internet. Restrict other containers' access to the shared Docker bridge.

Both Compose configurations load the optional `.env` file, retain the same non-root/read-only
isolation, and rotate container logs. TLS credentials must be mounted read-only and readable
only by the server user and trusted host administrators. Backups include token hashes and
financial data; they are encrypted with the database key, so keep that key separate from them. Docker smoke validation uses only
synthetic data and checks restart persistence and online-backup recovery.

### Remaining work

1. No independent review; include the server in the app's pre-release penetration test.
2. Token expiry or rotation, and an audit trail of pairings and revocations.
3. A dependency vulnerability check in CI.
