import { parsePage, parsePesos } from './page-reader.js';

const page = (transactions: unknown, kind = 'RECEIPT') =>
  JSON.stringify({ source: 'GCash', kind, period: '', transactions });

const statement = (kind: string) =>
  parsePage(JSON.stringify({ source: 'BPI', kind, holder: ' [TEST] JUAN D ', transactions: [] }));

const negative = (kind: string, type: string) =>
  parsePage(
    JSON.stringify({
      kind,
      transactions: [{ date: '2026-12-01', title: '[TEST] Ride', amount: '-120.00', type }],
    }),
  ).candidates[0];

describe('page reader', () => {
  it.each([
    ['1,250.00', 125000],
    ['PHP 96.00', 9600],
    ['- ₱2,000.5', 200050],
    ['99', 9900],
    ['`15.00` PHP', 1500],
    ['0.07', 7],
    ['90071992547409.91', Number.MAX_SAFE_INTEGER],
    ['90071992547409.92', null],
    ['1.234,50', null],
    ['12,34.00', null],
    ['$5.00', null],
    ['USD 12.50', null],
    ['1.005', null],
    ['', null],
    [undefined, null],
  ])('reads %j as %j centavos', (printed, minor) => {
    expect(parsePesos(printed)).toBe(minor);
  });

  const row = {
    date: '2026-11-14',
    time: '19:42',
    title: ' [TEST] Shop ',
    amount: '1,250.00',
    fee: '15.00',
    type: 'TRANSFER',
    category: 'Transfer',
  };
  it('keeps a transfer fee apart and folds a payment fee into the amount', () => {
    const [transfer, payment, income] = parsePage(
      page([row, { ...row, type: 'EXPENSE' }, { ...row, type: 'INCOME' }]),
    ).candidates;
    expect(transfer).toMatchObject({ title: '[TEST] Shop', amountMinor: 125000, feeMinor: 1500 });
    expect(payment).toMatchObject({ amountMinor: 126500, feeMinor: 0 });
    expect(income).toMatchObject({ amountMinor: 125000, feeMinor: 0 });
  });

  it.each([
    ['SEP', ''],
    ['September 2026', ''],
    ['05 SEP', '2026-09-05'],
    ['Today', '2026-09-05'],
    [undefined, '2026-09-05'],
  ])('dates a line printed as %j as %j', (printedDate, date) => {
    const [candidate] = parsePage(page([{ ...row, printedDate, date: '2026-09-05' }])).candidates;
    expect(candidate!.date).toBe(date);
  });

  it.each([
    ['[TEST] JUAN D,A/C#0123456789', '[TEST] JUAN D'],
    ['[TEST] JUAN D A/C#0123456789', '[TEST] JUAN D'],
    ['[TEST] CREDIT CARD.....XXXXX01234', '[TEST] CREDIT CARD'],
    ['[TEST] BILLER (BILLER X...', '[TEST] BILLER (BILLER X'],
    ['[TEST] 7-ELEVEN 2291', '[TEST] 7-ELEVEN 2291'],
    ['[TEST] Shop 1234 5', '[TEST] Shop 1234 5'],
    ['[TEST] XXX STORE 100', '[TEST] XXX STORE 100'],
  ])('titles %j as %j', (title, expected) => {
    const [candidate] = parsePage(page([{ ...row, title }])).candidates;
    expect(candidate!.title).toBe(expected);
  });

  it.each([
    ['Fund Transfer 111 TO: [TEST] JUAN D,A/C#0123456789', '[TEST] JUAN D'],
    ['Fund Transfer 222 FROM:[TEST] MARIA', '[TEST] MARIA'],
    ['Bills Payment 3333 TO: [TEST] CARD.....XXXXX01234', '[TEST] CARD'],
    ['InstaPay Transfer TRANSFER TO OTHER BANK', 'Model title'],
    ['FROM: [TEST] A TO: [TEST] B', 'Model title'],
    ['', 'Model title'],
  ])('takes the party of %j as %j', (printedText, title) => {
    const answer = page([{ ...row, printedText, title: 'Model title' }], 'BANK_STATEMENT');
    expect(parsePage(answer).candidates[0]!.title).toBe(title);
    const untitled = page([{ ...row, title: '', printedText: '[TEST] Payment' }], 'BANK_STATEMENT');
    expect(parsePage(untitled).candidates[0]!.title).toBe('[TEST] Payment');
  });

  it.each([
    ['[TEST] JUAN DELA CR', 'TRANSFER'],
    ['[Test] Juan Cruz', 'TRANSFER'],
    ['[TEST] JUAN DELA CRUZ', 'TRANSFER'],
    ['[TEST] MARIA CRUZ', 'INCOME'],
    ['[TEST]', 'INCOME'],
    ['CRUZ BAKERY', 'INCOME'],
  ])('treats money from %j as %s', (title, type) => {
    const answer = page([{ ...row, fee: '', type: 'INCOME', title }], 'BANK_STATEMENT');
    expect(parsePage(answer, '[TEST] JUAN DELA CRUZ').candidates[0]!.type).toBe(type);
    expect(parsePage(answer).candidates[0]!.type).toBe('INCOME');
  });

  it('applies the statement rules across line breaks and to pages that hide their kind', () => {
    const transfer = { ...row, fee: '', type: 'TRANSFER', title: 'Fund Transfer' };
    const printedText = 'Fund Transfer 222\nFROM: [TEST] MARIA';
    const later = page([{ ...transfer, printedText }], 'OTHER');
    expect(parsePage(later, '', 'BANK_STATEMENT')).toMatchObject({
      kind: 'BANK_STATEMENT',
      candidates: [{ type: 'INCOME', title: '[TEST] MARIA' }],
    });
    expect(parsePage(later).candidates[0]!.type).toBe('TRANSFER');
    const spent = page([{ ...transfer, type: 'EXPENSE', printedText }], 'BANK_STATEMENT');
    expect(parsePage(spent).candidates[0]!.type).toBe('INCOME');
  });

  it.each([
    ['Fund Transfer 222 FROM:[TEST] MARIA', 'TRANSFER', 'INCOME'],
    ['Purchase FROM: [TEST] Shop', 'EXPENSE', 'EXPENSE'],
    ['[TEST] MARIA Transfer', 'EXPENSE', 'TRANSFER'],
    ['[TEST] MARIA Transfer', 'INCOME', 'INCOME'],
    ['InstaPay Transfer Fee TRANSFER TO OTHER BANK', 'EXPENSE', 'EXPENSE'],
    ['Bills Payment TO: [TEST] BILLER', 'EXPENSE', 'EXPENSE'],
    ['[TEST] ELINK PAYMENT INTER-BANK FUND TRANSFER', 'INCOME', 'TRANSFER'],
    ['[TEST] ELINK PAYMENT FEE', 'EXPENSE', 'EXPENSE'],
  ])('settles the type of %j read as %s to %s', (printedText, type, expected) => {
    const answer = page([{ ...row, fee: '', printedText, type }], 'BANK_STATEMENT');
    expect(parsePage(answer).candidates[0]!.type).toBe(expected);
  });

  it('keeps bank and card statements apart', () => {
    expect(statement('CARD_STATEMENT')).toMatchObject({
      kind: 'CARD_STATEMENT',
      holder: '[TEST] JUAN D',
    });
    expect(statement('BANK_STATEMENT').kind).toBe('BANK_STATEMENT');
    expect(statement('STATEMENT').kind).toBe('OTHER');
  });

  it.each([
    ['From: [TEST] JUAN DELA CRUZ To: [TEST] MARIA Ref No. 12345', '[TEST] MARIA', 'TRANSFER'],
    ['Sent to: [TEST] MARIA 0917 000 0000 Ref No. 12345', '[TEST] MARIA', 'TRANSFER'],
    ['Received from: [TEST] MARIA Ref No. 12345', '[TEST] MARIA', 'INCOME'],
    ['[TEST] Shop, paid by bank transfer', '[TEST] Shop', 'EXPENSE'],
    ['Billed to: [TEST] JUAN DELA CRUZ', '[TEST] JUAN DELA CRUZ', 'EXPENSE'],
  ])('leaves a receipt that prints %j to the model', (printedText, title, type) => {
    const answer = page([{ ...row, fee: '', printedText, title, type }]);
    expect(parsePage(answer, '[TEST] JUAN DELA CRUZ').candidates[0]).toMatchObject({ title, type });
  });

  it('reads a negative card amount as a refund, but keeps a card payment a transfer', () => {
    expect(negative('CARD_STATEMENT', 'EXPENSE')).toMatchObject({
      type: 'INCOME',
      amountMinor: 12000,
    });
    expect(negative('CARD_STATEMENT', 'TRANSFER')).toMatchObject({ type: 'TRANSFER' });
    expect(negative('OTHER', 'EXPENSE')).toMatchObject({ type: 'EXPENSE' });
  });

  it('leaves impossible values empty instead of guessing', () => {
    const [candidate] = parsePage(
      page([{ ...row, date: '2026-02-30', time: '25:00', amount: '0.00', fee: '', title: 5 }]),
    ).candidates;
    expect(candidate).toMatchObject({ date: '', time: '', amountMinor: null, title: '' });
  });

  it('accepts a fenced answer and refuses anything that is not a page', () => {
    expect(parsePage('```json\n' + page([row]) + '\n```').candidates).toHaveLength(1);
    for (const answer of ['no json', '{"transactions":', page('none'), page([null])])
      expect(() => parsePage(answer)).toThrow('readable result');
    expect(() => parsePage(page(Array.from({ length: 201 }, () => row)))).toThrow(
      'readable result',
    );
  });

  it('leaves a numeric month undated and drops a reference from a party', () => {
    const base = { fee: '', amount: '10.00', date: '2026-12-01', printedDate: '12/01/2026' };
    for (const printedDate of ['12/2026', '2026-12']) {
      const answer = page([{ ...base, printedDate, title: '[TEST]' }]);
      expect(parsePage(answer).candidates[0]!.date).toBe('');
    }
    const printedText = 'Fund Transfer FROM: [TEST] JUAN CRUZ REF: ABC123';
    const answer = page([{ ...base, type: 'TRANSFER', printedText }], 'BANK_STATEMENT');
    expect(parsePage(answer, '[TEST] JUAN CRUZ').candidates[0]).toMatchObject({
      date: '2026-12-01',
      title: '[TEST] JUAN CRUZ',
      type: 'TRANSFER',
    });
  });

  it('keeps a card payment out of income even when the model calls it something else', () => {
    for (const [title, type] of [
      ['[TEST] PAYMENT - THANK YOU', 'TRANSFER'],
      ['[TEST] PAYMENT REVERSAL', 'INCOME'],
    ]) {
      const line = { date: '2026-12-01', title, amount: '-5,000.00', type: 'EXPENSE' };
      expect(parsePage(page([line], 'CARD_STATEMENT')).candidates[0]!.type).toBe(type);
    }
  });
});
