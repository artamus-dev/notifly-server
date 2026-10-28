import { createHash, randomBytes } from 'node:crypto';

const TOKEN_PREFIX = 'nfy_';

/** 256 random bits. The prefix makes leaked tokens easy to spot and to secret-scan. */
export function generateDeviceToken(): string {
  return TOKEN_PREFIX + randomBytes(32).toString('base64url');
}

export const DEVICE_TOKEN_PATTERN = /^nfy_[A-Za-z0-9_-]{43}$/;

/**
 * Tokens and pairing codes are stored as SHA-256 digests. Tokens are high-entropy and pairing
 * codes expire within minutes, so a slow password hash would add cost without adding safety.
 */
export function hashSecret(secret: string): string {
  return createHash('sha256').update(secret, 'utf8').digest('hex');
}
