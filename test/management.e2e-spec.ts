import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { appConfig, loadAppConfig } from '../src/config/app.config.js';
import { DevicesService } from '../src/devices/devices.service.js';
import { PairingService } from '../src/devices/pairing.service.js';
import { LedgerService } from '../src/ledger/ledger.service.js';
import { ManagementService } from '../src/management/management.service.js';
import { TransactionType } from '../src/transactions/transaction-type.js';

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
  const items = async (path: string, token: string) =>
    (await request(http).get(path).set('Authorization', `Bearer ${token}`).expect(200)).body.items;
  const sendImport = (path: string, body: object) =>
    request(http).post(`/api/v2/admin/imports${path}`).set('Authorization', auth()).send(body);
  const accuracy = async () =>
    (
      await request(http)
        .get('/api/v2/admin/imports/accuracy')
        .set('Authorization', auth())
        .expect(200)
    ).body.types;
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
    expect(response.text).toContain('vendor/markdown-it/markdown-it.umd.min.js');
    const markdown = await request(http)
      .get('/dashboard/vendor/markdown-it/markdown-it.umd.min.js')
      .expect(200);
    expect(markdown.headers['content-type']).toMatch(/javascript/);
    expect(markdown.headers['content-security-policy']).toContain("script-src 'self'");
    await request(http).get('/dashboard/markdown.js').expect(200);
    await request(http).get('/api/v2/admin').expect(401);
    await request(http).get('/api/v2/admin').set('Authorization', auth()).expect(200);
    const device = await pair();
    await request(http)
      .get('/api/v2/admin')
      .set('Authorization', `Bearer ${device.token}`)
      .expect(401);
  });
  it('returns exact category MoM aggregates through the authenticated Insights endpoint', async () => {
    await primary();
    for (const { month, amountMinor } of [
      { month: 0, amountMinor: 10000 },
      { month: 1, amountMinor: 12000 },
    ]) {
      await request(http)
        .post('/api/v2/admin/ledger')
        .set('Authorization', auth())
        .send({
          ...entry,
          eventId: `test-mom-${month}`,
          category: '[TEST] Subscriptions',
          amountMinor,
          occurredAtMillis: Date.UTC(2024, month, 5),
        })
        .expect(201);
    }
    const response = await request(http)
      .get('/api/v2/admin/insights?period=year&year=2024&timeZone=UTC')
      .set('Authorization', auth())
      .expect(200);
    expect(response.body.monthly).toHaveLength(12);
    expect(response.body.monthly[1]).toMatchObject({
      month: '2024-02',
      from: '2024-02-01',
      to: '2024-02-29',
      complete: true,
      categories: [
        {
          category: '[TEST] Subscriptions',
          amountMinor: 12000,
          previousAmountMinor: 10000,
          changeMinor: 2000,
          changePercent: 20,
        },
      ],
    });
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
  it('lets a phone that is still waiting for approval unpair itself', async () => {
    const { token } = await pair();
    const headers = { Authorization: `Bearer ${token}` };
    await request(http).get('/api/v2/ledger').set(headers).expect(403);
    await request(http).delete('/api/v1/devices/me').set(headers).expect(204);
    await request(http).get('/api/v1/devices/me').set(headers).expect(401);
  });
  it('moves the primary role to another ledger phone so a lost one can be revoked', async () => {
    const lost = await primary();
    const next = await pair();
    const makePrimary = (id: string) =>
      request(http).post(`/api/v2/admin/devices/${id}/primary`).set('Authorization', auth());
    const approve = (access: string) =>
      request(http)
        .post(`/api/v2/admin/devices/${next.device.id}/approve`)
        .set('Authorization', auth())
        .send({ access });

    await makePrimary(randomUUID()).expect(404);
    await makePrimary(next.device.id).expect(409);
    await approve('HOUSEHOLD').expect(201);
    await makePrimary(next.device.id).expect(409);
    await approve('LEDGER').expect(201);
    await request(http)
      .post(`/api/v2/admin/devices/${next.device.id}/primary`)
      .set('Authorization', `Bearer ${lost.token}`)
      .expect(401);
    await makePrimary(next.device.id).expect(201);

    await request(http)
      .delete(`/api/v2/admin/devices/${lost.device.id}`)
      .set('Authorization', auth())
      .expect(200);
    await request(http)
      .get('/api/v2/ledger')
      .set('Authorization', `Bearer ${lost.token}`)
      .expect(401);
    await makePrimary(lost.device.id).expect(404);
    await request(http)
      .delete(`/api/v2/admin/devices/${next.device.id}`)
      .set('Authorization', auth())
      .expect(409);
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
  it('shows synced account names as flows to the administrator only', async () => {
    const main = await primary();
    const names = { accountName: '[TEST] BPI', toAccountName: '[TEST] GCash' };
    const { eventId: _, ...plain } = entry;
    const transaction = {
      ...plain,
      ...names,
      type: 'TRANSFER',
      feeMinor: 1500,
      occurredAtMillis: Date.UTC(2024, 1, 29),
    };
    const change = { changeId: 1, syncId: randomUUID(), baseRevision: 0, operation: 'UPSERT' };
    await request(http)
      .post('/api/v3/sync/changes')
      .set(as(main))
      .send({ changes: [{ ...change, transaction }] })
      .expect(200);
    const read = (query: string) =>
      request(http).get(`/api/v2/admin/cash-flow?${query}`).set('Authorization', auth());

    const { body } = await read('from=2024-02-29&to=2024-02-29&timeZone=UTC').expect(200);
    expect(body.flows).toEqual([
      {
        fromAccount: names.accountName,
        toAccount: names.toAccountName,
        amountMinor: 12345,
        feeMinor: 1500,
        transfers: 1,
      },
    ]);
    expect(body.items).toMatchObject([{ title: entry.title, ...names }]);
    expect((await read('from=2024-03-01&to=2024-03-31').expect(200)).body.items).toEqual([]);
    for (const query of [
      '',
      'from=2024-02-01',
      'from=2023-02-29&to=2024-02-29',
      'from=2024-02&to=2024-03',
      'from=2024-03-01&to=2024-02-01',
      'from=2024-02-01&to=2024-02-29&timeZone=Mars/Base',
    ])
      await read(query).expect(400);
    const url = '/api/v2/admin/cash-flow?from=2024-02-01&to=2024-02-29';
    await request(http).get(url).expect(401);
    await request(http).get(url).set(as(main)).expect(401);
    // Only the server owner's own entries may name accounts.
    const named = { ...entry, accountName: '[TEST] BPI' };
    await request(http).post('/api/v2/ledger').set(as(main)).send(named).expect(400);
    const hook = (
      await request(http)
        .post('/api/v2/admin/webhooks')
        .set('Authorization', auth())
        .send({ name: '[TEST] Webhook' })
        .expect(201)
    ).body;
    await request(http)
      .post(hook.endpoint)
      .set('Authorization', `Bearer ${hook.token}`)
      .send(named)
      .expect(400);
    await request(http)
      .post('/api/v2/admin/ledger')
      .set('Authorization', auth())
      .send(named)
      .expect(201);
    expect((await read('from=1970-01-01&to=2100-01-01').expect(200)).body.items).toContainEqual(
      expect.objectContaining({ accountName: '[TEST] BPI', type: 'EXPENSE' }),
    );
  });
  it('lets only the administrator edit and delete ledger entries', async () => {
    const main = await primary();
    const { eventId: _, ...plain } = entry;
    const url = '/api/v2/admin/ledger/changes';
    const send = (change: object) =>
      request(http)
        .post(url)
        .set('Authorization', auth())
        .send({ changes: [change] });
    const list = async (query = '') =>
      (
        await request(http)
          .get(`/api/v2/admin/ledger${query}`)
          .set('Authorization', auth())
          .expect(200)
      ).body;
    await request(http)
      .post('/api/v2/admin/ledger')
      .set('Authorization', auth())
      .send(entry)
      .expect(201);
    const [{ id, revision, locked }] = (await list()).items;
    expect(locked).toBe(false);
    const change = {
      id,
      revision,
      entry: { ...plain, title: '[TEST] Fixed', accountName: '[TEST] BPI' },
    };
    await request(http)
      .post(url)
      .send({ changes: [change] })
      .expect(401);
    await request(http)
      .post(url)
      .set(as(main))
      .send({ changes: [change] })
      .expect(401);
    for (const bad of [
      { id, revision },
      { ...change, entry: [] },
      { ...change, entry: { ...plain, note: '[TEST]' } },
      { ...change, entry: { ...plain, amountMinor: 0 } },
      { ...change, entry: { ...plain, currency: 'USD' } },
      { ...change, revision: 0 },
    ])
      await send(bad).expect(400);
    await send({ ...change, id: randomUUID() }).expect(404);

    const [edited] = (await send(change).expect(200)).body.results;
    expect(edited).toEqual({ id, outcome: 'APPLIED', revision: revision + 1 });
    expect((await list()).items).toMatchObject([
      { title: '[TEST] Fixed', accountName: '[TEST] BPI' },
    ]);
    const gone = await send({ id, revision: edited.revision, entry: null }).expect(200);
    expect(gone.body.results[0].outcome).toBe('APPLIED');
    expect((await list()).total).toBe(0);
  });
  it('refuses a retried entry whose account name changed, until the entry is edited', async () => {
    await primary();
    const add = (accountName: string) =>
      request(http)
        .post('/api/v2/admin/ledger')
        .set('Authorization', auth())
        .send({ ...entry, accountName });
    const { id } = (await add('[TEST] BPI').expect(201)).body;
    expect((await add('[TEST] BPI').expect(201)).body).toEqual({ id, duplicate: true });
    await add('[TEST] Maya').expect(409);
    const { eventId: _, ...plain } = entry;
    app
      .get(LedgerService)
      .edit(
        [{ id, revision: 1, entry: { ...plain, type: TransactionType.EXPENSE } }],
        new Date(Date.now() + 1),
      );
    expect((await add('[TEST] BPI').expect(201)).body).toEqual({ id, duplicate: true });
  });

  it('returns the whole ledger only when asked', async () => {
    const main = await primary();
    const management = app.get(ManagementService);
    for (let i = 0; i < 201; i++)
      management.addEntry('admin', {
        ...entry,
        type: TransactionType.EXPENSE,
        eventId: `test-${i}`,
      });
    expect(await items('/api/v2/admin/ledger', admin)).toHaveLength(200);
    expect(await items('/api/v2/admin/ledger?all=true', admin)).toHaveLength(201);
    const forPhone = await items('/api/v2/ledger', main.token);
    expect(forPhone).toHaveLength(200);
    expect(forPhone[0]).not.toHaveProperty('revision');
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

  describe('file imports', () => {
    const fileId = '3f0c2f5e-8f0b-4b57-9d5a-6a1f1c1f2b3c';
    const { eventId: _, ...transaction } = entry;
    const row = (n: number, extra: object = {}) => ({
      row: n,
      outcome: 'READ',
      fixed: [] as string[],
      entry: transaction,
      ...extra,
    });
    const file = (rows: object[], extra: object = {}) => ({
      id: fileId,
      source: 'GCash',
      kind: 'RECEIPT',
      format: 'IMAGE',
      rows,
      ...extra,
    });
    afterEach(() => {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    });

    it('adds reviewed rows once, scores them once and offers them to phones', async () => {
      const device = await primary();
      const body = {
        files: [
          file([
            row(0),
            row(1, { fixed: ['category'] }),
            row(2, { fixed: ['date', 'title'] }),
            row(3, { outcome: 'MISSED' }),
            row(4, { outcome: 'INVENTED', entry: undefined }),
          ]),
        ],
      };
      expect((await sendImport('', body).expect(201)).body).toEqual({ added: 4 });
      expect((await sendImport('', body).expect(201)).body).toEqual({ added: 0 });
      expect(await accuracy()).toEqual([
        expect.objectContaining({
          source: 'GCash',
          files: 1,
          rows: 5,
          accuracyPercent: null,
          missed: 1,
          invented: 1,
          fixed: { date: 1, title: 1, amount: 0, fee: 0, type: 0, category: 1 },
        }),
      ]);
      const changes = await request(http).get('/api/v3/sync/changes').set(as(device)).expect(200);
      expect(changes.body.rows).toHaveLength(4);
    });

    it('scores a type across spellings once it has 20 rows', async () => {
      await primary();
      const rows = Array.from({ length: 19 }, (_unused, n) => row(n));
      await sendImport('', { files: [file(rows)] }).expect(201);
      expect((await accuracy())[0].accuracyPercent).toBeNull();
      const second = file([row(0, { fixed: ['amount'] })], {
        id: '7b1d7c55-9a0e-4f0e-8a53-0d2f4b6c8e10',
        source: ' gcash ',
      });
      await sendImport('', { files: [second] }).expect(201);
      expect(await accuracy()).toEqual([
        expect.objectContaining({ files: 2, rows: 20, accuracyPercent: 95 }),
      ]);
    });

    it('stores nothing when any row is invalid or no primary device exists', async () => {
      await sendImport('', { files: [file([row(0)])] }).expect(409);
      await primary();
      const bad = [
        row(1, { entry: { ...transaction, amountMinor: 1.5 } }),
        row(1, { entry: undefined }),
        row(1, { entry: { ...transaction, note: '[TEST] private' } }),
        row(1, { fixed: ['notes'] }),
        row(1, { entry: { ...transaction, currency: 'USD' } }),
      ];
      for (const invalid of bad)
        await sendImport('', { files: [file([row(0), invalid])] }).expect(400);
      const conflicting = row(0, { entry: { ...transaction, amountMinor: 1 } });
      await sendImport('', { files: [file([row(0), conflicting])] }).expect(409);
      const ledger = await request(http).get('/api/v2/admin/ledger').set('Authorization', auth());
      expect(ledger.body.total).toBe(0);
      expect(await accuracy()).toEqual([]);
    });

    it('finds duplicates in the shared ledger', async () => {
      await primary();
      await sendImport('', { files: [file([row(0)])] }).expect(201);
      const { category: _category, ...movement } = transaction;
      const candidate = { file: 0, ...movement };
      const { body } = await sendImport('/matches', { candidates: [candidate, candidate] }).expect(
        200,
      );
      expect(body.matches).toEqual([
        expect.objectContaining({ in: 'LEDGER', title: movement.title }),
        null,
      ]);
    });

    it('never matches a peso row to an entry in another currency', async () => {
      const device = await primary();
      const dollars = { ...transaction, id: 1, currency: 'USD' };
      const change = { changeId: 1, transactionId: 1, operation: 'UPSERT', transaction: dollars };
      await request(http)
        .post('/api/v1/sync/changes')
        .set(as(device))
        .send({ changes: [change] })
        .expect(200);
      const { category: _category, ...movement } = transaction;
      const candidate = { file: 0, ...movement };
      const { body } = await sendImport('/matches', { candidates: [candidate] }).expect(200);
      expect(body.matches).toEqual([null]);
      await sendImport('/matches', { candidates: [{ ...candidate, currency: 'USD' }] }).expect(400);
    });

    it('reads a large page for the administrator only', async () => {
      const page = {
        source: 'GCash',
        kind: 'RECEIPT',
        period: '',
        transactions: [
          {
            date: '2026-11-14',
            time: '',
            title: '[TEST]',
            amount: '96.00',
            fee: '',
            type: 'EXPENSE',
            category: 'Food',
          },
        ],
      };
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockImplementation(async () =>
          Response.json({ choices: [{ message: { content: JSON.stringify(page) } }] }),
        );
      vi.stubGlobal('fetch', fetchMock);
      vi.stubEnv('NOTIFLY_AI_PROVIDER', 'openai');
      vi.stubEnv('NOTIFLY_AI_MODEL', '[TEST] model');
      vi.stubEnv('NOTIFLY_AI_BASE_URL', 'http://127.0.0.1:11434/v1/');
      const image = `data:image/jpeg;base64,${'A'.repeat(2_000_000)}`;
      const body = { image, today: '2026-12-22', source: 'GCash', period: 'Nov 2026' };
      await request(http).post('/api/v2/admin/imports/read').send(body).expect(401);
      const read = await sendImport('/read', body).expect(200);
      expect(read.body.candidates[0]).toMatchObject({ amountMinor: 9600, date: '2026-11-14' });
      const later = await sendImport('/read?page=2', { ...body, kind: 'CARD_STATEMENT' });
      expect(later.body.kind).toBe('CARD_STATEMENT');
      await sendImport('/read', { ...body, kind: 'OTHER' }).expect(400);
      await sendImport('/read', { ...body, image: 'https://example.invalid/a.jpg' }).expect(400);
      await sendImport('/matches', { candidates: [], padding: image }).expect(413);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('serves the PDF reader but nothing else from its package', async () => {
      await request(http).get('/dashboard/pdfjs/legacy/build/pdf.min.mjs').expect(200);
      await request(http).get('/dashboard/pdfjs/package.json').expect(404);
    });
  });
});
