import { Worker } from 'node:worker_threads';
import type { DatabaseSync } from 'node:sqlite';
import type { Schedule } from '../lab/schedule.ts';
import { assessLab } from './rank.ts';
import { completed, installed } from './report.ts';

export function idleBudget(db:DatabaseSync,s:Schedule) {
  if (s.demo || s.rounds<3 || s.photos && Date.now()>=s.windowStart && Date.now()<s.windowEnd) return 0;
  const untilPhotos = s.photos && Date.now()<s.windowStart ? s.windowStart-Date.now() : Infinity;
  const available = Math.min(s.nextMs-s.creditedMs,s.targetMs-s.creditedMs,untilPhotos)-5000;
  if (available<15000 || db.prepare('SELECT 1 FROM incidents WHERE closed IS NULL LIMIT 1').get()) return 0;
  return Math.min(available,50000);
}
export function background() {
  let active:Worker|undefined;
  let timer:ReturnType<typeof setTimeout>|undefined;
  let retryAt = 0;
  function cancel() {
    clearTimeout(timer);
    if (active) void active.terminate().catch(()=>undefined);
    active = undefined;
  }
  function start(db:DatabaseSync,s:Schedule) {
    if (active || Date.now()<retryAt || process.env.RESEARCH_DISABLED==='1') return;
    try {
      const ms = idleBudget(db,s);
      if (!ms) return;
      retryAt = Date.now()+60000;
      if (completed(s.id)) { retryAt = Infinity; return; }
      const workerData = {started:performance.now(),id:s.id,lab:assessLab(db,installed()),ms,offline:process.env.RESEARCH_OFFLINE==='1'};
      const file = import.meta.url.endsWith('.ts') ? './worker.ts' : './worker.js';
      const worker = new Worker(new URL(file,import.meta.url),{workerData});
      active = worker;
      worker.on('error',()=>console.warn('SCOUT research unavailable; monitoring continues.'));
      worker.once('exit',()=>{ if (active===worker) { clearTimeout(timer); active=undefined; } });
      timer = setTimeout(cancel,ms);
    } catch { console.warn('SCOUT research deferred; monitoring continues.'); }
  }
  return {start,cancel};
}
