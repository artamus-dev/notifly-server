import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const image = process.argv[2] ?? 'notifly-server:local';
const name = `notifly-smoke-${randomUUID()}`;
const volume = `${name}-data`;
const docker = (...args) =>
  execFileSync('docker', args, {
    encoding: 'utf8',
    timeout: 120_000,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
const keyDir = mkdtempSync(join(tmpdir(), 'notifly-smoke-'));
const keyFile = join(keyDir, 'database.key');
// World-readable so the container's non-root user can read the bind mount; the 0700 temp dir keeps it private on the host.
writeFileSync(keyFile, randomBytes(36).toString('base64'), { mode: 0o644 });
const agent = new https.Agent({ rejectUnauthorized: false });
let hostPort;

// Self-signed loopback cert: verification is off, so never send anything real.
function get(path, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.request(
      { host: '127.0.0.1', port: hostPort, path, method, headers, agent, timeout: 5000 },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({ status: res.statusCode, text, json: () => JSON.parse(text) });
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error(`${method} ${path} timed out`)));
    req.on('error', reject);
    req.end(body);
  });
}

async function request(path, { status = 200, token, body, method = 'GET' } = {}) {
  const response = await get(`/api${path}`, {
    method,
    headers: {
      ...(token && { Authorization: `Bearer ${token}` }),
      ...(body && { 'Content-Type': 'application/json' }),
    },
    body: body && JSON.stringify(body),
  });
  assert.equal(response.status, status, `${method} ${path} status`);
  return response.status === 204 ? undefined : response.json();
}

function plainHttpRefused() {
  return new Promise((resolve) => {
    const req = http.request({
      host: '127.0.0.1',
      port: hostPort,
      path: '/api/health',
      timeout: 5000,
    });
    req.on('response', (res) => {
      res.resume();
      resolve(false);
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(true));
    req.end();
  });
}

async function ready() {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const state = JSON.parse(docker('inspect', '--format', '{{json .State}}', name));
    assert.equal(state.Running, true, 'container must stay running');
    if (state.Health.Status === 'healthy') {
      hostPort = Number(docker('port', name, '6684/tcp').split(':').at(-1));
      assert.equal((await request('/health')).status, 'ok');
      return;
    }
    assert.notEqual(state.Health.Status, 'unhealthy', 'container health');
    await delay(500);
  }
  throw new Error('Container did not become healthy within 60 seconds');
}

async function start(database = '/data/notifly.db') {
  docker(
    'run',
    '-d',
    '--name',
    name,
    '--read-only',
    '--cap-drop',
    'ALL',
    '--security-opt',
    'no-new-privileges:true',
    '--health-interval=2s',
    '-p',
    '127.0.0.1::6684',
    '-v',
    `${volume}:/data`,
    '--mount',
    `type=bind,source=${keyFile},target=/run/secrets/notifly-db-key,readonly`,
    '-e',
    'NOTIFLY_DATABASE_KEY_FILE=/run/secrets/notifly-db-key',
    '-e',
    'NOTIFLY_MDNS_ENABLED=false',
    '-e',
    'NOTIFLY_SERVER_NAME=[TEST] Docker smoke',
    '-e',
    `NOTIFLY_DATABASE_FILE=${database}`,
    image,
  );
  await ready();
}

let failed = false;
try {
  for (const file of ['compose.yaml', 'compose.desktop.yaml']) {
    const config = JSON.parse(docker('compose', '-f', file, 'config', '--format', 'json'));
    const service = config.services['notifly-server'];
    assert.equal(service.read_only, true);
    assert.ok(service.cap_drop.includes('ALL'));
    assert.ok(service.security_opt.includes('no-new-privileges:true'));
    assert.equal(service.logging.options['max-size'], '10m');
    if (file === 'compose.desktop.yaml') {
      assert.equal(service.network_mode, 'bridge');
      assert.equal(service.environment.NOTIFLY_MDNS_ENABLED, 'false');
    }
  }
  await start();
  assert.equal(await plainHttpRefused(), true, 'plain HTTP must be refused');
  const discovery = await request('/discovery');
  assert.equal(discovery.name, '[TEST] Docker smoke');
  await request('/v1/transactions', { status: 401 });
  const code = docker('exec', name, 'notifly', 'pair').match(
    /Pairing code: ([A-Z0-9]{4}-[A-Z0-9]{4})/,
  );
  assert.ok(code, 'pair CLI must issue a code');
  const { token, server } = await request('/v1/devices', {
    method: 'POST',
    status: 201,
    body: {
      pairingCode: code[1],
      device: {
        name: '[TEST] Docker smoke',
        manufacturer: '[TEST]',
        model: '[TEST]',
        osVersion: '[TEST]',
        appVersion: '[TEST]',
      },
    },
  });
  assert.ok(token, 'pairing must issue a token');
  assert.equal(server.id, discovery.serverId);
  const transaction = {
    id: 1,
    title: '[TEST] Docker transaction',
    amountMinor: 12345,
    currency: 'PHP',
    type: 'EXPENSE',
    category: '[TEST]',
    occurredAtMillis: 1793232000000,
    feeMinor: 0,
  };
  const change = { changeId: 1, transactionId: 1, operation: 'UPSERT', transaction };
  const sync = (body, status = 200) =>
    request('/v1/sync/changes', { method: 'POST', token, body, status });
  assert.equal((await sync({ changes: [change] })).results[0].outcome, 'APPLIED');
  for (const invalid of [
    { amountMinor: 1.5 },
    { amountMinor: 0 },
    { amountMinor: Number.MAX_SAFE_INTEGER + 1 },
    { notes: '[TEST] private' },
  ]) {
    await sync({ changes: [{ ...change, transaction: { ...transaction, ...invalid } }] }, 400);
  }
  const readback = async () => {
    const rows = await request('/v1/transactions', { token });
    assert.equal(rows.items.length, 1);
    assert.equal(rows.items[0].amountMinor, transaction.amountMinor);
    assert.equal(rows.items[0].title, transaction.title);
    assert.equal((await request('/discovery')).serverId, discovery.serverId);
  };
  await readback();
  docker('restart', name);
  await ready();
  await readback();
  docker('exec', name, 'notifly', 'backup', '/data/backups/smoke.db');
  const header = docker(
    'exec',
    name,
    'node',
    '-e',
    "process.stdout.write(require('fs').readFileSync('/data/backups/smoke.db').subarray(0, 15).toString('latin1'))",
  );
  assert.notEqual(header, 'SQLite format 3', 'backup must be encrypted');
  await sync({ changes: [{ changeId: 2, transactionId: 1, operation: 'DELETE' }] });
  assert.equal((await request('/v1/transactions', { token })).items.length, 0);
  await sync({ changes: [change] });
  assert.equal(
    (await request('/v1/transactions', { token })).items.length,
    0,
    'stale retry must not restore deleted data',
  );
  docker('stop', name);
  docker('rm', name);
  await start('/data/backups/smoke.db');
  await readback();
  await request('/v1/devices/me', { method: 'DELETE', token, status: 204 });
  await request('/v1/transactions', { token, status: 401 });
  const shell = await get('/dashboard/');
  assert.equal(shell.status, 200, 'dashboard assets ship in the image');
  assert.ok(shell.text.includes('Administrator token'));
  const credential = docker('exec', name, 'notifly', 'admin-token').match(/nfa_[A-Za-z0-9_-]{43}/);
  assert.ok(credential, 'admin CLI must issue a credential');
  const managed = await request('/v2/admin', { token: credential[0] });
  assert.ok(managed.devices.every((d) => !Object.hasOwn(d, 'tokenHash')));
  process.stdout.write(
    'PASS: Compose isolation, health, discovery, HTTPS-only transport, pairing, auth, sync, validation, restart persistence, encrypted backup recovery, deletion ordering, revocation and dashboard/admin startup\n',
  );
} catch (error) {
  failed = true;
  // Child-process errors include command output; report only the test failure message.
  console.error(error instanceof Error ? error.message.split('\n')[0] : 'Docker smoke test failed');
  process.exitCode = 1;
} finally {
  rmSync(keyDir, { recursive: true, force: true });
  for (const args of [
    ['rm', '-f', name],
    ['volume', 'rm', volume],
  ]) {
    try {
      docker(...args);
    } catch {
      if (!failed) {
        console.error(`Cleanup failed for ${args.at(-1)}`);
        process.exitCode = 1;
      }
    }
  }
}
