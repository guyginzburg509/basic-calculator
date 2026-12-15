import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../src/App.jsx';
import { ApiError } from '../src/api/client.js';

const OPERATIONS = [
  { name: 'add', symbol: '+', description: 'Adds' },
  { name: 'subtract', symbol: '−', description: 'Subtracts' },
  { name: 'multiply', symbol: '×', description: 'Multiplies' },
  { name: 'divide', symbol: '÷', description: 'Divides' },
];

const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

function setup(calculate = vi.fn(), listOperations = vi.fn(async () => OPERATIONS), logger) {
  const client = { listOperations, calculate };
  const user = userEvent.setup();
  render(<App client={client} logger={logger} />);
  return { client, user };
}

const spyLogger = () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() });

async function enter(user, a, b) {
  await screen.findByLabelText('First number');
  if (a !== '') await user.type(screen.getByLabelText('First number'), a);
  if (b !== '') await user.type(screen.getByLabelText('Second number'), b);
}

describe('App', () => {
  it('shows a loading state, then one button per operation from the API', async () => {
    const list = deferred();
    setup(vi.fn(), () => list.promise);
    expect(screen.getByText('Loading…')).toBeInTheDocument();
    list.resolve(OPERATIONS);
    for (const op of OPERATIONS) {
      expect(await screen.findByRole('button', { name: op.name })).toHaveTextContent(op.symbol);
    }
  });

  it('shows a retryable error when operations cannot be loaded', async () => {
    const listOperations = vi
      .fn()
      .mockRejectedValueOnce(new ApiError({ code: 'NETWORK_ERROR', detail: 'x' }))
      .mockResolvedValueOnce(OPERATIONS);
    const { user } = setup(vi.fn(), listOperations);
    expect(await screen.findByRole('alert')).toHaveTextContent(/Can’t reach the calculator service/);
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('button', { name: 'add' })).toBeInTheDocument();
  });

  it('calculates and shows the result', async () => {
    const calculate = vi.fn(async () => ({ operation: 'add', a: 0.1, b: 0.2, result: 0.3, warnings: [] }));
    const { user } = setup(calculate);
    await enter(user, '0.1', '0.2');
    await user.click(screen.getByRole('button', { name: 'add' }));
    expect(await screen.findByTestId('result')).toHaveTextContent('0.3');
    expect(screen.getByText(/0\.1 \+ 0\.2 =/)).toBeInTheDocument();
    expect(calculate).toHaveBeenCalledWith('add', 0.1, 0.2);
  });

  it('shows very large / tiny results in exponent form', async () => {
    const calculate = vi.fn(async () => ({ operation: 'multiply', a: 1e300, b: 1e5, result: 1e305, warnings: [] }));
    const { user } = setup(calculate);
    await enter(user, '1e300', '1e5');
    await user.click(screen.getByRole('button', { name: 'multiply' }));
    expect(await screen.findByTestId('result')).toHaveTextContent('1e+305');
    expect(screen.getByTestId('result')).not.toHaveClass('long');
  });

  it('shows the operation name if the symbol is unknown', async () => {
    const calculate = vi.fn(async () => ({ operation: 'power', a: 2, b: 3, result: 8, warnings: [] }));
    const { user } = setup(calculate);
    await enter(user, '2', '3');
    await user.click(screen.getByRole('button', { name: 'add' }));
    expect(await screen.findByText(/2 power 3 =/)).toBeInTheDocument();
  });

  it('shows the precision-loss warning', async () => {
    const calculate = vi.fn(async () => ({
      operation: 'add',
      a: 9007199254740991,
      b: 2,
      result: 9007199254740992,
      warnings: ['PRECISION_LOSS'],
    }));
    const { user } = setup(calculate);
    await enter(user, '9007199254740991', '2');
    await user.click(screen.getByRole('button', { name: 'add' }));
    expect(await screen.findByText(/may be rounded/)).toHaveClass('warning');
    // long numbers get a smaller font so they don't wrap awkwardly
    expect(screen.getByTestId('result')).toHaveClass('result', 'long');
  });

  it.each([
    ['OVERFLOW', /too large to represent/],
    ['UNDERFLOW', /too close to zero/],
    ['DIVISION_BY_ZERO', /can’t divide by zero/],
    ['INTERNAL_ERROR', /Something went wrong/],
  ])('shows a friendly message for %s with the request reference', async (code, text) => {
    const calculate = vi.fn(async () => {
      throw new ApiError({ code, detail: 'server detail', status: 422, requestId: 'req-42' });
    });
    const { user } = setup(calculate);
    await enter(user, '1', '0');
    await user.click(screen.getByRole('button', { name: 'divide' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(text);
    expect(alert).toHaveTextContent('Reference: req-42');
  });

  it('omits the reference when there is no request id (e.g. network errors)', async () => {
    const calculate = vi.fn(async () => {
      throw new ApiError({ code: 'TIMEOUT', detail: 'x' });
    });
    const { user } = setup(calculate);
    await enter(user, '1', '2');
    await user.click(screen.getByRole('button', { name: 'add' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/taking too long/);
    expect(screen.queryByText(/Reference:/)).not.toBeInTheDocument();
  });

  it('validates inputs locally without calling the API', async () => {
    const calculate = vi.fn();
    const { user } = setup(calculate);
    await enter(user, '1,5', '');
    await user.click(screen.getByRole('button', { name: 'add' }));
    expect(screen.getByText(/Use a dot/)).toBeInTheDocument();
    expect(screen.getByText('Enter a number.')).toBeInTheDocument();
    expect(screen.getByLabelText('First number')).toHaveAttribute('aria-invalid', 'true');
    expect(calculate).not.toHaveBeenCalled();
  });

  it('flags only the invalid field and clears its error on typing', async () => {
    const { user } = setup(vi.fn());
    await enter(user, '5', 'abc');
    await user.click(screen.getByRole('button', { name: 'add' }));
    expect(screen.getByLabelText('First number')).toHaveAttribute('aria-invalid', 'false');
    expect(screen.getByText('Not a valid number.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Second number'), 'x');
    expect(screen.queryByText('Not a valid number.')).not.toBeInTheDocument();
  });

  it('flags only the first field when just it is invalid', async () => {
    const { user } = setup(vi.fn());
    await enter(user, '', '7');
    await user.click(screen.getByRole('button', { name: 'add' }));
    expect(screen.getByLabelText('First number')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Second number')).toHaveAttribute('aria-invalid', 'false');
  });

  it('disables the buttons while a calculation is in flight', async () => {
    const pending = deferred();
    const { user } = setup(vi.fn(() => pending.promise));
    await enter(user, '1', '2');
    await user.click(screen.getByRole('button', { name: 'add' }));
    expect(screen.getByText('Calculating…')).toBeInTheDocument();
    for (const op of OPERATIONS) expect(screen.getByRole('button', { name: op.name })).toBeDisabled();
    pending.resolve({ operation: 'add', a: 1, b: 2, result: 3, warnings: [] });
    expect(await screen.findByTestId('result')).toHaveTextContent('3');
    expect(screen.getByRole('button', { name: 'add' })).toBeEnabled();
    expect(screen.queryByText('Calculating…')).not.toBeInTheDocument();
  });

  it('re-enables the buttons after a failed calculation', async () => {
    const { user } = setup(vi.fn().mockRejectedValueOnce(new ApiError({ code: 'NETWORK_ERROR', detail: 'x' })));
    await enter(user, '1', '2');
    await user.click(screen.getByRole('button', { name: 'add' }));
    await screen.findByRole('alert');
    expect(screen.getByRole('button', { name: 'add' })).toBeEnabled();
  });

  it('clears a previous result when validation fails', async () => {
    const calculate = vi.fn(async () => ({ operation: 'add', a: 1, b: 2, result: 3, warnings: [] }));
    const { user } = setup(calculate);
    await enter(user, '1', '2');
    await user.click(screen.getByRole('button', { name: 'add' }));
    await screen.findByTestId('result');
    await user.clear(screen.getByLabelText('Second number'));
    await user.click(screen.getByRole('button', { name: 'add' }));
    expect(screen.queryByTestId('result')).not.toBeInTheDocument();
  });

  describe('logging', () => {
    it('logs loading at debug and a failed catalogue at error', async () => {
      const logger = spyLogger();
      setup(vi.fn(), vi.fn(async () => OPERATIONS), logger);
      await screen.findByRole('button', { name: 'add' });
      expect(logger.debug).toHaveBeenCalledWith('operations loaded', { operations: ['add', 'subtract', 'multiply', 'divide'] });

      const failing = spyLogger();
      const err = new ApiError({ code: 'NETWORK_ERROR', detail: 'down' });
      setup(vi.fn(), vi.fn().mockRejectedValue(err), failing);
      await screen.findByRole('alert');
      expect(failing.error).toHaveBeenCalledWith('failed to load operations', expect.objectContaining({ code: 'NETWORK_ERROR' }));
    });

    it('logs calculations at debug, and at info when they carry warnings', async () => {
      const logger = spyLogger();
      const plain = { operation: 'add', a: 1, b: 2, result: 3, warnings: [] };
      const warned = { ...plain, warnings: ['PRECISION_LOSS'] };
      const { user } = setup(vi.fn().mockResolvedValueOnce(plain).mockResolvedValueOnce(warned), undefined, logger);
      await enter(user, '1', '2');
      await user.click(screen.getByRole('button', { name: 'add' }));
      await screen.findByTestId('result');
      expect(logger.debug).toHaveBeenCalledWith('calculated', plain);
      await user.click(screen.getByRole('button', { name: 'add' }));
      await screen.findByText(/may be rounded/);
      expect(logger.info).toHaveBeenCalledWith('calculated', warned);
    });

    it.each([
      ['DIVISION_BY_ZERO', 422, 'info'],
      ['RATE_LIMITED', 429, 'warn'],
      ['TIMEOUT', undefined, 'error'],
    ])('logs a %s failure at %s with the request id', async (code, status, level) => {
      const logger = spyLogger();
      const err = new ApiError({ code, detail: 'd', status, requestId: 'req-9' });
      const { user } = setup(vi.fn().mockRejectedValue(err), undefined, logger);
      await enter(user, '1', '0');
      await user.click(screen.getByRole('button', { name: 'divide' }));
      await screen.findByRole('alert');
      expect(logger[level]).toHaveBeenCalledWith(
        'calculation failed',
        expect.objectContaining({ operation: 'divide', code, requestId: 'req-9' }),
      );
    });

    it('logs locally rejected input at debug without calling the API', async () => {
      const logger = spyLogger();
      const { user } = setup(vi.fn(), undefined, logger);
      await enter(user, 'abc', '2');
      await user.click(screen.getByRole('button', { name: 'add' }));
      expect(logger.debug).toHaveBeenCalledWith('input rejected locally', { operation: 'add', a: 'Not a valid number.', b: true });
    });
  });
});
