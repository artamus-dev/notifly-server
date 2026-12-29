# notifly-server

Self-hosted LAN sync server for the notifly Android app (NestJS 12, TypeScript 6 ESM,
SQLite via better-sqlite3 + Drizzle). The app-facing contract is `docs/PROTOCOL.md`.

## Invariants

- Accept only what the app's `SyncTransaction` allow-list sends. DTOs reject unknown
  properties (`forbidNonWhitelisted`); never relax that or add fields the app keeps on-device
  (notes, notification text, capture ids, OCR content, account ids, last four digits, balances).
  Account names are the one account detail it accepts, from v1/v3 sync and the administrator only:
  never in webhook, device-entry or household rows, AI requests or logs.
- Money is an integer count of minor units. Never use floats or decimal strings; integers
  above `Number.MAX_SAFE_INTEGER` are rejected, never rounded.
- Never log request bodies, transaction fields, tokens or pairing codes. Log ids, counts
  and statuses.
- Store tokens and pairing codes only as SHA-256 hashes.
- LAN-only: `lanOnly` middleware runs before routing and uses the socket peer address,
  never `X-Forwarded-For`.
- Database transactions stay synchronous (`.run()`, `.get()`, `.all()` inside
  `db.transaction`, no `await`) so concurrent requests cannot interleave.
- Tests use `[TEST]`-prefixed synthetic data and in-memory databases.

## Changes

- Schema change: edit `src/database/schema.ts`, run `npm run db:generate`, commit the new
  `drizzle/` files. Never edit an applied migration.
- API change: update DTOs, then `npm run build && npm run openapi` and `docs/PROTOCOL.md`.
  Breaking changes need a new URI version (`/api/v2`).
- Imports use `.js` suffixes (ESM). Pin dependencies exactly (`.npmrc` has `save-exact`).
- Security-relevant change (auth, pairing, storage, logging, network): update
  `docs/THREAT_MODEL.md`.
- Before committing: `npm run check && npm run build`.
