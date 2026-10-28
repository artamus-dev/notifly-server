import {
  formatPairingCode,
  generatePairingCode,
  normalizePairingCode,
  PAIRING_CODE_LENGTH,
} from './pairing-code.js';

describe('pairing codes', () => {
  it('generates unambiguous Crockford base32 codes', () => {
    for (let i = 0; i < 200; i++) {
      const code = generatePairingCode();
      expect(code).toHaveLength(PAIRING_CODE_LENGTH);
      expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]+$/);
    }
  });

  it('formats codes in two groups', () => {
    expect(formatPairingCode('7K3MQ9TD')).toBe('7K3M-Q9TD');
  });

  it.each([
    ['7K3M-Q9TD', '7K3MQ9TD'],
    [' 7k3m q9td ', '7K3MQ9TD'],
    ['OIL0-1234', '01101234'],
  ])('normalizes %j', (input, expected) => {
    expect(normalizePairingCode(input)).toBe(expected);
  });

  it.each(['', '7K3M-Q9T', '7K3M-Q9TDX', '7K3M-Q9TU', '7K3M_Q9TD'])('rejects %j', (input) => {
    expect(normalizePairingCode(input)).toBeUndefined();
  });
});
