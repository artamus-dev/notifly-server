/** Mirrors `ph.notifly.domain.model.TransactionType` in the app. */
export enum TransactionType {
  INCOME = 'INCOME',
  EXPENSE = 'EXPENSE',
  TRANSFER = 'TRANSFER',
}

/** The app syncs only PHP rows (`Transaction.toSyncTransaction`). */
export const SUPPORTED_CURRENCIES = ['PHP'] as const;
