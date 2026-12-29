import { ApiProperty, IntersectionType, PickType } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsInt,
  IsISO8601,
  IsObject,
  IsUUID,
  Min,
  Max,
  IsString,
  Matches,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiInt64Property } from '../common/api-docs.js';
import { MAX_SAFE_INTEGER, Trim } from '../common/validation.js';
import { LedgerTransactionDto, MAX_TWO_WAY_ROWS } from '../ledger/dto/two-way-sync.dto.js';
import type { OwnerEdit } from '../ledger/ledger.service.js';
import { PhpEntryDto, SyncTransactionDto } from '../transactions/dto/sync-transaction.dto.js';

export class NameDto {
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  name: string;
}

export class ApproveDeviceDto {
  /** Omitted means `LEDGER`. `HOUSEHOLD` limits the device to household routes. */
  @ValidateIf((_, value) => value !== undefined)
  @IsIn(['LEDGER', 'HOUSEHOLD'])
  access?: 'LEDGER' | 'HOUSEHOLD';
}

export class ManualEntryDto extends PhpEntryDto {
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{1,128}$/)
  eventId: string;
}

/** An entry the server owner adds. Only they may name accounts; webhooks and devices may not. */
export class OwnerEntryDto extends IntersectionType(
  ManualEntryDto,
  PickType(SyncTransactionDto, ['accountName', 'toAccountName'] as const),
) {}

export class OwnerEditDto implements OwnerEdit {
  @IsUUID('4')
  id: string;

  /** The entry's `revision` when it was read. */
  @ApiInt64Property()
  @IsInt()
  @Min(1)
  @Max(MAX_SAFE_INTEGER)
  revision: number;

  /** The whole entry as it should be; a left-out account name is removed. `null` deletes. */
  @ApiProperty({ type: LedgerTransactionDto, nullable: true })
  @ValidateIf((_, value) => value !== null)
  @IsObject() // ValidateNested alone accepts an array
  @ValidateNested()
  @Type(() => LedgerTransactionDto)
  entry: LedgerTransactionDto | null;
}

export class OwnerEditsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_TWO_WAY_ROWS)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => OwnerEditDto)
  changes: OwnerEditDto[];
}

export class LedgerQueryDto {
  /** Return every entry instead of the latest 200. */
  @IsOptional()
  @IsIn(['true'])
  all?: 'true';
}

export class InsightsQueryDto {
  @IsIn(['7', '15', '30', 'month', 'year'])
  period = '30';

  @IsString()
  @MaxLength(80)
  timeZone = 'UTC';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1970)
  @Max(9999)
  year?: number;
}

export class CashFlowQueryDto {
  /** First local calendar date, included. @example "2026-12-01" */
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsISO8601({ strict: true })
  from: string;

  /** Last local calendar date, included. @example "2026-12-31" */
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsISO8601({ strict: true })
  to: string;

  @IsString()
  @MaxLength(80)
  timeZone?: string = 'UTC';
}

export class ChatTurnDto {
  @IsIn(['user', 'assistant'])
  role: 'user' | 'assistant';
  @IsString()
  @MaxLength(6000)
  content: string;
}

export class ChatDto extends InsightsQueryDto {
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(4000)
  message: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(8)
  @ValidateNested({ each: true })
  @Type(() => ChatTurnDto)
  history?: ChatTurnDto[];
}
