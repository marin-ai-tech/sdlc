import type { WorkerOptions } from 'node:worker_threads';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { capturePackage } from '../dist/plugins/package.js';
import { invoke } from '../dist/plugins/runtime.js';
import { packageFiles, type GuestOptions } from './fixtures/plugin-modules.js';
import { tempDir } from './helpers.js';

// B364: the host's own event loop stalls right after it sends `execute` (in CI the MCP server sat in the
// synchronous writer-lock wait). The guest answers at once; only the host was late to read the answer.
const control = vi.hoisted(() => ({ blockMs: 0, workers: [] as Array<{ terminate(): Promise<number> }> }));

vi.mock('node:worker_threads', async () => {
  const native = await vi.importActual<typeof import('node:worker_threads')>('node:worker_threads');
  const { EventEmitter } = await import('node:events');
  return { ...native, Worker: class extends EventEmitter {
    private worker: InstanceType<typeof native.Worker>;

    constructor(file: string | URL, options: WorkerOptions) {
      super();
      control.workers.push(this);
      this.worker = new native.Worker(file, options);
      this.worker.on('message', (message) => this.emit('message', message));
      this.worker.on('error', (error) => this.emit('error', error));
      this.worker.on('exit', (code) => this.emit('exit', code));
    }

    postMessage(message: { phase?: string }): void {
      this.worker.postMessage(message);
      if (message.phase === 'execute' && control.blockMs > 0) {
        // A synchronous stall of the host thread, like Atomics.wait in the writer lock.
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, control.blockMs);
      }
    }

    terminate(): Promise<number> {
      return this.worker.terminate();
    }

    unref(): this {
      this.worker.unref();
      return this;
    }
  } };
});

beforeEach(() => {
  control.blockMs = 0;
  control.workers = [];
});

afterEach(async () => {
  await Promise.all(control.workers.map((worker) => worker.terminate()));
});

async function hookCall(options: GuestOptions = {}) {
  const root = tempDir('sdlc-plugin-host-stall-');
  const p = await packageFiles(root, { output: 1 }, {}, options);
  return invoke(capturePackage(root, p.source), {
    operation: 'read', input: {}, config: {}, state: {}, hook: true,
  });
}

describe('B364: a host stall is not judged as the guest overrunning its hook deadline', () => {
  it('H1: a guest that answers at once passes although the host was blocked 1200 ms after execute', async () => {
    control.blockMs = 1200;
    await expect(hookCall()).resolves.toEqual({ output: 1 });
  }, 20000);

  it('H2: control, the same call with no host stall passes', async () => {
    await expect(hookCall()).resolves.toEqual({ output: 1 });
  }, 20000);

  it('H3: a guest that really overruns is still refused with plugin_timeout when the host also stalls', async () => {
    control.blockMs = 1200;
    await expect(hookCall({ call: '(loop $again (br $again)) (i64.const 0)' }))
      .rejects.toMatchObject({ code: 'plugin_timeout', message: expect.stringMatching(/execution/) });
  }, 20000);

  it('H4: a guest that really overruns with no host stall is refused with plugin_timeout', async () => {
    const started = performance.now();
    await expect(hookCall({ call: '(loop $again (br $again)) (i64.const 0)' }))
      .rejects.toMatchObject({ code: 'plugin_timeout', message: expect.stringMatching(/execution/) });
    expect(performance.now() - started).toBeLessThan(13000);
  }, 20000);
});
