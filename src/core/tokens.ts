import * as crypto from 'node:crypto';

/**
 * Bearer tokens (B118 executor tokens, B382 mandate tokens): 256 random bits as base64url (43 characters), handed
 * out once; a store keeps only the SHA-256. A presented token is compared as its digest, in constant time.
 */

/** A new token, returned once to its holder. */
export function newToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

/** The SHA-256 of a token as 64 lowercase hex characters: the form a store keeps (`token_sha256`). */
export function tokenDigestHex(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

/** The SHA-256 of a presented token: tokens are only ever compared as digests. */
export function tokenDigest(token: string): Buffer {
  return crypto.createHash('sha256').update(token, 'utf8').digest();
}

/** Constant-time compare of the presented digest with a stored `token_sha256`; unequal lengths never match. */
export function digestMatches(presented: Buffer, storedHex: string): boolean {
  const stored = Buffer.from(storedHex, 'hex');
  return stored.length === presented.length && crypto.timingSafeEqual(presented, stored);
}
