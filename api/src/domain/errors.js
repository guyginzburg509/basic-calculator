/**
 * Domain errors. Each error carries a stable machine-readable `code`
 * (clients branch on it), an HTTP-agnostic `status` hint and a human `title`.
 * The HTTP layer translates them to RFC 7807 problem documents.
 */
export class CalculatorError extends Error {
  /**
   * @param {object} p
   * @param {string} p.code   stable error code, e.g. "DIVISION_BY_ZERO"
   * @param {number} p.status suggested HTTP status
   * @param {string} p.title  short, constant summary of the problem type
   * @param {string} p.detail human-readable explanation of this occurrence
   */
  constructor({ code, status, title, detail }) {
    super(detail);
    this.name = new.target.name;
    this.code = code;
    this.status = status;
    this.title = title;
    this.detail = detail;
  }
}

export class InvalidNumberError extends CalculatorError {
  /** @param {string} field */
  constructor(field) {
    super({
      code: 'INVALID_NUMBER',
      status: 400,
      title: 'Invalid number',
      detail: `Operand "${field}" must be a finite number.`,
    });
    this.field = field;
  }
}

export class UnknownOperationError extends CalculatorError {
  /** @param {string} operation */
  constructor(operation) {
    super({
      code: 'UNKNOWN_OPERATION',
      status: 404,
      title: 'Unknown operation',
      detail: `Operation "${operation}" is not supported.`,
    });
  }
}

export class DivisionByZeroError extends CalculatorError {
  constructor() {
    super({
      code: 'DIVISION_BY_ZERO',
      status: 422,
      title: 'Division by zero',
      detail: 'The divisor (b) must not be zero.',
    });
  }
}

export class OverflowError extends CalculatorError {
  constructor() {
    super({
      code: 'OVERFLOW',
      status: 422,
      title: 'Result overflow',
      detail: `The result's magnitude exceeds the largest representable number (±${Number.MAX_VALUE}).`,
    });
  }
}

export class UnderflowError extends CalculatorError {
  constructor() {
    super({
      code: 'UNDERFLOW',
      status: 422,
      title: 'Result underflow',
      detail: `The result is not zero but is smaller in magnitude than the smallest representable number (${Number.MIN_VALUE}).`,
    });
  }
}
