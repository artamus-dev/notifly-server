import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { and, asc, count, eq, isNull, or } from 'drizzle-orm';
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { hashSecret } from '../auth/secrets.js';
import { InjectDatabase, type Database } from '../database/database.js';
import {
  devices,
  householdInvitations,
  householdMembers,
  householdPeople,
  householdPersonDevices,
  households,
  type HouseholdInvitation,
  type HouseholdMember,
} from '../database/schema.js';
import { DevicesService } from '../devices/devices.service.js';
import {
  inHouseholds,
  notFound,
  personOf,
  purgeExpired,
  requireMember,
  type Membership,
  type Tx,
} from './household-access.js';
import { membersOf, settleRows } from './household-rows.js';
import {
  HouseholdRole,
  SharedRows,
  type CreatedInvitationDto,
  type HouseholdDto,
  type HouseholdPhoneDto,
  type InvitationPreviewDto,
  type PendingInvitationDto,
} from './household.dto.js';

export const MAX_MEMBERS = 10;
export const MAX_OPEN_INVITATIONS = 5;
export const MAX_HOUSEHOLDS_PER_PERSON = 5;
export const MAX_PHONES_PER_PERSON = 10;
const DAY_MS = 24 * 60 * 60_000;

@Injectable()
export class HouseholdsService implements OnApplicationBootstrap {
  private readonly logger = new Logger(HouseholdsService.name);

  constructor(
    @InjectDatabase() private readonly db: Database,
    private readonly devicesService: DevicesService,
  ) {}

  onApplicationBootstrap(): void {
    purgeExpired(this.db, new Date());
  }

  create(deviceId: string, name: string, memberName: string, now = new Date()): HouseholdDto {
    return inHouseholds(this.db, now, (tx) => {
      const personId = this.ensurePerson(tx, deviceId, now);
      this.requireRoomForHousehold(tx, personId);
      const id = randomUUID();
      tx.insert(households).values({ id, name, createdAt: now }).run();
      this.addMember(tx, id, personId, memberName, 'OWNER', now);
      this.logger.log(`Created household ${id}`);
      return this.describe(tx, requireMember(tx, deviceId, id));
    });
  }

  list(deviceId: string, now = new Date()): HouseholdDto[] {
    return inHouseholds(this.db, now, (tx) => {
      const personId = personOf(tx, deviceId);
      if (!personId) return [];
      return this.activeStays(tx, personId).map(({ householdId }) =>
        this.describe(tx, requireMember(tx, deviceId, householdId)),
      );
    });
  }

  get(deviceId: string, householdId: string, now = new Date()): HouseholdDto {
    return inHouseholds(this.db, now, (tx) =>
      this.describe(tx, requireMember(tx, deviceId, householdId)),
    );
  }

  // Invitations and phone links

  invite(
    deviceId: string,
    householdId: string,
    role: 'MEMBER' | 'VIEWER',
    now = new Date(),
  ): CreatedInvitationDto {
    return inHouseholds(this.db, now, (tx) => {
      const { household } = this.requireOwner(tx, deviceId, householdId);
      if (household.dissolvesAt)
        throw new ConflictException('This household is being dissolved; nobody new can join.');
      this.requireRoomForMember(tx, householdId);
      const open = tx
        .select({ value: count() })
        .from(householdInvitations)
        .where(eq(householdInvitations.householdId, householdId))
        .get()!.value;
      if (open >= MAX_OPEN_INVITATIONS)
        throw new ConflictException(
          `A household can have ${MAX_OPEN_INVITATIONS} open invitations. Revoke one first.`,
        );
      return this.issue(tx, { householdId, role }, now);
    });
  }

  /** Invites another phone to act for the same person. A new link cancels the previous one. */
  invitePhone(deviceId: string, now = new Date()): CreatedInvitationDto {
    return inHouseholds(this.db, now, (tx) => {
      const personId = personOf(tx, deviceId);
      if (!personId || this.activeStays(tx, personId).length === 0)
        throw new ConflictException('Create or join a household before linking another phone.');
      this.requireRoomForPhone(tx, personId);
      tx.delete(householdInvitations).where(eq(householdInvitations.personId, personId)).run();
      return this.issue(tx, { personId }, now);
    });
  }

  invitations(deviceId: string, householdId: string, now = new Date()): PendingInvitationDto[] {
    return inHouseholds(this.db, now, (tx) => {
      this.requireOwner(tx, deviceId, householdId);
      return this.pending(tx, eq(householdInvitations.householdId, householdId));
    });
  }

  phoneInvitations(deviceId: string, now = new Date()): PendingInvitationDto[] {
    return inHouseholds(this.db, now, (tx) => {
      const personId = personOf(tx, deviceId);
      return personId ? this.pending(tx, eq(householdInvitations.personId, personId)) : [];
    });
  }

  preview(deviceId: string, token: string, now = new Date()): InvitationPreviewDto {
    return inHouseholds(this.db, now, (tx) => {
      const invitation = this.requireInvitation(tx, deviceId, token);
      const { householdId, role, expiresAt, verificationCode } = invitation;
      if (!householdId)
        return {
          kind: 'PHONE',
          householdName: null,
          ownerName: null,
          role: null,
          expiresAt,
          verificationCode,
        };
      const shown = tx
        .select({ householdName: households.name, ownerName: householdMembers.name })
        .from(households)
        .innerJoin(
          householdMembers,
          and(
            eq(householdMembers.householdId, households.id),
            eq(householdMembers.role, 'OWNER'),
            isNull(householdMembers.endedAt),
          ),
        )
        .where(eq(households.id, householdId))
        .get()!;
      return {
        kind: 'HOUSEHOLD',
        ...shown,
        role: role as HouseholdRole,
        expiresAt,
        verificationCode,
      };
    });
  }

  /**
   * Claims the invitation for this phone. It admits nobody yet: the inviter confirms the code,
   * so someone holding a copied invitation cannot join unnoticed.
   */
  accept(
    deviceId: string,
    token: string,
    memberName: string | undefined,
    now = new Date(),
  ): { verificationCode: string } {
    return inHouseholds(this.db, now, (tx) => {
      const invitation = this.requireInvitation(tx, deviceId, token);
      if (invitation.verificationCode) return { verificationCode: invitation.verificationCode };
      if (invitation.householdId && !memberName)
        throw new BadRequestException('memberName is needed to join a household');
      this.requireMayJoin(tx, invitation, deviceId);
      const verificationCode = String(randomInt(1_000_000)).padStart(6, '0');
      tx.update(householdInvitations)
        .set({
          claimedByDeviceId: deviceId,
          claimedName: invitation.householdId ? memberName : null,
          verificationCode,
        })
        .where(eq(householdInvitations.id, invitation.id))
        .run();
      return { verificationCode };
    });
  }

  decline(deviceId: string, token: string, now = new Date()): void {
    inHouseholds(this.db, now, (tx) =>
      this.discard(tx, this.requireInvitation(tx, deviceId, token)),
    );
  }

  /** The owner's confirmation. Everything is checked again: a day may have passed since accepting. */
  confirm(
    deviceId: string,
    householdId: string,
    invitationId: string,
    code: string,
    now = new Date(),
  ): HouseholdDto {
    return inHouseholds(this.db, now, (tx) => {
      const { household } = this.requireOwner(tx, deviceId, householdId);
      const invitation = this.requireClaimed(
        tx,
        and(
          eq(householdInvitations.id, invitationId),
          eq(householdInvitations.householdId, householdId),
        ),
        code,
      );
      if (household.dissolvesAt)
        throw new ConflictException('This household is being dissolved; nobody new can join.');
      this.requireRoomForMember(tx, householdId);
      const personId = this.ensurePerson(tx, invitation.claimedByDeviceId!, now);
      this.addMember(tx, householdId, personId, invitation.claimedName!, invitation.role!, now);
      this.discard(tx, invitation);
      return this.describe(tx, requireMember(tx, deviceId, householdId));
    });
  }

  confirmPhone(deviceId: string, invitationId: string, code: string, now = new Date()): void {
    inHouseholds(this.db, now, (tx) => {
      const personId = this.requirePerson(tx, deviceId);
      const invitation = this.requireClaimed(
        tx,
        and(eq(householdInvitations.id, invitationId), eq(householdInvitations.personId, personId)),
        code,
      );
      this.requireRoomForPhone(tx, personId);
      const link = { personId, linkedAt: now };
      tx.insert(householdPersonDevices)
        .values({ deviceId: invitation.claimedByDeviceId!, ...link })
        .onConflictDoUpdate({ target: householdPersonDevices.deviceId, set: link })
        .run();
      this.discard(tx, invitation);
    });
  }

  revokeInvitation(
    deviceId: string,
    householdId: string,
    invitationId: string,
    now = new Date(),
  ): void {
    inHouseholds(this.db, now, (tx) => {
      this.requireOwner(tx, deviceId, householdId);
      const { changes } = tx
        .delete(householdInvitations)
        .where(
          and(
            eq(householdInvitations.id, invitationId),
            eq(householdInvitations.householdId, householdId),
          ),
        )
        .run();
      if (!changes) throw notFound();
    });
  }

  revokePhoneInvitation(deviceId: string, invitationId: string, now = new Date()): void {
    inHouseholds(this.db, now, (tx) => {
      const { changes } = tx
        .delete(householdInvitations)
        .where(
          and(
            eq(householdInvitations.id, invitationId),
            eq(householdInvitations.personId, this.requirePerson(tx, deviceId)),
          ),
        )
        .run();
      if (!changes) throw notFound();
    });
  }

  phones(deviceId: string, now = new Date()): HouseholdPhoneDto[] {
    return inHouseholds(this.db, now, (tx) => {
      const personId = personOf(tx, deviceId);
      return personId
        ? this.activePhones(tx, personId).map((phone) => ({
            ...phone,
            current: phone.id === deviceId,
          }))
        : [];
    });
  }

  unlinkPhone(deviceId: string, targetId: string, now = new Date()): void {
    inHouseholds(this.db, now, (tx) => {
      const personId = this.requirePerson(tx, deviceId);
      const linked = this.activePhones(tx, personId);
      if (!linked.some(({ id }) => id === targetId)) throw notFound();
      if (linked.length === 1 && this.activeStays(tx, personId).length > 0)
        throw new ConflictException('Leave your households before unlinking your only phone.');
      tx.delete(householdPersonDevices).where(eq(householdPersonDevices.deviceId, targetId)).run();
    });
  }

  // Members and ownership

  changeRole(
    deviceId: string,
    householdId: string,
    memberId: string,
    role: 'MEMBER' | 'VIEWER',
    sharedRows: SharedRows | undefined,
    now = new Date(),
  ): HouseholdDto {
    return inHouseholds(this.db, now, (tx) => {
      const { me } = this.requireOwner(tx, deviceId, householdId);
      if (role === 'MEMBER' && sharedRows)
        throw new BadRequestException('sharedRows applies only when the new role is VIEWER');
      const target = this.requireTarget(tx, householdId, memberId);
      if (target.role === 'OWNER')
        throw new ConflictException('Transfer ownership to change the owner.');
      tx.update(householdMembers).set({ role }).where(eq(householdMembers.id, memberId)).run();
      if (role === 'VIEWER') {
        this.withdrawOffer(tx, householdId, memberId);
        if (sharedRows === SharedRows.REMOVE)
          settleRows(tx, householdId, memberId, sharedRows, me.id, now);
      }
      return this.describe(tx, requireMember(tx, deviceId, householdId));
    });
  }

  /** Leaving, or removal by the owner. The person's access ends with this transaction. */
  endMembership(
    deviceId: string,
    householdId: string,
    memberId: string,
    sharedRows: SharedRows = SharedRows.KEEP,
    now = new Date(),
  ): void {
    inHouseholds(this.db, now, (tx) => {
      const { me } = requireMember(tx, deviceId, householdId);
      if (me.role !== 'OWNER' && me.id !== memberId)
        throw new ForbiddenException('Only the household owner can do this.');
      const target = this.requireTarget(tx, householdId, memberId);
      if (target.role === 'OWNER')
        throw new ConflictException('Transfer ownership or dissolve the household to leave it.');
      settleRows(tx, householdId, memberId, sharedRows, me.id, now);
      tx.update(householdMembers)
        .set({ endedAt: now })
        .where(eq(householdMembers.id, memberId))
        .run();
      this.withdrawOffer(tx, householdId, memberId);
      this.logger.log(`Household ${householdId}: membership ${memberId} ended`);
    });
  }

  offerOwnership(
    deviceId: string,
    householdId: string,
    memberId: string,
    now = new Date(),
  ): HouseholdDto {
    return inHouseholds(this.db, now, (tx) => {
      const { household } = this.requireOwner(tx, deviceId, householdId);
      if (household.transferToMemberId && household.transferToMemberId !== memberId)
        throw new ConflictException('Ownership is already offered to another member.');
      if (this.requireTarget(tx, householdId, memberId).role !== 'MEMBER')
        throw new ConflictException('Ownership can only go to a full member.');
      this.setHousehold(tx, householdId, { transferToMemberId: memberId });
      return this.describe(tx, requireMember(tx, deviceId, householdId));
    });
  }

  acceptOwnership(deviceId: string, householdId: string, now = new Date()): HouseholdDto {
    return inHouseholds(this.db, now, (tx) => {
      const { household, me } = requireMember(tx, deviceId, householdId);
      if (household.transferToMemberId !== me.id)
        throw new ConflictException('Ownership is not offered to you.');
      this.makeOwner(tx, householdId, me.id, 'OWNER', now);
      return this.describe(tx, requireMember(tx, deviceId, householdId));
    });
  }

  /** The owner withdraws the offer, or the member it was made to declines it. */
  cancelOwnershipOffer(deviceId: string, householdId: string, now = new Date()): void {
    inHouseholds(this.db, now, (tx) => {
      const { household, me } = requireMember(tx, deviceId, householdId);
      if (me.role !== 'OWNER' && household.transferToMemberId !== me.id)
        throw new ForbiddenException('Only the household owner can do this.');
      this.setHousehold(tx, householdId, { transferToMemberId: null });
    });
  }

  /** Announces the end. Members keep read access for a day, and the owner can still cancel. */
  dissolve(deviceId: string, householdId: string, now = new Date()): HouseholdDto {
    return inHouseholds(this.db, now, (tx) => {
      const { household } = this.requireOwner(tx, deviceId, householdId);
      if (!household.dissolvesAt)
        this.setHousehold(tx, householdId, { dissolvesAt: new Date(now.getTime() + DAY_MS) });
      return this.describe(tx, requireMember(tx, deviceId, householdId));
    });
  }

  cancelDissolve(deviceId: string, householdId: string, now = new Date()): HouseholdDto {
    return inHouseholds(this.db, now, (tx) => {
      this.requireOwner(tx, deviceId, householdId);
      this.setHousehold(tx, householdId, { dissolvesAt: null });
      return this.describe(tx, requireMember(tx, deviceId, householdId));
    });
  }

  // Server administrator, from the CLI only

  listForAdministrator(now = new Date()) {
    return inHouseholds(this.db, now, (tx) =>
      tx
        .select({
          householdId: households.id,
          householdName: households.name,
          memberId: householdMembers.id,
          memberName: householdMembers.name,
          role: householdMembers.role,
        })
        .from(households)
        .innerJoin(
          householdMembers,
          and(eq(householdMembers.householdId, households.id), isNull(householdMembers.endedAt)),
        )
        .orderBy(asc(households.createdAt), asc(households.id), asc(householdMembers.joinedAt))
        .all(),
    );
  }

  /** Recovers a household whose owner lost every linked phone. Members see who made the change. */
  transferAsAdministrator(householdId: string, memberId: string, now = new Date()): void {
    inHouseholds(this.db, now, (tx) => {
      const target = this.requireTarget(tx, householdId, memberId);
      if (target.role !== 'MEMBER')
        throw new ConflictException('Ownership can only go to a full member.');
      if (
        !this.activePhones(tx, target.personId).some(({ id }) => this.devicesService.approved(id))
      )
        throw new ConflictException('That member has no approved phone.');
      this.makeOwner(tx, householdId, memberId, 'ADMINISTRATOR', now);
    });
  }

  // Shared steps

  private requireOwner(tx: Tx, deviceId: string, householdId: string): Membership {
    const membership = requireMember(tx, deviceId, householdId);
    if (membership.me.role !== 'OWNER')
      throw new ForbiddenException('Only the household owner can do this.');
    return membership;
  }

  private requireTarget(tx: Tx, householdId: string, memberId: string): HouseholdMember {
    const target = tx
      .select()
      .from(householdMembers)
      .where(
        and(
          eq(householdMembers.id, memberId),
          eq(householdMembers.householdId, householdId),
          isNull(householdMembers.endedAt),
        ),
      )
      .get();
    if (!target) throw notFound();
    return target;
  }

  private requirePerson(tx: Tx, deviceId: string): string {
    const personId = personOf(tx, deviceId);
    if (!personId) throw notFound();
    return personId;
  }

  private ensurePerson(tx: Tx, deviceId: string, now: Date): string {
    const existing = personOf(tx, deviceId);
    if (existing) return existing;
    const personId = randomUUID();
    tx.insert(householdPeople).values({ id: personId, createdAt: now }).run();
    tx.insert(householdPersonDevices).values({ deviceId, personId, linkedAt: now }).run();
    return personId;
  }

  private addMember(
    tx: Tx,
    householdId: string,
    personId: string,
    name: string,
    role: 'OWNER' | 'MEMBER' | 'VIEWER',
    now: Date,
  ): void {
    tx.insert(householdMembers)
      .values({ id: randomUUID(), householdId, personId, name, role, joinedAt: now })
      .run();
  }

  private activeStays(tx: Tx, personId: string): HouseholdMember[] {
    return tx
      .select()
      .from(householdMembers)
      .where(and(eq(householdMembers.personId, personId), isNull(householdMembers.endedAt)))
      .orderBy(asc(householdMembers.joinedAt), asc(householdMembers.id))
      .all();
  }

  private activePhones(tx: Tx, personId: string) {
    return tx
      .select({
        id: devices.id,
        name: devices.name,
        linkedAt: householdPersonDevices.linkedAt,
      })
      .from(householdPersonDevices)
      .innerJoin(devices, eq(devices.id, householdPersonDevices.deviceId))
      .where(and(eq(householdPersonDevices.personId, personId), isNull(devices.revokedAt)))
      .orderBy(asc(householdPersonDevices.linkedAt), asc(devices.id))
      .all();
  }

  private requireRoomForMember(tx: Tx, householdId: string): void {
    const members = tx
      .select({ value: count() })
      .from(householdMembers)
      .where(and(eq(householdMembers.householdId, householdId), isNull(householdMembers.endedAt)))
      .get()!.value;
    if (members >= MAX_MEMBERS)
      throw new ConflictException(`A household can have ${MAX_MEMBERS} members.`);
  }

  private requireRoomForHousehold(tx: Tx, personId: string): void {
    if (this.activeStays(tx, personId).length >= MAX_HOUSEHOLDS_PER_PERSON)
      throw new ConflictException(
        `A person can be in ${MAX_HOUSEHOLDS_PER_PERSON} households at a time.`,
      );
  }

  private requireRoomForPhone(tx: Tx, personId: string): void {
    if (this.activePhones(tx, personId).length >= MAX_PHONES_PER_PERSON)
      throw new ConflictException(`A person can link ${MAX_PHONES_PER_PERSON} phones.`);
  }

  private requireMayJoin(tx: Tx, invitation: HouseholdInvitation, deviceId: string): void {
    const personId = personOf(tx, deviceId);
    const stays = personId ? this.activeStays(tx, personId) : [];
    if (invitation.householdId) {
      if (stays.some(({ householdId }) => householdId === invitation.householdId))
        throw new ConflictException('This person is already in the household.');
      if (personId) this.requireRoomForHousehold(tx, personId);
    } else if (personId === invitation.personId || stays.length > 0) {
      throw new ConflictException('This phone already acts for someone in a household.');
    }
  }

  private issue(
    tx: Tx,
    target: { householdId: string; role: 'MEMBER' | 'VIEWER' } | { personId: string },
    now: Date,
  ): CreatedInvitationDto {
    const id = randomUUID();
    const token = `nfi_${randomBytes(32).toString('base64url')}`;
    const expiresAt = new Date(now.getTime() + DAY_MS);
    tx.insert(householdInvitations)
      .values({ id, tokenHash: hashSecret(token), ...target, createdAt: now, expiresAt })
      .run();
    return { id, token, expiresAt };
  }

  private pending(tx: Tx, where: ReturnType<typeof eq>): PendingInvitationDto[] {
    return tx
      .select({ invitation: householdInvitations, phoneName: devices.name })
      .from(householdInvitations)
      .leftJoin(devices, eq(devices.id, householdInvitations.claimedByDeviceId))
      .where(where)
      .orderBy(asc(householdInvitations.createdAt), asc(householdInvitations.id))
      .all()
      .map(({ invitation, phoneName }) => ({
        id: invitation.id,
        role: invitation.role as HouseholdRole | null,
        expiresAt: invitation.expiresAt,
        acceptedBy: invitation.claimedName ?? phoneName,
        verificationCode: invitation.verificationCode,
      }));
  }

  /** Finds an invitation by its secret. Once accepted, only the phone that accepted still sees it. */
  private requireInvitation(tx: Tx, deviceId: string, token: string): HouseholdInvitation {
    const invitation = tx
      .select()
      .from(householdInvitations)
      .where(
        and(
          eq(householdInvitations.tokenHash, hashSecret(token)),
          or(
            isNull(householdInvitations.claimedByDeviceId),
            eq(householdInvitations.claimedByDeviceId, deviceId),
          ),
        ),
      )
      .get();
    if (!invitation) throw notFound();
    return invitation;
  }

  private requireClaimed(tx: Tx, where: ReturnType<typeof and>, code: string): HouseholdInvitation {
    const invitation = tx.select().from(householdInvitations).where(where).get();
    if (!invitation) throw notFound();
    const { claimedByDeviceId, verificationCode } = invitation;
    if (!claimedByDeviceId) throw new ConflictException('Nobody has accepted this invitation yet.');
    if (verificationCode !== code)
      throw new ConflictException(
        'The code does not match. Reject the request if it is not theirs.',
      );
    const device = tx
      .select()
      .from(devices)
      .where(and(eq(devices.id, claimedByDeviceId), isNull(devices.revokedAt)))
      .get();
    if (!device || !this.devicesService.approved(claimedByDeviceId))
      throw new ConflictException('The phone that accepted no longer has access to this server.');
    this.requireMayJoin(tx, invitation, claimedByDeviceId);
    return invitation;
  }

  private discard(tx: Tx, invitation: HouseholdInvitation): void {
    tx.delete(householdInvitations).where(eq(householdInvitations.id, invitation.id)).run();
  }

  private setHousehold(
    tx: Tx,
    householdId: string,
    values: Partial<typeof households.$inferInsert>,
  ): void {
    tx.update(households).set(values).where(eq(households.id, householdId)).run();
  }

  private withdrawOffer(tx: Tx, householdId: string, memberId: string): void {
    tx.update(households)
      .set({ transferToMemberId: null })
      .where(and(eq(households.id, householdId), eq(households.transferToMemberId, memberId)))
      .run();
  }

  /** Steps the old owner down first: the unique index never allows two owners. */
  private makeOwner(
    tx: Tx,
    householdId: string,
    memberId: string,
    ownerChangedBy: 'OWNER' | 'ADMINISTRATOR',
    now: Date,
  ): void {
    tx.update(householdMembers)
      .set({ role: 'MEMBER' })
      .where(
        and(
          eq(householdMembers.householdId, householdId),
          eq(householdMembers.role, 'OWNER'),
          isNull(householdMembers.endedAt),
        ),
      )
      .run();
    tx.update(householdMembers)
      .set({ role: 'OWNER' })
      .where(eq(householdMembers.id, memberId))
      .run();
    this.setHousehold(tx, householdId, {
      transferToMemberId: null,
      ownerChangedAt: now,
      ownerChangedBy,
    });
    this.logger.warn(`Household ${householdId}: owner is now ${memberId}, by ${ownerChangedBy}`);
  }

  private describe(tx: Tx, { household, me }: Membership): HouseholdDto {
    return {
      id: household.id,
      name: household.name,
      memberId: me.id,
      role: me.role as HouseholdRole,
      revision: household.revision,
      members: membersOf(tx, household.id),
      transferToMemberId: household.transferToMemberId,
      ownerChangedAt: household.ownerChangedAt,
      ownerChangedBy: household.ownerChangedBy,
      dissolvesAt: household.dissolvesAt,
    };
  }
}
