import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { tempDir, write } from './helpers.js';

// B251: a file that another process is deleting. On Linux lstat can see nlink 0 on a path that is being unlinked;
// on Windows a file in delete-pending state answers EPERM. Both are transient while the deletion completes.
// A file that stays in that state must refuse with writer_locked and never count as absent; a really unsafe file
// (a link, a hard link, not a regular file) is still refused as unsafe.

type Fault = 'nlink0' | 'eperm-lstat' | 'eperm-read';
interface Injection { target: 'ticket' | 'owner' | 'log'; fault: Fault; times: number; thenDelete: boolean }
interface Outcome { injected: number; acquired: boolean; code?: string; message?: string; elapsed: number }

const dist = (file: string) => pathToFileURL(path.resolve('dist/core', file)).href;

function ticketName(dir: string, pid: number, instance: string): string {
  const name = `${pid}-u-${createHash('sha256').update(instance).digest('hex')}-${randomUUID()}.json`;
  return path.join(dir, name);
}

function childSource(root: string, lock: string, target: string, injection: Injection, call: string): string {
  return `import fs from 'node:fs'; import {syncBuiltinESMExports} from 'node:module';
    const target=${JSON.stringify(target)}, inj=${JSON.stringify(injection)};
    const lstat=fs.lstatSync, read=fs.readFileSync, unlink=fs.unlinkSync; let injected=0, deleted=false;
    const same=p=>typeof p==='string'&&p.toLowerCase()===target.toLowerCase();
    // The deletion completes through the unpatched unlink, once, so it never re-enters the patched lstat.
    const due=()=>{if(injected<inj.times)return true;
      if(inj.thenDelete&&!deleted){deleted=true;try{unlink(target);}catch{}}return false;};
    const eperm=()=>Object.assign(new Error('EPERM: operation not permitted'),{code:'EPERM'});
    fs.lstatSync=(p,...rest)=>{if(same(p)&&inj.fault!=='eperm-read'&&due()){injected++;
      if(inj.fault==='eperm-lstat')throw eperm();const real=lstat(p,...rest);
      return Object.assign(Object.create(Object.getPrototypeOf(real)),real,{nlink:0});}
      return lstat(p,...rest);};
    fs.readFileSync=(p,...rest)=>{if(same(p)&&inj.fault==='eperm-read'&&due()){injected++;throw eperm();}
      return read(p,...rest);};
    syncBuiltinESMExports();
    const {acquireWriterLock}=await import(${JSON.stringify(dist('writer-lock.js'))});
    const {withLogWriter}=await import(${JSON.stringify(dist('log-write.js'))});
    const root=${JSON.stringify(root)}, lock=${JSON.stringify(lock)};
    const started=performance.now(); let acquired=false, code, message;
    try{${call}}catch(error){code=error.code;message=error.message;}
    console.log(JSON.stringify({injected,acquired,code,message,elapsed:performance.now()-started}));`;
}

function run(root: string, lock: string, target: string, injection: Injection, call: string): Outcome {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e',
    childSource(root, lock, target, injection, call)], { encoding: 'utf8', timeout: 30000, windowsHide: true });
  expect(result.status, result.stdout + result.stderr).toBe(0);
  return JSON.parse(result.stdout.trim().split('\n').at(-1)!) as Outcome;
}

const ACQUIRE = 'const lease=acquireWriterLock(lock,2000);acquired=true;lease.release();';
const ACQUIRE_SHORT = 'const lease=acquireWriterLock(lock,1500);acquired=true;lease.release();';
const LOG = 'withLogWriter(root,()=>{acquired=true;});';

/** A contender ticket of a live process (this test runner), so only its deletion can make it go away. */
function liveTicket(): { root: string; lock: string; ticket: string } {
  const root = tempDir('sdlc-writer-deletion-');
  const lock = path.join(root, 'writer.lock');
  const dir = `${lock}.writers`;
  fs.mkdirSync(dir, { mode: 0o700 });
  const instance = `test:${randomUUID()}`;
  const ticket = ticketName(dir, process.pid, instance);
  write(ticket, JSON.stringify({ pid: process.pid, instance, nonce: path.basename(ticket).slice(-41, -5),
    choosing: false, ticket: 1 }));
  return { root, lock, ticket };
}

/** An owner record of a live process; the lock is free only once the owner file is gone. */
function liveOwner(): { root: string; lock: string } {
  const root = tempDir('sdlc-writer-owner-deletion-');
  const lock = path.join(root, 'writer.lock');
  write(lock, JSON.stringify({ version: 1, pid: process.pid, instance: `test:${randomUUID()}`, nonce: randomUUID() }));
  return { root, lock };
}

function logProject(): { root: string; lock: string } {
  const root = tempDir('sdlc-log-lock-deletion-');
  fs.mkdirSync(path.join(root, 'openspec/.sdlc'), { recursive: true });
  const lock = path.join(fs.realpathSync(root), 'openspec/.sdlc/log.lock');
  write(lock, JSON.stringify({ version: 1, pid: process.pid, instance: `test:${randomUUID()}`, nonce: randomUUID() }));
  return { root, lock };
}

describe('B251: a file being deleted is waited out, not refused as unsafe and not counted as absent', () => {
  it.each(['nlink0', 'eperm-lstat', 'eperm-read'] as const)(
    'D1 a contender ticket seen as %s while it is deleted: the lock is taken once the deletion completes', fault => {
      const { root, lock, ticket } = liveTicket();
      const outcome = run(root, lock, ticket, { target: 'ticket', fault, times: 3, thenDelete: true }, ACQUIRE);
      expect(outcome.injected).toBeGreaterThan(0);
      expect(outcome.code, outcome.message).toBeUndefined();
      expect(outcome.acquired).toBe(true);
    }, 40000);

  it.each(['nlink0', 'eperm-lstat', 'eperm-read'] as const)(
    'D2 a contender ticket that stays %s refuses with writer_locked and is never counted as absent', fault => {
      const { root, lock, ticket } = liveTicket();
      const outcome = run(root, lock, ticket, { target: 'ticket', fault, times: 1e9, thenDelete: false }, ACQUIRE_SHORT);
      expect(outcome.injected).toBeGreaterThan(0);
      expect(outcome.acquired).toBe(false);
      expect(outcome.code).toBe('writer_locked');
      expect(outcome.message).not.toMatch(/Unsafe writer ownership metadata/);
      expect(outcome.elapsed).toBeLessThan(10000);
      expect(fs.existsSync(ticket)).toBe(true);
    }, 40000);

  it.each(['nlink0', 'eperm-lstat'] as const)(
    'D3 the owner record seen as %s while its owner releases it: the next writer takes the lock', fault => {
      const { root, lock } = liveOwner();
      const outcome = run(root, lock, lock, { target: 'owner', fault, times: 3, thenDelete: true }, ACQUIRE);
      expect(outcome.injected).toBeGreaterThan(0);
      expect(outcome.code, outcome.message).toBeUndefined();
      expect(outcome.acquired).toBe(true);
    }, 40000);

  it('D4 log.lock seen with nlink 0 while another writer releases it: the log writer is not refused as linked', () => {
    const { root, lock } = logProject();
    const outcome = run(root, lock, lock, { target: 'log', fault: 'nlink0', times: 2, thenDelete: true }, LOG);
    expect(outcome.injected).toBeGreaterThan(0);
    expect(outcome.message ?? '').not.toMatch(/Linked log file is refused/);
    expect(outcome.code, outcome.message).toBeUndefined();
    expect(outcome.acquired).toBe(true);
  }, 40000);
});

describe('B251: a really unsafe file is still refused (negative)', () => {
  it('N1 a hard-linked contender ticket is refused as unsafe', () => {
    const { root, lock, ticket } = liveTicket();
    fs.linkSync(ticket, path.join(root, 'second-name'));
    const outcome = run(root, lock, path.join(root, 'unused'), { target: 'ticket', fault: 'nlink0', times: 0,
      thenDelete: false }, ACQUIRE_SHORT);
    expect(outcome.acquired).toBe(false);
    expect(outcome.code).toBe('writer_locked');
    expect(outcome.message).toMatch(/Unsafe writer ownership metadata/);
  }, 40000);

  it('N2 a hard-linked log.lock is refused as linked', () => {
    const { root, lock } = logProject();
    fs.linkSync(lock, path.join(root, 'second-name'));
    const outcome = run(root, lock, path.join(root, 'unused'), { target: 'log', fault: 'nlink0', times: 0,
      thenDelete: false }, LOG);
    expect(outcome.acquired).toBe(false);
    expect(outcome.message).toMatch(/Linked log file is refused/);
    // A linked log is an attack sign, not contention: it keeps the log_write code it had in 0.38.0.
    expect(outcome.code).toBe('log_write');
  }, 40000);
});
