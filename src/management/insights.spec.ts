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
  accountName: null,
  toAccountName: null,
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

  it('reports actual category totals and changes for complete months', () => {
    const entry = (month: number, category: string, amountMinor: number) =>
      row({
        category: `[TEST] ${category}`,
        amountMinor,
        occurredAtMillis: Date.UTC(2026, month - 1, 5),
      });
    const result = calculateInsights(
      [
        entry(1, 'Subscriptions', 10000),
        entry(1, 'Travel', 5000),
        entry(2, 'Subscriptions', 12000),
        entry(2, 'Dining', 3000),
        entry(3, 'Subscriptions', 2000),
        row({
          type: 'TRANSFER',
          amountMinor: 999999,
          feeMinor: 100,
          occurredAtMillis: Date.UTC(2026, 1, 5),
        }),
        { ...entry(2, 'Subscriptions', 999999), type: 'INCOME' },
      ],
      'year',
      'UTC',
      now,
    );
    const [january, february, march] = result.monthly;
    expect(january).toMatchObject({ from: '2026-01-01', to: '2026-01-31', complete: true });
    expect(february).toMatchObject({ from: '2026-02-01', to: '2026-02-28', complete: true });
    expect(march).toMatchObject({ from: '2026-03-01', to: '2026-03-15', complete: false });
    expect(january!.categories.find((c) => c.category === '[TEST] Subscriptions')).toMatchObject({
      previousAmountMinor: null,
      changeMinor: null,
      changePercent: null,
    });
    expect(february!.categories.find((c) => c.category === '[TEST] Subscriptions')).toEqual({
      category: '[TEST] Subscriptions',
      amountMinor: 12000,
      previousAmountMinor: 10000,
      changeMinor: 2000,
      changePercent: 20,
    });
    expect(february!.categories.find((c) => c.category === '[TEST] Travel')).toMatchObject({
      amountMinor: 0,
      previousAmountMinor: 5000,
      changeMinor: -5000,
      changePercent: -100,
    });
    expect(february!.categories.find((c) => c.category === '[TEST] Dining')).toMatchObject({
      amountMinor: 3000,
      previousAmountMinor: 0,
      changeMinor: 3000,
      changePercent: null,
    });
    expect(february!.categories.find((c) => c.category === 'Transfer fees')?.amountMinor).toBe(100);
    expect(march!.categories.find((c) => c.category === '[TEST] Subscriptions')).toMatchObject({
      amountMinor: 2000,
      previousAmountMinor: 12000,
      changeMinor: null,
      changePercent: null,
    });
    for (const month of result.monthly)
      expect(month.categories.reduce((sum, c) => sum + c.amountMinor, 0)).toBe(month.spendingMinor);
    for (const category of result.categories)
      expect(
        result.monthly.reduce(
          (sum, m) => sum + m.categories.find((c) => c.category === category.category)!.amountMinor,
          0,
        ),
      ).toBe(category.amountMinor);
  });

  it('fills missing months and rounds percentages without inventing a zero-baseline percentage', () => {
    const result = calculateInsights(
      [
        row({ amountMinor: 300, occurredAtMillis: Date.UTC(2026, 0, 2) }),
        row({ amountMinor: 100, occurredAtMillis: Date.UTC(2026, 1, 2) }),
        row({ amountMinor: 300, occurredAtMillis: Date.UTC(2026, 3, 2) }),
      ],
      'year',
      'UTC',
      new Date('2026-05-02T12:00:00Z'),
    );
    expect(result.monthly.map((m) => m.categories[0]!.amountMinor)).toEqual([300, 100, 0, 300, 0]);
    expect(result.monthly[1]!.categories[0]!.changePercent).toBe(-66.67);
    expect(result.monthly[2]!.categories[0]).toMatchObject({
      changeMinor: -100,
      changePercent: -100,
    });
    expect(result.monthly[3]!.categories[0]).toMatchObject({
      changeMinor: 300,
      changePercent: null,
    });
  });

  it('uses local month boundaries and does not compare clipped month slices', () => {
    const rows = [
      row({ occurredAtMillis: Date.parse('2026-02-28T15:59:59Z') }),
      row({ occurredAtMillis: Date.parse('2026-02-28T16:00:00Z'), amountMinor: 20000 }),
    ];
    const result = calculateInsights(rows, '30', 'Asia/Manila', now);
    expect(result.monthly.map((m) => m.spendingMinor)).toEqual([10000, 20000]);
    expect(result.monthly.every((m) => !m.complete)).toBe(true);
    expect(result.monthly[1]!.categories[0]!.changeMinor).toBeNull();
    expect(result.monthly[1]!.categories[0]!.changePercent).toBeNull();
  });

  it('handles an empty ledger and safe-integer category changes', () => {
    expect(
      calculateInsights([], 'year', 'UTC', now).monthly.every((m) => m.categories.length === 0),
    ).toBe(true);
    const result = calculateInsights(
      [row({ amountMinor: Number.MAX_SAFE_INTEGER, occurredAtMillis: Date.UTC(2026, 0, 1) })],
      'year',
      'UTC',
      now,
    );
    expect(result.monthly[1]!.categories[0]).toMatchObject({
      changeMinor: -Number.MAX_SAFE_INTEGER,
      changePercent: -100,
    });
  });
});
