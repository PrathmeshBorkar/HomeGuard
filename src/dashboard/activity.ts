import { guidance } from '../lab/collect.ts';

export type Row = Record<string,unknown>;
export const row = (value:unknown):Row => value && typeof value==='object' && !Array.isArray(value) ? value as Row : {};
export const list = (value:unknown):unknown[] => Array.isArray(value) ? value : [];
export const metric = (value:unknown) => typeof value==='number' && Number.isFinite(value) && value>=0 ? value : null;
export const uuid = (value:unknown):value is string => typeof value==='string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value);
export const timestamp = (value:unknown) => typeof value==='string' ? metric(Date.parse(value)) : null;
const roles = ['SENTINEL','KEEPER','SCOUT'];
const codes = Object.keys(guidance);
function findings(text:unknown) {
  if (typeof text!=='string') return null;
  const matched = codes.filter(code=>text.includes(` ${code}: ${guidance[code]}`));
  if (matched.length || text.includes('No threshold crossed.')) return matched;
  return null;
}
export function incident(code:unknown,first:unknown,sample:unknown,recovered:unknown) {
  if (typeof code!=='string' || !codes.includes(code)) return;
  const severity = ['app','dns','corrupt','missing','firewall','nginx'].includes(code)?'P1':'P2';
  return {code,severity,description:guidance[code],first:metric(first),sample:uuid(sample)?sample:null,recovered:metric(recovered)};
}
export function benchmark(value:unknown) {
  const b = row(value);
  return {shutdown:metric(b.shutdownMs),startup:metric(b.startupMs),ready:metric(b.httpReadinessMs),downtime:metric(b.observedDowntimeMs)};
}
function agentActivity(events:Row[],role:string,summary:Row) {
  const seen = new Set<string>();
  let latest:Row = {};
  let failures = 0;
  for (const e of events) {
    if (e.event==='model_error' && e.role===role.toLowerCase()) failures++;
    if (e.event!=='completed' || e.agent!==role || !uuid(e.sample)) continue;
    latest=e;
    seen.add(e.sample);
  }
  const saved = list(summary.tasks).map(row).find(t=>t.role===role);
  const found = findings(latest.content);
  return {role,completed:metric(saved?.completed) ?? (events.length?seen.size:null),
    at:timestamp(latest.timestamp),sample:uuid(latest.sample)?latest.sample:null,failures:events.length?failures:null,
    findings:found?.map(code=>guidance[code]) ?? null};
}
function canObserve(code:string,keys:string[]) {
  if (['auth','web','devices','firewall','services','format'].includes(code)) return !keys.includes('vps') && !keys.includes('format');
  if (['missing','stale','invalid','corrupt'].includes(code)) return !keys.some(k=>['missing','backup','invalid'].includes(k));
  if (code==='pressure') return !keys.includes('app');
  return code!=='immich';
}
function liveTimeline(events:Row[]) {
  const open = new Map<string,NonNullable<ReturnType<typeof incident>>>();
  const timeline = [];
  for (const e of events) {
    const security = findings(e.security);
    const health = findings(e.health);
    if (!security || !health) continue;
    const keys = [...security,...health];
    for (const code of keys) {
      const item = incident(code,timestamp(e.timestamp),e.sample,null);
      if (!item || open.has(code)) continue;
      open.set(code,item);
      timeline.push(item);
    }
    for (const [code,item] of open) {
      if (keys.includes(code) || !canObserve(code,keys)) continue;
      item.recovered=timestamp(e.timestamp);
      open.delete(code);
    }
  }
  return timeline;
}
function services(events:Row[],photos:Row|undefined) {
  const last = events.at(-1);
  const health = findings(last?.health);
  const security = findings(last?.security);
  const status = (key:string)=>health ? (health.includes(key)?'Alert':'Available') : null;
  const backup = ['missing','stale','corrupt','invalid','backup'].find(key=>health?.includes(key));
  let photo = null;
  if (photos?.verified===true) photo='Offline';
  else if (typeof photos?.ready==='boolean') photo=photos.ready?'Ready':'Not ready';
  return {nginx:status('nginx'),app:status('app'),dns:status('dns'),simulator:null,
    backup:health ? backup ?? 'Verified':null,vps:security ? (security.includes('vps')?'Unavailable':'Reporting'):null,photo};
}
export function activity(events:Row[],report:Row) {
  const summary = row(report.activity);
  const observations = events.filter(e=>e.event==='observations' && uuid(e.sample));
  const photos = events.findLast(e=>['photos-offline','photos-stopped','photos-probe'].includes(String(e.event)));
  const recorded = Array.isArray(report.incidents);
  const timeline = recorded ? list(report.incidents).map(row).flatMap(i=>{
    const entry = incident(i.code,i.first,list(i.evidence)[0],i.recovered);
    return entry?[entry]:[];
  }) : liveTimeline(observations);
  const agents = roles.map(role=>agentActivity(events,role,summary));
  return {agents,services:services(observations,photos),lastObservation:timestamp(observations.at(-1)?.timestamp),
    failures:metric(summary.modelFailures) ?? (events.length?events.filter(e=>e.event==='model_error').length:null),
    timeline:timeline.reverse(),recorded,hasEvidence:recorded || observations.length>0,
    recovery:benchmark(row(report.containerRecovery).benchmark ?? events.findLast(e=>e.event==='container-recovery')),
    pulses:observations.slice(-40).map(e=>({at:timestamp(e.timestamp),alerts:(findings(e.health)?.length??0)+(findings(e.security)?.length??0)}))};
}
