// Isolated counterpart to the app's tools/verify_server_sync.py; never opens the real database.
import { NestFactory } from '@nestjs/core';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { AppModule } from '../dist/app.module.js';
import { configureApp } from '../dist/app.setup.js';
import { loadAppConfig } from '../dist/config/app.config.js';
import { ManagementService } from '../dist/management/management.service.js';
import { loadOrCreateTls } from '../dist/server/tls.js';

const port = Number(process.argv[2] ?? 16684);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid test port');
const credentials = resolve(process.argv[3] ?? 'temp/android-integration-admin.json');
const dataDir = mkdtempSync(join(tmpdir(), 'notifly-it-'));
const tls = await loadOrCreateTls({ dataDir, tls: undefined });
process.env.NOTIFLY_DATA_DIR = dataDir;
process.env.NOTIFLY_DATABASE_FILE = ':memory:';
process.env.NOTIFLY_MDNS_ENABLED = 'false';
process.env.NOTIFLY_PORT = String(port);
process.env.NOTIFLY_HOST = '127.0.0.1';
process.env.NOTIFLY_SERVER_NAME = '[TEST] Android integration';
const app = await NestFactory.create(AppModule, {
  logger: false,
  httpsOptions: { cert: tls.cert, key: tls.key },
});
configureApp(app, loadAppConfig());
const token = app.get(ManagementService).issueAdminToken();
await app.listen(port, '127.0.0.1');
mkdirSync(dirname(credentials), { recursive: true });
writeFileSync(
  credentials,
  JSON.stringify({ token, pid: process.pid, fingerprint: tls.fingerprint }),
  {
    mode: 0o600,
    flag: 'wx',
  },
);
console.error(`[TEST] isolated in-memory server listening on https://127.0.0.1:${port}`);
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    await app.close();
    rmSync(dataDir, { recursive: true, force: true });
    process.exit();
  });
}
