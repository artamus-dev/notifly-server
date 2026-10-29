# Threat model

What notifly-server protects, from whom, and where protection stops. The server runs on the
owner's own LAN (app ADR 0009); there is no hosted version. Update this file when an endpoint,
stored field or deployment option changes. Last reviewed for v0.1.0; no external security
review has been done yet.

## Assets

| Asset                                                                    | Where it lives                                                  | Why it matters                       |
| ------------------------------------------------------------------------ | --------------------------------------------------------------- | ------------------------------------ |
| Synced transactions (title, amount, currency, type, category, time, fee) | `transactions` table, readable SQLite                           | Personal financial history           |
| Device tokens                                                            | Phone only; server keeps SHA-256 hashes                         | Write and read access as that device |
| Pairing codes                                                            | Printed by the CLI; server keeps SHA-256 hash, 10-minute expiry | Lets a new phone pair                |
| Server id and device list                                                | `server_meta`, `devices`                                        | Identifies the server to phones      |
| Backups                                                                  | `/data/backups` and wherever the owner copies them              | Full copy of the database            |

Never stored, by design: notes, notification text, capture ids, account ids, OCR content. The
API rejects requests that contain them.

## Actors

- **Paired phone**: holds a token; trusted for its own data only.
- **Other device on the LAN**: a guest phone, smart TV or compromised IoT device. Can reach the
  port and observe mDNS; on shared Wi-Fi may observe or alter plain-HTTP traffic.
- **Internet attacker**: reaches the server only if the owner forwards the port.
- **Host administrator**: whoever has shell or Docker access on the server machine. Trusted:
  they can read the database and create pairing codes.
- **Supply chain**: npm dependencies, the Node base image, GitHub Actions.

## Trust boundaries

```mermaid
flowchart LR
    Phone[Paired phone] -->|HTTP or HTTPS + bearer token| L{LAN-only check}
    Other[Other LAN device] --> L
    Net[Internet, if port-forwarded] --> L
    L -->|private source address| API[NestJS API]
    API --> DB[(SQLite in /data volume)]
    Admin[Host admin] -->|docker exec notifly ...| CLI[Admin CLI] --> DB
    API -. mDNS _notifly._tcp .-> LANcast[Whole LAN]
```

## Threats

Status: **Mitigated** (a control exists), **Partial** (reduced, gap documented),
**Accepted** (known and tolerated).

| Threat                                                   | Status              | Controls and residual risk                                                                                                                                                      |
| -------------------------------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pairing by guessing a code                               | Mitigated           | 40-bit code, single use, 10-minute expiry, new code cancels the old one, 5 attempts per minute per address.                                                                     |
| Using a stolen or guessed token                          | Partial             | 256-bit tokens stored hashed; revocable with `notifly devices revoke` or unpairing. A token captured from plain HTTP stays valid until revoked; tokens do not expire.           |
| Reading or writing another device's data                 | Mitigated           | Every query is scoped to the authenticated device id.                                                                                                                           |
| Storing data the app keeps on-device                     | Mitigated           | DTOs reject unknown properties; database CHECK constraints enforce row shape.                                                                                                   |
| Corrupting amounts                                       | Mitigated           | Integers only, capped at 2^53 − 1 and rejected beyond; positive amounts, fees only on transfers, enforced in validation and the schema.                                         |
| Stale or replayed sync request overwriting newer data    | Mitigated           | Per-transaction `changeId` ordering; deletes leave a tombstone.                                                                                                                 |
| Interleaved concurrent writes                            | Mitigated           | Synchronous SQLite transactions.                                                                                                                                                |
| Access from the internet                                 | Mitigated           | Requests from non-private addresses get 403 before routing, by socket address (not `X-Forwarded-For`). A reverse proxy on the LAN would make every client look local.           |
| Eavesdropping or tampering on the LAN                    | Accepted by default | Plain HTTP unless `NOTIFLY_TLS_*` is set. Pairing over HTTP exposes the issued token to a network observer.                                                                     |
| mDNS spoofing: a rogue device advertises `_notifly._tcp` | Partial             | The app should check the server id from pairing before sending data; a first pairing over HTTP can still be intercepted.                                                        |
| mDNS reveals the server on the LAN                       | Accepted            | Advertises name, id, version and port only; can be turned off.                                                                                                                  |
| Request flooding                                         | Partial             | 300 requests a minute per address, 1 MB bodies, 500 changes per batch. Not a defence against a determined LAN attacker.                                                         |
| Secrets or financial data in logs                        | Mitigated           | Logs carry ids, counts and statuses; bodies, tokens and codes are never logged.                                                                                                 |
| Database copied from the host or a backup                | Accepted            | Data is readable at rest; protected only by host access controls and where the owner keeps backups.                                                                             |
| Container breakout or privilege escalation               | Partial             | Non-root user, read-only root filesystem, all capabilities dropped, `no-new-privileges` in the compose file. Host networking (for mDNS) shares the host's network namespace.    |
| Malicious dependency or base image                       | Partial             | Exact version pins and lockfile, `--ignore-scripts` installs, Actions pinned to SHAs, Dependabot, release images with SBOM and provenance. No automated vulnerability gate yet. |

## Known gaps and next steps

1. No independent review; include the server in the app's pre-release penetration test.
2. Decide the transport story with the app: HTTPS by default (self-signed certificate pinned at
   pairing, or a certificate the owner provides), or accept HTTP on trusted LANs.
3. Token expiry or rotation, and an audit trail of pairings and revocations.
4. Optional encryption at rest for the database and backups.
5. A dependency vulnerability check in CI.
