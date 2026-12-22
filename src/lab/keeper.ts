import { execFile } from 'node:child_process';
import { executable } from '../tools.ts';
import { promisify } from 'node:util';
import { setTimeout as wait } from 'node:timers/promises';

type Service = 'hg-app' | 'hg-immich';
type Action = 'up' | 'start' | 'stop' | 'running';
export interface Controls {
  docker(action:Action, service:Service): Promise<boolean>;
  ready(service:Service): Promise<boolean>;
}
export function composeArgs(action:Action, service:Service) {
  if (!['hg-app','hg-immich'].includes(service)) throw Error('Service not allowed');
  const base = ['--host','npipe:////./pipe/dockerDesktopLinuxEngine','compose','-p','homeguard-lab','-f','lab/compose.yaml','--profile','photos'];
  switch (action) {
    case 'up':
      if (service !== 'hg-immich') throw Error('Only the photo substitute may be created');
      return [...base,'up','-d','--no-deps','--pull','never',service];
    case 'running': return [...base,'ps','-q','--status','running',service];
    case 'stop': return [...base,'stop','-t','5',service];
    case 'start': return [...base,'start',service];
    default: throw Error('Action not allowed');
  }
}
export function controls(port:number,windowEnd:number):Controls {
  return {
    async docker(action,service) {
      const result = await promisify(execFile)(executable('docker'),composeArgs(action,service),{
        timeout:30000, windowsHide:true, env:{...process.env, LAB_PORT:String(port), HG_PHOTO_UNTIL:String(windowEnd)}
      });
      return result.stdout.trim().length > 0;
    },
    async ready(service) {
      const role = service === 'hg-app' ? 'app' : 'immich';
      try {
        const res = await fetch(`http://127.0.0.1:${port}/${role}/ready`,{redirect:'error',signal:AbortSignal.timeout(1500)});
        if (!res.ok) return false;
        const body = await res.json();
        return body.role === role && (role === 'app' ? body.ready === true : body.name === 'Immich substitute');
      } catch { return false; }
    }
  };
}
export interface Lifecycle {
  photos:boolean;
  benchmark:boolean;
  windowStart:number;
  windowEnd:number;
  phase:'pending'|'restore'|'interrupted'|'measured'|'failed';
}
export type RecordEvent = (event:string, details?:Record<string,unknown>)=>void;
export function inWindow(plan:Lifecycle, now:number) {
  return plan.photos && now >= plan.windowStart && now < plan.windowEnd;
}
export async function reconcile(plan:Lifecycle, io:Controls, record:RecordEvent, closing=false) {
  if (!plan.photos) return;
  const running = await io.docker('running','hg-immich');
  const desired = !closing && inWindow(plan,Date.now());
  if (desired) {
    if (!running) {
      record('photos-start-requested');
      await io.docker('up','hg-immich');
    }
    const ready = await io.ready('hg-immich');
    record('photos-probe',{ready});
  } else if (running) {
    await io.docker('stop','hg-immich');
    if (await io.docker('running','hg-immich')) throw Error('Photo shutdown not verified');
    record('photos-stopped',{verified:true});
  } else if (closing) record('photos-offline',{verified:true});
}
async function awaitReady(io:Controls) {
  for (let i=0;i<30;i++) {
    if (await io.ready('hg-app')) return true;
    await wait(500);
  }
  return false;
}
export async function restore(plan:Lifecycle,io:Controls,record:RecordEvent) {
  if (!plan.benchmark || plan.phase !== 'restore') return;
  if (!await io.docker('running','hg-app')) await io.docker('start','hg-app');
  if (!await io.docker('running','hg-app')) throw Error('Restore required: hg-app is not running');
  plan.phase = 'interrupted';
  record('benchmark-interrupted',{running:true, ready:await io.ready('hg-app')});
}
export async function benchmark(plan:Lifecycle,io:Controls,record:RecordEvent) {
  if (!plan.benchmark || plan.phase !== 'pending') return;
  if (!await io.docker('running','hg-app') || !await io.ready('hg-app')) return;
  // Persist intent before stop. A restart may restore, but never repeat, this operation.
  plan.phase = 'restore';
  record('benchmark-intent');
  const start = performance.now();
  try {
    await io.docker('stop','hg-app');
    const stopped = performance.now();
    if (await io.docker('running','hg-app')) throw Error('App shutdown not verified');
    const down = performance.now();
    await io.docker('start','hg-app');
    if (!await io.docker('running','hg-app')) throw Error('App startup not verified');
    const running = performance.now();
    const ready = await awaitReady(io);
    const end = performance.now();
    plan.phase = ready ? 'measured' : 'failed';
    record('container-recovery',{
      shutdownMs:Math.round(stopped-start), startupMs:Math.round(running-down),
      httpReadinessMs:ready ? Math.round(end-running) : null,
      observedDowntimeMs:ready ? Math.round(end-stopped) : null,
      totalCycleMs:Math.round(end-start), ready
    });
  } finally { await restore(plan,io,record); }
}
