import { BadRequestException, UnprocessableEntityException } from '@nestjs/common';
import type { LedgerItem } from './management.service.js';

export function safe(value: bigint): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new UnprocessableEntityException(
      'Report totals exceed the safe integer money range. Choose a shorter period.',
    );
  }
  return Number(value);
}

const shift = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** Turns timestamps into local calendar dates such as 2026-12-29. */
export function calendar(timeZone: string): (millis: number) => string {
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
  } catch {
    throw new BadRequestException('Choose a valid IANA time zone.');
  }
  return (millis) => {
    if (Number.isNaN(new Date(millis).getTime()))
      throw new UnprocessableEntityException(
        'A ledger timestamp is outside the supported calendar range.',
      );
    const parts = formatter.formatToParts(new Date(millis));
    const part = (type: string) => parts.find((p) => p.type === type)!.value;
    return `${part('year')}-${part('month')}-${part('day')}`;
  };
}

/**
 * Mirrors the app's confirmed-only normalization: transfer principal is not spending.
 * Totals cover PHP only; other currencies are counted in `otherCurrencies`, never added.
 */
export function calculateInsights(
  rows: LedgerItem[],
  period = '30',
  timeZone = 'UTC',
  now = new Date(),
  reportYear?: number,
) {
  const dateKey = calendar(timeZone);
  const today = dateKey(now.getTime());
  const year = reportYear ?? Number(today.slice(0, 4));
  if (year > Number(today.slice(0, 4)))
    throw new BadRequestException('Year cannot be in the future.');
  const to = period === 'year' && year < Number(today.slice(0, 4)) ? `${year}-12-31` : today;
  const from =
    period === 'year'
      ? `${year}-01-01`
      : period === 'month'
        ? `${today.slice(0, 7)}-01`
        : shift(today, 1 - Number(period));
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
  let previousFrom = shift(from, -days);
  let previousTo = shift(from, -1);
  if (period === 'month') {
    previousFrom = `${previousTo.slice(0, 7)}-01`;
    previousTo = shift(
      previousFrom,
      Math.min(Number(today.slice(-2)), Number(previousTo.slice(-2))) - 1,
    );
  }
  // Older builds stored timestamps beyond the Date range; they fit no period, so skip them.
  const normalized = rows
    .filter((row) => !Number.isNaN(new Date(row.occurredAtMillis).getTime()))
    .map((row) => ({
      ...row,
      date: dateKey(row.occurredAtMillis),
      income: row.type === 'INCOME' ? BigInt(row.amountMinor) : 0n,
      spending:
        row.type === 'TRANSFER'
          ? BigInt(row.feeMinor)
          : row.type === 'EXPENSE'
            ? BigInt(row.amountMinor)
            : 0n,
    }));
  const pesos = normalized.filter((r) => r.currency === 'PHP');
  const selected = pesos.filter((r) => r.date >= from && r.date <= to);
  const prior = pesos.filter((r) => r.date >= previousFrom && r.date <= previousTo);
  const others = new Map<string, number>();
  for (const row of normalized)
    if (row.currency !== 'PHP' && row.date >= from && row.date <= to)
      others.set(row.currency, (others.get(row.currency) ?? 0) + 1);
  const sum = (items: typeof selected, key: 'income' | 'spending') =>
    items.reduce((total, r) => total + r[key], 0n);
  const income = sum(selected, 'income');
  const spending = sum(selected, 'spending');
  const categories = new Map<string, bigint>();
  const monthlyCategories = new Map<string, Map<string, bigint>>();
  const incomeCategories = new Map<string, bigint>();
  const daily = Array.from({ length: days }, (_, i) => ({
    date: shift(from, i),
    spending: 0n,
    income: 0n,
  }));
  const dailyMap = new Map(daily.map((d) => [d.date, d]));
  for (const row of selected) {
    if (row.spending > 0n) {
      const category = row.type === 'TRANSFER' ? 'Transfer fees' : row.category;
      categories.set(category, (categories.get(category) ?? 0n) + row.spending);
      const month = row.date.slice(0, 7);
      const values = monthlyCategories.get(month) ?? new Map<string, bigint>();
      values.set(category, (values.get(category) ?? 0n) + row.spending);
      monthlyCategories.set(month, values);
    }
    if (row.income > 0n)
      incomeCategories.set(row.category, (incomeCategories.get(row.category) ?? 0n) + row.income);
    const day = dailyMap.get(row.date)!;
    day.spending += row.spending;
    day.income += row.income;
  }
  const categoryList = (values: Map<string, bigint>) =>
    [...values]
      .map(([category, amount]) => ({ category, amountMinor: safe(amount) }))
      .sort((a, b) => b.amountMinor - a.amountMinor || a.category.localeCompare(b.category));
  const months = new Map<string, { income: bigint; spending: bigint; from: string; to: string }>();
  for (const day of daily) {
    const month = day.date.slice(0, 7);
    const totals = months.get(month) ?? { income: 0n, spending: 0n, from: day.date, to: day.date };
    totals.income += day.income;
    totals.spending += day.spending;
    totals.to = day.date;
    months.set(month, totals);
  }
  const monthly = [...months].map(([month, totals]) => {
    const monthEnd = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0))
      .toISOString()
      .slice(0, 10);
    return {
      month,
      from: totals.from,
      to: totals.to,
      complete:
        totals.from === `${month}-01` && totals.to === monthEnd && month < today.slice(0, 7),
      spendingMinor: safe(totals.spending),
      incomeMinor: safe(totals.income),
    };
  });
  const categoryNames = categoryList(categories).map((c) => c.category);
  const weekdays = Array.from({ length: 7 }, () => 0);
  for (const row of selected)
    if (row.spending > 0n) weekdays[new Date(`${row.date}T00:00:00Z`).getUTCDay()]!++;
  const expenseRows = selected.filter((r) => r.spending > 0n);
  const merchants = new Map<string, number>();
  for (const row of expenseRows) merchants.set(row.title, (merchants.get(row.title) ?? 0) + 1);
  const frequent = [...merchants].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  return {
    period,
    timeZone,
    from,
    to,
    currency: 'PHP',
    otherCurrencies: [...others]
      .map(([currency, count]) => ({ currency, count }))
      .sort((a, b) => a.currency.localeCompare(b.currency)),
    days,
    incomeMinor: safe(income),
    spendingMinor: safe(spending),
    netMinor: safe(income - spending),
    averageDailyMinor: safe(spending / BigInt(days)),
    transferFeesMinor: safe(
      selected
        .filter((r) => r.type === 'TRANSFER')
        .reduce((total, r) => total + BigInt(r.feeMinor), 0n),
    ),
    noSpendDays: daily.filter((d) => d.spending === 0n).length,
    previous: {
      from: previousFrom,
      to: previousTo,
      incomeMinor: safe(sum(prior, 'income')),
      spendingMinor: safe(sum(prior, 'spending')),
    },
    categories: categoryList(categories),
    incomeCategories: categoryList(incomeCategories),
    daily: daily.map((d) => ({
      date: d.date,
      spendingMinor: safe(d.spending),
      incomeMinor: safe(d.income),
    })),
    monthly: monthly.map((month, index) => {
      const previous = monthly[index - 1];
      const comparable = month.complete && previous?.complete;
      return {
        ...month,
        categories: categoryNames.map((category) => {
          const amount = monthlyCategories.get(month.month)?.get(category) ?? 0n;
          const priorAmount = previous
            ? (monthlyCategories.get(previous.month)?.get(category) ?? 0n)
            : null;
          const change = comparable && priorAmount !== null ? amount - priorAmount : null;
          // Round percentages to hundredths, keeping all money arithmetic in integers.
          const basisPoints =
            change !== null && priorAmount !== null && priorAmount > 0n
              ? (change * 10000n + (change < 0n ? -(priorAmount / 2n) : priorAmount / 2n)) /
                priorAmount
              : null;
          return {
            category,
            amountMinor: safe(amount),
            previousAmountMinor: priorAmount === null ? null : safe(priorAmount),
            changeMinor: change === null ? null : safe(change),
            changePercent: basisPoints === null ? null : Number(basisPoints) / 100,
          };
        }),
      };
    }),
    largestExpenses: [...expenseRows]
      .sort((a, b) =>
        a.spending > b.spending ? -1 : a.spending < b.spending ? 1 : a.id.localeCompare(b.id),
      )
      .slice(0, 5)
      .map((r) => ({ title: r.title, amountMinor: safe(r.spending), date: r.date })),
    frequentExpense: frequent ? { title: frequent[0], count: frequent[1] } : null,
    busiestWeekday: expenseRows.length
      ? ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][
          weekdays.indexOf(Math.max(...weekdays))
        ]
      : null,
  };
}
