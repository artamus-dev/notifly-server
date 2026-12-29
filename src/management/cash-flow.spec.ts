import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { calculateCashFlow } from './cash-flow.js';
import type { AccountFlowDto } from './cash-flow.dto.js';
import type { LedgerItem } from './management.service.js';

const row = (values: Partial<LedgerItem> = {}): LedgerItem => ({
  id: 'test',
  title: '[TEST] Transfer',
  amountMinor: 10_000,
  currency: 'PHP',
  type: 'TRANSFER',
  category: '[TEST] Transfer',
  occurredAtMillis: Date.parse('2026-03-15T12:00:00Z'),
  feeMinor: 0,
  accountName: '[TEST] BPI',
  toAccountName: '[TEST] GCash',
  source: '[TEST]',
  sourceId: '[TEST]',
  ...values,
});
const march = (rows: LedgerItem[], timeZone = 'UTC') =>
  calculateCashFlow(rows, '2026-03-01', '2026-03-31', timeZone);
const at = (iso: string) => row({ id: iso, occurredAtMillis: Date.parse(iso) });

describe('calculateCashFlow', () => {
  it('adds up peso transfers per direction and lists every entry', () => {
    const rows = [
      row({ feeMinor: 1_500 }),
      row({ amountMinor: 5 }),
      row({ accountName: '[TEST] GCash', toAccountName: '[TEST] BPI', amountMinor: 700 }),
      row({ accountName: null, toAccountName: null, amountMinor: 300 }),
      row({ type: 'EXPENSE', toAccountName: null }),
      row({ type: 'INCOME', toAccountName: null }),
      row({ currency: 'USD' }),
    ];
    const result = march(rows);
    expect(result.flows).toEqual([
      {
        fromAccount: '[TEST] BPI',
        toAccount: '[TEST] GCash',
        amountMinor: 10_005,
        feeMinor: 1_500,
        transfers: 2,
      },
      {
        fromAccount: '[TEST] GCash',
        toAccount: '[TEST] BPI',
        amountMinor: 700,
        feeMinor: 0,
        transfers: 1,
      },
      { fromAccount: null, toAccount: null, amountMinor: 300, feeMinor: 0, transfers: 1 },
    ]);
    expect(result.otherCurrencies).toEqual([{ currency: 'USD', count: 1 }]);
    expect(result.items).toEqual(rows);
  });

  it('includes both end dates in the chosen time zone', () => {
    const rows = [
      at('2026-02-28T15:59:59.999Z'),
      at('2026-02-28T16:00:00Z'),
      at('2026-03-31T15:59:59.999Z'),
      at('2026-03-31T16:00:00Z'),
    ];
    expect(march(rows, 'Asia/Manila').items.map((r) => r.id)).toEqual([rows[1]!.id, rows[2]!.id]);
  });

  it('refuses reversed dates, unknown time zones and totals that would be rounded', () => {
    expect(() => calculateCashFlow([], '2026-03-02', '2026-03-01')).toThrow('end date');
    expect(() => march([], 'Mars/Base')).toThrow('time zone');
    expect(() => march([row({ amountMinor: Number.MAX_SAFE_INTEGER }), row()])).toThrow('safe');
    expect(march([]).flows).toEqual([]);
  });
});

interface FlowNode {
  name: string | null;
  amount: bigint;
  y: number;
  height: number;
  size: number;
}
interface FlowBand extends AccountFlowDto {
  size: number;
  fromY: number;
  toY: number;
}

const flow = (fromAccount: string | null, toAccount: string | null, amountMinor: number) => ({
  fromAccount,
  toAccount,
  amountMinor,
  feeMinor: 0,
  transfers: 1,
});
const layout = (flows: AccountFlowDto[]) => {
  const page = createContext({ flows });
  runInContext(readFileSync('public/cash-flow.js', 'utf8'), page);
  return runInContext('flowLayout(flows)', page) as {
    height: number;
    left: FlowNode[];
    right: FlowNode[];
    bands: FlowBand[];
  };
};

describe('cash flow diagram', () => {
  it('scales bands by amount and stacks them inside their accounts without overlap', () => {
    const { height, left, right, bands } = layout([
      flow('[TEST] A', '[TEST] B', 600),
      flow('[TEST] A', '[TEST] C', 200),
      flow('[TEST] B', '[TEST] A', 199),
      flow(null, '[TEST] B', 1),
    ]);
    expect(bands[0]!.size / bands[1]!.size).toBeCloseTo(3);
    expect(left.map((n) => [n.name, n.amount])).toEqual([
      ['[TEST] A', 800n],
      ['[TEST] B', 199n],
      [null, 1n],
    ]);
    for (const [nodes, side, start] of [
      [left, 'fromAccount', 'fromY'],
      [right, 'toAccount', 'toY'],
    ] as const)
      nodes.forEach((node, i) => {
        const next = nodes[i + 1];
        expect(node.y + node.height).toBeLessThanOrEqual(next ? next.y : height + 0.001);
        let y = node.y + (node.height - node.size) / 2;
        for (const band of bands
          .filter((b) => b[side] === node.name)
          .sort((a, b) => a[start] - b[start])) {
          expect(band[start]).toBeCloseTo(y);
          y += band.size;
        }
        expect(y).toBeLessThanOrEqual(node.y + node.height + 0.001);
      });
  });
});
