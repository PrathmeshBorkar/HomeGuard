import type { DatabaseSync } from 'node:sqlite';
import { setTimeout as wait } from 'node:timers/promises';
import { background } from '../research/background.ts';
import { pending } from '../runtime.ts';
import { collect } from './collect.ts';
import { benchmark, inWindow, reconcile, restore, type Controls, type RecordEvent } from './keeper.ts';
import { complete, tick, type Schedule } from './schedule.ts';
import { execute } from './session.ts';

export function recoverRounds(db:DatabaseSync,s:Schedule) {
  // The Omega receipt can commit before the outer scheduler's heartbeat.
  const row = db.prepare("SELECT count(*) AS n FROM shifts WHERE json_extract(state,'$.done')=1").get();
  const done = Number(row?.n);
  if (done > s.rounds) s.nextMs = s.creditedMs + s.intervalMs;
  s.rounds = done;
}
function heartbeats(s:Schedule,save:()=>void,record:RecordEvent) {
  let wall = Date.now();
  let mono = performance.now();
  function beat() {
    const now = Date.now();
    const next = performance.now();
    const valid = tick(s,now-wall,next-mono);
    const gap = now-wall;
    wall = now;
    mono = next;
    if (!valid) record('excluded-gap',{gap});
    else save();
  }
  return beat;
}
async function photos(s:Schedule,io:Controls,record:RecordEvent,signal:AbortSignal) {
  let last = 0;
  let previous = false;
  while (!signal.aborted) {
    const now = Date.now();
    const desired = inWindow(s,now);
    if (desired !== previous || now-last >= 10000) {
      await reconcile(s,io,record);
      previous = desired;
      last = now;
    }
    await wait(500);
  }
}
export async function monitor(db:DatabaseSync,s:Schedule,io:Controls,stop:AbortController,save:()=>void,record:RecordEvent) {
  const scout = background();
  recoverRounds(db,s);
  await restore(s,io,record);
  const beat = heartbeats(s,save,record);
  let failure:unknown;
  function fail(error:unknown) { failure = error; stop.abort(); }
  const heartbeat = setInterval(() => {
    try { beat(); } catch (error) { fail(error); }
  },1000);
  const lifecycle = s.photos ? photos(s,io,record,stop.signal).catch(fail) : Promise.resolve();
  try {
    while (!stop.signal.aborted && (!complete(s) || pending(db))) {
      const unfinished = pending(db);
      if (!unfinished && s.creditedMs < s.nextMs) {
        await wait(250);
        continue;
      }
      scout.cancel();
      if (!unfinished) s.nextMs = s.creditedMs + s.intervalMs;
      save();
      const id = await execute(db,record,()=>collect(inWindow(s,Date.now()),s.port));
      s.rounds++;
      record('round-completed',{id});
      if (!stop.signal.aborted && s.benchmark && s.phase === 'pending') await benchmark(s,io,record);
      if (!stop.signal.aborted) scout.start(db,s);
    }
  } finally {
    scout.cancel();
    clearInterval(heartbeat);
    stop.abort();
    await lifecycle;
    await reconcile(s,io,record,true);
    beat();
  }
  if (failure) throw failure;
}
