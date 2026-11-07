# Quick start: LAN or Tailscale

Run the server on a PC that stays awake. Use a notifly app build with server sync and
manual server address entry; some app releases may not include this client yet.
The default port is TCP 6684. No public port forwarding is needed.

## 1. Start the server

The database is encrypted at rest and a key is required. Create it once:

```sh
mkdir -p secrets && openssl rand -base64 48 > secrets/notifly-db.key
```

Keep the key outside the data directory and your backups. If you lose it, the data cannot
be recovered. An existing plaintext database is encrypted automatically on the first
start with a key.

The server always serves HTTPS. Unless you set `NOTIFLY_TLS_CERT_FILE` and
`NOTIFLY_TLS_KEY_FILE`, it creates a self-signed certificate in `<data dir>/tls/` on first
start and prints its fingerprint, for example `C721 9433 1618 8673 A89E 1E29`.

### Native Node.js (Windows, Linux or macOS)

Install Node.js 26 matching `.node-version`, then run from this checkout:

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run build
node --env-file-if-exists=.env dist/main.js
```

Keep that terminal running. Settings go in an ignored `.env` file in the checkout; add
`NOTIFLY_DATABASE_KEY_FILE=secrets/notifly-db.key` (or `NOTIFLY_DATABASE_KEY`, at least 32
characters). Restart the server after changing it. Data and pairing state live in
`data/notifly.db` by default; keep that directory and back it up. Always run the CLI from the
same checkout with the same environment so it uses the same database and key.

### Docker

Compose mounts `secrets/notifly-db.key` as the secret `notifly_db_key`, so create the key
first. On Linux, run `docker compose up -d --build --wait`.
On Docker Desktop, create `.env` first and set `NOTIFLY_BIND_ADDRESS` to the host's
LAN address (LAN access) or Tailscale IPv4 address (Tailscale access), then run:

```sh
docker compose -f compose.desktop.yaml up -d --build --wait
```

Desktop defaults to localhost if no bind address is configured. To accept both LAN
and Tailscale on Desktop, use `NOTIFLY_BIND_ADDRESS=0.0.0.0` and restrict TCP 6684
with the host firewall. Desktop bridge networking disables automatic discovery.
Keep `NOTIFLY_HOST` unset for native Node/Linux host networking; Desktop Compose
sets it to `0.0.0.0` inside the container.

## 2. Choose your connection

### Without Tailscale: same LAN

Connect the phone to the PC's LAN/Wi-Fi. Find the PC's LAN IPv4 address using
`ipconfig` on Windows or `ip address` on Linux. Allow inbound TCP 6684 from your
trusted LAN through the host firewall. No custom allowed-network setting is needed
for the default private LAN ranges.

In notifly, open Settings, Self-hosted server, and enter `https://192.168.1.10:6684`,
replacing the example address. If the app asks for an API base URL, use
`https://192.168.1.10:6684/api` instead.

Traffic is encrypted with TLS. The default certificate is self-signed, so verify its
fingerprint during pairing (step 3) instead of relying on a certificate authority.

### With Tailscale: at home or away

1. Connect Tailscale on the PC and phone to the same tailnet. On the PC,
   `tailscale status` must report it online; if stopped, run `tailscale up` and
   complete any requested sign-in.
2. Run `tailscale ip -4` on the PC to obtain its Tailscale IPv4 address.
3. Add this line to `.env`. It preserves the default LAN ranges and adds Tailscale:

   ```dotenv
   NOTIFLY_ALLOWED_NETWORKS=10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,169.254.0.0/16,fc00::/7,fe80::/10,100.64.0.0/10
   ```

   A custom list replaces the defaults. For Tailscale-only clients, use just
   `100.64.0.0/10`; loopback remains allowed. You may narrow it to the phone's
   Tailscale IPv4 `/32`. Bind/firewall rules also control where the server is reachable.

4. Restart native Node, or rerun your Compose `up -d --build --wait` command.
5. Allow TCP 6684 from the phone's Tailscale address through the PC firewall and
   your tailnet access policy. Do not open it to the public internet or enable Funnel.
6. Keep Tailscale connected on the phone. Enter `https://100.x.y.z:6684` in notifly,
   using the PC's actual address. Use `/api` only if asked for an API base URL.
   A MagicDNS hostname may replace the address when enabled. Use manual entry;
   LAN mDNS discovery is not the connection method over Tailscale.

Traffic sent to the Tailscale address travels through its encrypted tunnel, including
when the phone uses mobile data. An exit node and subnet router are unnecessary.
Tailscale IPv4 addresses use [100.64.0.0/10](https://tailscale.com/docs/reference/reserved-ip-addresses);
[MagicDNS](https://tailscale.com/docs/features/magicdns) provides device names.

## 3. Pair and sync

Generate a code from a second terminal on the server:

```sh
# Native Node
node --env-file-if-exists=.env dist/cli.js pair
# Docker Linux
docker compose exec notifly-server notifly pair
# Docker Desktop
docker compose -f compose.desktop.yaml exec notifly-server notifly pair
```

The command prints the certificate fingerprint and the pairing code. The fingerprint is
also in the startup log and the dashboard pairing panel. In notifly, choose Check server
and compare the fingerprint it shows with the one printed. Pair only if they match: enter
a device name and the pairing code, then choose Pair. The app then uploads all confirmed
transactions and keeps syncing new changes while it runs. The code is single use and
expires after 10 minutes; generating another invalidates the old one.
After pairing, the app pins the server's certificate key, so replacing `<data dir>/tls/`
requires pairing again. Existing paired phones retain their token when switching addresses
for the same server, provided the certificate is unchanged.
If dashboard administration has been enabled, approve the phone in the dashboard;
only the primary approved device can upload automatic sync batches.

## Troubleshooting and daily use

- From the phone browser, visit `https://<chosen-address>:6684/api/health` and accept the
  self-signed certificate warning. Expect `"status":"ok"`. A timeout suggests an offline PC, firewall, tailnet
  policy or Wi-Fi client isolation. `403` means the socket source address is not
  in the server's allowed networks; check `.env` and restart the server.
- If an IP works but a hostname does not, use the IP and check MagicDNS settings.
- Check `/api/discovery` at the same address to confirm the server identity.
- If pairing expires, generate another code. Do not share codes, tokens or databases.
- Native Node runs until its process exits; it does not automatically start after reboot.
  Docker's restart policy applies while Docker itself is running. Keep the PC awake.
- Back up using `node --env-file-if-exists=.env dist/cli.js backup` or the equivalent
  Docker CLI command. Backups are encrypted with the same database key; store them
  privately, and keep the key separate from them. They contain financial data.
