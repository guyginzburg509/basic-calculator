import { describe, it, expect, vi, afterEach } from 'vitest';
import { EventEmitter } from 'node:events';
import { start } from '../../src/server.js';
import { testConfig } from '../helpers.js';

const config = testConfig({ port: 0, host: '127.0.0.1', shutdownTimeoutMs: 50 });
const flush = () => new Promise((r) => setTimeout(r, 10));

/** Minimal fake app for failure-path tests. */
const fakeApp = (close) => ({
  lifecycle: { ready: true },
  log: { info: vi.fn(), error: vi.fn(), fatal: vi.fn() },
  listen: vi.fn(async () => {}),
  close,
});

let started;
afterEach(async () => {
  if (started) await started.app.close().catch(() => {});
  started = undefined;
});

describe('server lifecycle', () => {
  it('listens on the configured port and serves requests', async () => {
    const proc = new EventEmitter();
    started = await start({ config, proc, exit: vi.fn() });
    const { port } = started.app.server.address();
    const res = await fetch(`http://127.0.0.1:${port}/health/live`);
    expect(res.status).toBe(200);
  });

  it.each(['SIGTERM', 'SIGINT'])('%s → not-ready, close, exit(0); repeated signals are ignored', async (signal) => {
    const proc = new EventEmitter();
    const exit = vi.fn();
    started = await start({ config, proc, exit });
    proc.emit(signal);
    expect(started.app.lifecycle.ready).toBe(false);
    await started.shutdown('again'); // second call is a no-op
    await flush();
    expect(exit).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(0);
  });

  it.each([
    ['unhandledRejection', new Error('async boom')],
    ['uncaughtException', new Error('sync boom')],
  ])('%s → shut down and exit(1)', async (event, error) => {
    const proc = new EventEmitter();
    const exit = vi.fn();
    started = await start({ config, proc, exit });
    proc.emit(event, error);
    await flush();
    expect(exit).toHaveBeenCalledWith(1);
  });

  it('logs the effective config at startup and the shutdown duration', async () => {
    const app = fakeApp(vi.fn(async () => {}));
    const { shutdown } = await start({ config, build: async () => app, proc: new EventEmitter(), exit: vi.fn() });
    expect(app.log.info).toHaveBeenCalledWith({ config }, 'server started');
    await shutdown('SIGTERM');
    expect(app.log.info).toHaveBeenCalledWith({ reason: 'SIGTERM', exitCode: 0 }, 'shutting down');
    expect(app.log.info).toHaveBeenCalledWith({ durationMs: expect.any(Number) }, 'shutdown complete');
  });

  it('exits(1) when closing fails', async () => {
    const app = fakeApp(vi.fn(async () => {
      throw new Error('close failed');
    }));
    const exit = vi.fn();
    const { shutdown } = await start({ config, build: async () => app, proc: new EventEmitter(), exit });
    await shutdown('SIGTERM');
    expect(exit).toHaveBeenCalledWith(1);
    expect(app.log.error).toHaveBeenCalled();
  });

  it('forces exit(1) when graceful shutdown exceeds the timeout', async () => {
    const app = fakeApp(() => new Promise(() => {})); // never finishes draining
    const exit = vi.fn();
    const { shutdown } = await start({ config, build: async () => app, proc: new EventEmitter(), exit });
    shutdown('SIGTERM');
    await new Promise((r) => setTimeout(r, 120));
    expect(exit).toHaveBeenCalledWith(1);
    expect(app.log.error).toHaveBeenCalledWith({ timeoutMs: 50 }, 'graceful shutdown timed out, forcing exit');
  });
});
