/**
 * User-facing messages keyed by the API's stable error codes. Unknown codes
 * fall back to the server's own `detail`, so new server errors still show
 * something sensible without a UI release.
 */
const MESSAGES = {
  DIVISION_BY_ZERO: 'You can’t divide by zero.',
  OVERFLOW: 'The result is too large to represent (above ±1.8 × 10³⁰⁸).',
  UNDERFLOW: 'The result is too close to zero to represent (below 5 × 10⁻³²⁴).',
  INVALID_NUMBER: 'One of the numbers is out of range.',
  VALIDATION_ERROR: 'Please enter two valid numbers.',
  RATE_LIMITED: 'Too many requests – please wait a moment.',
  NETWORK_ERROR: 'Can’t reach the calculator service. Check your connection and try again.',
  TIMEOUT: 'The calculator service is taking too long. Please try again.',
  INTERNAL_ERROR: 'Something went wrong on our side. Please try again.',
};

export const WARNING_MESSAGES = {
  PRECISION_LOSS: 'The result is a very large integer and may be rounded (beyond 2⁵³).',
};

/** @param {{ code: string, message: string, retryAfter?: number }} error */
export function errorMessage(error) {
  const base = MESSAGES[error.code] ?? error.message;
  return error.retryAfter ? `${base} Retry in ${error.retryAfter}s.` : base;
}

/** @param {string} code */
export function warningMessage(code) {
  return WARNING_MESSAGES[code] ?? code;
}
