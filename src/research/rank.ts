import { availableParallelism, cpus, freemem, totalmem } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { statfsSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { catalog, type Project } from './catalog.ts';
import type { Metadata } from './github.ts';

const mib = 1024*1024;
function cpuSample() {
  const processors = cpus();
  const idle = processors.reduce((total,cpu)=>total+cpu.times.idle,0);
  const ticks = processors.reduce((total,cpu)=>total+Object.values(cpu.times).reduce((a,b)=>a+b,0),0);
  return {idle,ticks};
}
export async function host(signal:AbortSignal) {
  const start = cpuSample();
  await delay(500,undefined,{signal});
  const end = cpuSample();
  const ticks = end.ticks-start.ticks;
  const idle = end.idle-start.idle;
  let diskMiB:number|null = null;
  try {
    const volume = statfsSync('.');
    diskMiB = Math.floor(volume.bavail*volume.bsize/mib);
  } catch { /* Storage may not be visible on this volume. */ }
  return {observedAt:new Date().toISOString(),platform:process.platform,logicalCpus:availableParallelism(),
    idlePercent:ticks>0 && idle>=0 && idle<=ticks ? Math.round(100*idle/ticks) : null, freeMiB:Math.floor(freemem()/mib),totalMiB:Math.floor(totalmem()/mib),diskMiB};
}
export function assessLab(db:DatabaseSync,installed:string[] = []) {
  const episodes = db.prepare('SELECT code,count(*) AS n FROM incidents GROUP BY code').all();
  const frequency:Record<string,number> = Object.fromEntries(episodes.map(r=>[String(r.code),Number(r.n)]));
  const row = db.prepare('SELECT id,measured,evidence,findings FROM samples ORDER BY rowid DESC LIMIT 1').get();
  if (!row) throw Error('No completed lab sample');
  const snapshot = JSON.parse(String(row.evidence));
  const inventory = snapshot['vps/snapshot'];
  const services:string[] = inventory?.status===200 && Array.isArray(inventory.body?.services)
    ? inventory.body.services.filter((v:unknown)=>typeof v==='string').slice(0,64) : [];
  const findings = JSON.parse(String(row.findings));
  const backup = ['stale','missing','corrupt','invalid','backup'].find(key=>findings.keeper.includes(key));
  return {sample:String(row.id),measured:Number(row.measured),frequency,services,
    endpoints:Object.keys(snapshot).filter(key=>snapshot[key]?.status===200),
    backup:backup ?? (snapshot['backup/snapshot']?.status===200?'verified':'unknown'),installed};
}
export type Lab = ReturnType<typeof assessLab>;
export type Host = Awaited<ReturnType<typeof host>>;
function normalize(name:string) { return name.toLowerCase().replaceAll(/[^a-z0-9]/g,''); }
function resourceFit(p:Project,h:Host) {
  if (h.idlePercent!==null && h.logicalCpus*h.idlePercent/100 < p.cores) return false;
  return h.freeMiB >= p.ramMiB+512 && (h.diskMiB===null || h.diskMiB>=p.diskMiB+512) && h.logicalCpus>=p.cores;
}
function points(p:Project,lab:Lab,h:Host,meta:Metadata,choice?:string) {
  const count = p.signals.reduce((n,key)=>n+(lab.frequency[key]??0),0);
  const age = Date.now()-Date.parse(meta.lastPush);
  const parts = {capabilityGap:20,incidents:Math.min(36,count*12),
    backup:p.name==='Restic' && !['verified','unknown'].includes(lab.backup)?15:0,
    headroom:h.diskMiB===null?0:p.ramMiB<=256?10:5,
    recentPush:age>=0 && age<180*86400000?5:0,scout:choice===p.name?4:0};
  return {score:Object.values(parts).reduce((a,b)=>a+b,0),parts,count};
}
export function rank(lab:Lab,h:Host,metadata:Metadata[],choice?:string) {
  const inventory = new Set([...lab.installed,...lab.services].map(normalize));
  const covered = new Set(catalog.filter(p=>inventory.has(normalize(p.name)) || inventory.has(normalize(p.repo))).map(p=>p.capability));
  const options = catalog.flatMap(p=>{
    const meta = metadata.find(m=>m.name===p.name);
    if (!meta || meta.archived===true || covered.has(p.capability) || inventory.has(normalize(p.capability)) || !resourceFit(p,h)) return [];
    if (p.name==='Grafana' && !['prometheus','influxdb','loki'].some(k=>inventory.has(k))) return [];
    const {score,parts,count} = points(p,lab,h,meta,choice);
    const evidence = p.signals.filter(key=>lab.frequency[key]).map(key=>`${key}: ${lab.frequency[key]}`);
    return [{...p,meta,score,parts,evidence,reason:`${p.capability} not identified in the supplied inventory. ${count} related simulated incident episodes.`,
      compatibility:`${h.platform}: pilot RAM within budget; CPU ${h.idlePercent===null?'unknown':'within sampled budget'}; disk ${h.diskMiB===null?'unknown':'within budget'}. Runtime support and actual requirements unknown.`,
      approval:'Human approval required before installation'}];
  }).sort((a,b)=>b.score-a.score || a.name.localeCompare(b.name));
  const selected = new Set<string>();
  return options.filter(p=>{
    if (selected.has(p.capability)) return false;
    selected.add(p.capability);
    return true;
  });
}
