import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { create, open, pending, round, save, type Shift } from './runtime.ts';

const mode = process.argv[2];
const demo = mode === 'smoke' || mode === 'dev';
const dir = `runs/${demo ? mode : 'overnight'}`;
const stop = new AbortController();
process.once('SIGINT', () => stop.abort());
process.once('SIGTERM', () => stop.abort());
mkdirSync(dir, { recursive: true });
const db = open(`${dir}/homeguard.sqlite`);

function selectShift() {
  if (mode === 'resume') {
    const s = pending(db);
    if (!s) throw new Error('No unfinished overnight shift');
    return s;
  }
  const unfinished = pending(db);
  if (demo && unfinished) return unfinished;
  if (!demo && mode !== 'shift') throw new Error('Unknown mode');
  const { OFFLINE = 'false', SHIFT_HOURS = '8', INTERVAL_SECONDS = '300' } = mode === 'smoke' ? {} : process.env;
  if (!['true', 'false'].includes(OFFLINE)) throw new Error('OFFLINE must be true or false');
  return create(db, mode === 'smoke' || OFFLINE === 'true', Number(SHIFT_HOURS), Number(INTERVAL_SECONDS));
}

async function wait(s: Shift) {
  const duration = s.waiting ?? 0;
  const start = performance.now();
  try {
    await delay(duration, undefined, { signal: stop.signal });
  } catch (error) {
    if (!stop.signal.aborted) throw error;
  }
  const elapsed = Math.min(duration, Math.floor(performance.now() - start));
  s.remaining -= elapsed;
  s.waiting = duration - elapsed;
  if (!s.waiting) {
    delete s.waiting;
    s.round++;
  }
  save(db, s);
}

function report(s: Shift, monitoredMs: number | undefined) {
  const rows = db.prepare('SELECT * FROM tasks WHERE shift=? ORDER BY rowid').all(s.id);
  const path = `${dir}/${s.id}.txt`;
  const lines = rows.map(r => `${r.created} ${r.role}: ${r.result}`);
  const runtime = monitoredMs === undefined ? 'unavailable' : `${monitoredMs / 1000} seconds`;
  writeFileSync(path, [
    `HomeGuard morning report ${s.id}`,
    s.offline ? 'Synthetic' : 'Local read-only',
    `Monitored time including scheduled waits: ${runtime}`,
    `${rows.length} tasks`, ...lines
  ].join('\n'));
  s.done = true;
  save(db, s);
  console.log(`Morning report: ${path}`);
}

async function run(s: Shift) {
  function log(event: string, details: Record<string, unknown>) {
    const line = JSON.stringify({ timestamp: new Date().toISOString(), shift: s.id, round: s.round, event, ...details });
    appendFileSync(`${dir}/${s.id}.jsonl`, line + '\n');
    if (event !== 'checkpoint') console.log(line);
  }
  log(mode, { offline: s.offline, remainingMs: s.remaining, intervalMs: s.interval });
  while (s.remaining > 0 && !stop.signal.aborted) {
    if (!s.waiting) await round(db, s, log);
    if (demo || !s.remaining) break;
    await wait(s);
  }
  if (stop.signal.aborted) {
    log('paused', { remainingMs: s.remaining });
    return;
  }
  const monitoredMs = s.durationMs === undefined ? undefined : s.durationMs - s.remaining;
  report(s, monitoredMs);
  log('report_ready', { offline: s.offline, monitoredMs });
}

try {
  await run(selectShift());
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  db.close();
}
