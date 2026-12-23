import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { acquire, complete, config, progress, tick, validateResume } from '../src/lab/schedule.ts';
import { benchmark, composeArgs, reconcile, restore, type Controls } from '../src/lab/keeper.ts';
import { labDb, capture } from '../src/lab/session.ts';
import { monitor, recoverRounds } from '../src/lab/runner.ts';
import { pending, save } from '../src/runtime.ts';

const approved = ['--approve-photos','--approve-benchmark'];
test('Windows progress file lock leaves the SQLite checkpoint recoverable',()=>{
  const dir = mkdtempSync(join(tmpdir(),'hg-lock-'));
  const s = config(false,approved,{});
  const first = acquire(dir,()=>{throw Object.assign(new Error('rename'),{code:'EPERM'});});
  try {
    s.rounds = 51;
    tick(s,1000,1000);
    first.persist(s);
  } finally { first.close(); }
  const next = acquire(dir);
  try {
    expect(next.previous).toEqual(s);
    next.persist(s);
    expect(progress(dir)).toEqual(s);
  } finally { next.close(); rmSync(dir,{recursive:true,force:true}); }
});

test('qualifying duration excludes missed heartbeats and demo never uses overnight settings',()=>{
  const s = config(false,[],{});
  expect(s).toMatchObject({intervalMs:60000,targetMs:28800000,port:18080,photos:false,benchmark:false});
  expect(()=>config(false,[],{LAB_SHIFT_HOURS:'5'})).toThrow();
  expect(()=>config(false,[],{LAB_INTERVAL_SECONDS:'0'})).toThrow();
  tick(s,1000,1001);
  expect(tick(s,3600000,3600000)).toBe(false);
  expect(tick(s,3600000,1000)).toBe(false);
  expect(s.creditedMs).toBe(1000);
  expect(complete(s)).toBe(false);
  const demo = config(true,[],{});
  demo.rounds = 3;
  expect(complete(demo)).toBe(true);
});

test('a fast demo keeps monitoring through the approved photo window', () => {
  const demo = config(true, ['--approve-photos'], {
    LAB_PHOTO_OFFSET_SECONDS: '5', LAB_PHOTO_WINDOW_SECONDS: '15'
  }, 0);
  demo.rounds = 3;
  expect(complete(demo, 4000)).toBe(false);
  expect(complete(demo, 19999)).toBe(false);
  expect(complete(demo, 20000)).toBe(true);
});

test('exclusive scheduler survives process handover; read-only progress never takes the lock',()=>{
  const dir = mkdtempSync(join(tmpdir(),'hg-schedule-'));
  const s = config(false,approved,{});
  const first = acquire(dir);
  try {
    tick(s,1000,1000);
    first.persist(s);
    expect(()=>acquire(dir)).toThrow();
    expect(progress(dir)).toEqual(s);
  } finally { first.close(); }
  const next = acquire(dir);
  try {
    expect(next.previous).toEqual(s);
    expect(()=>validateResume(s,[])).toThrow();
    expect(()=>validateResume(s,approved)).not.toThrow();
    expect(()=>validateResume(config(false,[],{}),approved)).toThrow();
  } finally { next.close(); rmSync(dir,{recursive:true,force:true}); }
});

test('recover committed Omega receipts exactly once when the scheduler checkpoint lagged',()=>{
  const db = labDb(':memory:');
  try {
    const s = config(true,[],{});
    const sample = capture(db,{});
    recoverRounds(db,s);
    expect(s.rounds).toBe(0);
    save(db,{...sample,done:true});
    recoverRounds(db,s);
    recoverRounds(db,s);
    expect(s.rounds).toBe(1);
    expect(s.nextMs).toBe(s.intervalMs);
    expect(pending(db)).toBeUndefined();
  } finally { db.close(); }
});

test('scheduler pauses after a round and resumes with the next receipt without crediting downtime',async()=>{
  const db = labDb(':memory:');
  const s = config(true,[],{});
  const io = fake(false);
  vi.stubGlobal('fetch',async (_url:string,options:RequestInit)=>{
    if (!options.body) return Response.json({});
    const {format} = JSON.parse(String(options.body));
    return Response.json({response:JSON.stringify(format.enum[0])});
  });
  try {
    for (const n of [1,2]) {
      const stop = new AbortController();
      const before = s.creditedMs;
      await monitor(db,s,io,stop,vi.fn(),event=>{
        if (event === 'round-completed') stop.abort();
      });
      expect(s.rounds).toBe(n);
      expect(s.creditedMs-before).toBeLessThan(3000);
      expect(db.prepare('SELECT * FROM tasks').all()).toHaveLength(n*3);
      s.nextMs = s.creditedMs;
      s.updated -= 3600000;
    }
    expect(io.docker).not.toHaveBeenCalled();
  } finally { vi.unstubAllGlobals(); db.close(); }
});

test('repeated incident closes and a new occurrence opens with independent evidence',()=>{
  const db = labDb(':memory:');
  const ready = (status:number)=>({'app/ready':{status,body:{ready:true}},'app/health':{status,body:{}},'app/snapshot':{status,body:{}}});
  try {
    const first = capture(db,ready(503),100);
    const last = capture(db,ready(503),200);
    capture(db,ready(200),300);
    capture(db,ready(503),400);
    const rows = db.prepare("SELECT * FROM incidents WHERE code='app' ORDER BY opened").all();
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({opened:100,closed:300,firstSample:first.id,lastSample:last.id});
    expect(rows[1]).toMatchObject({opened:400,closed:null});
  } finally { db.close(); }
});

function fake(running:boolean) {
  const docker = vi.fn<Controls['docker']>(async action=>{
    if (action === 'running') return running;
    running = action !== 'stop';
    return false;
  });
  return {docker,ready:vi.fn(async()=>running)};
}
test('no mutation without explicit scope; arbitrary targets and actions are rejected',async()=>{
  const io = fake(true);
  const plan = config(false,[],{});
  await benchmark(plan,io,vi.fn());
  await reconcile(plan,io,vi.fn());
  expect(io.docker).not.toHaveBeenCalled();
  expect(()=>composeArgs('stop','other' as 'hg-app')).toThrow();
  expect(()=>composeArgs('down' as 'stop','hg-app')).toThrow();
  expect(composeArgs('stop','hg-app')).toContain('homeguard-lab');
});
test('photo window reconciles running state and verifies shutdown',async()=>{
  const plan = config(true,approved,{});
  const io = fake(false);
  const record = vi.fn();
  await reconcile(plan,io,record);
  await reconcile(plan,io,record);
  expect(io.docker.mock.calls.filter(([a])=>a==='up')).toHaveLength(1);
  expect(io.ready).toHaveBeenCalledWith('hg-immich');
  plan.windowEnd = Date.now();
  await reconcile(plan,io,record);
  expect(record).toHaveBeenCalledWith('photos-stopped',{verified:true});
});
test('interrupted benchmark restores without a second shutdown',async()=>{
  const plan = config(false,approved,{});
  plan.phase = 'restore';
  const io = fake(false);
  await restore(plan,io,vi.fn());
  await benchmark(plan,io,vi.fn());
  expect(io.docker).toHaveBeenCalledWith('start','hg-app');
  expect(io.docker).not.toHaveBeenCalledWith('stop','hg-app');
  expect(plan.phase).toBe('interrupted');
});
test('benchmark records separate timings once and never starts an initially stopped app',async()=>{
  const plan = config(false,approved,{});
  const stopped = fake(false);
  const record = vi.fn();
  await benchmark(plan,stopped,record);
  expect(stopped.docker).toHaveBeenCalledTimes(1);
  const io = fake(true);
  await benchmark(plan,io,record);
  await benchmark(plan,io,record);
  expect(io.docker.mock.calls.filter(([a])=>a==='stop')).toHaveLength(1);
  expect(record).toHaveBeenCalledWith('container-recovery',expect.objectContaining({ready:true,shutdownMs:expect.any(Number),startupMs:expect.any(Number),httpReadinessMs:expect.any(Number),observedDowntimeMs:expect.any(Number)}));
});
