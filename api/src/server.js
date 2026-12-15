import { buildApp } from './app.js';

/**
 * Starts the HTTP server and wires process signals for graceful shutdown.
 * Every dependency is injectable so the whole lifecycle is unit-testable.
 * @param {object} p
 * @param {import('./config.js').Config} p.config
 * @param {typeof buildApp} [p.build]
 * @param {Pick<NodeJS.Process, 'once' | 'on'>} [p.proc]
 * @param {(code: number) => void} [p.exit]
 */
export async function start({ config, build = buildApp, proc = process, exit = process.exit.bind(process) }) {
  const app = await build(config);
  await app.listen({ port: config.port, host: config.host });
  // Effective configuration (nothing secret in it): the first thing to check
  // when an instance misbehaves.
  app.log.info({ config }, 'server started');

  let closing = false;
  /**
   * 1. mark not-ready (load balancer stops routing new traffic here)
   * 2. app.close(): stop accepting connections, let in-flight requests finish
   * 3. if that takes longer than shutdownTimeoutMs, force exit
   * @param {string} reason
   * @param {number} exitCode
   */
  const shutdown = async (reason, exitCode = 0) => {
    if (closing) return;
    closing = true;
    app.lifecycle.ready = false;
    const startedAt = Date.now();
    app.log.info({ reason, exitCode }, 'shutting down');
    const timer = setTimeout(() => {
      app.log.error({ timeoutMs: config.shutdownTimeoutMs }, 'graceful shutdown timed out, forcing exit');
      exit(1);
    }, config.shutdownTimeoutMs);
    timer.unref();
    try {
      await app.close();
      clearTimeout(timer);
      app.log.info({ durationMs: Date.now() - startedAt }, 'shutdown complete');
      exit(exitCode);
    } catch (err) {
      clearTimeout(timer);
      app.log.error({ err }, 'error during shutdown');
      exit(1);
    }
  };

  proc.once('SIGTERM', () => shutdown('SIGTERM'));
  proc.once('SIGINT', () => shutdown('SIGINT'));
  // A crashed process is in an unknown state: log, then let the orchestrator
  // (Docker / Kubernetes) restart a clean one.
  proc.on('unhandledRejection', (reason) => {
    app.log.fatal({ err: reason }, 'unhandled rejection');
    shutdown('unhandledRejection', 1);
  });
  proc.on('uncaughtException', (err) => {
    app.log.fatal({ err }, 'uncaught exception');
    shutdown('uncaughtException', 1);
  });

  return { app, shutdown };
}
