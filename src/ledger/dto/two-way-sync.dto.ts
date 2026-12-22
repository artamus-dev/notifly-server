import { ApiPropertyOptional, OmitType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsInt,
  IsObject,
  IsOptional,
  IsUUID,
  Max,
  Min,
  Validate,
  ValidateNested,
  ValidatorConstraint,
  type ValidationArguments,
  type ValidatorConstraintInterface,
} from 'class-validator';
import { ApiInt64Property, ApiInt64PropertyOptional } from '../../common/api-docs.js';
import { MAX_SAFE_INTEGER } from '../../common/validation.js';
import { ChangeOperation } from '../../transactions/dto/sync-changes.dto.js';
import { SyncTransactionDto } from '../../transactions/dto/sync-transaction.dto.js';

/** Keeps a page or batch of longest-allowed rows inside the app's 1 MiB response limit. */
export const MAX_TWO_WAY_ROWS = 100;

/** The same allow-list as v1 without the device-local id. */
export class LedgerTransactionDto extends OmitType(SyncTransactionDto, ['id'] as const) {}

@ValidatorConstraint({ name: 'twoWayPayload' })
class TwoWayPayload implements ValidatorConstraintInterface {
  validate(operation: unknown, { object }: ValidationArguments): boolean {
    const change = object as TwoWayChangeDto;
    if (operation === ChangeOperation.DELETE)
      return change.transaction === undefined && change.baseRevision !== 0;
    if (operation === ChangeOperation.UPSERT)
      return typeof change.transaction === 'object' && change.transaction !== null;
    return true; // IsEnum reports unknown operations
  }

  defaultMessage(): string {
    return '$property UPSERT needs a transaction; DELETE needs a baseRevision above 0 and no transaction';
  }
}

export class TwoWayChangeDto {
  /** Unique per device and never reused. Repeating it returns the first outcome. */
  @ApiInt64Property()
  @IsInt()
  @Min(1)
  @Max(MAX_SAFE_INTEGER)
  changeId: number;

  /** The transaction's permanent random id, chosen by the device that first uploads it. */
  @IsUUID('4')
  syncId: string;

  /** The row revision this change was made on; 0 for a transaction the server has not seen. */
  @ApiInt64Property()
  @IsInt()
  @Min(0)
  @Max(MAX_SAFE_INTEGER)
  baseRevision: number;

  @IsEnum(ChangeOperation)
  @Validate(TwoWayPayload)
  operation: ChangeOperation;

  @IsOptional()
  @IsObject() // ValidateNested alone accepts an array
  @ValidateNested()
  @Type(() => LedgerTransactionDto)
  transaction?: LedgerTransactionDto;
}

export class TwoWayChangesDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_TWO_WAY_ROWS)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => TwoWayChangeDto)
  changes: TwoWayChangeDto[];
}

export class FeedQueryDto {
  /** Return rows whose revision is greater than this; 0 reads the whole ledger. */
  @ApiInt64PropertyOptional({ default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(MAX_SAFE_INTEGER)
  after: number = 0;

  @ApiPropertyOptional({ type: 'integer', default: MAX_TWO_WAY_ROWS })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_TWO_WAY_ROWS)
  limit: number = MAX_TWO_WAY_ROWS;
}

/** The current version of one ledger row. */
export class LedgerRowDto {
  syncId: string;
  @ApiInt64Property()
  revision: number;
  deleted: boolean;
  /** Absent on a deleted row. */
  transaction?: LedgerTransactionDto;
  /** The caller's change id when the caller made this revision, otherwise null. */
  @ApiInt64Property({ nullable: true })
  ownChangeId: number | null;
  /** The caller's own v1 transaction id when the caller first uploaded the row over v1. */
  @ApiInt64Property({ nullable: true })
  ownTransactionId: number | null;
}

export class FeedPageDto {
  rows: LedgerRowDto[];
  /** The ledger's highest revision; lower than a device's cursor means the server was restored. */
  @ApiInt64Property()
  headRevision: number;
  /** Pass as `after` for the next page; null on the last page. */
  @ApiInt64Property({ nullable: true })
  nextAfter: number | null;
}

export enum TwoWayOutcome {
  APPLIED = 'APPLIED',
  /** The row moved past `baseRevision`. Nothing was changed; `current` holds the row. */
  CONFLICT = 'CONFLICT',
  /** The server has no row for a non-zero `baseRevision`: it was replaced or restored. */
  UNKNOWN_BASE = 'UNKNOWN_BASE',
}

export class TwoWayResultDto {
  @ApiInt64Property()
  changeId: number;
  syncId: string;
  outcome: TwoWayOutcome;
  /** The row's revision after an APPLIED change, otherwise null. */
  @ApiInt64Property({ nullable: true })
  revision: number | null;
  current?: LedgerRowDto;
}

export class TwoWayResponseDto {
  /** One result per submitted change, in request order. */
  results: TwoWayResultDto[];
}
