import { Transform } from 'class-transformer';

/** Trims string input before validation; leaves other types for the validators to reject. */
export const Trim = () =>
  Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value));

/** Largest integer JSON numbers carry exactly; larger amounts are rejected rather than rounded. */
export const MAX_SAFE_INTEGER = Number.MAX_SAFE_INTEGER;
