import { InvalidNumberError } from '../../domain/errors.js';
import { PROBLEM_CONTENT_TYPE, problem } from '../problem.js';

const operandsSchema = {
  type: 'object',
  required: ['a', 'b'],
  additionalProperties: false,
  properties: {
    a: { type: 'number', description: 'First operand' },
    b: { type: 'number', description: 'Second operand' },
  },
};

const resultSchema = {
  type: 'object',
  properties: {
    operation: { type: 'string' },
    a: { type: 'number' },
    b: { type: 'number' },
    result: { type: 'number' },
    warnings: { type: 'array', items: { type: 'string' } },
  },
};

/**
 * JSON has no Infinity/NaN, but out-of-range literals such as 1e309 are parsed
 * by JSON.parse to Infinity. Catch them before schema validation so the client
 * gets the precise INVALID_NUMBER error rather than a generic "must be number".
 * @param {import('fastify').FastifyRequest} request
 */
async function rejectNonFiniteOperands(request) {
  const body = /** @type {Record<string, unknown>} */ (request.body);
  for (const field of ['a', 'b']) {
    const value = body?.[field];
    if (typeof value === 'number' && !Number.isFinite(value)) throw new InvalidNumberError(field);
  }
}

const OTHER_METHODS = ['GET', 'PUT', 'PATCH', 'DELETE'];

/**
 * Registers POST /api/v1/<operation> for every operation in the registry,
 * plus GET /api/v1/operations (the catalogue the UI is built from).
 * Routes are generated, so adding an operation needs no HTTP changes.
 * @param {import('fastify').FastifyInstance} app
 * @param {{ calculator: ReturnType<import('../../domain/calculator.js').createCalculator>, metrics: ReturnType<import('../metrics.js').createMetrics> }} opts
 */
export async function operationRoutes(app, { calculator, metrics }) {
  app.get('/operations', async () => ({ operations: calculator.operations() }));

  for (const { name } of calculator.operations()) {
    app.post(
      `/${name}`,
      { schema: { body: operandsSchema, response: { 200: resultSchema } }, preValidation: rejectNonFiniteOperands },
      async (request) => {
        const { a, b } = /** @type {{a: number, b: number}} */ (request.body);
        try {
          const outcome = calculator.calculate(name, a, b);
          metrics.calculations.inc({ operation: name, outcome: 'success' });
          if (outcome.warnings.length > 0) {
            // Not an error, but the answer returned is approximate: worth surfacing.
            request.log.warn({ operation: name, a, b, result: outcome.result, warnings: outcome.warnings }, 'calculation returned with warnings');
          } else {
            // Operands are user data: kept at debug, off in production by default.
            request.log.debug({ operation: name, a, b, result: outcome.result }, 'calculated');
          }
          return outcome;
        } catch (err) {
          metrics.calculations.inc({ operation: name, outcome: 'error' });
          throw err;
        }
      },
    );

    app.route({
      method: OTHER_METHODS,
      url: `/${name}`,
      handler: async (request, reply) => {
        request.log.info({ code: 'METHOD_NOT_ALLOWED', method: request.method, operation: name }, 'method not allowed');
        reply
          .code(405)
          .header('allow', 'POST')
          .type(PROBLEM_CONTENT_TYPE)
          .send(problem(405, 'METHOD_NOT_ALLOWED', 'Method not allowed', `Use POST /api/v1/${name}.`));
        return reply;
      },
    });
  }
}
