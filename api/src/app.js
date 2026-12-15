import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import helmet from '@fastify/helmet';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import { createCalculator } from './domain/calculator.js';
import { createMetrics } from './http/metrics.js';
import { PROBLEM_CONTENT_TYPE, logLevelFor, problem, toProblem } from './http/problem.js';
import { operationRoutes } from './http/routes/operations.js';
import { healthRoutes } from './http/routes/health.js';
import { metricsRoutes } from './http/routes/metrics.js';

/** Accept a client-supplied request id only if it is short and harmless. */
const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{1,64}$/;

/**
 * Builds a fully configured Fastify app WITHOUT listening on a port, so tests
 * can drive it in-process with app.inject().
 * @param {import('./config.js').Config} config
 * @param {{ calculator?: ReturnType<typeof createCalculator>, logger?: any }} [deps]
 */
export async function buildApp(config, deps = {}) {
  const calculator = deps.calculator ?? createCalculator();
  const metrics = createMetrics();
  const lifecycle = { ready: true };

  const app = Fastify({
    logger: deps.logger ?? {
      level: config.logLevel,
      redact: ['req.headers.authorization', 'req.headers.cookie'],
    },
    bodyLimit: config.bodyLimitBytes,
    // Behind a reverse proxy, the socket address is the proxy's. Trust
    // X-Forwarded-For only from the listed proxy addresses, so rate limiting and
    // logs see the real client. Off by default: trusting it without a proxy
    // would let clients spoof their IP.
    trustProxy: config.trustProxy.length > 0 ? config.trustProxy : false,
    requestTimeout: config.requestTimeoutMs,
    connectionTimeout: config.requestTimeoutMs,
    return503OnClosing: true,
    onProtoPoisoning: 'error',
    onConstructorPoisoning: 'error',
    requestIdHeader: false,
    genReqId: (req) => {
      const incoming = req.headers['x-request-id'];
      return typeof incoming === 'string' && SAFE_REQUEST_ID.test(incoming) ? incoming : randomUUID();
    },
    routerOptions: { ignoreTrailingSlash: true },
    // Strict validation: no type coercion ("5" is NOT 5), no silent removal of unknown fields.
    ajv: { customOptions: { coerceTypes: false, removeAdditional: false, allErrors: true } },
  });

  app.decorate('lifecycle', lifecycle);

  await app.register(helmet);
  await app.register(cors, { origin: config.corsOrigins, methods: ['GET', 'POST'] });
  await app.register(rateLimit, {
    max: config.rateLimitMax,
    timeWindow: config.rateLimitWindowMs,
    errorResponseBuilder: (_request, context) => {
      const err = /** @type {Error & {statusCode: number}} */ (
        new Error(`Rate limit exceeded, retry in ${context.after}.`)
      );
      err.statusCode = context.statusCode;
      return err;
    },
  });

  app.addHook('onRequest', async (request) => {
    const incoming = request.headers['x-request-id'];
    if (incoming !== undefined && incoming !== request.id) {
      // Possible log-injection attempt or a misconfigured upstream; log a bounded,
      // JSON-escaped sample only.
      request.log.warn({ rejectedRequestId: String(incoming).slice(0, 80) }, 'unsafe x-request-id replaced');
    }
  });

  app.addHook('onSend', async (request, reply) => {
    reply.header('x-request-id', request.id);
  });

  app.addHook('onResponse', async (request, reply) => {
    metrics.httpDuration.observe(
      {
        method: request.method,
        route: request.routeOptions.url ?? 'unmatched',
        status: String(reply.statusCode),
      },
      reply.elapsedTime / 1000,
    );
  });

  app.setErrorHandler(async (error, request, reply) => {
    const body = toProblem(error);
    body.requestId = request.id;
    const level = logLevelFor(body);
    if (level === 'error') {
      request.log.error({ err: error, code: body.code }, 'unhandled error');
    } else {
      request.log[level]({ code: body.code, status: body.status, detail: body.detail }, 'request rejected');
    }
    metrics.errors.inc({ code: body.code });
    reply.code(body.status).type(PROBLEM_CONTENT_TYPE);
    return body;
  });

  app.setNotFoundHandler(async (request, reply) => {
    const path = request.url.split('?')[0];
    const body = problem(404, 'NOT_FOUND', 'Not found', `No route for ${request.method} ${path}.`);
    body.requestId = request.id;
    request.log.info({ code: body.code, method: request.method, path }, 'route not found');
    metrics.errors.inc({ code: body.code });
    reply.code(404).type(PROBLEM_CONTENT_TYPE);
    return body;
  });

  await app.register(operationRoutes, { prefix: '/api/v1', calculator, metrics });
  await app.register(healthRoutes, { lifecycle });
  await app.register(metricsRoutes, { metrics });

  app.log.info(
    { operations: calculator.operations().map((o) => o.name) },
    'calculator operations registered',
  );

  return app;
}
