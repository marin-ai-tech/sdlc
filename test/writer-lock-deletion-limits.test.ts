import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { tempDir, write } from './helpers.js';

type Fault = 'nlink0' | 'eperm-lstat' | 'eperm-read';
interface Outcome { calls: number; code?: string; present: boolean; elapsed: number }
interface Acquisition extends Outcome { acquired: boolean; spawned: number }

const moduleUrl = pathToFileURL(path.resolve('dist/core/writer-lock.js')).href;

function probe(file: string, fault: Fault, thenDelete: boolean): Outcome {
  const script = `import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    const file=${JSON.stringify(file)}, fault=${JSON.stringify(fault)}, thenDelete=${thenDelete};
    const lstat=fs.lstatSync, read=fs.readFileSync, unlink=fs.unlinkSync;
    let calls=0, deleted=false;
    const same=p=>p===file;
    const faultDue=()=>{calls++;
      if(thenDelete&&calls===4&&!deleted){deleted=true;unlink(file);return false;}
      return !thenDelete||calls<=3;};
    const denied=()=>Object.assign(new Error('delete pending'),{code:'EPERM'});
    fs.lstatSync=(p,...args)=>{
      if(same(p)&&fault!=='eperm-read'&&faultDue()){
        if(fault==='eperm-lstat')throw denied();
        const stat=lstat(p,...args);
        return Object.assign(Object.create(Object.getPrototypeOf(stat)),stat,{nlink:0});
      }
      return lstat(p,...args);
    };
    fs.readFileSync=(p,...args)=>{
      if(same(p)&&fault==='eperm-read'&&faultDue())throw denied();
      return read(p,...args);
    };
    syncBuiltinESMExports();
    const {regularLockFile}=await import(${JSON.stringify(moduleUrl)});
    const start=performance.now();let code;
    try{regularLockFile(file,'unsafe',true);}catch(error){code=error.code;}
    console.log(JSON.stringify({calls,code,present:fs.existsSync(file),elapsed:performance.now()-start}));`;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script],
    { encoding: 'utf8', timeout: 5000, windowsHide: true });
  expect(result.status, result.stdout + result.stderr).toBe(0);
  return JSON.parse(result.stdout.trim().split('\n').at(-1)!) as Outcome;
}

function busyTicket(thenDelete: boolean): Acquisition {
  const root = tempDir('sdlc-busy-ticket-');
  const lock = path.join(root, 'writer.lock');
  const dir = `${lock}.writers`;
  fs.mkdirSync(dir);
  const instance = `test:${randomUUID()}`;
  const nonce = randomUUID();
  const digest = createHash('sha256').update(instance).digest('hex');
  const ticket = path.join(dir, `${process.pid}-u-${digest}-${nonce}.json`);
  write(ticket, JSON.stringify({ pid: process.pid, instance, nonce, choosing: false, ticket: 1 }));
  // On Windows a process identity is read by starting PowerShell; under load that alone can take a second.
  // The bound is on the deletion wait, so the time spent in child processes is measured and left out.
  const script = `import fs from 'node:fs';
    import cp from 'node:child_process';
    import {syncBuiltinESMExports} from 'node:module';
    const ticket=${JSON.stringify(ticket)}, lock=${JSON.stringify(lock)}, thenDelete=${thenDelete};
    const lstat=fs.lstatSync, unlink=fs.unlinkSync, spawn=cp.spawnSync;
    let calls=0, spawned=0;
    cp.spawnSync=(...args)=>{const begin=performance.now();
      try{return spawn(...args);}finally{spawned+=performance.now()-begin;}};
    fs.lstatSync=(file,...args)=>{
      if(file===ticket){calls++;
        if(thenDelete&&calls===4)unlink(ticket);
        else if(!thenDelete||calls<=3)throw Object.assign(new Error('delete pending'),{code:'EBUSY'});
      }
      return lstat(file,...args);
    };
    syncBuiltinESMExports();
    const {acquireWriterLock}=await import(${JSON.stringify(moduleUrl)});
    const start=performance.now();let acquired=false,code;
    try{const lease=acquireWriterLock(lock,1500);acquired=true;lease.release();}
    catch(error){code=error.code;}
    console.log(JSON.stringify({calls,code,acquired,present:fs.existsSync(ticket),
      elapsed:performance.now()-start-spawned,spawned}));`;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script],
    { encoding: 'utf8', timeout: 5000, windowsHide: true });
  expect(result.status, result.stdout + result.stderr).toBe(0);
  return JSON.parse(result.stdout.trim().split('\n').at(-1)!) as Acquisition;
}

describe('bounded deletion classification', () => {
  it.each(['ticket', 'owner', 'log'] as const)(
    'refuses hard links, directory links and directories immediately for a %s file', async kind => {
      const { regularLockFile, inspectWriterLock } = await import('../src/core/writer-lock.js');
      const { logFile } = await import('../src/core/log-write.js');
      const root = tempDir('sdlc-unsafe-file-');
      const dir = kind === 'log' ? path.join(root, 'openspec', '.sdlc') : root;
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, kind === 'log' ? 'log.lock' : `${kind}.lock`);
      const inspect = () => kind === 'ticket' ? regularLockFile(file, 'unsafe', true)
        : kind === 'owner' ? inspectWriterLock(file) : logFile(root, 'log.lock');
      const wait = vi.spyOn(Atomics, 'wait').mockImplementation(() => { throw new Error('waited'); });
      try {
        for (const placement of ['hard link', 'directory link', 'directory']) {
          if (placement === 'hard link') {
            write(file, 'owner');
            fs.linkSync(file, path.join(dir, 'alias'));
          } else if (placement === 'directory link') {
            fs.mkdirSync(path.join(dir, 'target'));
            fs.symlinkSync(path.join(dir, 'target'), file, 'junction');
          } else {
            fs.mkdirSync(file);
          }
          expect(inspect, `${kind}: ${placement}`).toThrow(/unsafe|Linked log file is refused/i);
          expect(wait).not.toHaveBeenCalled();
          if (placement === 'hard link') fs.unlinkSync(path.join(dir, 'alias'));
          if (placement === 'directory') fs.rmdirSync(file);
          else fs.unlinkSync(file);
        }
      } finally {
        wait.mockRestore();
      }
    });

  it('waits out EBUSY on a contender ticket and acquires the lock', () => {
    const outcome = busyTicket(true);
    expect(outcome.calls).toBeGreaterThanOrEqual(4);
    expect(outcome.code).toBeUndefined();
    expect(outcome.acquired).toBe(true);
    expect(outcome.present).toBe(false);
  });

  it('bounds permanent EBUSY on a contender ticket and preserves it', () => {
    const outcome = busyTicket(false);
    expect(outcome.calls).toBeGreaterThan(0);
    expect(outcome.code).toBe('writer_locked');
    expect(outcome.acquired).toBe(false);
    expect(outcome.present).toBe(true);
    expect(outcome.elapsed, `child processes took ${outcome.spawned} ms`).toBeLessThan(1000);
  });

  it.each(['nlink0', 'eperm-lstat', 'eperm-read'] as const)(
    '%s becomes absent only after deletion completes', fault => {
      const file = path.join(tempDir('sdlc-delete-limit-'), 'ticket');
      write(file, 'owner');
      const outcome = probe(file, fault, true);
      expect(outcome.calls).toBeGreaterThanOrEqual(4);
      expect(outcome.code).toBeUndefined();
      expect(outcome.present).toBe(false);
    });

  it.each(['nlink0', 'eperm-lstat', 'eperm-read'] as const)(
    'persistent %s refuses within the deletion budget and preserves the file', fault => {
      const file = path.join(tempDir('sdlc-delete-limit-'), 'ticket');
      write(file, 'owner');
      const outcome = probe(file, fault, false);
      expect(outcome.code).toBe('writer_locked');
      expect(outcome.present).toBe(true);
      expect(outcome.elapsed).toBeLessThan(1000);
    });

  it('refuses a directory', async () => {
    const file = path.join(tempDir('sdlc-delete-limit-'), 'ticket');
    fs.mkdirSync(file);
    const { regularLockFile } = await import('../src/core/writer-lock.js');
    expect(() => regularLockFile(file, 'unsafe', false)).toThrow(/unsafe/);
  });

  it('refuses a hard link', async () => {
    const root = tempDir('sdlc-delete-limit-');
    const file = path.join(root, 'ticket');
    write(file, 'owner');
    fs.linkSync(file, path.join(root, 'alias'));
    const { regularLockFile } = await import('../src/core/writer-lock.js');
    expect(() => regularLockFile(file, 'unsafe', false)).toThrow(/unsafe/);
  });

  it('refuses a linked ticket; Windows uses a directory junction', async () => {
    const root = tempDir('sdlc-delete-limit-');
    const target = path.join(root, 'target');
    const file = path.join(root, 'ticket');
    fs.mkdirSync(target);
    fs.symlinkSync(target, file, 'junction');
    const { regularLockFile } = await import('../src/core/writer-lock.js');
    expect(() => regularLockFile(file, 'unsafe', false)).toThrow(/unsafe/);
  });
});
