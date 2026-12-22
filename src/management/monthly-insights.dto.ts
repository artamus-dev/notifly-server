import { ApiProperty } from '@nestjs/swagger';
import { ApiInt64Property } from '../common/api-docs.js';

export class MonthlyCategoryDto {
  category: string;
  @ApiInt64Property()
  amountMinor: number;
  @ApiProperty({ type: 'integer', format: 'int64', nullable: true })
  previousAmountMinor: number | null;
  /** Null unless both adjacent months are complete. */
  @ApiProperty({ type: 'integer', format: 'int64', nullable: true })
  changeMinor: number | null;
  /** Percentage rounded to two decimal places; null for partial months or a zero baseline. */
  @ApiProperty({ type: Number, nullable: true })
  changePercent: number | null;
}

export class MonthlyInsightDto {
  month: string;
  from: string;
  to: string;
  /** False for the current month and months clipped by the selected period. */
  complete: boolean;
  @ApiInt64Property()
  spendingMinor: number;
  @ApiInt64Property()
  incomeMinor: number;
  categories: MonthlyCategoryDto[];
}

/** The monthly portion of Insights; period-wide aggregates are also returned. */
export class MonthlyInsightsDto {
  monthly: MonthlyInsightDto[];
}
