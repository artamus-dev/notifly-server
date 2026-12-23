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

export class CategoryTotalDto {
  category: string;
  @ApiInt64Property()
  amountMinor: number;
}

export class DailyInsightDto {
  date: string;
  @ApiInt64Property()
  spendingMinor: number;
  @ApiInt64Property()
  incomeMinor: number;
}

export class PreviousPeriodDto {
  from: string;
  to: string;
  @ApiInt64Property()
  incomeMinor: number;
  @ApiInt64Property()
  spendingMinor: number;
}

export class OtherCurrencyDto {
  currency: string;
  count: number;
}

export class LargestExpenseDto {
  title: string;
  @ApiInt64Property()
  amountMinor: number;
  date: string;
}

export class FrequentExpenseDto {
  title: string;
  count: number;
}

export class InsightsDto {
  period: string;
  timeZone: string;
  from: string;
  to: string;
  currency: string;
  /** Entries of the period that the peso totals leave out. */
  otherCurrencies: OtherCurrencyDto[];
  days: number;
  @ApiInt64Property()
  incomeMinor: number;
  @ApiInt64Property()
  spendingMinor: number;
  /** Negative when spending exceeds income. */
  @ApiProperty({ type: 'integer', format: 'int64' })
  netMinor: number;
  @ApiInt64Property()
  averageDailyMinor: number;
  @ApiInt64Property()
  transferFeesMinor: number;
  noSpendDays: number;
  previous: PreviousPeriodDto;
  categories: CategoryTotalDto[];
  incomeCategories: CategoryTotalDto[];
  daily: DailyInsightDto[];
  monthly: MonthlyInsightDto[];
  largestExpenses: LargestExpenseDto[];
  frequentExpense: FrequentExpenseDto | null;
  @ApiProperty({ type: String, nullable: true })
  busiestWeekday: string | null;
}
