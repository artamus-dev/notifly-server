import { TransactionType } from '../transactions/transaction-type.js';

/** Three days, plus half a day because statement rows without a time are placed at noon. */
const WINDOW_MILLIS = 3.5 * 86_400_000;

interface Movement {
  title: string;
  amountMinor: number;
  feeMinor: number;
  type: string;
  occurredAtMillis: number;
}

export interface MatchCandidate extends Movement {
  /** Position of the uploaded file. Rows of one file never match each other. */
  file: number;
}

export interface TransactionMatch extends Omit<Movement, 'feeMinor'> {
  in: 'LEDGER' | 'UPLOAD';
}

const distance = (a: Movement, b: Movement) => Math.abs(a.occurredAtMillis - b.occurredAtMillis);

const sameMoney = (a: Movement, b: Movement) =>
  // A receipt splits off the fee that a statement line may include.
  (a.amountMinor === b.amountMinor ||
    a.amountMinor + a.feeMinor === b.amountMinor ||
    a.amountMinor === b.amountMinor + b.feeMinor) &&
  // Apps label one payment differently: a transfer to a shop is an expense on the phone.
  (a.type === b.type ||
    a.type === TransactionType.TRANSFER ||
    b.type === TransactionType.TRANSFER) &&
  distance(a, b) <= WINDOW_MILLIS;

const describe = (movement: Movement, where: TransactionMatch['in']): TransactionMatch => ({
  title: movement.title,
  amountMinor: movement.amountMinor,
  type: movement.type,
  occurredAtMillis: movement.occurredAtMillis,
  in: where,
});

/**
 * Finds the likely duplicate of each candidate. An existing entry explains only one candidate, so
 * the second of two equal purchases stays unmatched, and the closest dates pair up first.
 */
export function matchCandidates(
  candidates: readonly MatchCandidate[],
  ledger: readonly Movement[],
): (TransactionMatch | null)[] {
  const matches: (TransactionMatch | null)[] = candidates.map(() => null);
  const pairs = candidates.flatMap((candidate, index) =>
    ledger
      .filter((entry) => sameMoney(candidate, entry))
      .map((entry) => ({ index, entry, apart: distance(candidate, entry) })),
  );
  const used = new Set<Movement>();
  for (const { index, entry } of pairs.sort((a, b) => a.apart - b.apart)) {
    if (matches[index] || used.has(entry)) continue;
    matches[index] = describe(entry, 'LEDGER');
    used.add(entry);
  }

  // Rows of different files that stand for one payment. A file adds at most one row to a payment, so
  // equal purchases in one file stay apart however many other files repeat them.
  const payments = candidates.map((_candidate, index) => ({
    rows: [index],
    inLedger: matches[index] !== null,
  }));
  const twins = candidates.flatMap((candidate, later) =>
    candidates
      .slice(0, later)
      .flatMap((other, earlier) =>
        other.file !== candidate.file && sameMoney(candidate, other)
          ? [{ earlier, later, apart: distance(candidate, other) }]
          : [],
      ),
  );
  for (const { earlier, later } of twins.sort((a, b) => a.apart - b.apart)) {
    const payment = payments[earlier]!;
    const same = payments[later]!;
    // Neighbours can agree while the ends of a chain are days apart, so every pair has to agree.
    const agree = same.rows.every((a) =>
      payment.rows.every(
        (b) =>
          candidates[a]!.file !== candidates[b]!.file && sameMoney(candidates[a]!, candidates[b]!),
      ),
    );
    if (payment === same || !agree || (payment.inLedger && same.inLedger)) continue;
    for (const row of same.rows) payments[row] = payment;
    payment.rows.push(...same.rows);
    payment.inLedger ||= same.inLedger;
  }
  return matches.map((match, index) => {
    const { rows } = payments[index]!;
    const kept = rows.find((row) => matches[row]) ?? Math.min(...rows);
    return match ?? (kept === index ? null : describe(candidates[kept]!, 'UPLOAD'));
  });
}
