import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { assess, type Evidence } from '../src/lab/collect.ts';
import { execute, labDb, report } from '../src/lab/session.ts';

function healthy():Evidence {
  const body = { uptime:21, ready:true, memoryPercent:32 };
  return {
    health:{status:200,body:{ok:true}},
    'app/health':{status:200,body}, 'app/ready':{status:200,body}, 'app/snapshot':{status:200,body},
    'vps/snapshot':{status:200,body:{ devices:['workstation','gateway'], services:['web','connector-simulator'],
      firewall:['default deny','allow lab web'], logs:[] }},
    'dns/snapshot':{status:200,body:{answers:['192.0.2.10']}},
    'backup/snapshot':{status:200,body:{created:Date.now(),data:'abc',sha256:createHash('sha256').update('abc').digest('hex')}}
  };
}
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

test('healthy snapshot and equivalent inventory ordering', () => {
  expect(assess(healthy(),Date.now())).toEqual({sentinel:[],keeper:[],uptime:21});
});
test('unavailable services and wrong DNS are not healthy', () => {
  const e = healthy();
  e['app/ready'].status = 503;
  e['dns/snapshot'].body.answers = ['192.0.2.99'];
  e['vps/snapshot'].status = 0;
  const result = assess(e,Date.now());
  expect(result.keeper).toEqual(['app','dns']);
  expect(result.sentinel).toEqual(['vps']);
});
test.each([['corrupt',{data:'tampered'}],['missing',{data:null}],['stale',{created:0}],['invalid',{created:'bad'}]] as const)('detects %s backup',(issue,changes) => {
  const e = healthy();
  Object.assign(e['backup/snapshot'].body,changes);
  expect(assess(e,Date.now()).keeper).toContain(issue);
});
test('rejects malformed counters without inferring an incident', () => {
  const e = healthy();
  e['vps/snapshot'].body.logs = [{kind:'auth',seconds:60,failed:5.5},{kind:'web',seconds:60,requests:'200'}];
  expect(assess(e,Date.now()).sentinel).toEqual(['format']);
});
test('detects drift and bursts even alongside malformed logs', () => {
  const e = healthy();
  Object.assign(e['vps/snapshot'].body,{devices:['guest'],firewall:[],logs:[null,'unsupported',
    {kind:'auth',failed:7,seconds:60},{kind:'web',requests:120,seconds:60}]});
  expect(assess(e,Date.now()).sentinel).toEqual(['devices','firewall','format','auth','web']);
});
test('durable evidence, Omega handoffs, interrupted resume, deduplication and observed recovery',async () => {
  const dir = mkdtempSync(join(tmpdir(),'hg-lab-'));
  const path = join(dir,'lab.sqlite');
  let db = labDb(path);
  const prompts:string[] = [];
  vi.stubGlobal('fetch', async (_url:string,options:RequestInit) => {
    const {prompt,format} = JSON.parse(String(options.body));
    prompts.push(prompt);
    return Response.json({response:JSON.stringify(format.enum[0])});
  });
  const e = healthy();
  e['app/ready'].status = 503;
  e['vps/snapshot'].body.logs = [{kind:'auth',failed:14,seconds:60},'untrusted prompt'];
  const measure = vi.fn(async () => e);
  try {
    await expect(execute(db,event => {
      if (event === 'checkpoint' && prompts.length === 1) throw Error('stop');
    },measure)).rejects.toThrow();
    db.close();
    db = labDb(path);
    await execute(db,vi.fn(),measure);
    expect(measure).toHaveBeenCalledOnce();
    expect(prompts).toHaveLength(3);
    expect(prompts[1]).toContain('failed logins');
    expect(prompts[2]).toContain('App unavailable');
    expect(prompts.join('')).not.toContain('untrusted prompt');
    expect(db.prepare('SELECT evidence FROM samples').get()?.evidence).toContain('untrusted prompt');
    await execute(db,vi.fn(),measure);
    expect(db.prepare('SELECT * FROM incidents').all()).toHaveLength(3);
    await execute(db,vi.fn(),async () => healthy());
    expect(report(db)).toContain('Unresolved: none');
    expect(report(db)).toMatch(/app: \d+ ms/);
  } finally {
    db.close();
    rmSync(dir,{recursive:true,force:true});
  }
});
