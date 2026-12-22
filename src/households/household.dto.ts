import { OmitType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  Validate,
  ValidateIf,
  ValidateNested,
  ValidatorConstraint,
  type ValidationArguments,
  type ValidatorConstraintInterface,
} from 'class-validator';
import { ApiInt64Property, ApiInt64PropertyOptional } from '../common/api-docs.js';
import { MAX_SAFE_INTEGER, Trim } from '../common/validation.js';
import { ListTransactionsQueryDto } from '../transactions/dto/list-transactions-query.dto.js';
import { ChangeOperation, MAX_CHANGES_PER_REQUEST } from '../transactions/dto/sync-changes.dto.js';
import { SyncTransactionDto } from '../transactions/dto/sync-transaction.dto.js';

/** Lowercase only: SQLite compares text exactly, so two spellings would be two ids. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Others see these names in lists, beside codes and in the administrator's terminal. */
const PRINTABLE = /^[^\p{Cc}\u202A-\u202E\u2066-\u2069]*$/u;
const PRINTABLE_ERROR = { message: '$property must not contain control characters' };

export enum HouseholdRole {
  OWNER = 'OWNER',
  MEMBER = 'MEMBER',
  VIEWER = 'VIEWER',
}

/** What happens to the rows a person shared when they leave, are removed or become a viewer. */
export enum SharedRows {
  KEEP = 'KEEP',
  REMOVE = 'REMOVE',
}

export class CreateHouseholdDto {
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  @Matches(PRINTABLE, PRINTABLE_ERROR)
  name: string;

  /** The creator's name as other members see it. */
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  @Matches(PRINTABLE, PRINTABLE_ERROR)
  memberName: string;
}

export class CreateInvitationDto {
  @IsIn([HouseholdRole.MEMBER, HouseholdRole.VIEWER])
  role: HouseholdRole.MEMBER | HouseholdRole.VIEWER;
}

export class InvitationTokenDto {
  @IsString()
  @Matches(/^nfi_[A-Za-z0-9_-]{43}$/)
  token: string;
}

export class AcceptInvitationDto extends InvitationTokenDto {
  /** Needed for a household invitation; omit it when linking a phone. */
  @IsOptional()
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  @Matches(PRINTABLE, PRINTABLE_ERROR)
  memberName?: string;
}

export class ConfirmCodeDto {
  /** The code read from the other phone. */
  @IsString()
  @Matches(/^\d{6}$/)
  code: string;
}

export class ChangeRoleDto extends CreateInvitationDto {
  @IsOptional()
  @IsEnum(SharedRows)
  sharedRows?: SharedRows;
}

export class EndMembershipQueryDto {
  @IsOptional()
  @IsEnum(SharedRows)
  sharedRows?: SharedRows;
}

export class OfferOwnershipDto {
  @IsString()
  @Matches(UUID)
  memberId: string;
}

export class SharedTransactionDto extends OmitType(SyncTransactionDto, ['id'] as const) {}

@ValidatorConstraint({ name: 'householdChangeIsComplete' })
class HouseholdChangeIsComplete implements ValidatorConstraintInterface {
  validate(operation: unknown, { object }: ValidationArguments): boolean {
    const change = object as HouseholdChangeDto;
    if (operation === ChangeOperation.UPSERT) {
      return typeof change.transaction === 'object' && change.transaction !== null;
    }
    if (operation === ChangeOperation.DELETE) {
      return change.transaction === undefined && change.baseRevision !== undefined;
    }
    return true; // IsEnum reports unknown operations
  }

  defaultMessage(): string {
    return '$property UPSERT needs a transaction; DELETE needs a baseRevision and no transaction';
  }
}

export class HouseholdChangeDto {
  /** A new UUID for every edit. Sending it again returns the first outcome. */
  @Matches(UUID)
  changeId: string;

  /** The shared transaction's permanent random UUID. */
  @Matches(UUID)
  syncId: string;

  /** The revision this edit started from. Omit it only for a row never shared here before. */
  @ApiInt64PropertyOptional()
  @ValidateIf((_, value) => value !== undefined)
  @IsInt()
  @Min(1)
  @Max(MAX_SAFE_INTEGER)
  baseRevision?: number;

  @IsEnum(ChangeOperation)
  @Validate(HouseholdChangeIsComplete)
  operation: ChangeOperation;

  /** Present for UPSERT, absent for DELETE. */
  @ValidateIf((_, value) => value !== undefined)
  @IsObject() // ValidateNested alone accepts an array
  @ValidateNested()
  @Type(() => SharedTransactionDto)
  transaction?: SharedTransactionDto;
}

export class HouseholdChangesDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_CHANGES_PER_REQUEST)
  @ArrayUnique((change: HouseholdChangeDto | null) => change?.syncId, {
    message: 'changes must hold at most one change for each syncId',
  })
  @ValidateNested({ each: true })
  @Type(() => HouseholdChangeDto)
  changes: HouseholdChangeDto[];
}

export class HouseholdMemberDto {
  id: string;
  name: string;
  role: HouseholdRole;
  /** False for someone who left or was removed but still has rows in the history. */
  active: boolean;
  joinedAt: Date;
}

export class HouseholdDto {
  id: string;
  name: string;
  /** The caller's own membership. */
  memberId: string;
  role: HouseholdRole;
  @ApiInt64Property()
  revision: number;
  members: HouseholdMemberDto[];
  /** Member offered ownership and yet to answer. */
  transferToMemberId: string | null;
  ownerChangedAt: Date | null;
  ownerChangedBy: string | null;
  /** When the household and its rows are deleted, if the owner has announced it. */
  dissolvesAt: Date | null;
}

export class CreatedInvitationDto {
  id: string;
  /** Returned once; only its hash is stored. */
  token: string;
  expiresAt: Date;
}

export class AcceptedInvitationDto {
  /** Show it until the inviter confirms the same code on their phone. */
  verificationCode: string;
}

export class PendingInvitationDto {
  id: string;
  /** Null for a phone link. */
  role: HouseholdRole | null;
  expiresAt: Date;
  /** Name given by the person who accepted, or the phone's name for a phone link. */
  acceptedBy: string | null;
  /** Compare with the code on the other phone before confirming. */
  verificationCode: string | null;
}

export class InvitationPreviewDto {
  /** `HOUSEHOLD` joins a household; `PHONE` links this phone to someone already in one. */
  kind: string;
  householdName: string | null;
  ownerName: string | null;
  role: HouseholdRole | null;
  expiresAt: Date;
  /** Set once this phone has accepted and waits for confirmation. */
  verificationCode: string | null;
}

export class HouseholdPhoneDto {
  id: string;
  name: string;
  linkedAt: Date;
  current: boolean;
}

export class HouseholdRowDto {
  syncId: string;
  authorMemberId: string;
  @ApiInt64Property()
  revision: number;
  /** Null once removed. */
  transaction: SharedTransactionDto | null;
  removedAt: Date | null;
  removedByMemberId: string | null;
}

export class HouseholdChangeResultDto {
  changeId: string;
  syncId: string;
  /** `APPLIED`, or `CONFLICT` when the row has moved past `baseRevision`. */
  outcome: string;
  /** The revision an applied change created; null for a conflict. */
  @ApiInt64Property({ nullable: true })
  revision: number | null;
  /** The server's version of the row, for a conflict. */
  current: HouseholdRowDto | null;
}

export class HouseholdChangesResponseDto {
  results: HouseholdChangeResultDto[];
}

export class HouseholdFeedQueryDto extends OmitType(ListTransactionsQueryDto, ['after'] as const) {
  /** Return rows changed after this revision (the previous page's `nextAfter`). */
  @ApiInt64PropertyOptional({ default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(MAX_SAFE_INTEGER)
  after: number = 0;
}

export class HouseholdFeedDto {
  /** The household's newest revision. A value below the caller's cursor means a restored server. */
  @ApiInt64Property()
  revision: number;
  items: HouseholdRowDto[];
  @ApiInt64Property()
  nextAfter: number;
  hasMore: boolean;
  /** Current names, roles and former members, so row authors can always be labeled. */
  members: HouseholdMemberDto[];
}
