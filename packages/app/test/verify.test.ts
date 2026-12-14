import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifySignature } from '../src/verify.js';

const SECRET = 'fake-webhook-secret';
const body = Buffer.from('{"action":"opened"}');
const signature = `sha256=${createHmac('sha256', SECRET).update(body).digest('hex')}`;

describe('verifySignature', () => {
  it('accepts the signature of the raw body', () => {
    expect(verifySignature(SECRET, body, signature)).toBe(true);
  });

  it('rejects another body or another secret', () => {
    expect(verifySignature(SECRET, Buffer.from('{"action": "opened"}'), signature)).toBe(false);
    expect(verifySignature('other-fake-secret', body, signature)).toBe(false);
  });

  it('rejects a length mismatch without throwing from the timing-safe comparison', () => {
    for (const header of [signature.slice(0, -1), `${signature}00`, 'sha256=', '']) {
      expect(verifySignature(SECRET, body, header)).toBe(false);
    }
    // As many characters as a signature, but more bytes.
    expect(verifySignature(SECRET, body, `sha256=${'é'.repeat(64)}`)).toBe(false);
  });

  it('requires the sha256= prefix', () => {
    expect(verifySignature(SECRET, body, signature.slice('sha256='.length))).toBe(false);
    expect(verifySignature(SECRET, body, signature.replace('sha256', 'sha512'))).toBe(false);
    expect(verifySignature(SECRET, body, undefined)).toBe(false);
  });
});
