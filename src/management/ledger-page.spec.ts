import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

interface PageHelpers {
  matchesFilters(item: object, filters: object): boolean;
  ledgerTotals(items: object[]): { currency: string; in: bigint; out: bigint }[];
  ledgerCsv(items: object[]): string;
  localTime(millis: number): string;
  readEntry(fields: object, original?: object): Record<string, unknown>;
  toLedgerEntry(item: object, patch?: object): Record<string, unknown>;
  ledgerState(): { items: object[]; undo: object[] };
  deleteEntries(items: object[]): Promise<void>;
  undoDelete(): Promise<void>;
}

const account = (name: string | null) => ({ account: JSON.stringify(name) });

describe('dashboard ledger helpers', () => {
  const page = createContext({}) as unknown as PageHelpers;
  for (const file of ['imports', 'ledger'])
    runInContext(readFileSync(`public/${file}.js`, 'utf8'), page as object);
  const at = new Date(2026, 10, 14, 18, 5, 42, 123).getTime();
  const item = {
    id: 'x',
    revision: 3,
    locked: false,
    title: '[TEST] Shop',
    amountMinor: 125005,
    currency: 'PHP',
    type: 'EXPENSE',
    category: 'Food',
    occurredAtMillis: at,
    feeMinor: 0,
    accountName: '[TEST] BPI',
    toAccountName: null,
    source: 'Manual entry',
  };
  const transfer = {
    ...item,
    type: 'TRANSFER',
    feeMinor: 1500,
    toAccountName: '[TEST] GCash',
  };
  const none = { text: '', from: '', to: '', type: '', account: '', category: '' };
  const fields = {
    title: item.title,
    amount: '1,250.05',
    type: 'EXPENSE',
    category: 'Food',
    when: '2026-11-14T18:05',
    fee: '',
    accountName: '[TEST] BPI',
    toAccountName: '',
  };

  const shown = (filters: object, row: object = item) =>
    page.matchesFilters(row, { ...none, ...filters });
  it('combines filters', () => {
    expect(shown({})).toBe(true);
    for (const text of [' shop ', 'FOOD', 'bpi']) expect(shown({ text })).toBe(true);
    expect(shown({ from: '2026-11-14', to: '2026-11-14', type: 'EXPENSE' })).toBe(true);
    expect(shown({ from: '2026-11-15' })).toBe(false);
    expect(shown({ to: '2026-11-13' })).toBe(false);
    expect(shown({ text: 'shop', category: 'Bills' })).toBe(false);
    expect(shown(account('[TEST] GCash'), transfer)).toBe(true);
    expect(shown(account('[TEST] GCash'))).toBe(false);
    // An expense has no second account, so a missing one is not "unknown".
    expect(shown(account(null))).toBe(false);
    expect(shown(account(null), { ...transfer, toAccountName: null })).toBe(true);
  });

  it('totals each currency exactly, counting transfer fees but not transfers', () => {
    const large = { ...item, amountMinor: Number.MAX_SAFE_INTEGER };
    const totals = page.ledgerTotals([
      { ...item, currency: 'JPY', type: 'INCOME', amountMinor: 500 },
      large,
      large,
      transfer,
    ]);
    expect(totals.map((total) => ({ ...total }))).toEqual([
      { currency: 'PHP', in: 0n, out: BigInt(Number.MAX_SAFE_INTEGER) * 2n + 1500n },
      { currency: 'JPY', in: 500n, out: 0n },
    ]);
    expect([...page.ledgerTotals([])]).toEqual([]);
  });

  it('writes a spreadsheet file without running text as formulas', () => {
    const csv = page.ledgerCsv([
      { ...transfer, title: '=HYPERLINK("x")', category: 'Food, "out"' },
      { ...item, currency: 'JPY', amountMinor: 500, accountName: null },
      { ...item, currency: 'KWD', amountMinor: 12345, title: '-5\nx' },
    ]);
    expect(csv.startsWith('\uFEFF"Date","Title"')).toBe(true);
    expect(csv).toContain(
      '"2026-11-14 18:05","\'=HYPERLINK(""x"")","Transfer","Food, ""out""","1250.05","15.00","PHP","[TEST] BPI","[TEST] GCash","Manual entry"\r\n',
    );
    expect(csv).toContain('"500","0","JPY","",""');
    expect(csv).toContain('"\'-5\nx"');
    expect(csv).toContain('"12.345","0.000","KWD"');
  });

  it('keeps the seconds of a time that was not edited', () => {
    expect(page.localTime(at)).toBe(fields.when);
    expect({ ...page.readEntry(fields, item) }).toEqual({ ...page.toLedgerEntry(item) });
    expect(page.readEntry({ ...fields, when: '2026-11-14T18:06' }, item).occurredAtMillis).toBe(
      new Date(2026, 10, 14, 18, 6).getTime(),
    );
  });

  const amount = (text: string, currency: string) =>
    page.readEntry({ ...fields, amount: text }, { ...item, currency }).amountMinor;
  it('reads amounts with the decimals of the entry’s own currency', () => {
    expect(amount('1,250', 'JPY')).toBe(1250);
    expect(amount('12.50', 'JPY')).toBeNull();
    expect(amount('12.345', 'KWD')).toBe(12345);
    expect(amount('12.345', 'PHP')).toBeNull();
  });

  it('can still undo a deletion whose replies were all lost', async () => {
    const sent: { revision: number; entry: object | null }[] = [];
    let online = false;
    Object.assign(page, {
      state: { token: 'nfa_test' },
      confirm: () => true,
      notice: () => {},
      render: async () => {},
      api: async (_: string, { body }: { body: { changes: typeof sent } }) => {
        if (!online) throw new Error('[TEST] offline');
        sent.push(...body.changes);
        return {
          results: body.changes.map((change) => ({
            id: item.id,
            outcome: 'APPLIED',
            revision: change.revision + 1,
          })),
        };
      },
    });
    await page.deleteEntries([item]);
    await page.undoDelete().catch(() => {});
    expect(page.ledgerState().undo).toHaveLength(1);
    online = true;
    await page.undoDelete();
    expect(sent).toMatchObject([
      { revision: 3, entry: null },
      { revision: 4, entry: { title: item.title } },
    ]);
    expect(page.ledgerState().undo).toHaveLength(0);
  });

  it('drops what only a transfer has, and names left empty', () => {
    const typed = { ...fields, fee: '15', toAccountName: '[TEST] GCash', accountName: ' ' };
    const expense = page.readEntry(typed, item);
    expect(expense.feeMinor).toBe(0);
    expect(expense).not.toHaveProperty('accountName');
    expect(expense).not.toHaveProperty('toAccountName');
    expect(page.readEntry({ ...typed, type: 'TRANSFER' }, item)).toMatchObject({
      feeMinor: 1500,
      toAccountName: '[TEST] GCash',
    });
  });
});
