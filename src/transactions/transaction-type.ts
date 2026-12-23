/** Mirrors `ph.notifly.domain.model.TransactionType` in the app. */
export enum TransactionType {
  INCOME = 'INCOME',
  EXPENSE = 'EXPENSE',
  TRANSFER = 'TRANSFER',
}

/**
 * Mirrors `Currencies.all` in the app (ph.notifly.domain.model.Currency). Amounts are native minor
 * units at the ISO scale (0 digits JPY/KRW, 3 KWD/BHD, else 2) and are never rescaled.
 */
export const SUPPORTED_CURRENCIES = [
  'PHP',
  'USD',
  'EUR',
  'GBP',
  'JPY',
  'KRW',
  'SGD',
  'HKD',
  'AUD',
  'CAD',
  'AED',
  'SAR',
  'QAR',
  'KWD',
  'BHD',
  'CNY',
  'TWD',
  'MYR',
  'THB',
  'NZD',
  'CHF',
] as const;
