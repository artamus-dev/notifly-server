import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Server } from 'node:http';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { appConfig, loadAppConfig } from '../src/config/app.config.js';
import { PairingService } from '../src/devices/pairing.service.js';

const transaction = {
  id: 1,
  title: '[TEST] Jollibee',
  amountMinor: 25_000,
  currency: 'PHP',
  type: 'EXPENSE',
  category: 'Food',
  occurredAtMillis: 1_761_638_400_000,
};

describe('notifly server (e2e)', () => {
  let app: NestExpressApplication;
  let http: Server;

  beforeEach(async () => {
    const config = loadAppConfig({
      NOTIFLY_DATABASE_FILE: ':memory:',
      NOTIFLY_MDNS_ENABLED: 'false',
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(appConfig.KEY)
      .useValue(config)
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app, config);
    await app.init();
    http = app.getHttpServer();
  });

  afterEach(async () => {
    await app.close();
  });

  async function pair(name = '[TEST] Pixel'): Promise<string> {
    const { code } = app.get(PairingService).createCode();
    const response = await request(http)
      .post('/api/v1/devices')
      .send({ pairingCode: code, device: { name, appVersion: '0.12.0' } })
      .expect(201);
    return response.body.token as string;
  }

  const pairWithWrongCode = () =>
    request(http)
      .post('/api/v1/devices')
      .send({ pairingCode: '0000-0000', device: { name: '[TEST] Pixel', appVersion: '0.12.0' } });

  it('reports health without authentication', async () => {
    await request(http)
      .get('/api/health')
      .expect(200)
      .expect({
        status: 'ok',
        info: { database: { status: 'up' } },
        error: {},
        details: { database: { status: 'up' } },
      });
  });

  it('identifies itself for discovery', async () => {
    const { body } = await request(http).get('/api/discovery').expect(200);

    expect(body).toEqual({
      serverId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      name: 'Notifly',
      version: expect.any(String),
      apiVersions: ['1', '2', '3'],
    });
  });

  it('sends API-appropriate security headers', async () => {
    const { headers } = await request(http).get('/api/health');

    expect(headers['x-powered-by']).toBeUndefined();
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['content-security-policy']).toBe("default-src 'none';frame-ancestors 'none'");
    expect(headers['strict-transport-security']).toBeUndefined();
  });

  it('requires a device token everywhere else', async () => {
    const response = await request(http).get('/api/v1/transactions').expect(401);
    expect(response.headers['www-authenticate']).toBe('Bearer realm="notifly"');

    await request(http)
      .get('/api/v1/transactions')
      .set('Authorization', `Bearer nfy_${'a'.repeat(43)}`)
      .expect(401);
  });

  it('pairs, syncs and lists transactions', async () => {
    const token = await pair();
    const auth = { Authorization: `Bearer ${token}` };

    const me = await request(http).get('/api/v1/devices/me').set(auth).expect(200);
    expect(me.body).toMatchObject({
      name: '[TEST] Pixel',
      appVersion: '0.12.0',
      syncMode: 'UPLOAD_ONLY',
    });
    expect(me.body.syncCurrencies).toHaveLength(21);
    expect(me.body.syncCurrencies).toEqual(expect.arrayContaining(['PHP', 'USD', 'JPY', 'KWD']));
    // Without an administrator there is no approval step, so the ledger is not handed out.
    await request(http).get('/api/v3/sync/changes').set(auth).expect(403);

    const sync = await request(http)
      .post('/api/v1/sync/changes')
      .set(auth)
      .send({
        changes: [
          { changeId: 10, transactionId: 1, operation: 'UPSERT', transaction },
          { changeId: 11, transactionId: 2, operation: 'DELETE' },
        ],
      })
      .expect(200);
    expect(sync.body).toEqual({
      results: [
        { changeId: 10, transactionId: 1, outcome: 'APPLIED' },
        { changeId: 11, transactionId: 2, outcome: 'APPLIED' },
      ],
    });

    const list = await request(http).get('/api/v1/transactions').set(auth).expect(200);
    expect(list.body).toEqual({ items: [{ ...transaction, feeMinor: 0 }], nextAfter: null });
  });

  it('rejects fields outside the allow-list without storing anything', async () => {
    const auth = { Authorization: `Bearer ${await pair()}` };

    const response = await request(http)
      .post('/api/v1/sync/changes')
      .set(auth)
      .send({
        changes: [
          {
            changeId: 1,
            transactionId: 1,
            operation: 'UPSERT',
            transaction: { ...transaction, note: 'device-only note' },
          },
        ],
      })
      .expect(400);

    expect(response.body.message).toEqual(['changes.0.transaction.property note should not exist']);
    expect(JSON.stringify(response.body)).not.toContain('device-only note');
    const list = await request(http).get('/api/v1/transactions').set(auth).expect(200);
    expect(list.body.items).toEqual([]);
  });

  it('keeps other currencies in their own minor units and rejects unknown codes', async () => {
    const auth = { Authorization: `Bearer ${await pair()}` };
    const rows = ['USD', 'JPY', 'KWD'].map((currency, i) => ({
      ...transaction,
      id: i + 1,
      currency,
      amountMinor: 12_345,
      feeMinor: 0,
    }));
    const upload = (items: typeof rows) =>
      request(http)
        .post('/api/v1/sync/changes')
        .set(auth)
        .send({
          changes: items.map((row) => ({
            changeId: row.id,
            transactionId: row.id,
            operation: 'UPSERT',
            transaction: row,
          })),
        });
    const list = async () =>
      (await request(http).get('/api/v1/transactions').set(auth).expect(200)).body.items;

    for (const currency of ['XXX', 'usd'])
      await upload([rows[0]!, { ...rows[1]!, currency }]).expect(400);
    expect(await list()).toEqual([]);

    await upload(rows).expect(200);
    expect(await list()).toEqual(rows);
  });

  it('rejects wrong pairing codes', async () => {
    app.get(PairingService).createCode();

    await pairWithWrongCode().expect(403);
  });

  it('rate-limits pairing attempts', async () => {
    for (let i = 0; i < 5; i++) await pairWithWrongCode().expect(403);

    await pairWithWrongCode().expect(429);
  });

  it('stops accepting a device token after unpairing', async () => {
    const auth = { Authorization: `Bearer ${await pair()}` };

    await request(http).delete('/api/v1/devices/me').set(auth).expect(204);

    await request(http).get('/api/v1/devices/me').set(auth).expect(401);
  });

  it('serves app endpoints only under a version prefix', async () => {
    await request(http).get('/api/transactions').expect(404);
    await request(http).get('/api/v2/transactions').expect(404);
  });
});
