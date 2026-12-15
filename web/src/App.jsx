import { useCallback, useEffect, useState } from 'react';
import { parseOperand } from './parseOperand.js';
import { errorMessage, warningMessage } from './messages.js';
import { errorContext, levelForApiError, silentLogger } from './logger.js';

/**
 * @param {{ client: ReturnType<import('./api/client.js').createApiClient>, logger?: ReturnType<import('./logger.js').createLogger> }} props
 */
export default function App({ client, logger = silentLogger }) {
  const [operations, setOperations] = useState(/** @type {any[] | null} */ (null));
  const [loadError, setLoadError] = useState(/** @type {any} */ (null));
  const [inputs, setInputs] = useState({ a: '', b: '' });
  const [fieldErrors, setFieldErrors] = useState(/** @type {Record<string,string>} */ ({}));
  const [pending, setPending] = useState(/** @type {string | null} */ (null));
  const [outcome, setOutcome] = useState(/** @type {any} */ (null));

  const loadOperations = useCallback(async () => {
    setLoadError(null);
    try {
      const ops = await client.listOperations();
      logger.debug('operations loaded', { operations: ops.map((o) => o.name) });
      setOperations(ops);
    } catch (err) {
      // Without the catalogue the app is unusable: always an error.
      logger.error('failed to load operations', errorContext(err));
      setLoadError(err);
    }
  }, [client, logger]);

  useEffect(() => {
    loadOperations();
  }, [loadOperations]);

  /** @param {'a' | 'b'} field */
  const onInput = (field) => (/** @type {any} */ event) => {
    setInputs((prev) => ({ ...prev, [field]: event.target.value }));
    setFieldErrors((prev) => ({ ...prev, [field]: undefined }));
  };

  /** @param {string} operation */
  const calculate = async (operation) => {
    const a = parseOperand(inputs.a);
    const b = parseOperand(inputs.b);
    if (!a.ok || !b.ok) {
      logger.debug('input rejected locally', { operation, a: a.ok || a.error, b: b.ok || b.error });
      setFieldErrors({ a: a.ok ? undefined : a.error, b: b.ok ? undefined : b.error });
      setOutcome(null);
      return;
    }
    // All operation buttons are disabled while a request is in flight, so
    // responses can never race each other (no double submits, no stale results).
    setPending(operation);
    try {
      const data = await client.calculate(operation, a.value, b.value);
      logger[data.warnings.length > 0 ? 'info' : 'debug']('calculated', data);
      setOutcome({ ok: true, data });
    } catch (error) {
      logger[levelForApiError(error)]('calculation failed', { operation, ...errorContext(error) });
      setOutcome({ ok: false, error });
    } finally {
      setPending(null);
    }
  };

  const header = (
    <header className="brand">
      <span className="logo" aria-hidden="true">
        ±
      </span>
      <div>
        <h1>Calculator</h1>
        <p className="tagline">Exact decimal arithmetic</p>
      </div>
    </header>
  );

  if (loadError) {
    return (
      <main className="calculator">
        {header}
        <div role="alert" className="error">
          <span className="error-icon" aria-hidden="true">
            !
          </span>
          <p>{errorMessage(loadError)}</p>
        </div>
        <button type="button" className="retry" onClick={loadOperations}>
          Retry
        </button>
      </main>
    );
  }

  if (!operations) {
    return (
      <main className="calculator">
        {header}
        <p aria-busy="true" className="pending">
          <span className="spinner" aria-hidden="true" />
          Loading…
        </p>
      </main>
    );
  }

  const symbolOf = (/** @type {string} */ name) => operations.find((o) => o.name === name)?.symbol ?? name;

  return (
    <main className="calculator">
      {header}

      <section aria-live="polite" className="display">
        {pending && (
          <p aria-busy="true" className="pending">
            <span className="spinner" aria-hidden="true" />
            Calculating…
          </p>
        )}
        {!pending && !outcome && (
          <p className="placeholder" aria-hidden="true">
            0
          </p>
        )}
        {!pending && outcome?.ok && (
          <div className="answer" key={`${outcome.data.operation}:${outcome.data.result}`}>
            <p className="expression">
              {outcome.data.a} {symbolOf(outcome.data.operation)} {outcome.data.b} =
            </p>
            <output
              data-testid="result"
              className={String(outcome.data.result).length > 12 ? 'result long' : 'result'}
            >
              {String(outcome.data.result)}
            </output>
            {outcome.data.warnings.map((/** @type {string} */ w) => (
              <p key={w} className="warning">
                ⚠ {warningMessage(w)}
              </p>
            ))}
          </div>
        )}
        {!pending && outcome && !outcome.ok && (
          <div role="alert" className="error">
            <span className="error-icon" aria-hidden="true">
              !
            </span>
            <div>
              <p>{errorMessage(outcome.error)}</p>
              {outcome.error.requestId && <small>Reference: {outcome.error.requestId}</small>}
            </div>
          </div>
        )}
      </section>

      <div className="inputs">
        {/** @type {const} */ (['a', 'b']).map((field) => (
          <div className="field" key={field}>
            <label htmlFor={field}>{field === 'a' ? 'First number' : 'Second number'}</label>
            <input
              id={field}
              inputMode="decimal"
              autoComplete="off"
              placeholder={field === 'a' ? 'e.g. 12.5' : 'e.g. 4'}
              value={inputs[field]}
              onChange={onInput(field)}
              aria-invalid={Boolean(fieldErrors[field])}
              aria-describedby={fieldErrors[field] ? `${field}-error` : undefined}
            />
            {fieldErrors[field] && (
              <span id={`${field}-error`} className="field-error">
                {fieldErrors[field]}
              </span>
            )}
          </div>
        ))}
      </div>

      <div className="operations">
        {operations.map((op) => (
          <button
            key={op.name}
            type="button"
            className="op"
            data-op={op.name}
            title={op.description}
            aria-label={op.name}
            disabled={pending !== null}
            onClick={() => calculate(op.name)}
          >
            {op.symbol}
          </button>
        ))}
      </div>
    </main>
  );
}
