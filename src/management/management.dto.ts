import { OmitType } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsInt,
  Min,
  Max,
  IsString,
  Matches,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { Trim } from '../common/validation.js';
import { SyncTransactionDto } from '../transactions/dto/sync-transaction.dto.js';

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

export class ManualEntryDto extends OmitType(SyncTransactionDto, ['id'] as const) {
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{1,128}$/)
  eventId: string;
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
