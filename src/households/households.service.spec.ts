import { randomUUID } from 'node:crypto';
import { loadAppConfig } from '../config/app.config.js';
import type { Database } from '../database/database.js';
import { householdTransactions } from '../database/schema.js';
import { createTestDatabase } from '../database/testing.js';
import { DevicesService } from '../devices/devices.service.js';
import { PairingService } from '../devices/pairing.service.js';
import { LedgerService } from '../ledger/ledger.service.js';
import { ManagementService } from '../management/management.service.js';
import { ChangeOperation } from '../transactions/dto/sync-changes.dto.js';
import { TransactionType } from '../transactions/transaction-type.js';
import { HouseholdLedgerService } from './household-ledger.service.js';
import { SharedRows, type HouseholdChangeDto, type HouseholdDto } from './household.dto.js';
import { HouseholdsService } from './households.service.js';

const HOUR = 60 * 60_000;
const T0 = new Date('2026-12-01T00:00:00Z');
const at = (hours: number) => new Date(T0.getTime() + hours * HOUR);
const NOT_FOUND = 'No household or invitation matches.';

const values = {
  title: '[TEST] Groceries',
  amountMinor: 25_000,
  currency: 'PHP',
  type: TransactionType.EXPENSE,
  category: '[TEST] Food',
  occurredAtMillis: 1_761_638_400_000,
  feeMinor: 0,
};
const share = (
  syncId: string,
  baseRevision?: number,
  changed: Partial<typeof values> = {},
): HouseholdChangeDto => ({
  changeId: randomUUID(),
  syncId,
  baseRevision,
  operation: ChangeOperation.UPSERT,
  transaction: { ...values, ...changed },
});
const remove = (syncId: string, baseRevision: number): HouseholdChangeDto => ({
  changeId: randomUUID(),
  syncId,
  baseRevision,
  operation: ChangeOperation.DELETE,
});

describe('household ledgers', () => {
  let db: Database;
  let devices: DevicesService;
  let pairing: PairingService;
  let households: HouseholdsService;
  let ledger: HouseholdLedgerService;

  beforeEach(() => {
    db = createTestDatabase();
    const serverLedger = new LedgerService(db);
    devices = new DevicesService(db, serverLedger);
    pairing = new PairingService(db, loadAppConfig({ NOTIFLY_DATABASE_FILE: ':memory:' }));
    new ManagementService(db, devices, serverLedger).issueAdminToken();
    households = new HouseholdsService(db, devices);
    ledger = new HouseholdLedgerService(db);
  });

  function phone(name = '[TEST] Phone'): string {
    const { device } = pairing.pair(pairing.createCode().code, { name, appVersion: '[TEST]' });
    devices.approve(device.id, 'HOUSEHOLD');
    return device.id;
  }

  function join(
    owner: string,
    householdId: string,
    role: 'MEMBER' | 'VIEWER' = 'MEMBER',
    device = phone(),
    now = T0,
  ) {
    const { id, token } = households.invite(owner, householdId, role, now);
    const { verificationCode } = households.accept(device, token, '[TEST] Guest', now);
    households.confirm(owner, householdId, id, verificationCode, now);
    return { device, memberId: households.get(device, householdId, now).memberId };
  }

  function start(): { owner: string; home: HouseholdDto } {
    const owner = phone();
    return { owner, home: households.create(owner, '[TEST] Home', '[TEST] Owner', T0) };
  }

  const push = (device: string, householdId: string, change: HouseholdChangeDto, now = T0) =>
    ledger.applyChanges(device, householdId, [change], now)[0]!;
  const feed = (device: string, householdId: string, after = 0, now = T0) =>
    ledger.feed(device, householdId, after, 500, now);

  describe('invitations', () => {
    it('admits nobody until the owner confirms the code from the phone that accepted', () => {
      const { owner, home } = start();
      const guest = phone();
      const thief = phone();
      const { id, token } = households.invite(owner, home.id, 'MEMBER', T0);

      expect(households.preview(guest, token, T0)).toMatchObject({
        kind: 'HOUSEHOLD',
        householdName: '[TEST] Home',
        ownerName: '[TEST] Owner',
        role: 'MEMBER',
        verificationCode: null,
      });
      expect(() => households.confirm(owner, home.id, id, '000000', T0)).toThrow('Nobody');
      const { verificationCode } = households.accept(guest, token, '[TEST] Guest', T0);

      expect(verificationCode).toMatch(/^\d{6}$/);
      expect(households.accept(guest, token, '[TEST] Other', T0)).toEqual({ verificationCode });
      expect(() => households.accept(thief, token, '[TEST] Thief', T0)).toThrow(NOT_FOUND);
      expect(() => households.preview(thief, token, T0)).toThrow(NOT_FOUND);
      expect(() => households.decline(thief, token, T0)).toThrow(NOT_FOUND);
      expect(() => households.get(guest, home.id, T0)).toThrow(NOT_FOUND);
      expect(households.invitations(owner, home.id, T0)).toEqual([
        expect.objectContaining({ acceptedBy: '[TEST] Guest', verificationCode }),
      ]);
      const wrong = verificationCode === '111111' ? '222222' : '111111';
      expect(() => households.confirm(owner, home.id, id, wrong, T0)).toThrow('does not match');

      households.confirm(owner, home.id, id, verificationCode, T0);

      expect(households.get(guest, home.id, T0)).toMatchObject({ role: 'MEMBER' });
      expect(() => households.preview(guest, token, T0)).toThrow(NOT_FOUND);
      expect(() => households.confirm(owner, home.id, id, verificationCode, T0)).toThrow(NOT_FOUND);
    });

    it('expires after 24 hours, before and after it was accepted', () => {
      const { owner, home } = start();
      const guest = phone();
      const open = households.invite(owner, home.id, 'MEMBER', T0);
      const accepted = households.invite(owner, home.id, 'MEMBER', T0);
      const { verificationCode } = households.accept(guest, accepted.token, '[TEST] G', at(23));

      expect(households.preview(phone(), open.token, at(23.9)).kind).toBe('HOUSEHOLD');
      expect(() => households.preview(phone(), open.token, at(24))).toThrow(NOT_FOUND);
      expect(() =>
        households.confirm(owner, home.id, accepted.id, verificationCode, at(24)),
      ).toThrow(NOT_FOUND);
    });

    it('ends when declined, rejected or revoked', () => {
      const { owner, home } = start();
      const guest = phone();
      const declined = households.invite(owner, home.id, 'MEMBER', T0);
      households.decline(guest, declined.token, T0);
      const rejected = households.invite(owner, home.id, 'MEMBER', T0);
      households.accept(guest, rejected.token, '[TEST] Guest', T0);
      households.revokeInvitation(owner, home.id, rejected.id, T0);

      for (const { token } of [declined, rejected])
        expect(() => households.accept(guest, token, '[TEST] Guest', T0)).toThrow(NOT_FOUND);
      expect(() => households.revokeInvitation(owner, home.id, rejected.id, T0)).toThrow(NOT_FOUND);
    });

    it('refuses to confirm a phone whose access was revoked after accepting', () => {
      const { owner, home } = start();
      const guest = phone();
      const { id, token } = households.invite(owner, home.id, 'MEMBER', T0);
      const { verificationCode } = households.accept(guest, token, '[TEST] Guest', T0);
      devices.revoke(guest);

      expect(() => households.confirm(owner, home.id, id, verificationCode, T0)).toThrow(
        'no longer has access',
      );
    });

    it('enforces the invitation, member and household limits', () => {
      const { owner, home } = start();
      for (let i = 0; i < 5; i++) households.invite(owner, home.id, 'VIEWER', T0);
      expect(() => households.invite(owner, home.id, 'VIEWER', T0)).toThrow('5 open');
      for (const { id } of households.invitations(owner, home.id, T0))
        households.revokeInvitation(owner, home.id, id, T0);

      const late = households.invite(owner, home.id, 'MEMBER', T0);
      const lateGuest = phone();
      const { verificationCode } = households.accept(lateGuest, late.token, '[TEST] Late', T0);
      for (let i = 0; i < 9; i++) join(owner, home.id, 'VIEWER');
      expect(() => households.invite(owner, home.id, 'VIEWER', T0)).toThrow('10 members');
      expect(() => households.confirm(owner, home.id, late.id, verificationCode, T0)).toThrow(
        '10 members',
      );

      for (let i = 0; i < 4; i++) households.create(owner, `[TEST] ${i}`, '[TEST] Owner', T0);
      expect(() => households.create(owner, '[TEST] Sixth', '[TEST] Owner', T0)).toThrow(
        '5 households',
      );
    });

    it('does not let one person join the same household twice', () => {
      const { owner, home } = start();
      const { token } = households.invite(owner, home.id, 'MEMBER', T0);
      expect(() => households.accept(owner, token, '[TEST] Me again', T0)).toThrow('already in');
    });
  });

  describe('phones', () => {
    it('lets a second phone act for the same person once the first confirms it', () => {
      const { owner, home } = start();
      const second = phone('[TEST] Tablet');
      const { id, token } = households.invitePhone(owner, T0);
      expect(households.preview(second, token, T0).kind).toBe('PHONE');
      const { verificationCode } = households.accept(second, token, undefined, T0);
      expect(() => households.get(second, home.id, T0)).toThrow(NOT_FOUND);
      expect(households.phoneInvitations(owner, T0)[0]).toMatchObject({
        acceptedBy: '[TEST] Tablet',
        verificationCode,
      });

      households.confirmPhone(owner, id, verificationCode, T0);

      expect(households.get(second, home.id, T0)).toMatchObject({
        memberId: home.memberId,
        role: 'OWNER',
      });
      const syncId = randomUUID();
      push(owner, home.id, share(syncId));
      expect(push(second, home.id, share(syncId, 1)).outcome).toBe('APPLIED');

      households.unlinkPhone(second, owner, T0);
      expect(() => households.get(owner, home.id, T0)).toThrow(NOT_FOUND);
      expect(() => households.unlinkPhone(second, second, T0)).toThrow('only phone');
    });

    it('does not count a revoked phone as a way back in', () => {
      const { owner } = start();
      const second = phone();
      const { id, token } = households.invitePhone(owner, T0);
      const { verificationCode } = households.accept(second, token, undefined, T0);
      households.confirmPhone(owner, id, verificationCode, T0);
      devices.revoke(second);
      expect(() => households.unlinkPhone(owner, owner, T0)).toThrow('only phone');
    });

    it('will not take over a phone that already acts for someone', () => {
      const { owner, home } = start();
      const { device } = join(owner, home.id);
      const { token } = households.invitePhone(owner, T0);
      expect(() => households.accept(device, token, undefined, T0)).toThrow('already acts');
      expect(() => households.accept(owner, token, undefined, T0)).toThrow('already acts');
      expect(() => households.invitePhone(phone(), T0)).toThrow('Create or join');
    });
  });

  describe('shared transactions', () => {
    it('replays a change id without applying it again', () => {
      const { owner, home } = start();
      const change = share(randomUUID());
      const first = push(owner, home.id, change);
      push(owner, home.id, share(change.syncId, 1, { title: '[TEST] Newer' }));

      expect(push(owner, home.id, change)).toEqual(first);
      expect(feed(owner, home.id).items).toEqual([
        expect.objectContaining({
          revision: 2,
          transaction: expect.objectContaining({ title: '[TEST] Newer' }),
        }),
      ]);
      expect(() =>
        push(owner, home.id, { ...share(randomUUID()), changeId: change.changeId }),
      ).toThrow('already used');
    });

    it('reports stale edits and deletes as conflicts and still applies the rest', () => {
      const { owner, home } = start();
      const [a, b] = [randomUUID(), randomUUID()];
      push(owner, home.id, share(a));
      push(owner, home.id, share(a, 1, { amountMinor: 30_000 }));

      const stale = share(a, 1, { amountMinor: 1 });
      const results = ledger.applyChanges(owner, home.id, [stale, share(b)], T0);

      expect(results).toMatchObject([
        { outcome: 'CONFLICT', revision: null, current: { revision: 2 } },
        { outcome: 'APPLIED', revision: 3 },
      ]);
      expect(push(owner, home.id, remove(a, 1)).outcome).toBe('CONFLICT');
      expect(push(owner, home.id, share(a)).outcome).toBe('CONFLICT');
      expect(push(owner, home.id, share(randomUUID(), 7)).current).toBeNull();
      expect(feed(owner, home.id).items[0]!.transaction!.amountMinor).toBe(30_000);
      expect(push(owner, home.id, stale)).toMatchObject({ outcome: 'CONFLICT' });
    });

    it('lets only the author edit, and the owner remove without a trace of the content', () => {
      const { owner, home } = start();
      const guest = join(owner, home.id);
      const other = join(owner, home.id);
      const viewer = join(owner, home.id, 'VIEWER');
      const syncId = randomUUID();
      push(guest.device, home.id, share(syncId));

      expect(() => push(owner, home.id, share(syncId, 1))).toThrow('Only the person');
      expect(() => push(other.device, home.id, remove(syncId, 1))).toThrow('Only the person');
      expect(() => push(viewer.device, home.id, share(randomUUID()))).toThrow('Viewers');
      const mixed = [share(randomUUID()), share(syncId, 1)];
      expect(() => ledger.applyChanges(other.device, home.id, mixed, T0)).toThrow(
        'Only the person',
      );
      expect(feed(viewer.device, home.id)).toMatchObject({ revision: 1, items: [{ syncId }] });

      push(owner, home.id, remove(syncId, 1), at(1));

      expect(db.select().from(householdTransactions).get()).toMatchObject({
        title: null,
        amountMinor: null,
        category: null,
        occurredAtMillis: null,
      });
      expect(feed(guest.device, home.id, 1).items).toEqual([
        {
          syncId,
          authorMemberId: guest.memberId,
          revision: 2,
          transaction: null,
          removedAt: at(1),
          removedByMemberId: home.memberId,
        },
      ]);
      // An edit made before the removal conflicts; sharing again from the removal is explicit.
      expect(push(guest.device, home.id, share(syncId, 1)).outcome).toBe('CONFLICT');
      expect(push(guest.device, home.id, share(syncId, 2)).outcome).toBe('APPLIED');
    });

    it('pages the feed by revision and keeps the largest exact amount', () => {
      const { owner, home } = start();
      const amountMinor = Number.MAX_SAFE_INTEGER;
      for (let i = 0; i < 3; i++)
        push(owner, home.id, share(randomUUID(), undefined, { amountMinor }));

      const first = ledger.feed(owner, home.id, 0, 2, T0);
      expect(first).toMatchObject({ hasMore: true, nextAfter: 2, revision: 3 });
      const last = ledger.feed(owner, home.id, first.nextAfter, 2, T0);
      expect(last).toMatchObject({ hasMore: false, nextAfter: 3 });
      expect(last.items[0]!.transaction!.amountMinor).toBe(amountMinor);
      expect(feed(owner, home.id, 3)).toMatchObject({ items: [], nextAfter: 3 });
    });

    it('keeps the same sync id apart in two households', () => {
      const { owner, home } = start();
      const second = households.create(owner, '[TEST] Second', '[TEST] Owner', T0);
      const syncId = randomUUID();
      push(owner, home.id, share(syncId));
      expect(push(owner, second.id, share(syncId))).toMatchObject({
        outcome: 'APPLIED',
        revision: 1,
      });
      push(owner, second.id, remove(syncId, 1));
      expect(feed(owner, home.id).items[0]!.transaction).not.toBeNull();
    });
  });

  describe('leaving and roles', () => {
    it('ends access at once and keeps or removes the rows as chosen', () => {
      const { owner, home } = start();
      const kept = join(owner, home.id);
      const gone = join(owner, home.id);
      const [keptRow, goneRow] = [randomUUID(), randomUUID()];
      push(kept.device, home.id, share(keptRow));
      push(gone.device, home.id, share(goneRow));

      households.endMembership(owner, home.id, kept.memberId, undefined, T0);
      households.endMembership(gone.device, home.id, gone.memberId, SharedRows.REMOVE, T0);

      for (const { device } of [kept, gone]) {
        expect(() => feed(device, home.id)).toThrow(NOT_FOUND);
        expect(() => push(device, home.id, share(randomUUID()))).toThrow(NOT_FOUND);
        expect(households.list(device, T0)).toEqual([]);
      }
      const { items, members } = feed(owner, home.id);
      expect(items).toMatchObject([
        { syncId: keptRow, revision: 3, transaction: { title: values.title } },
        { syncId: goneRow, revision: 4, transaction: null, removedByMemberId: gone.memberId },
      ]);
      expect(members.filter(({ active }) => active).map(({ id }) => id)).toEqual([home.memberId]);
      expect(members).toHaveLength(3);

      const quiet = join(owner, home.id);
      households.endMembership(owner, home.id, quiet.memberId, undefined, T0);
      expect(households.get(owner, home.id, T0).members).toHaveLength(3);
    });

    it('returns kept rows to a person who comes back only when they share them again', () => {
      const { owner, home } = start();
      const { device, memberId } = join(owner, home.id);
      const syncId = randomUUID();
      push(device, home.id, share(syncId));
      const queued = share(syncId, 1, { title: '[TEST] Queued before leaving' });
      households.endMembership(owner, home.id, memberId, SharedRows.KEEP, T0);
      const again = join(owner, home.id, 'MEMBER', device);

      expect(again.memberId).not.toBe(memberId);
      expect(push(device, home.id, queued).outcome).toBe('CONFLICT');
      expect(() => push(device, home.id, remove(syncId, 2))).toThrow('Only the person');
      expect(feed(owner, home.id).items[0]!.authorMemberId).toBe(memberId);

      expect(push(device, home.id, share(syncId, 2)).outcome).toBe('APPLIED');
      expect(feed(owner, home.id).items[0]!.authorMemberId).toBe(again.memberId);
    });

    it('treats a phone that was paired again as a new person with new rows', () => {
      const { owner, home } = start();
      const { device, memberId } = join(owner, home.id);
      const syncId = randomUUID();
      push(device, home.id, share(syncId));
      devices.revoke(device);
      const { device: repaired } = join(owner, home.id);

      expect(() => push(repaired, home.id, share(syncId, 1))).toThrow('Only the person');
      households.endMembership(owner, home.id, memberId, SharedRows.REMOVE, T0);
      expect(() => push(repaired, home.id, share(syncId, 2))).toThrow('Only the person');
      expect(push(repaired, home.id, share(randomUUID())).outcome).toBe('APPLIED');
    });

    it('stops a demoted member writing and can remove their rows', () => {
      const { owner, home } = start();
      const { device, memberId } = join(owner, home.id);
      push(device, home.id, share(randomUUID()));

      households.changeRole(owner, home.id, memberId, 'VIEWER', undefined, T0);
      expect(() => push(device, home.id, share(randomUUID()))).toThrow('Viewers');
      expect(feed(device, home.id).items[0]!.transaction).not.toBeNull();

      households.changeRole(owner, home.id, memberId, 'VIEWER', SharedRows.REMOVE, T0);
      expect(feed(device, home.id).items[0]!.transaction).toBeNull();
      expect(() =>
        households.changeRole(owner, home.id, memberId, 'MEMBER', SharedRows.REMOVE, T0),
      ).toThrow('VIEWER');
    });

    it('keeps owner actions from members and never lets the owner just leave', () => {
      const { owner, home } = start();
      const a = join(owner, home.id);
      const b = join(owner, home.id);

      expect(() => households.invite(a.device, home.id, 'MEMBER', T0)).toThrow(
        'Only the household',
      );
      expect(() => households.invitations(a.device, home.id, T0)).toThrow('Only the household');
      expect(() => households.dissolve(a.device, home.id, T0)).toThrow('Only the household');
      expect(() =>
        households.changeRole(a.device, home.id, b.memberId, 'VIEWER', undefined, T0),
      ).toThrow('Only the household');
      expect(() => households.endMembership(a.device, home.id, b.memberId, undefined, T0)).toThrow(
        'Only the household',
      );
      expect(() => households.endMembership(owner, home.id, home.memberId, undefined, T0)).toThrow(
        'Transfer ownership',
      );
      expect(() =>
        households.changeRole(owner, home.id, home.memberId, 'VIEWER', undefined, T0),
      ).toThrow('Transfer ownership');
    });
  });

  describe('ownership', () => {
    it('moves only when the chosen member accepts, one offer at a time', () => {
      const { owner, home } = start();
      const a = join(owner, home.id);
      const b = join(owner, home.id);
      const viewer = join(owner, home.id, 'VIEWER');

      expect(() => households.offerOwnership(owner, home.id, viewer.memberId, T0)).toThrow('full');
      households.offerOwnership(owner, home.id, a.memberId, T0);
      expect(() => households.offerOwnership(owner, home.id, b.memberId, T0)).toThrow('already');
      expect(() => households.acceptOwnership(b.device, home.id, T0)).toThrow('not offered');
      expect(() => households.cancelOwnershipOffer(b.device, home.id, T0)).toThrow('Only the');

      expect(households.acceptOwnership(a.device, home.id, T0)).toMatchObject({
        role: 'OWNER',
        transferToMemberId: null,
        ownerChangedBy: 'OWNER',
      });
      expect(households.get(owner, home.id, T0).role).toBe('MEMBER');
      expect(() => households.acceptOwnership(a.device, home.id, T0)).toThrow('not offered');
      expect(() => households.invite(owner, home.id, 'MEMBER', T0)).toThrow('Only the household');
    });

    it('withdraws the offer when the member is demoted, removed or declines', () => {
      const { owner, home } = start();
      const { device, memberId } = join(owner, home.id);
      const pending = () => households.get(owner, home.id, T0).transferToMemberId;

      households.offerOwnership(owner, home.id, memberId, T0);
      households.cancelOwnershipOffer(device, home.id, T0);
      expect(pending()).toBeNull();
      households.offerOwnership(owner, home.id, memberId, T0);
      households.changeRole(owner, home.id, memberId, 'VIEWER', undefined, T0);
      expect(pending()).toBeNull();
      households.changeRole(owner, home.id, memberId, 'MEMBER', undefined, T0);
      households.offerOwnership(owner, home.id, memberId, T0);
      households.endMembership(owner, home.id, memberId, undefined, T0);
      expect(pending()).toBeNull();
    });

    it('lets the administrator hand a stranded household to a full member with a phone', () => {
      const { owner, home } = start();
      const { device, memberId } = join(owner, home.id);
      const viewer = join(owner, home.id, 'VIEWER');
      const lost = join(owner, home.id);
      devices.revoke(owner);
      devices.revoke(lost.device);

      expect(households.listForAdministrator(T0)).toHaveLength(4);
      expect(() => households.transferAsAdministrator(home.id, viewer.memberId, T0)).toThrow(
        'full',
      );
      expect(() => households.transferAsAdministrator(home.id, lost.memberId, T0)).toThrow(
        'no approved phone',
      );
      expect(() => households.transferAsAdministrator(home.id, randomUUID(), T0)).toThrow(
        NOT_FOUND,
      );

      households.transferAsAdministrator(home.id, memberId, T0);

      expect(households.get(device, home.id, T0)).toMatchObject({
        role: 'OWNER',
        ownerChangedBy: 'ADMINISTRATOR',
        ownerChangedAt: T0,
      });
    });
  });

  describe('dissolving', () => {
    it('warns members for 24 hours, then deletes everything', () => {
      const { owner, home } = start();
      const { device } = join(owner, home.id);
      const syncId = randomUUID();
      push(device, home.id, share(syncId));
      const invitation = households.invite(owner, home.id, 'MEMBER', T0);
      const { verificationCode } = households.accept(phone(), invitation.token, '[TEST] G', T0);

      expect(households.dissolve(owner, home.id, T0).dissolvesAt).toEqual(at(24));
      expect(households.dissolve(owner, home.id, at(5)).dissolvesAt).toEqual(at(24));
      expect(households.get(device, home.id, at(23.9)).dissolvesAt).toEqual(at(24));
      expect(() => push(device, home.id, share(randomUUID()), at(1))).toThrow('being dissolved');
      expect(() => households.invite(owner, home.id, 'MEMBER', at(1))).toThrow('being dissolved');
      expect(() =>
        households.confirm(owner, home.id, invitation.id, verificationCode, at(1)),
      ).toThrow('being dissolved');
      expect(push(device, home.id, remove(syncId, 1), at(1)).outcome).toBe('APPLIED');

      expect(() => feed(device, home.id, 0, at(24))).toThrow(NOT_FOUND);
      expect(() => households.cancelDissolve(owner, home.id, at(24))).toThrow(NOT_FOUND);
      expect(db.select().from(householdTransactions).all()).toEqual([]);
      expect(households.listForAdministrator(at(24))).toEqual([]);
    });

    it('can be cancelled in time and is finished at startup', () => {
      const { owner, home } = start();
      households.dissolve(owner, home.id, T0);
      expect(households.cancelDissolve(owner, home.id, at(23)).dissolvesAt).toBeNull();
      expect(households.get(owner, home.id, at(48)).id).toBe(home.id);

      push(owner, home.id, share(randomUUID()));
      households.dissolve(owner, home.id, new Date(Date.now() - 25 * HOUR));
      households.onApplicationBootstrap();
      expect(db.select().from(householdTransactions).all()).toEqual([]);
    });
  });
});
