/**
 * Liveness: the process is up and the event loop responds.
 * Readiness: the instance should receive traffic (false while shutting down,
 * so a load balancer drains it before the server closes).
 * @param {import('fastify').FastifyInstance} app
 * @param {{ lifecycle: { ready: boolean } }} opts
 */
export async function healthRoutes(app, { lifecycle }) {
  // Probes run every few seconds: never rate-limit them, and keep their
  // per-request logs out of the info stream (they would drown real traffic).
  const noLimit = { config: { rateLimit: false }, logLevel: 'warn' };
  app.get('/health/live', noLimit, async () => ({ status: 'ok' }));
  app.get('/health/ready', noLimit, async (_request, reply) => {
    if (!lifecycle.ready) {
      reply.code(503);
      return { status: 'shutting_down' };
    }
    return { status: 'ready' };
  });
}
