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

  const taken = new Set<string>();
  candidates.forEach((candidate, index) => {
    if (matches[index]) return;
    let twin = -1;
    for (let other = 0; other < index; other++) {
      const earlier = candidates[other]!;
      if (
        earlier.file !== candidate.file &&
        sameMoney(candidate, earlier) &&
        !taken.has(`${candidate.file}:${other}`) &&
        (twin < 0 || distance(candidate, earlier) < distance(candidate, candidates[twin]!))
      )
        twin = other;
    }
    if (twin < 0) return;
    taken.add(`${candidate.file}:${twin}`);
    matches[index] = describe(candidates[twin]!, 'UPLOAD');
  });
  return matches;
}
