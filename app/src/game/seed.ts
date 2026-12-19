/**
 * Seeds cross the wasm boundary as decimal u64 strings (see dto.rs). JS numbers
 * lose precision above 2^53, so everything here works on bigint / decimal text.
 */

const U64_LIMIT = 1n << 64n;
const U64_MASK = U64_LIMIT - 1n;

/** True for a canonical decimal u64 string (no sign, no whitespace, <= u64::MAX). */
export function isDecimalU64(value: string): boolean {
  if (!/^\d{1,20}$/.test(value)) {
    return false;
  }
  try {
    return BigInt(value) < U64_LIMIT;
  } catch {
    return false;
  }
}

function splitmix64(input: bigint): bigint {
  let z = (input + 0x9e3779b97f4a7c15n) & U64_MASK;
  z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & U64_MASK;
  z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & U64_MASK;
  return (z ^ (z >> 31n)) & U64_MASK;
}

/** A fresh random seed from crypto.getRandomValues, as a decimal u64 string. */
export function generateSeed(): string {
  const bytes = new Uint8Array(8);
  const webCrypto = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  if (webCrypto !== undefined && typeof webCrypto.getRandomValues === 'function') {
    webCrypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let value = 0n;
  for (const byte of bytes) {
    value = (value << 8n) | BigInt(byte);
  }
  return value.toString();
}

/**
 * Deterministically derive the seed for game `index` (0-based) of a match from
 * the match's base seed. Game 0 is the base seed itself, so `?seed=N` makes the
 * first game's dice exactly the engine's stream for seed N.
 */
export function seedForGame(baseSeed: string, index: number): string {
  if (!isDecimalU64(baseSeed)) {
    return generateSeed();
  }
  if (index <= 0) {
    return BigInt(baseSeed).toString();
  }
  const mixed = splitmix64((BigInt(baseSeed) + BigInt(index) * 0x9e3779b97f4a7c15n) & U64_MASK);
  return mixed.toString();
}

/** Normalize an arbitrary string to a valid decimal u64, or null. */
export function parseSeed(value: string | null | undefined): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return isDecimalU64(trimmed) ? BigInt(trimmed).toString() : null;
}
