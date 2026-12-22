import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { request } from 'node:http';
import { once } from 'node:events';
import { afterEach, expect, test } from 'vitest';
import { dashboard, host, port } from '../src/dashboard/server.ts';
import { projects, shift, snapshot } from '../src/dashboard/evidence.ts';
import { activity } from '../src/dashboard/activity.ts';

const id=randomUUID();
const sample=randomUUID();
const progress={id,started:1000,updated:5000,status:'running',demo:false,creditedMs:3000,targetMs:28800000,rounds:1,excludedGapsMs:1000};
const dirs:string[]=[];
function fixture() {
  const root=mkdtempSync(join(tmpdir(),'hg-dashboard-'));
  dirs.push(root);
  const folder=join(root,'lab','shifts');
  mkdirSync(join(folder,id),{recursive:true});
  writeFileSync(join(folder,'progress.json'),JSON.stringify(progress));
  return {root,folder};
}
afterEach(()=>{ for (const dir of dirs.splice(0)) rmSync(dir,{recursive:true,force:true}); });

test('live clock, stale heartbeat and six-hour qualification are separate',()=>{
  expect(shift(progress,6000)).toMatchObject({elapsed:5000,credited:3000,remaining:28797000,age:1000,qualified:false});
  expect(shift(progress,30000)).toMatchObject({elapsed:4000,status:'stale'});
  const end={...progress,creditedMs:21600000,status:'finished'};
  expect(shift(end,30000)?.qualified).toBe(true);
  expect(shift({...end,demo:true},30000)).toMatchObject({qualified:false,remaining:null});
  expect(shift({...end,id:'../../other'},30000)).toBeNull();
});
test('no shift, partial lines and missing reports are safe and read-only',()=>{
  const {root,folder}=fixture();
  const path=join(folder,id,'events.jsonl');
  const lines=JSON.stringify({event:'completed',shift:id,agent:'SENTINEL',sample,content:'sensitive-text',timestamp:new Date().toISOString()})+'\n{';
  writeFileSync(path,lines);
  const result=snapshot(root,'',6000);
  expect(result.activity.agents[0].completed).toBe(1);
  expect(result.activity.services.dns).toBeNull();
  expect(JSON.stringify(result)).not.toContain('sensitive-text');
  expect(readFileSync(path,'utf8')).toBe(lines);
  writeFileSync(join(folder,'progress.json'),'{');
  expect(snapshot(root).shift).toBeNull();
});
test('historical report uses only known fields and hides raw evidence',()=>{
  const {root,folder}=fixture();
  const report={shift:{...progress,status:'finished',ended:5000},incidents:[{code:'auth',first:1500,recovered:3000,evidence:[sample]}],
    activity:{completed:3,modelFailures:1},scoutBrief:'private-log',baseline:{password:'private-log'},
    containerRecovery:{benchmark:{shutdownMs:20,totalCycleMs:91}},availability:{dns:{available:1,samples:1}}};
  writeFileSync(join(folder,id,'morning.json'),JSON.stringify(report));
  const result=snapshot(root,id);
  expect(result.history[0].tasks).toBe(3);
  expect(result.activity.timeline[0]).toMatchObject({code:'auth',first:1500,sample,recovered:3000});
  expect(result.activity.recovery.shutdown).toBe(20);
  expect(JSON.stringify(result)).not.toContain('private-log');
});
test('activity counts distinct sample receipts and renders only deterministic findings',()=>{
  const receipt={event:'completed',agent:'KEEPER',sample,content:'P1 app: App unavailable or not ready. Check readiness and uptime. secret'};
  const a=activity([receipt,receipt,{event:'model_error',role:'keeper'},{event:'photos-stopped',verified:true}],{});
  expect(a.agents[1]).toMatchObject({completed:1,failures:1});
  expect(a.agents[1].findings).toHaveLength(1);
  expect(a.services.photo).toBe('Offline');
  expect(JSON.stringify(a)).not.toContain('secret');
});
test('a missing VPS cannot clear an observed login burst',()=>{
  const observation=(security:string,at:number)=>({event:'observations',sample,security,health:'No threshold crossed.',timestamp:new Date(at).toISOString()});
  const log=[observation('P2 auth: At least five failed logins/min. Review synthetic auth records.',1000),
    observation('P2 vps: VPS telemetry unavailable. Check producer health.',2000)];
  expect(activity(log,{}).timeline.find(i=>i.code==='auth')?.recovered).toBeNull();
  log.push(observation('No threshold crossed.',3000));
  expect(activity(log,{}).timeline.find(i=>i.code==='auth')?.recovered).toBe(3000);
});
test('project names resolve to trusted catalog URLs only',()=>{
  const result=projects({projects:[{name:'Beszel',meta:{url:'javascript:bad'},reason:'secret'},{name:'<script>'}]});
  expect(result).toHaveLength(1);
  expect(result[0].url).toBe('https://github.com/henrygd/beszel');
  expect(JSON.stringify(result)).not.toContain('secret');
});
test('HTTP route allowlist, binding, origin checks and no mutation methods',async()=>{
  const {root}=fixture();
  const server=dashboard(root);
  expect(host).toBe('127.0.0.1');
  expect(port).toBe(3000);
  server.listen(0,host);
  await once(server,'listening');
  try {
    const addr=server.address();
    if (!addr || typeof addr==='string') throw Error('No TCP listener');
    const get=(path:string,method='GET',authority='127.0.0.1:3000')=>new Promise<number|undefined>((resolve,reject)=>{
      const req=request({host,port:addr.port,path,method,headers:{Host:authority}},res=>{
        res.resume();
        resolve(res.statusCode);
      });
      req.on('error',reject);
      req.end();
    });
    expect(await get('/')).toBe(200);
    expect(await get('/api/status')).toBe(200);
    expect(await get('/api/status','POST')).toBe(405);
    expect(await get('/api/status','GET','external.example')).toBe(403);
    expect(await get('/api/status/../../.env')).toBe(404);
    expect(await get('/runs/lab/shifts/progress.json')).toBe(404);
  } finally { server.close(); }
});
