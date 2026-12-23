import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { Lifecycle } from './keeper.ts';

export const root = 'runs/lab/shifts';
export interface Schedule extends Lifecycle {
  id:string;
  demo:boolean;
  port:number;
  started:number;
  ended?:number;
  updated:number;
  status:'running'|'paused'|'finished';
  targetMs:number;
  creditedMs:number;
  intervalMs:number;
  nextMs:number;
  rounds:number;
  excludedGapsMs:number;
}
function number(value:string|undefined, fallback:number, min:number, max:number) {
  const n = Number(value ?? fallback);
  if (!Number.isInteger(n) || n < min || n > max) throw Error(`Expected an integer between ${min} and ${max}`);
  return n;
}
export function config(demo:boolean,args:string[],env:NodeJS.ProcessEnv,now=Date.now()):Schedule {
  if (args.some(arg => !['--approve-photos','--approve-benchmark'].includes(arg))) throw Error('Unknown lifecycle option');
  const offset = number(env.LAB_PHOTO_OFFSET_SECONDS,demo ? 0 : 300,0,604800);
  const duration = number(env.LAB_PHOTO_WINDOW_SECONDS,demo ? 10 : 300,1,3600);
  const targetMs = demo ? 0 : number(env.LAB_SHIFT_HOURS,8,6,168)*3600000;
  const photos = args.includes('--approve-photos');
  if (photos && !demo && (offset+duration)*1000 > targetMs) throw Error('Photo window exceeds shift');
  return {
    id:randomUUID(), demo, port:number(env.LAB_PORT,18080,1,65535), started:now,updated:now,status:'running',
    targetMs, creditedMs:0, intervalMs:demo ? 3000 : number(env.LAB_INTERVAL_SECONDS,60,5,3600)*1000,
    nextMs:0, rounds:0, excludedGapsMs:0, photos, benchmark:args.includes('--approve-benchmark'),
    windowStart:now+offset*1000,windowEnd:now+(offset+duration)*1000,phase:'pending'
  };
}
export function validateResume(s:Schedule,args:string[]) {
  const expected = [s.photos && '--approve-photos',s.benchmark && '--approve-benchmark'].filter(Boolean);
  if (args.length !== expected.length || expected.some(flag => !args.includes(String(flag)))) {
    throw Error('Resume requires the original approval flags: '+expected.join(' '));
  }
}
export function tick(s:Schedule,wallDelta:number,monoDelta:number) {
  // Never credit time before this process, or a missed heartbeat across sleep/stalls.
  if (wallDelta < 0 || wallDelta > 1600 || monoDelta > 1600 || Math.abs(wallDelta-monoDelta)>250) {
    s.excludedGapsMs += Math.max(0,wallDelta);
    return false;
  }
  s.creditedMs += Math.max(0,Math.floor(Math.min(wallDelta,monoDelta)));
  return true;
}
export function complete(s:Schedule, now = Date.now()) {
  if (!s.demo) return s.creditedMs >= s.targetMs && s.rounds > 0;
  return s.rounds >= 3 && (!s.photos || now >= s.windowEnd);
}
export function atomic(path:string, data:unknown) {
  writeFileSync(path+'.tmp',JSON.stringify(data,null,2));
  renameSync(path+'.tmp',path);
}
export function progress(dir=root):Schedule {
  if (!existsSync(`${dir}/progress.json`)) throw Error('No lab shift recorded');
  return JSON.parse(readFileSync(`${dir}/progress.json`,'utf8'));
}
export function selectId(arg?:string) {
  const id = arg ?? progress().id;
  if (!/^[a-f0-9-]{36}$/.test(id)) throw Error('Invalid shift ID');
  return id;
}
export function acquire(dir=root, publish=atomic) {
  let stale = false;
  mkdirSync(dir,{recursive:true});
  const lock = new DatabaseSync(`${dir}/scheduler.sqlite`);
  try {
    lock.exec(`PRAGMA locking_mode=EXCLUSIVE; PRAGMA synchronous=FULL; BEGIN EXCLUSIVE;
      CREATE TABLE IF NOT EXISTS current(id INTEGER PRIMARY KEY, state TEXT); COMMIT;`);
    const state = lock.prepare('SELECT state FROM current WHERE id=1').get();
    const previous:Schedule|undefined = state && JSON.parse(String(state.state));
    return {
      previous, close:()=>lock.close(),
      persist(s:Schedule) {
        s.updated = Date.now();
        lock.prepare('INSERT OR REPLACE INTO current VALUES(1,?)').run(JSON.stringify(s));
        // SQLite owns recovery. Retry a locked dashboard snapshot at the next save.
        try {
          publish(`${dir}/progress.json`,s);
          stale = false;
        } catch (error) {
          const code = (error as NodeJS.ErrnoException)?.code;
          if (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES') throw error;
          if (!stale) console.warn('Progress snapshot locked. SQLite saved. Dashboard may be stale until the next save.');
          stale = true;
        }
      }
    };
  } catch (error) { lock.close(); throw error; }
}
