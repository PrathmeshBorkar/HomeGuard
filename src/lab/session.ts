import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { detect } from '../repair/defect.ts';
import { database, register } from '../repair/store.ts';
import { ollama } from '../agents.ts';
import { open, pending, round, save, type Shift } from '../runtime.ts';
import { assess, collect, guidance, type Evidence, type Findings } from './collect.ts';

export function labDb(path:string) {
  const db = open(path);
  db.exec(`CREATE TABLE IF NOT EXISTS samples(id TEXT PRIMARY KEY, measured INTEGER, evidence TEXT, findings TEXT);
    CREATE TABLE IF NOT EXISTS incidents(code TEXT, firstSample TEXT, opened INTEGER, closed INTEGER, lastSample TEXT);
    CREATE UNIQUE INDEX IF NOT EXISTS one_active ON incidents(code) WHERE closed IS NULL;`);
  return db;
}
export function priority(code:string) {
  return ['app','dns','corrupt','missing','firewall','nginx'].includes(code) ? 'P1' : 'P2';
}
function describe(codes:string[]) {
  return codes.map(code => `${priority(code)} ${code}: ${guidance[code]}`).sort((a,b) => a.localeCompare(b)).join(' ') || 'No threshold crossed.';
}
function track(db:DatabaseSync,id:string,now:number,f:Findings,e:Evidence) {
  const active = [...f.sentinel,...f.keeper];
  const unseen = new Set<string>();
  if (f.sentinel.includes('vps') || f.sentinel.includes('format')) {
    for (const key of ['auth','web','devices','firewall','services','format']) unseen.add(key);
  }
  if (f.keeper.includes('backup')) unseen.add('missing');
  if (f.keeper.some(c => ['invalid','backup','missing'].includes(c))) {
    for (const key of ['corrupt','stale','invalid']) unseen.add(key);
  }
  if (!e['immich/health']) unseen.add('immich');
  if (typeof e['app/ready']?.body.memoryPercent !== 'number') unseen.add('pressure');
  for (const row of db.prepare('SELECT code FROM incidents WHERE closed IS NULL').all()) {
    const code = String(row.code);
    if (!active.includes(code) && !unseen.has(code)) db.prepare('UPDATE incidents SET closed=? WHERE code=? AND closed IS NULL').run(now,code);
  }
  for (const code of active) {
    db.prepare('INSERT OR IGNORE INTO incidents VALUES (?,?,?,NULL,?)').run(code,id,now,id);
    db.prepare('UPDATE incidents SET lastSample=? WHERE code=? AND closed IS NULL').run(id,code);
  }
}
export function capture(db:DatabaseSync,e:Evidence,now=Date.now()) {
  const f = assess(e,now);
  const s:Shift = { id:randomUUID(), remaining:1, interval:1, round:1, offline:false,
    sample:{ security:describe(f.sentinel), health:`App uptime seconds: ${f.uptime ?? 'unknown'}. ${describe(f.keeper)}` } };
  db.exec('BEGIN');
  try {
    db.prepare('INSERT INTO samples VALUES (?,?,?,?)').run(s.id,now,JSON.stringify(e),JSON.stringify(f));
    track(db,s.id,now,f,e);
    save(db,s);
    db.exec('COMMIT');
    return s;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
function summary(f:Findings) {
  const codes = [...f.sentinel,...f.keeper];
  const correlation = f.sentinel.length && f.keeper.length ? 'Co-occurring security and health observations; causal link unverified. ' : '';
  return `${correlation}${describe(codes)}`;
}
export async function execute(db:DatabaseSync,log:Parameters<typeof round>[2],measure:()=>Promise<Evidence>=collect) {
  const s = pending(db) ?? capture(db,await measure());
  const data = db.prepare('SELECT findings,measured,evidence FROM samples WHERE id=?').get(s.id);
  const f:Findings = JSON.parse(String(data?.findings));
  const facts:Record<string,string> = { sentinel:describe(f.sentinel), keeper:s.sample?.health ?? '', scout:summary(f) };
  const defect = f.sentinel.includes('format') ? detect(JSON.parse(String(data?.evidence)),s.id,Number(data?.measured)) : undefined;
  if (defect) facts.sentinel += ' Valid v2 authentication record rejected by parser.';
  const scoped:typeof log = (event,details) => log(event,{ sample:s.id,...details });
  if (s.waiting === undefined) await round(db,s,scoped,async (role,prompt) => {
    if (role === 'scout' && defect) {
      const store = database();
      try { facts.scout += ` Repair ticket: ${register(store,defect).defect.id}.`; }
      finally { store.close(); }
    }
    const codes = role === 'scout' ? [...f.sentinel,...f.keeper] : role === 'keeper' ? f.keeper : f.sentinel;
    const choices = codes.map(code => guidance[code].split('. ').at(-1)!);
    choices.push('Compare with the next sample.', 'Review the recorded evidence.');
    let advice = 'Model unavailable; review evidence manually.';
    try { advice = await ollama(role,prompt,choices); }
    catch { scoped('model_error',{role}); }
    return `${facts[role]} Follow-up: ${advice}`;
  });
  s.done = true;
  save(db,s);
  return s.id;
}
export function report(db:DatabaseSync) {
  if (pending(db)) throw Error('Incomplete sample. Run lab:round to resume before reporting.');
  const latest = db.prepare("SELECT shift,result,created FROM tasks WHERE role='SCOUT' ORDER BY rowid DESC LIMIT 1").get();
  if (!latest) throw Error('No completed SCOUT brief. Run lab:round.');
  const open = db.prepare('SELECT code,firstSample FROM incidents WHERE closed IS NULL').all();
  const recovered = db.prepare('SELECT code,closed-opened AS ms FROM incidents WHERE closed IS NOT NULL ORDER BY closed DESC LIMIT 10').all();
  return [`HomeGuard lab ${latest.created} | evidence ${latest.shift}`, latest.result,
    'Unresolved: '+(open.map(r => `${r.code} (${r.firstSample})`).join(', ') || 'none'),
    'Recent observed recoveries: '+(recovered.map(r => `${r.code}: ${r.ms} ms`).join(', ') || 'none')].join('\n');
}
