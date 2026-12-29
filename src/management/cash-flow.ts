import { BadRequestException } from '@nestjs/common';
import type { CashFlowDto } from './cash-flow.dto.js';
import { calendar, safe } from './insights.js';
import type { LedgerItem } from './management.service.js';

/** Both dates are included. Flows cover PHP only; other currencies are counted, never added. */
export function calculateCashFlow(
  rows: LedgerItem[],
  from: string,
  to: string,
  timeZone = 'UTC',
): CashFlowDto {
  if (from > to) throw new BadRequestException('Choose an end date on or after the start date.');
  const dateKey = calendar(timeZone);
  const items = rows.filter((row) => {
    // Older builds stored timestamps beyond the Date range; they fit no period, so skip them.
    if (Number.isNaN(new Date(row.occurredAtMillis).getTime())) return false;
    const date = dateKey(row.occurredAtMillis);
    return date >= from && date <= to;
  });
  const flows = new Map<
    string,
    {
      fromAccount: string | null;
      toAccount: string | null;
      amount: bigint;
      fee: bigint;
      transfers: number;
    }
  >();
  const others = new Map<string, number>();
  for (const row of items) {
    if (row.type !== 'TRANSFER') continue;
    if (row.currency !== 'PHP') {
      others.set(row.currency, (others.get(row.currency) ?? 0) + 1);
      continue;
    }
    const key = JSON.stringify([row.accountName, row.toAccountName]);
    const flow = flows.get(key) ?? {
      fromAccount: row.accountName,
      toAccount: row.toAccountName,
      amount: 0n,
      fee: 0n,
      transfers: 0,
    };
    flow.amount += BigInt(row.amountMinor);
    flow.fee += BigInt(row.feeMinor);
    flow.transfers++;
    flows.set(key, flow);
  }
  return {
    from,
    to,
    timeZone,
    currency: 'PHP',
    flows: [...flows.values()]
      .map(({ amount, fee, ...flow }) => ({
        ...flow,
        amountMinor: safe(amount),
        feeMinor: safe(fee),
      }))
      .sort((a, b) => b.amountMinor - a.amountMinor),
    otherCurrencies: [...others]
      .map(([currency, count]) => ({ currency, count }))
      .sort((a, b) => a.currency.localeCompare(b.currency)),
    items,
  };
}
