import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { catalog, source } from '../research/catalog.ts';
import { completed } from '../research/report.ts';
import { engineering } from '../repair/store.ts';
import { activity, list, metric, row, timestamp, uuid, type Row } from './activity.ts';

function safe<T>(read:()=>T,fallback:T) { try {return read();} catch {return fallback;} }
function file(path:string) {
  return safe(()=>statSync(path).size<=16*1024*1024 ? readFileSync(path,'utf8') : '','');
}
function json(path:string) { return safe(()=>row(JSON.parse(file(path))),{} as Row); }
function folders(path:string) { return safe(()=>readdirSync(path),[] as string[]); }
function events(folder:string,id:string) {
  return file(join(folder,id,'events.jsonl')).split('\n').map(line=>safe(()=>row(JSON.parse(line)),{} as Row)).filter(e=>e.shift===id);
}
const sixHours=21600000;
export function shift(s:Row,now:number) {
  if (!uuid(s.id)) return null;
  const updated=metric(s.updated), started=metric(s.started), ended=metric(s.ended);
  const age=updated===null?null:Math.max(0,now-updated);
  const credited=metric(s.creditedMs), target=metric(s.targetMs);
  const demo=typeof s.demo==='boolean'?s.demo:null;
  let status = ['running','paused','finished'].find(key=>key===s.status) ?? 'unknown';
  if (status==='running' && (age===null || age>15000 || Number(updated)>now+5000)) status='stale';
  const end=status==='running'?now:ended??updated;
  return {id:s.id,status,demo,started,ended,age,credited,target,elapsed:started!==null && end!==null?metric(end-started):null,
    remaining:demo===false && target!==null && credited!==null ? Math.max(0,target-credited):null,
    rounds:metric(s.rounds),gaps:metric(s.excludedGapsMs),progress:credited===null?null:Math.min(100,credited*100/sixHours),
    qualified:demo===false && status==='finished' && credited!==null && credited>=sixHours};
}
function historic(folder:string,id:string,now:number) {
  const report=json(join(folder,id,'morning.json'));
  const s=shift(row(report.shift),now);
  if (!s || s.id!==id || s.status!=='finished') return [];
  const availability=row(report.availability);
  const totals=['nginx','app','dns'].map(key=>{
    const value=row(availability[key]);
    return {key,available:metric(value.available),samples:metric(value.samples)};
  });
  return [{shift:s,totals,verified:metric(row(report.backup).verified),tasks:metric(row(report.activity).completed),
    incidents:Array.isArray(report.incidents)?report.incidents.length:null,open:Array.isArray(report.unresolved)?report.unresolved.length:null}];
}
function repairs(root:string) {
  return ['tickets','simulated'].flatMap(kind=>safe(()=>engineering(join(root,'repairs',`${kind}.sqlite`)).repairs.map(t=>{
    const checks=t.tests.at(-1) ?? {};
    const live=kind==='tickets' && t.mode==='live';
    const state=['DETECTED','TRIAGED','REPRODUCED','ASSIGNED','REPAIRING','TESTING','QUALITY_CHECK','READY_FOR_REVIEW','BLOCKED','FAILED'].find(key=>key===t.state);
    const simulated=kind==='simulated' || t.mode==='simulated';
    return {live,simulated,state,attempts:t.attempts,integration:simulated?'simulated':t.integration,
      defect:t.component==='src/lab/collect.ts'?'Telemetry parser':'Unknown component',ticket:uuid(t.id)?t.id.slice(0,8):null,
      revision:t.revision && /^[a-f0-9]{40}$/.test(t.revision)?t.revision.slice(0,10):null,
      gate:['OK','BLOCKED','ERROR','NOT_RUN'].find(key=>key===t.gate) ?? 'unknown',
      regression:['passed','failed'].find(key=>key===checks['replay + regression + v1 + malformed']) ?? null};
  }),[]));
}
export function projects(data:Row) {
  return list(data.projects).map(row).flatMap(item=>{
    const p=catalog.find(p=>p.name===item.name);
    if (!p) return [];
    return [{name:p.name,url:source(p),score:metric(item.score),benefit:p.benefit,capability:p.capability,
      episodes:list(item.evidence).filter(v=>typeof v==='string' && /^[a-z]{2,12}: \d{1,6}$/.test(v)),
      ram:metric(item.ramMiB),disk:metric(item.diskMiB),cpu:metric(item.cores)}];
  }).slice(0,3);
}
function research(root:string,id:string|undefined,report:Row) {
  const path=join(root,'research');
  const current=row(report.nextHomelabProjects ?? (id?safe(()=>completed(id,join(path,'scout.sqlite')),undefined):undefined));
  if (Array.isArray(current.projects)) return {origin:'Shift',at:timestamp(current.at),items:projects(current)};
  const demo=folders(path).filter(name=>name.startsWith('demo-') && uuid(name.slice(5)))
    .map(name=>row(json(join(path,name,'research.json')).nextHomelabProjects))
    .sort((a,b)=>Number(timestamp(b.at))-Number(timestamp(a.at)))[0] ?? {};
  return {origin:'Research demo',at:timestamp(demo.at),items:projects(demo)};
}
export function snapshot(root='runs',selected='',now=Date.now()) {
  const folder=join(root,'lab','shifts');
  const current=shift(json(join(folder,'progress.json')),now);
  const history=folders(folder).filter(uuid).flatMap(id=>historic(folder,id,now)).sort((a,b)=>Number(b.shift.started)-Number(a.shift.started));
  const view=selected?history.find(h=>h.shift.id===selected)?.shift:current;
  const id=view?.id;
  const report=id && view.status==='finished'?json(join(folder,id,'morning.json')):{};
  const log=id && existsSync(folder)?events(folder,id):[];
  return {now,shift:view??null,history,activity:activity(log,report),repairs:repairs(root),research:research(root,id,report)};
}
