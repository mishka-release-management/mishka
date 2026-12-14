import { createHmac, timingSafeEqual } from 'node:crypto';

const SIGNATURE = /^sha256=[0-9a-f]{64}$/;

/** Whether a header could be a signature at all, which is known before the body is read. */
export function isSignature(header: unknown): header is string {
  return typeof header === 'string' && SIGNATURE.test(header);
}

/**
 * Whether `header` (`X-Hub-Signature-256`) is the HMAC-SHA256 of the raw body under the webhook
 * secret. The comparison takes the same time wherever the two differ.
 */
export function verifySignature(secret: string, body: Buffer, header: unknown): boolean {
  if (typeof header !== 'string') return false;
  const expected = Buffer.from(`sha256=${createHmac('sha256', secret).update(body).digest('hex')}`);
  const given = Buffer.from(header);
  // `timingSafeEqual` throws on unequal lengths. The length of a signature is not a secret.
  return given.length === expected.length && timingSafeEqual(given, expected);
}
