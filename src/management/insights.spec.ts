import { calculateInsights } from './insights.js';
import type { LedgerItem } from './management.service.js';

const now = new Date('2026-03-15T12:00:00Z');
const row = (values: Partial<LedgerItem> = {}): LedgerItem => ({
  id: 'test',
  title: '[TEST] Expense',
  amountMinor: 10000,
  currency: 'PHP',
  type: 'EXPENSE',
  category: '[TEST] Food',
  occurredAtMillis: now.getTime(),
  feeMinor: 0,
  source: '[TEST]',
  sourceId: '[TEST]',
  ...values,
});

describe('app Insights port', () => {
  it('includes full prior-year reviews and leap-day buckets', () => {
    const result = calculateInsights(
      [row({ occurredAtMillis: Date.parse('2024-12-31T12:00:00Z') })],
      'year',
      'UTC',
      now,
      2024,
    );
    expect(result.days).toBe(366);
    expect(result.to).toBe('2024-12-31');
    expect(result.monthly).toHaveLength(12);
    expect(result.spendingMinor).toBe(10000);
  });
  it('excludes transfer principal, includes fees, and fills zero days', () => {
    const result = calculateInsights(
      [
        row(),
        row({ type: 'TRANSFER', amountMinor: 99999, feeMinor: 101 }),
        row({ type: 'TRANSFER', feeMinor: 0 }),
        row({ type: 'INCOME', amountMinor: 50000 }),
      ],
      '7',
      'UTC',
      now,
    );
    expect(result.spendingMinor).toBe(10101);
    expect(result.incomeMinor).toBe(50000);
    expect(result.netMinor).toBe(39899);
    expect(result.averageDailyMinor).toBe(1443);
    expect(result.noSpendDays).toBe(6);
    expect(result.daily).toHaveLength(7);
    expect(result.categories.find((c) => c.category === 'Transfer fees')?.amountMinor).toBe(101);
  });
  it('uses local calendar boundaries across time zones', () => {
    const result = calculateInsights(
      [
        row({ occurredAtMillis: Date.parse('2026-03-08T16:00:00Z') }),
        row({ occurredAtMillis: Date.parse('2026-03-08T15:59:59Z') }),
      ],
      '7',
      'Asia/Manila',
      now,
    );
    expect(result.from).toBe('2026-03-09');
    expect(result.spendingMinor).toBe(10000);
    expect(result.previous.spendingMinor).toBe(10000);
  });
  it('caps the preceding month comparison to its end', () => {
    const result = calculateInsights([], 'month', 'UTC', new Date('2026-03-31T12:00:00Z'));
    expect(result.previous).toEqual({
      from: '2026-02-01',
      to: '2026-02-28',
      incomeMinor: 0,
      spendingMinor: 0,
    });
  });
  it('reports zero safely and excludes future and earlier rows', () => {
    const result = calculateInsights(
      [
        row({ occurredAtMillis: Date.parse('2026-01-01') }),
        row({ occurredAtMillis: Date.parse('2026-04-01') }),
      ],
      '15',
      'UTC',
      now,
    );
    expect(result.spendingMinor).toBe(0);
    expect(result.noSpendDays).toBe(15);
    expect(result.busiestWeekday).toBeNull();
  });
  it('skips stored rows outside the Date range instead of failing the report', () => {
    const result = calculateInsights(
      [
        row(),
        row({ id: 'bad', title: '[TEST] Out of range', occurredAtMillis: 8_640_000_000_000_001 }),
      ],
      '30',
      'UTC',
      now,
    );
    expect(result.spendingMinor).toBe(10000);
    expect(result.incomeMinor).toBe(0);
  });
  it('rejects unsafe aggregate sums instead of rounding', () => {
    expect(() =>
      calculateInsights([row({ amountMinor: Number.MAX_SAFE_INTEGER }), row()], '30', 'UTC', now),
    ).toThrow('safe integer');
  });
  it('totals pesos only and counts the other currencies of the selected period', () => {
    const usd = { currency: 'USD', title: '[TEST] Dollar', category: '[TEST] Travel' };
    const pesos = [row(), row({ occurredAtMillis: Date.parse('2026-03-05T12:00:00Z') })];
    const result = calculateInsights(
      [
        ...pesos,
        row({ ...usd, amountMinor: 999999 }),
        row({ ...usd, type: 'INCOME' }),
        row({ ...usd, type: 'TRANSFER', feeMinor: 500 }),
        row({ currency: 'JPY' }),
        row({ ...usd, occurredAtMillis: Date.parse('2026-03-05T12:00:00Z') }),
        row({ currency: 'KWD', occurredAtMillis: Date.parse('2026-01-01T12:00:00Z') }),
      ],
      '7',
      'UTC',
      now,
    );
    expect(result).toEqual({
      ...calculateInsights(pesos, '7', 'UTC', now),
      otherCurrencies: [
        { currency: 'JPY', count: 1 },
        { currency: 'USD', count: 3 },
      ],
    });
    expect(calculateInsights(pesos, '7', 'UTC', now).otherCurrencies).toEqual([]);
  });
  it('rejects invalid time zones', () => {
    expect(() => calculateInsights([], '7', '[TEST] invalid', now)).toThrow('time zone');
  });
  it('builds year-to-date monthly buckets and expense highlights', () => {
    const result = calculateInsights(
      [row(), row({ id: 'two', occurredAtMillis: Date.parse('2026-02-03'), amountMinor: 20000 })],
      'year',
      'UTC',
      now,
    );
    expect(result.monthly.map((m) => m.spendingMinor)).toEqual([0, 20000, 10000]);
    expect(result.largestExpenses[0]?.amountMinor).toBe(20000);
    expect(result.frequentExpense?.count).toBe(2);
  });
});
