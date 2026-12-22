import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { guidance, type Findings, type Evidence } from './collect.ts';
import { finalProjects, markdown } from '../research/report.ts';
import { engineering } from '../repair/store.ts';
import { priority } from './session.ts';
import { atomic, root, type Schedule } from './schedule.ts';

export function samples(db:DatabaseSync) {
  return db.prepare('SELECT * FROM samples ORDER BY rowid').all().map(row => ({
    id:String(row.id), measured:Number(row.measured), findings:JSON.parse(String(row.findings)) as Findings,
    evidence:JSON.parse(String(row.evidence)) as Evidence
  }));
}
type Sample = ReturnType<typeof samples>[number];
function timeline(db:DatabaseSync, data:Sample[]) {
  const episodes = db.prepare('SELECT * FROM incidents ORDER BY opened').all();
  const counts:Record<string,number> = {};
  return episodes.map(row => {
    const code = String(row.code);
    const first = Number(row.opened);
    const closed = row.closed === null ? null : Number(row.closed);
    const observations = data.filter(({measured,findings:f}) => measured >= first && (closed === null || measured < closed)
      && [...f.sentinel,...f.keeper].includes(code));
    counts[code] = (counts[code] ?? 0)+1;
    return {code, severity:priority(code), occurrence:counts[code], first, last:observations.at(-1)?.measured,
      observations:observations.length, recovered:closed, evidence:observations.map(o=>o.id), action:guidance[code]};
  });
}
interface History {
  id:string;
  started:number;
  demo:boolean;
  rounds:number;
  frequency:Record<string,number>;
  benchmarkMs:number|null;
  baseline:unknown;
}
function history(s:Schedule) {
  const previous:History[] = [];
  for (const dir of readdirSync(root)) {
    const path = `${root}/${dir}/history.json`;
    if (dir !== s.id && existsSync(path)) {
      const entry:History = JSON.parse(readFileSync(path,'utf8'));
      if (entry.demo === s.demo && entry.started < s.started) previous.push(entry);
    }
  }
  return previous.sort((a,b)=>b.started-a.started);
}
export function activity(db:DatabaseSync) {
  const tasks = db.prepare('SELECT role,count(*) AS completed FROM tasks GROUP BY role').all();
  const expected = 3 * Number(db.prepare('SELECT count(*) AS n FROM samples').get()?.n);
  const completed = tasks.reduce((sum,t)=>sum+Number(t.completed),0);
  const failures = db.prepare("SELECT count(*) AS n FROM journal WHERE event='model_error'").get();
  return {tasks, expected, completed, completionRate:expected ? completed/expected : null, modelFailures:Number(failures?.n)};
}
function measurements(data:Sample[]) {
  const count = (code:string) => data.filter(d=>d.findings.keeper.includes(code)).length;
  const failed = ['corrupt','invalid','missing','stale','backup'].map(code=>[code,count(code)] as const);
  return {
    availability: Object.fromEntries(['nginx','app','dns'].map(code=>[code,{available:data.length-count(code),samples:data.length}])),
    backup:{verified:data.length-failed.reduce((n,pair)=>n+pair[1],0), ...Object.fromEntries(failed)},
    correlatedSamples:data.filter(d=>d.findings.keeper.length && d.findings.sentinel.length).map(d=>d.id)
  };
}
export function morning(db:DatabaseSync,s:Schedule) {
  const folder = `${root}/${s.id}`;
  const data = samples(db);
  const incidents = timeline(db,data);
  const events = db.prepare("SELECT * FROM journal WHERE event NOT IN ('checkpoint','completed','observations','round-completed') ORDER BY rowid").all()
    .map(r=>({at:Number(r.at),event:String(r.event),details:JSON.parse(String(r.details))}));
  const benchmark = events.find(r=>r.event==='container-recovery')?.details;
  const previous = history(s);
  const prior = previous.find(h=>h.benchmarkMs !== null);
  const benchmarkMs = benchmark?.observedDowntimeMs ?? null;
  const deltaMs = benchmarkMs !== null && prior ? benchmarkMs-Number(prior.benchmarkMs) : null;
  const frequency:Record<string,number> = {};
  for (const row of incidents) frequency[row.code] = row.occurrence;
  const baseline = JSON.parse(readFileSync(`${folder}/baseline.json`,'utf8'));
  const entry:History = {id:s.id,started:s.started,demo:s.demo,rounds:s.rounds,frequency,benchmarkMs,baseline};
  const actions = new Set(incidents.filter(i=>!i.recovered).map(i=>i.action));
  if (benchmark?.ready) {
    const longest = Math.max(benchmark.shutdownMs,benchmark.startupMs,benchmark.httpReadinessMs);
    if (longest === benchmark.shutdownMs) actions.add('Review shutdown handlers and grace periods before reducing stop timeouts.');
    else if (longest === benchmark.startupMs) actions.add('Compare Docker startup and storage initialization logs.');
    else actions.add('Compare readiness probe timing with application initialization and gateway DNS refresh.');
  } else if (benchmark) actions.add('Investigate readiness timeout.');
  if (deltaMs !== null && deltaMs > 0) actions.add('Container recovery was slower than the previous measured cycle; compare startup logs.');
  if (s.benchmark && s.phase !== 'measured') actions.add('Review app readiness and benchmark history; no complete measurement.');
  if (events.some(e=>e.event==='model_error')) actions.add('Verify Ollama availability and structured responses.');
  if (events.some(e=>e.event==='photos-probe' && !e.details.ready)) actions.add('Review photo substitute readiness probes.');
  const approvals = [!s.photos && 'Immich test window',!s.benchmark && 'hg-app recovery benchmark'].filter(Boolean);
  const report = {
    nextHomelabProjects:finalProjects(db,s.id),
    engineering:engineering(), simulatedRepairs:engineering('runs/repairs/simulated.sqlite'),
    shift:s, qualified:!s.demo && s.creditedMs>=21600000, activity:activity(db), ...measurements(data),
    baseline, frequency, previous:previous[0] ?? null,
    incidentCountDelta:previous[0] ? incidents.length-Object.values(previous[0].frequency).reduce((n,x)=>n+x,0) : null,
    incidents, unresolved:incidents.filter(i=>!i.recovered).map(i=>i.code),
    pendingApprovals:approvals, containerRecovery:{benchmark:benchmark ?? null,previousId:prior?.id ?? null,deltaMs},
    recommendations:[...actions], events, evidence:data.map(d=>d.id),
    scoutBrief:db.prepare("SELECT result FROM tasks WHERE role='SCOUT' ORDER BY rowid DESC LIMIT 1").get()?.result
  };
  atomic(`${folder}/morning.json`,report);
  const lines = [`# HomeGuard ${s.demo ? 'demo' : 'lab shift'} — ${s.id}`,
    `${s.creditedMs} ms monitored | ${s.rounds} completed rounds | qualifying: ${report.qualified}`,
    '## SCOUT',String(report.scoutBrief),'Co-occurrence is not proof of a shared cause.',
    `Unresolved: ${report.unresolved.join(', ') || 'none'}`, ...report.recommendations.map(a=>`- ${a}`),
    '## Investigation timeline (UTC)', ...incidents.map(i=>`- ${i.severity} ${i.code} #${i.occurrence}: ${new Date(i.first).toISOString()} – ${new Date(i.last ?? i.first).toISOString()}, ${i.observations} observations; ${i.recovered ? 'recovered '+new Date(i.recovered).toISOString() : 'open'}; evidence ${i.evidence[0]}`),
    markdown(report.nextHomelabProjects),
    '## Measurements and history', 'Container recovery is not a VM or physical boot measurement. Times in milliseconds. See shift.sqlite for raw evidence and agent receipts.'
  ];
  for (const key of ['engineering','simulatedRepairs','activity','availability','backup','frequency','previous','incidentCountDelta','pendingApprovals','containerRecovery','correlatedSamples','events','evidence'] as const) {
    lines.push(`### ${key}`, '```json', JSON.stringify(report[key]), '```');
  }
  writeFileSync(`${folder}/morning.md`,lines.join('\n\n'));
  atomic(`${folder}/history.json`,entry);
}
