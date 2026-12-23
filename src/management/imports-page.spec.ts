import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

interface Values {
  when: string;
  title: string;
  amount: string;
  fee: string;
  type: string;
  category: string;
}
interface PageHelpers {
  parseAmount(text: string): number | null;
  formatAmount(minor: number | null): string;
  toValues(read: object): Values;
  fixedFields(row: { read: object | null; values: Values }): string[];
  toEntry(row: { values: Values }): { amountMinor: number; feeMinor: number } | null;
}

describe('dashboard import helpers', () => {
  const page = createContext({}) as unknown as PageHelpers;
  runInContext(readFileSync('public/imports.js', 'utf8'), page as object);
  const read = {
    date: '2026-11-14',
    time: '',
    title: '[TEST] Shop',
    amountMinor: 125005,
    feeMinor: 0,
    type: 'EXPENSE',
    category: 'Food',
  };
  const fixed = (change: Partial<Values>, original: object = read) => [
    ...page.fixedFields({ read: original, values: { ...page.toValues(original), ...change } }),
  ];

  it('converts typed pesos to exact centavos and back', () => {
    for (const minor of [0, 7, 99, 125005, Number.MAX_SAFE_INTEGER])
      expect(page.parseAmount(page.formatAmount(minor))).toBe(minor);
    expect(page.parseAmount('1,250.5')).toBe(125050);
    for (const text of ['', '1.005', '12,34', '-5', '1e3', '90071992547409.92'])
      expect(page.parseAmount(text)).toBeNull();
  });

  it('counts only real corrections', () => {
    expect(fixed({})).toEqual([]);
    expect(fixed({ amount: '1,250.05', title: '[TEST] Shop ' })).toEqual([]);
    expect(fixed({ when: '2026-11-14T18:05' })).toEqual([]);
    expect(fixed({ when: '2026-11-15T12:00', category: 'Bills' })).toEqual(['date', 'category']);
    expect(fixed({ when: '2026-11-14T18:05' }, { ...read, time: '19:42' })).toEqual(['date']);
    expect(fixed({ type: 'TRANSFER', fee: '15.00' })).toEqual(['fee', 'type']);
    expect(fixed({ fee: '' }, { ...read, type: 'TRANSFER' })).toEqual([]);
    expect(fixed({ amount: '5' }, { ...read, amountMinor: null })).toEqual(['amount']);
  });

  it('builds an entry only when date and amount are complete', () => {
    const values = page.toValues(read);
    expect(page.toEntry({ values: { ...values, fee: '15.00' } })).toMatchObject({
      amountMinor: 126505,
      feeMinor: 0,
    });
    const income = page.toEntry({ values: { ...values, type: 'INCOME', fee: '15.00' } });
    expect(income).toMatchObject({ amountMinor: 125005, feeMinor: 0 });
    expect(page.toEntry({ values: { ...values, when: '' } })).toBeNull();
    expect(page.toEntry({ values: { ...values, amount: '0.00' } })).toBeNull();
  });
});
