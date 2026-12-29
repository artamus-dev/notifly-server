import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { appConfig, loadAppConfig } from '../src/config/app.config.js';
import { DevicesService } from '../src/devices/devices.service.js';
import { PairingService } from '../src/devices/pairing.service.js';
import { ManagementService } from '../src/management/management.service.js';
import { createOpenApiDocument } from '../src/swagger.js';

const transaction = {
  title: '[TEST] Groceries',
  amountMinor: 25_000,
  currency: 'PHP',
  type: 'EXPENSE',
  category: '[TEST] Food',
  occurredAtMillis: 1_761_638_400_000,
};
const upsert = (changed: object = {}) => ({
  changeId: randomUUID(),
  syncId: randomUUID(),
  operation: 'UPSERT',
  transaction: { ...transaction, ...changed },
});

describe('household ledgers (e2e)', () => {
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

  const pair = () =>
    app.get(PairingService).pair(app.get(PairingService).createCode().code, {
      name: '[TEST] Phone',
      appVersion: '[TEST]',
    });
  function phone(access: 'LEDGER' | 'HOUSEHOLD' = 'HOUSEHOLD'): string {
    const { device, token } = pair();
    app.get(DevicesService).approve(device.id, access);
    return token;
  }
  type Method = 'get' | 'post' | 'patch' | 'delete';
  const call = (token: string, method: Method, path: string, body?: object) => {
    const client = request(http);
    return client[method](`/api/v2/${path}`).set('Authorization', `Bearer ${token}`).send(body);
  };

  async function household() {
    app.get(ManagementService).issueAdminToken();
    const owner = phone();
    const { body } = await call(owner, 'post', 'households', {
      name: '[TEST] Home',
      memberName: '[TEST] Owner',
    }).expect(201);
    return { owner, id: body.id as string, memberId: body.memberId as string };
  }
  async function join(owner: string, id: string) {
    const token = phone();
    const invitation = (
      await call(owner, 'post', `households/${id}/invitations`, { role: 'MEMBER' }).expect(201)
    ).body;
    const { verificationCode } = (
      await call(token, 'post', 'household-invitations/accept', {
        token: invitation.token,
        memberName: '[TEST] Guest',
      }).expect(200)
    ).body;
    await call(owner, 'post', `households/${id}/invitations/${invitation.id}/confirm`, {
      code: verificationCode,
    }).expect(200);
    const { memberId } = (await call(token, 'get', `households/${id}`).expect(200)).body;
    return { token, memberId: memberId as string, invitation: invitation.token as string };
  }

  it('keeps household-only phones out of every other device route', async () => {
    app.get(ManagementService).issueAdminToken();
    const allowed: string[] = [];
    const denied: string[] = [];
    for (const [path, item] of Object.entries(createOpenApiDocument(app).paths)) {
      for (const [method, operation] of Object.entries(item)) {
        if (!operation.security?.some((s: object) => 'device' in s)) continue;
        const route = `${method} ${path}`;
        const token = phone(); // a fresh one each time: unpairing is among the routes
        const client = request(http);
        const response = await client[method as Method](path.replaceAll(/\{\w+\}/g, 'x')).set(
          'Authorization',
          `Bearer ${token}`,
        );
        const refused =
          response.status === 403 && /only use household/.test(String(response.body.message));
        (refused ? denied : allowed).push(route);
      }
    }
    expect(denied.sort()).toEqual([
      'get /api/v1/transactions',
      'get /api/v2/ledger',
      'get /api/v3/sync/changes',
      'post /api/v1/sync/changes',
      'post /api/v2/ledger',
      'post /api/v3/sync/changes',
    ]);
    expect(
      allowed.filter((r) => !/\/api\/v2\/household/.test(r) && !r.endsWith('/v1/devices/me')),
    ).toEqual([]);
    expect(allowed.length).toBeGreaterThan(20);
  });

  it('never makes a household-only phone the primary, nor limits the primary', () => {
    app.get(ManagementService).issueAdminToken();
    const devices = app.get(DevicesService);
    phone();
    expect(devices.primaryId()).toBeUndefined();
    phone('LEDGER');
    const primary = devices.primaryId()!;
    expect(primary).toBeDefined();
    expect(() => devices.approve(primary, 'HOUSEHOLD')).toThrow('keeps its ledger access');
    expect(
      app
        .get(ManagementService)
        .deviceList()
        .map((d) => d.permission),
    ).toEqual(['household', 'sync']);
  });

  it('records the access an administrator chooses and defaults to the ledger', async () => {
    const admin = app.get(ManagementService).issueAdminToken();
    const approve = (id: string, body?: object) =>
      request(http)
        .post(`/api/v2/admin/devices/${id}/approve`)
        .set('Authorization', `Bearer ${admin}`)
        .send(body);
    const [first, second] = [pair().device.id, pair().device.id];
    await approve(first, { access: 'EVERYTHING' }).expect(400);
    await approve(first, { access: null }).expect(400);
    await approve(first).expect(201);
    await approve(second, { access: 'HOUSEHOLD' }).expect(201);
    const devices = app.get(DevicesService);
    expect([devices.access(first), devices.access(second)]).toEqual(['LEDGER', 'HOUSEHOLD']);
  });

  it('takes ledger access away from a phone limited to households later', async () => {
    app.get(ManagementService).issueAdminToken();
    phone('LEDGER'); // the primary
    const { device, token } = pair();
    app.get(DevicesService).approve(device.id);
    await call(token, 'get', 'ledger').expect(200);
    const syncMode = async () =>
      (
        await request(http)
          .get('/api/v1/devices/me')
          .set('Authorization', `Bearer ${token}`)
          .expect(200)
      ).body.syncMode;
    expect(await syncMode()).toBe('TWO_WAY');
    app.get(DevicesService).approve(device.id, 'HOUSEHOLD');
    await call(token, 'get', 'ledger').expect(403);
    expect(await syncMode()).toBe('WAITING');
    await call(token, 'get', 'households').expect(200);
  });

  it('refuses household routes without administrator approval', async () => {
    const { token } = pair();
    await call(token, 'get', 'households').expect(403);
    app.get(ManagementService).issueAdminToken();
    await call(token, 'get', 'households').expect(403);
    await request(http).get('/api/v2/households').expect(401);
  });

  it('gives outsiders the same answer for real, guessed and former households', async () => {
    const { owner, id, memberId } = await household();
    const former = await join(owner, id);
    await call(former.token, 'delete', `households/${id}/members/${former.memberId}`).expect(204);
    const outsider = phone();
    const answers = new Set<string>();
    for (const [token, target] of [
      [outsider, id],
      [outsider, randomUUID()],
      [outsider, 'x'],
      [former.token, id],
    ] as const) {
      for (const [method, path, body] of [
        ['get', ''],
        ['get', '/changes'],
        ['post', '/changes', { changes: [upsert()] }],
        ['get', '/invitations'],
        ['post', '/invitations', { role: 'MEMBER' }],
        ['delete', `/members/${memberId}`],
        ['patch', `/members/${memberId}`, { role: 'VIEWER' }],
        ['post', '/transfer', { memberId }],
        ['post', '/transfer/accept'],
        ['delete', '/transfer'],
        ['post', '/dissolution'],
        ['delete', '/dissolution'],
      ] as [Method, string, object?][]) {
        const { status, body: answer } = await call(
          token,
          method,
          `households/${target}${path}`,
          body,
        );
        answers.add(JSON.stringify([status, answer]));
      }
    }
    for (const token of [`nfi_${'A'.repeat(43)}`, former.invitation]) {
      for (const action of ['preview', 'accept', 'decline']) {
        const { status, body } = await call(outsider, 'post', `household-invitations/${action}`, {
          token,
        });
        answers.add(JSON.stringify([status, body]));
      }
    }
    expect([...answers]).toEqual([
      JSON.stringify([
        404,
        { message: 'No household or invitation matches.', error: 'Not Found', statusCode: 404 },
      ]),
    ]);
  });

  it('never mixes household rows with the server owner’s ledger, in either direction', async () => {
    const { owner, id } = await household();
    const primary = phone('LEDGER');
    const personal = {
      ...transaction,
      title: '[TEST] Personal secret',
      eventId: 'test-personal',
    };
    await call(primary, 'post', 'ledger', personal).expect(201);
    const before = app.get(ManagementService).ledger();

    await call(owner, 'post', `households/${id}/changes`, { changes: [upsert()] }).expect(200);

    expect(app.get(ManagementService).ledger()).toEqual(before);
    const feed = await call(owner, 'get', `households/${id}/changes`).expect(200);
    expect(feed.body.items).toHaveLength(1);
    expect(feed.body.items[0].transaction).toEqual({ ...transaction, feeMinor: 0 });
    expect(JSON.stringify(feed.body)).not.toContain('secret');
  });

  it('rejects private fields and inexact or inconsistent values', async () => {
    const { owner, id } = await household();
    const valid = upsert();
    const invalid: object[] = [
      upsert({ note: '[TEST]' }),
      upsert({ accountName: '[TEST] BPI' }),
      upsert({ id: 1 }),
      upsert({ amountMinor: 0 }),
      upsert({ amountMinor: 1.5 }),
      upsert({ amountMinor: 2 ** 53 }),
      upsert({ currency: 'USD' }),
      upsert({ feeMinor: 1 }),
      upsert({ title: ' ' }),
      { ...valid, accountId: 1 },
      { ...valid, transaction: undefined },
      { ...valid, transaction: null },
      { ...valid, transaction: [] },
      { ...valid, transaction: [valid.transaction] },
      { ...valid, operation: 'DELETE', baseRevision: 1 },
      { ...valid, operation: 'DELETE', transaction: undefined },
      { ...valid, baseRevision: null },
      { ...valid, baseRevision: 0 },
      { ...valid, syncId: valid.syncId.toUpperCase().replace(/^./, 'A') },
      { ...valid, changeId: undefined },
    ];
    for (const change of invalid)
      await call(owner, 'post', `households/${id}/changes`, { changes: [change] }).expect(400);
    for (const changes of [[], [null], [valid, { ...valid, changeId: randomUUID() }]])
      await call(owner, 'post', `households/${id}/changes`, { changes }).expect(400);
    await call(owner, 'post', `households/${id}/changes`, {
      changes: [upsert({ amountMinor: 2 ** 53 - 1 })],
    }).expect(200);
    expect((await call(owner, 'get', `households/${id}`)).body.revision).toBe(1);
  });

  it('rejects names that could disguise themselves on another screen', async () => {
    const { owner } = await household();
    for (const name of ['[TEST]\u001b[2J', '[TEST]\nOwner', '[TEST]\u202erenwO'])
      for (const body of [
        { name, memberName: '[TEST]' },
        { name: '[TEST]', memberName: name },
      ])
        await call(owner, 'post', 'households', body).expect(400);
    await call(owner, 'post', 'households', { name: 'Niña 👨‍👩‍👧', memberName: 'José' }).expect(201);
  });

  it('cuts off a revoked phone immediately', async () => {
    const { owner, id } = await household();
    const { token } = await join(owner, id);
    const devices = app.get(DevicesService);
    devices.revoke(devices.authenticate(token)!.id);
    await call(token, 'get', `households/${id}/changes`).expect(401);
  });
});
