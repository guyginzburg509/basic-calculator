const NUMBER_PATTERN = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;

/**
 * Validates user input before it is sent. The server remains the source of
 * truth; this only gives instant, field-level feedback.
 * @param {string} text
 * @returns {{ ok: true, value: number } | { ok: false, error: string }}
 */
export function parseOperand(text) {
  const trimmed = text.trim();
  if (trimmed === '') return { ok: false, error: 'Enter a number.' };
  if (/^[+-]?\d*,\d+$/.test(trimmed)) return { ok: false, error: 'Use a dot as the decimal separator (e.g. 1.5).' };
  if (!NUMBER_PATTERN.test(trimmed)) return { ok: false, error: 'Not a valid number.' };
  const value = Number(trimmed);
  if (!Number.isFinite(value)) return { ok: false, error: 'Number is too large (max ±1.8 × 10³⁰⁸).' };
  return { ok: true, value };
}
