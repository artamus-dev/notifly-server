import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { Server } from 'node:http';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { appConfig, loadAppConfig } from '../src/config/app.config.js';
import { DevicesService } from '../src/devices/devices.service.js';
import { PairingService } from '../src/devices/pairing.service.js';
import { ManagementService } from '../src/management/management.service.js';

const as = (device: { token: string }) => ({ Authorization: `Bearer ${device.token}` });

describe('dashboard and managed ledger (e2e)', () => {
  let app: NestExpressApplication;
  let http: Server;
  let admin: string;
  const entry = {
    eventId: 'test-event-1',
    title: '[TEST] Manual',
    amountMinor: 12345,
    currency: 'PHP',
    type: 'EXPENSE',
    category: '[TEST] Food',
    occurredAtMillis: Date.now(),
    feeMinor: 0,
  };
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
    admin = app.get(ManagementService).issueAdminToken();
  });
  afterEach(async () => {
    await app.close();
  });
  const auth = () => `Bearer ${admin}`;
  async function pair() {
    const { code } = app.get(PairingService).createCode();
    return (
      await request(http)
        .post('/api/v1/devices')
        .send({ pairingCode: code, device: { name: '[TEST] Device', appVersion: '[TEST]' } })
        .expect(201)
    ).body as { token: string; device: { id: string } };
  }
  async function primary() {
    const device = await pair();
    await request(http)
      .post(`/api/v2/admin/devices/${device.device.id}/approve`)
      .set('Authorization', auth())
      .expect(201);
    return device;
  }
  it('serves a dashboard shell with a self-only CSP and protects all admin data', async () => {
    const response = await request(http).get('/dashboard/').expect(200);
    expect(response.text).toContain('Administrator token');
    expect(response.headers['content-security-policy']).toContain("script-src 'self'");
    await request(http).get('/api/v2/admin').expect(401);
    await request(http).get('/api/v2/admin').set('Authorization', auth()).expect(200);
    const device = await pair();
    await request(http)
      .get('/api/v2/admin')
      .set('Authorization', `Bearer ${device.token}`)
      .expect(401);
  });
  it('blocks pending devices and protects the primary through HTTP and shared CLI service', async () => {
    const device = await pair();
    await request(http)
      .get('/api/v2/ledger')
      .set('Authorization', `Bearer ${device.token}`)
      .expect(403);
    await request(http)
      .post(`/api/v2/admin/devices/${device.device.id}/approve`)
      .set('Authorization', auth())
      .expect(201);
    await request(http)
      .delete(`/api/v2/admin/devices/${device.device.id}`)
      .set('Authorization', auth())
      .expect(409);
    await request(http)
      .delete('/api/v1/devices/me')
      .set('Authorization', `Bearer ${device.token}`)
      .expect(409);
    expect(() => app.get(DevicesService).revoke(device.device.id)).toThrow('protected');
    const overview = await request(http).get('/api/v2/admin').set('Authorization', auth());
    expect(overview.body.devices[0]).toMatchObject({
      primary: true,
      status: 'linked',
      recentlySeen: true,
    });
    expect(JSON.stringify(overview.body)).not.toContain('tokenHash');
  });
  it('lets approved secondary devices create manual entries but never sync over v1', async () => {
    const main = await primary();
    const secondary = await pair();
    await request(http)
      .post(`/api/v2/admin/devices/${secondary.device.id}/approve`)
      .set('Authorization', auth())
      .expect(201);
    const sync = { changes: [{ changeId: 1, transactionId: 1, operation: 'DELETE' }] };
    await request(http)
      .post('/api/v1/sync/changes')
      .set('Authorization', `Bearer ${secondary.token}`)
      .send(sync)
      .expect(403);
    await request(http)
      .post('/api/v1/sync/changes')
      .set('Authorization', `Bearer ${main.token}`)
      .send(sync)
      .expect(200);
    await request(http)
      .post('/api/v2/ledger')
      .set('Authorization', `Bearer ${secondary.token}`)
      .send(entry)
      .expect(201);
    const ledger = await request(http)
      .get('/api/v2/ledger')
      .set('Authorization', `Bearer ${main.token}`)
      .expect(200);
    expect(ledger.body.items[0].amountMinor).toBe(12345);
    await request(http)
      .delete(`/api/v2/admin/devices/${secondary.device.id}`)
      .set('Authorization', auth())
      .expect(200);
    await request(http)
      .post('/api/v2/ledger')
      .set('Authorization', `Bearer ${secondary.token}`)
      .send(entry)
      .expect(401);
  });
  it('syncs both ways between approved devices and refuses the rest', async () => {
    const main = await primary();
    const second = await pair();
    const me = async (device: { token: string }) =>
      (await request(http).get('/api/v1/devices/me').set(as(device)).expect(200)).body.syncMode;
    const url = '/api/v3/sync/changes';
    expect(await me(second)).toBe('WAITING');
    await request(http).get(url).set(as(second)).expect(403);
    await request(http)
      .post(`/api/v2/admin/devices/${second.device.id}/approve`)
      .set('Authorization', auth())
      .expect(201);
    expect(await me(second)).toBe('TWO_WAY');

    const { eventId: _, ...transaction } = entry;
    const change = {
      changeId: 1,
      syncId: '3f0c2f5e-8f0b-4b57-9d5a-6a1f1c1f2b3c',
      baseRevision: 0,
      operation: 'UPSERT',
      transaction,
    };
    const push = (device: { token: string }, body: object) =>
      request(http)
        .post(url)
        .set(as(device))
        .send({ changes: [body] });
    for (const body of [
      [],
      [change],
      { ...change, transaction: [] },
      { ...change, transaction: [transaction] },
    ])
      await push(main, body).expect(400);
    expect((await push(main, change).expect(200)).body.results[0]).toEqual({
      changeId: 1,
      syncId: change.syncId,
      outcome: 'APPLIED',
      revision: 1,
    });
    const page = await request(http).get(`${url}?after=0`).set(as(second)).expect(200);
    expect(page.body.rows[0]).toMatchObject({ syncId: change.syncId, transaction });

    for (const invalid of [
      { ...change, transaction: { ...transaction, note: '[TEST] private' } },
      { ...change, transaction: { ...transaction, id: 4 } },
      { ...change, transaction: { ...transaction, amountMinor: 2 ** 53 } },
      { ...change, syncId: 'not-an-id' },
      { ...change, operation: 'DELETE', transaction: undefined },
      { ...change, transaction: undefined },
    ])
      await push(second, invalid).expect(400);

    // v1 carries no base revision, so a device that has synced both ways cannot go back to it.
    await request(http)
      .post('/api/v1/sync/changes')
      .set(as(main))
      .send({ changes: [{ changeId: 2, transactionId: 1, operation: 'DELETE' }] })
      .expect(409);

    await request(http)
      .delete(`/api/v2/admin/devices/${second.device.id}`)
      .set('Authorization', auth())
      .expect(200);
    await request(http).get(url).set(as(second)).expect(401);
  });
  it('syncs other currencies over v3, including an edit of a row first uploaded over v1', async () => {
    const main = await primary();
    const { eventId: _, ...transaction } = entry;
    await request(http)
      .post('/api/v1/sync/changes')
      .set(as(main))
      .send({
        changes: [
          {
            changeId: 1,
            transactionId: 1,
            operation: 'UPSERT',
            transaction: { ...transaction, id: 1 },
          },
        ],
      })
      .expect(200);
    const url = '/api/v3/sync/changes';
    const rows = async () => (await request(http).get(url).set(as(main)).expect(200)).body.rows;
    const [first] = await rows();
    const added = ['USD', 'JPY', 'KWD'].map((currency, i) => ({
      changeId: i + 3,
      syncId: `3f0c2f5e-8f0b-4b57-9d5a-6a1f1c1f2b3${i}`,
      baseRevision: 0,
      operation: 'UPSERT',
      transaction: { ...transaction, currency, amountMinor: 12_345 },
    }));

    for (const currency of ['XXX', 'usd'])
      await request(http)
        .post(url)
        .set(as(main))
        .send({
          changes: [added[0], { ...added[1], transaction: { ...transaction, currency } }],
        })
        .expect(400);
    expect(await rows()).toHaveLength(1);

    const edit = {
      changeId: 2,
      syncId: first.syncId,
      baseRevision: first.revision,
      operation: 'UPSERT',
      transaction: { ...transaction, currency: 'USD' },
    };
    const { body } = await request(http)
      .post(url)
      .set(as(main))
      .send({ changes: [edit, ...added] })
      .expect(200);
    expect(body.results.map((r: { outcome: string }) => r.outcome)).toEqual(
      Array(4).fill('APPLIED'),
    );
    expect((await rows()).map((r: { transaction: object }) => r.transaction)).toEqual(
      [edit, ...added].map((c) => c.transaction),
    );
    const v1 = await request(http).get('/api/v1/transactions').set(as(main)).expect(200);
    expect(v1.body.items).toEqual([{ ...transaction, id: 1, currency: 'USD' }]);
  });
  it('keeps manual and webhook entries in pesos only', async () => {
    const main = await primary();
    const hook = (
      await request(http)
        .post('/api/v2/admin/webhooks')
        .set('Authorization', auth())
        .send({ name: '[TEST] Webhook' })
        .expect(201)
    ).body;
    for (const [path, token] of [
      ['/api/v2/admin/ledger', admin],
      ['/api/v2/ledger', main.token],
      [hook.endpoint, hook.token],
    ])
      await request(http)
        .post(path)
        .set('Authorization', `Bearer ${token}`)
        .send({ ...entry, currency: 'USD' })
        .expect(400);
  });
  it('deduplicates webhook retries, rejects changed reuse and revokes credentials', async () => {
    await primary();
    const hook = (
      await request(http)
        .post('/api/v2/admin/webhooks')
        .set('Authorization', auth())
        .send({ name: '[TEST] Webhook' })
        .expect(201)
    ).body;
    const send = (body = entry) =>
      request(http).post(hook.endpoint).set('Authorization', `Bearer ${hook.token}`).send(body);
    await request(http).post(hook.endpoint).send(entry).expect(401);
    expect((await send().expect(200)).body.duplicate).toBe(false);
    expect((await send().expect(200)).body.duplicate).toBe(true);
    await send({ ...entry, amountMinor: 999 }).expect(409);
    await request(http)
      .get('/api/v2/admin')
      .set('Authorization', `Bearer ${hook.token}`)
      .expect(401);
    const list = await request(http).get('/api/v2/admin/webhooks').set('Authorization', auth());
    expect(JSON.stringify(list.body)).not.toContain(hook.token);
    expect(JSON.stringify(list.body)).not.toContain('tokenHash');
    await request(http)
      .delete(`/api/v2/admin/webhooks/${hook.id}`)
      .set('Authorization', auth())
      .expect(200);
    await send().expect(401);
  });
  it('retains strict money and private-field validation for manual and webhook entries', async () => {
    await primary();
    for (const invalid of [
      { amountMinor: 0 },
      { amountMinor: 1.2 },
      { amountMinor: Number.MAX_SAFE_INTEGER + 1 },
      { notes: '[TEST]' },
      { type: 'EXPENSE', feeMinor: 1 },
    ]) {
      await request(http)
        .post('/api/v2/admin/ledger')
        .set('Authorization', auth())
        .send({ ...entry, ...invalid })
        .expect(400);
    }
    await request(http)
      .get('/api/v2/admin/insights?timeZone=invalid-zone')
      .set('Authorization', auth())
      .expect(400);
    await request(http)
      .get('/api/v2/admin/insights?period=7')
      .set('Authorization', auth())
      .expect(200);
  });
  it('rotates administrator credentials and never accepts them as device tokens', async () => {
    const previous = admin;
    admin = app.get(ManagementService).issueAdminToken();
    await request(http).get('/api/v2/admin').set('Authorization', `Bearer ${previous}`).expect(401);
    await request(http).get('/api/v2/admin').set('Authorization', auth()).expect(200);
    await request(http).get('/api/v1/transactions').set('Authorization', auth()).expect(401);
  });
});
