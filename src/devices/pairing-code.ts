import { randomInt } from 'node:crypto';

/** Crockford base32: no I, L, O or U, so codes survive being read aloud or retyped. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const PAIRING_CODE_LENGTH = 8;

/** 8 symbols from 32 = 40 bits; with a short expiry and rate limiting, guessing is impractical. */
export function generatePairingCode(): string {
  let code = '';
  for (let i = 0; i < PAIRING_CODE_LENGTH; i++) code += ALPHABET[randomInt(ALPHABET.length)];
  return code;
}

/** `ABCD1234` → `ABCD-1234` for display. */
export function formatPairingCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

/**
 * Accepts what a person might type: any case, spaces or dashes, and the letters Crockford
 * maps to digits (O→0, I/L→1). Returns undefined when the input cannot be a pairing code.
 */
export function normalizePairingCode(input: string): string | undefined {
  const code = input
    .toUpperCase()
    .replaceAll(/[\s-]/g, '')
    .replaceAll('O', '0')
    .replaceAll(/[IL]/g, '1');
  return code.length === PAIRING_CODE_LENGTH && [...code].every((c) => ALPHABET.includes(c))
    ? code
    : undefined;
}
