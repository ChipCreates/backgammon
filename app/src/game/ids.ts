/**
 * Local id generation for profiles, opponents and table records.
 * crypto.randomUUID when available; otherwise a unique-enough fallback.
 */

let fallbackCounter = 0;

export function newId(prefix: string): string {
  const maybeCrypto = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (maybeCrypto !== undefined && typeof maybeCrypto.randomUUID === 'function') {
    try {
      return `${prefix}-${maybeCrypto.randomUUID()}`;
    } catch {
      // Some non-secure contexts expose the method but refuse to run it.
    }
  }
  fallbackCounter += 1;
  const random = Math.floor(Math.random() * 0xffffffff).toString(36);
  return `${prefix}-${Date.now().toString(36)}-${fallbackCounter.toString(36)}-${random}`;
}
