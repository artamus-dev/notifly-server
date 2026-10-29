# Security policy

notifly-server stores personal financial data on the owner's home network, so security reports
get priority over feature work.

## Reporting a vulnerability

Please report privately through GitHub: open the repository's **Security** tab and choose
**Report a vulnerability**. Do not open a public issue or pull request for a suspected
vulnerability.

Include the server version (`GET /api/discovery` or the image tag), how you deployed it
(compose file, network mode, TLS or not), steps to reproduce, and what an attacker gains and
needs first (same LAN, a paired device, shell on the host). Use synthetic `[TEST]` data only;
never send a real `notifly.db` or backup.

## What to expect

Maintained by one person; these are targets, not guarantees:

| Step                                  | Target                                                               |
| ------------------------------------- | -------------------------------------------------------------------- |
| Acknowledge the report                | 7 days                                                               |
| Confirm or decline, with reasoning    | 14 days                                                              |
| Fix released for high/critical issues | 30 days after confirmation                                           |
| Public disclosure                     | After the fix ships, or 90 days, whichever is first, agreed with you |

Reporters are credited unless they ask not to be. There is no paid bug bounty.

## Supported versions

Pre-release: only the latest release and the `main` branch receive fixes.

## Scope

In scope: the server code, the Docker image and compose file, the admin CLI, and the
app-facing protocol in `docs/PROTOCOL.md`.

Especially interesting: pairing without a valid code; using or forging a device token; reading
or writing another device's transactions; storing fields outside the `SyncTransaction`
allow-list; bypassing the LAN-only check; financial data or tokens in logs; escaping the
container's restrictions.

Out of scope, by design (see [`docs/THREAT_MODEL.md`](docs/THREAT_MODEL.md)):

- reading plain-HTTP traffic on the owner's LAN when TLS is not configured;
- anything that needs root or Docker access on the host, which already controls the database;
- deployments exposed to the internet, which the project does not support;
- the Android app, which has its own policy in
  [kryoware/notifly](https://github.com/kryoware/notifly/blob/master/SECURITY.md).
