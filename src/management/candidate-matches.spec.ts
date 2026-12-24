import { matchCandidates, type MatchCandidate } from './candidate-matches.js';

const DAY = 86_400_000;
const at = (day: number, extra: Partial<MatchCandidate> = {}): MatchCandidate => ({
  file: 0,
  title: '[TEST] Shop',
  amountMinor: 8500,
  feeMinor: 0,
  type: 'EXPENSE',
  occurredAtMillis: day * DAY,
  ...extra,
});
const found = (candidates: MatchCandidate[], ledger: MatchCandidate[] = []) =>
  matchCandidates(candidates, ledger).map((match) => match?.in ?? null);
const files = (...numbers: number[]) => found(numbers.map((file) => at(10, { file })));

describe('candidate matches', () => {
  it('matches the same amount within three days, whatever the time of day', () => {
    expect(found([at(10)], [at(13.4)])).toEqual(['LEDGER']);
    expect(found([at(10)], [at(14)])).toEqual([null]);
    expect(found([at(10)], [at(10, { amountMinor: 8501 })])).toEqual([null]);
  });

  it('treats a transfer as either direction but never income as an expense', () => {
    expect(found([at(10, { type: 'TRANSFER' })], [at(10)])).toEqual(['LEDGER']);
    expect(found([at(10, { type: 'INCOME' })], [at(10)])).toEqual([null]);
  });

  it('matches a transfer to a line that includes its fee', () => {
    const transfer = { type: 'TRANSFER', amountMinor: 125000, feeMinor: 1500 };
    const line = at(10, { amountMinor: 126500, file: 1 });
    expect(found([at(10, transfer), line])).toEqual([null, 'UPLOAD']);
    expect(found([line], [at(10, transfer)])).toEqual(['LEDGER']);
    expect(found([at(10, transfer)], [at(10, { amountMinor: 125000 })])).toEqual(['LEDGER']);
    expect(found([at(10, transfer)], [at(10, { amountMinor: 1500 })])).toEqual([null]);
  });

  it('uses each ledger entry once and pairs the closest dates', () => {
    expect(found([at(10), at(10)], [at(10)])).toEqual(['LEDGER', null]);
    expect(found([at(12), at(10)], [at(10)])).toEqual([null, 'LEDGER']);
  });

  it('matches a receipt to its statement line in another file, not equal rows in one file', () => {
    expect(found([at(10), at(10)])).toEqual([null, null]);
    expect(found([at(10), at(11, { file: 1 })])).toEqual([null, 'UPLOAD']);
    expect(found([at(10), at(10, { file: 1 }), at(10, { file: 1 })])).toEqual([
      null,
      'UPLOAD',
      null,
    ]);
    expect(found([at(10), at(10, { file: 1 })], [at(10)])).toEqual(['LEDGER', 'UPLOAD']);
  });

  it('counts a payment once however many files repeat it', () => {
    expect(files(0, 1, 2)).toEqual([null, 'UPLOAD', 'UPLOAD']);
    expect(files(0, 1, 2, 2, 2)).toEqual([null, 'UPLOAD', 'UPLOAD', null, null]);
    expect(files(0, 0, 1, 2, 2, 2)).toEqual([null, null, 'UPLOAD', 'UPLOAD', 'UPLOAD', null]);
  });

  it('never joins rows that disagree with each other, only with a row between them', () => {
    expect(found([at(1), at(7, { file: 1 }), at(4, { file: 2 })])).toEqual([null, null, 'UPLOAD']);
    const types = ['EXPENSE', 'TRANSFER', 'INCOME'];
    expect(found(types.map((type, file) => at(10, { type, file })))).toEqual([
      null,
      'UPLOAD',
      null,
    ]);
  });

  it('pairs the closest dates across files', () => {
    expect(found([at(10), at(12, { file: 1 }), at(10, { file: 1 })])).toEqual([
      null,
      null,
      'UPLOAD',
    ]);
  });
});
