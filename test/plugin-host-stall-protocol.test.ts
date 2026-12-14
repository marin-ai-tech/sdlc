import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { manifest } from './fixtures/plugin-modules.js';

const control = vi.hoisted(() => ({ result: {} as Record<string, unknown> }));

vi.mock('node:worker_threads', async () => {
  const native = await vi.importActual<typeof import('node:worker_threads')>('node:worker_threads');
  return { ...native, Worker: class extends EventEmitter {
    constructor() {
      super();
      setTimeout(() => this.emit('message', { phase: 'ready' }), 0);
    }
    postMessage(message: { phase: string }) {
      if (message.phase === 'execute') this.emit('message', control.result);
    }
    terminate(): Promise<number> {
      this.emit('exit', 0);
      return Promise.resolve(0);
    }
    unref() { return this; }
  } };
});

beforeEach(() => {
  vi.resetModules();
  control.result = { phase: 'result', ok: true, result: { output: 1 }, elapsedMs: 0 };
});

async function call() {
  const { parseManifest } = await import('../dist/plugins/manifest.js');
  const { invoke } = await import('../dist/plugins/runtime.js');
  return invoke({ source: 'packages/example', digest: `sha256:${'a'.repeat(64)}`,
    files: new Map(), manifest: parseManifest(manifest()) },
  { operation: 'read', input: {}, config: {}, state: {}, hook: true });
}

describe('B364 trusted worker execution-time protocol', () => {
  it('accepts a complete finite report', async () => {
    await expect(call()).resolves.toEqual({ output: 1 });
  });

  it.each([
    ['missing', undefined],
    ['NaN', NaN],
    ['infinite', Infinity],
    ['negative', -1],
    ['non-number', '0'],
  ])('refuses a %s execution time', async (_label, elapsedMs) => {
    if (elapsedMs === undefined) delete control.result.elapsedMs;
    else control.result.elapsedMs = elapsedMs;
    await expect(call()).rejects.toMatchObject({ code: 'plugin_runtime' });
  });

  it('refuses an extra result field', async () => {
    control.result.extra = true;
    await expect(call()).rejects.toMatchObject({ code: 'plugin_invalid' });
  });

  it('refuses a guest that reports more than the execution budget', async () => {
    control.result.elapsedMs = 1001;
    await expect(call()).rejects.toMatchObject({ code: 'plugin_timeout',
      message: expect.stringMatching(/execution/) });
  });

  it('refuses an overlong failed execution before propagating its error', async () => {
    control.result = { phase: 'result', ok: false, code: 'plugin_runtime', detail: 'Guest failed', elapsedMs: 1001 };
    await expect(call()).rejects.toMatchObject({ code: 'plugin_timeout',
      message: expect.stringMatching(/execution/) });
  });
});
