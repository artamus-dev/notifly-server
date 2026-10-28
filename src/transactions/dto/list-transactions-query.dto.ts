import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { ApiInt64PropertyOptional } from '../../common/api-docs.js';
import { MAX_SAFE_INTEGER } from '../../common/validation.js';

export class ListTransactionsQueryDto {
  /** Return transactions whose local id is greater than this (the previous page's `nextAfter`). */
  @ApiInt64PropertyOptional({ default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(MAX_SAFE_INTEGER)
  after: number = 0;

  @ApiPropertyOptional({ type: 'integer', default: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  limit: number = 100;
}
