import client from 'prom-client';

/**
 * Per-app metrics registry (not the prom-client global), so multiple app
 * instances - e.g. in tests - never collide.
 */
export function createMetrics() {
  const registry = new client.Registry();
  client.collectDefaultMetrics({ register: registry });

  const httpDuration = new client.Histogram({
    name: 'http_request_duration_seconds',
    help: 'HTTP request latency',
    labelNames: ['method', 'route', 'status'],
    buckets: [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1],
    registers: [registry],
  });
  const calculations = new client.Counter({
    name: 'calculator_operations_total',
    help: 'Calculations performed, by operation and outcome',
    labelNames: ['operation', 'outcome'],
    registers: [registry],
  });
  const errors = new client.Counter({
    name: 'calculator_errors_total',
    help: 'Error responses, by public error code',
    labelNames: ['code'],
    registers: [registry],
  });

  return { registry, httpDuration, calculations, errors };
}
