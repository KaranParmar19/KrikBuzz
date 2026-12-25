/**
 * Extract numeric tokens from text (integers and decimals, stripping trailing zeros
 * after a decimal so "6.0" matches "6" and "8.50" matches "8.5").
 */
export function extractNumbers(text: string): string[] {
  const matches = text.match(/\d+(?:\.\d+)?/g) ?? [];
  return matches.map(normalizeNumber);
}

export function normalizeNumber(raw: string): string {
  if (!raw.includes('.')) {
    const n = Number.parseInt(raw, 10);
    return Number.isFinite(n) ? String(n) : raw;
  }
  const n = Number.parseFloat(raw);
  if (!Number.isFinite(n)) return raw;
  // Compare using trimmed decimal representation (e.g., 10.00 -> 10, 8.50 -> 8.5).
  return String(Number(n.toFixed(2)));
}

export function collectAllowedNumbers(data: unknown): Set<string> {
  const allowed = new Set<string>();
  const raw = JSON.stringify(data) ?? '';
  for (const num of extractNumbers(raw)) {
    allowed.add(num);
  }
  // Cricket overs notation "4.3" implies over "4" and ball "3", and integer part is always present.
  return allowed;
}

/**
 * Verify that every numeric token appearing in `text` exists in `allowedData`.
 * Prevents hallucinated scores, wickets, run rates, or player stats.
 */
export function verifyNumbersGrounded(
  text: string,
  allowedData: unknown,
  extraAllowed: readonly string[] = [],
): { ok: boolean; ungrounded: string[] } {
  const allowed = collectAllowedNumbers(allowedData);
  for (const e of extraAllowed) {
    allowed.add(normalizeNumber(e));
  }

  const found = extractNumbers(text);
  const ungrounded: string[] = [];
  for (const num of found) {
    if (!allowed.has(num)) {
      ungrounded.push(num);
    }
  }
  return { ok: ungrounded.length === 0, ungrounded };
}
