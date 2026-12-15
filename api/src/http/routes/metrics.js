/**
 * Prometheus scrape endpoint. In production this would usually be exposed on
 * an internal port / network only (see DESIGN.md).
 * @param {import('fastify').FastifyInstance} app
 * @param {{ metrics: ReturnType<import('../metrics.js').createMetrics> }} opts
 */
export async function metricsRoutes(app, { metrics }) {
  app.get('/metrics', { config: { rateLimit: false }, logLevel: 'warn' }, async (_request, reply) => {
    reply.type(metrics.registry.contentType);
    return metrics.registry.metrics();
  });
}
