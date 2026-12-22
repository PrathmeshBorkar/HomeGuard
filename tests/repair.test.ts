import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, expect, test, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { component, fingerprint, regression, sanitize, type Defect } from '../src/repair/defect.ts';
import { adapter, propose, validateWorker } from '../src/repair/worker.ts';
import { database, register, save, tickets, type Ticket } from '../src/repair/store.ts';
import { quality, recover } from '../src/repair/pipeline.ts';
import { scope, reproduced } from '../src/repair/verify.ts';
import { branch, project, sonar, pullRequestGate } from '../src/repair/sonar.ts';

const sample = {schemaVersion:2,event:'authentication',windowSeconds:60,failureCount:9};
const defect:Defect = {component,id:randomUUID(),fingerprint,evidenceId:'sample',at:new Date().toISOString(),sample,
  actual:'format',expected:'auth',rootCause:'unsupported schema'};
const revision = 'a'.repeat(40);
const db = database(':memory:');
afterAll(()=>db.close());
afterEach(()=>{
  db.exec('DELETE FROM evidence; DELETE FROM tickets');
  vi.restoreAllMocks();
});

test('sanitization rejects unknown fields, unsafe values and command-like data',()=>{
  expect(sanitize(sample)).toEqual(sample);
  for (const failureCount of ['command',-1,1.2,Infinity,Number.MAX_SAFE_INTEGER+1]) expect(sanitize({...sample,failureCount})).toBeUndefined();
  expect(sanitize({...sample,run:'unexpected'})).toBeUndefined();
});
test('stable fingerprint deduplicates distinct evidence without losing either occurrence',()=>{
  register(db,defect);
  register(db,{...defect,id:randomUUID(),evidenceId:'other'});
  expect(tickets(db)).toHaveLength(1);
  expect(db.prepare('SELECT * FROM evidence').all()).toHaveLength(2);
});
test('reopen SQLite after interruption, cap retries and resume verified work at gate',()=>{
  const dir = mkdtempSync(join(tmpdir(),'repair-test-'));
  const file = join(dir,'tickets.sqlite');
  let store = database(file);
  try {
    const t = register(store,defect);
    const a = {number:1,started:1,checks:{},files:[]};
    t.attempts.push(a);
    save(store,t,'REPAIRING');
    store.close();
    store = database(file);
    const [restored] = tickets(store);
    expect(recover(restored)).toBe('attempt');
    expect(restored.attempts[0].failure).toContain('Interrupted');
    restored.attempts.push(a,a);
    expect(recover(restored)).toBe('exhausted');
    restored.revision = revision;
    expect(recover(restored)).toBe('gate');
  } finally { store.close(); rmSync(dir,{recursive:true,force:true}); }
});
test('Omega enforces a bounded timeout on the offline subprocess',async()=>{
  await expect(propose('simulated',defect,1)).rejects.toThrow(/timeout/);
});
test('worker timeout and invalid output cannot authorize a patch',()=>{
  expect(()=>validateWorker('timed_out','{}')).toThrow(/timeout/);
  expect(()=>validateWorker('succeeded','not JSON')).toThrow(/JSON/);
});
test('rejects additional changes, deleted tests and validation bypass',()=>{
  expect(()=>scope([component,regression,'package.json'])).toThrow();
  expect(()=>scope([component])).toThrow();
  expect(()=>adapter({kind:"'auth'",seconds:'60',failed:'0'})).toThrow();
  expect(()=>adapter({kind:"'auth'",seconds:'entry.windowSeconds',failed:'entry.failureCount',code:'return true'})).toThrow();
});
test('an unrelated regression or a passing baseline is not reproduction',()=>{
  const result = (status:string,msg:string,legacy:string)=>JSON.stringify({testResults:[{assertionResults:[
    {title:'replay sanitized v2',status,failureMessages:[msg]},{status:legacy}]}]});
  expect(reproduced(result('passed','','passed'))).toBe(false);
  expect(reproduced(result('failed','unrelated','passed'))).toBe(false);
  expect(reproduced(result('failed','expected format','failed'))).toBe(false);
  expect(reproduced(result('failed','expected format','passed'))).toBe(true);
});

test('public PR gate checks the exact candidate, Sonar app, project, result and current base', async()=>{
  const repo = {full_name:'PrathmeshBorkar/HomeGuard'};
  const base = 'c'.repeat(40);
  const pr = {number:7,state:'open',head:{repo,ref:branch(revision),sha:revision},base:{repo,ref:'main',sha:base}};
  const check = {name:'SonarCloud Code Analysis',app:{id:12526},head_sha:revision,status:'completed',
    id:123,details_url:`https://sonarcloud.io/dashboard?id=${project}&pullRequest=7`,
    conclusion:'success',output:{title:'Quality Gate passed'}};
  const request = async (input:RequestInfo|URL)=>Response.json(String(input).endsWith('/pulls/7') ? pr : {check_runs:[check]});
  const verify = ()=>pullRequestGate(revision,base,'7',request);
  expect((await verify()).passed).toBe(true);
  check.conclusion='neutral';
  await expect(verify()).rejects.toThrow(/definitive/);
  check.conclusion='failure';
  check.output.title='Quality Gate failed';
  expect((await verify()).passed).toBe(false);
  check.details_url=`https://sonarcloud.io/dashboard?id=${project}&branch=main`;
  await expect(verify()).rejects.toThrow(/different/);
  check.app.id=0;
  await expect(verify()).rejects.toThrow(/mismatched/);
  pr.base.sha='d'.repeat(40);
  await expect(verify()).rejects.toThrow(/base/);
});

function cloud(status='OK',sha=revision,name=branch(revision)) {
  return vi.fn(async (input:URL|RequestInfo)=>{
    const url = new URL(String(input));
    const results:Record<string,unknown> = {
      '/api/ce/task':{task:{id:'job',analysisId:'analysis',componentKey:project,branch:name,status:'SUCCESS'}},
      '/api/project_branches/list':{branches:[{name,isMain:false}]},
      '/api/project_analyses/search':{analyses:[{key:'analysis',revision:sha}]},
      '/api/qualitygates/project_status':{projectStatus:{status,conditions:[{status}]}},
      '/api/issues/search':{issues:[],total:0}
    };
    return Response.json(results[url.pathname]);
  });
}
test('missing credentials block without making a request',async()=>{
  const http = cloud();
  await expect(sonar(revision,undefined,'job',http)).rejects.toThrow(/TOKEN/);
  expect(http).not.toHaveBeenCalled();
});
test('revision mismatch and unrelated main gate cannot verify',async()=>{
  await expect(sonar(revision,'test','job',cloud('OK','b'.repeat(40)))).rejects.toThrow(/mismatch/);
  await expect(sonar(revision,'test','job',cloud('OK',revision,'main'))).rejects.toThrow(/branch/);
});
test.each([['ERROR','FAILED'],['OK','READY_FOR_REVIEW']])('mocked verified revision with quality gate %s',async(status,expected)=>{
  const t:Ticket = register(db,defect);
  t.revision = revision;
  t.mode = 'live';
  const http = cloud(status);
  const confirm = vi.fn();
  await quality(db,t,rev=>sonar(rev,'test','job',http),confirm);
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(tickets(db)[0].state).toBe(expected);
  expect(http.mock.calls.map(([url])=>String(url))).toContain('https://sonarcloud.io/api/qualitygates/project_status?analysisId=analysis');
});
test('missing regression results prevent gate lookup',async()=>{
  const t = register(db,defect);
  t.revision = revision;
  t.mode = 'live';
  const check = vi.fn();
  await expect(quality(db,t,check)).rejects.toThrow(/Incomplete local/);
  expect(check).not.toHaveBeenCalled();
});
test('offline worker never becomes ready for review',async()=>{
  const t = register(db,defect);
  t.mode = 'simulated';
  await quality(db,t);
  expect(t.state).toBe('BLOCKED');
  expect(t.gate).toBe('NOT_RUN');
});
