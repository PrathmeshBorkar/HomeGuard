import { afterAll, afterEach, expect, test, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { catalog } from '../src/research/catalog.ts';
import { lookup, storage, type Metadata } from '../src/research/github.ts';
import { rank, type Lab, type Host } from '../src/research/rank.ts';
import { markdown } from '../src/research/report.ts';
import { research, assemble } from '../src/research/scout.ts';
import { idleBudget } from '../src/research/background.ts';
import { config } from '../src/lab/schedule.ts';
import { labDb } from '../src/lab/session.ts';
import { repairSummary, type Ticket } from '../src/repair/store.ts';

const physical:Host = {freeMiB:4096,totalMiB:8192,diskMiB:8192,logicalCpus:4,platform:'win32',idlePercent:30,observedAt:'test'};
const lab:Lab = {sample:'sample-one',measured:100,frequency:{corrupt:2,app:1},services:['web'],endpoints:[],backup:'corrupt',installed:[]};
const signal = new AbortController().signal;
const db = storage(':memory:');
const metadata:Metadata[] = await Promise.all(catalog.map(p=>lookup(db,p,{offline:true,signal})));
afterAll(()=>db.close());
afterEach(()=>{
  db.exec('DELETE FROM cache;DELETE FROM research;DELETE FROM activity');
  vi.unstubAllGlobals();
});

test('recurrent backup damage outranks a model preference; excludes overlapping tools',()=>{
  const ranked = rank(lab,physical,metadata,'Beszel');
  expect(ranked[0].name).toBe('Restic');
  expect(ranked.filter(p=>p.capability==='host metrics')).toHaveLength(1);
  const installed = rank({...lab,services:['uptime-kuma'],installed:['Netdata','restic']},physical,metadata);
  expect(installed.map(p=>p.name)).not.toContain('Uptime Kuma');
  expect(installed.some(p=>p.capability==='host metrics' || p.name==='Restic')).toBe(false);
});
test('reserves host capacity and never pads the list with unsuitable projects',()=>{
  for (const limit of [{diskMiB:100},{freeMiB:350},{logicalCpus:0},{idlePercent:0}]) {
    expect(rank(lab,{...physical,...limit},metadata)).toEqual([]);
  }
  expect(rank(lab,{...physical,diskMiB:null},metadata)[0].compatibility).toContain('unknown');
});
test('offline public API fallback is explicit and sends no requests',async()=>{
  const request = vi.fn();
  const result = await lookup(db,catalog[0],{offline:true,signal,request});
  expect(result).toMatchObject({repositorySource:'curated',latestRelease:'unknown',license:'unknown'});
  expect(request).not.toHaveBeenCalled();
});
test('only anonymous allowlisted URLs are requested and cached releases survive offline mode',async()=>{
  const request = vi.fn(async(input:URL|RequestInfo,init?:RequestInit)=>{
    expect(init).toMatchObject({method:'GET',credentials:'omit',redirect:'error'});
    expect(init?.body).toBeUndefined();
    expect(new Headers(init?.headers).has('authorization')).toBe(false);
    return Response.json(String(input).endsWith('/latest')?{tag_name:'v2'}:{full_name:catalog[0].repo,license:{spdx_id:'MIT'}});
  });
  const options = {request,signal,offline:false};
  await lookup(db,catalog[0],options);
  const cached = await lookup(db,catalog[0],options);
  expect(cached).toMatchObject({latestRelease:'v2',license:'MIT',repositorySource:'cached'});
  db.exec('UPDATE cache SET at=0');
  expect((await lookup(db,catalog[0],{...options,offline:true})).releaseSource).toBe('cached (stale)');
  await expect(lookup(db,{...catalog[0],repo:'private/details'},options)).rejects.toThrow();
  expect(request).toHaveBeenCalledTimes(2);
});
test('rate limit pauses all subsequent endpoints without sleeping',async()=>{
  const request = vi.fn(async()=>new Response(null,{status:429,headers:{'Retry-After':'90'}}));
  for (const p of catalog) await lookup(db,p,{request,offline:false,signal});
  expect(request).toHaveBeenCalledOnce();
});
test('reopening a completed SCOUT receipt skips inference and public requests',async()=>{
  const dir = mkdtempSync(join(tmpdir(),'scout-'));
  let store = storage(join(dir,'scout.sqlite'));
  const local = vi.fn(async()=>Response.json({response:JSON.stringify('Restic')}));
  vi.stubGlobal('fetch',local);
  try {
    const first = await research(store,'shift',lab,{offline:true,signal},physical);
    expect(first.choice).toBe('Restic');
    store.close();
    store = storage(join(dir,'scout.sqlite'));
    const recovered = await research(store,'shift',lab,{offline:false,signal},physical);
    expect(recovered).toEqual(first);
    expect(local).toHaveBeenCalledOnce();
  } finally { store.close(); rmSync(dir,{recursive:true,force:true}); }
});
test('interruption retains completed API work but no false completion receipt',async()=>{
  const stop = new AbortController();
  const request = vi.fn(async()=>Response.json({full_name:catalog[0].repo}));
  request.mockImplementationOnce(async()=>Response.json({full_name:catalog[0].repo}));
  request.mockImplementationOnce(async()=>{ stop.abort(); return Response.json({}); });
  await expect(research(db,'interrupted',lab,{offline:false,signal:stop.signal,request},physical)).rejects.toThrow();
  expect(db.prepare('SELECT * FROM research').all()).toHaveLength(0);
  const result = await lookup(db,catalog[0],{offline:true,signal});
  expect(result.repositorySource).toBe('cached');
});
test('SCOUT cannot recommend a model-invented project',async()=>{
  vi.stubGlobal('fetch',async()=>Response.json({response:'"unlisted"'}));
  const result = await research(db,'shift',lab,{offline:true,signal},physical);
  expect(result.model).toContain('fallback');
  expect(result.choice).toBeUndefined();
});
test('no scheduling during investigations or short windows',()=>{
  const store = labDb(':memory:');
  const s = config(false,[],{});
  try {
    s.rounds = 3;
    s.nextMs = 60000;
    expect(idleBudget(store,s)).toBe(50000);
    s.nextMs = 8000;
    expect(idleBudget(store,s)).toBe(0);
    s.nextMs = 60000;
    store.exec("INSERT INTO incidents(code) VALUES('app')");
    expect(idleBudget(store,s)).toBe(0);
  } finally { store.close(); }
});
test('report labels evidence, budgets, provenance, approvals and rollback',()=>{
  const report = assemble('shift',lab,physical,metadata,'fallback');
  expect(report.projects).toHaveLength(3);
  const text = markdown(report);
  for (const part of ['Next Homelab Projects','Physical host','Simulated lab','sample-one','curated','Human approval','Rollback','https://github.com/']) expect(text).toContain(part);
  expect(markdown(null)).toContain('No completed research');
});
test('ancestry corrects the view only, never simulated or unknown receipts',()=>{
  const revision = execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
  const ticket = {mode:'live',revision,defect:{id:'x'},state:'READY_FOR_REVIEW',attempts:[]} as unknown as Ticket;
  expect(repairSummary(ticket)).toMatchObject({integration:'integrated',pendingApproval:false,unresolved:null});
  expect(ticket.state).toBe('READY_FOR_REVIEW');
  expect(repairSummary({...ticket,mode:'simulated'}).integration).toBe('simulated');
  expect(repairSummary({...ticket,revision:'invalid'}).integration).toBe('unverified');
});
