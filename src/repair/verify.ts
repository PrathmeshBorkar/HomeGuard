import { spawnSync } from 'node:child_process';
import { executable } from '../tools.ts';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { component, regression, sanitize, type Defect } from './defect.ts';
import type { Attempt } from './store.ts';
import { Blocked, insertAdapter } from './worker.ts';

export function git(cwd:string,...args:string[]) {
  const r = spawnSync(executable('git'),args,{cwd,encoding:'utf8',timeout:60000,windowsHide:true});
  if (r.status !== 0) throw new Blocked(`git ${args[0]} failed; check Git permissions, worktree and repository state`);
  return r.stdout;
}
export function testSource(d:Defect) {
  const sample = sanitize(d.sample);
  if (!sample) throw Error('Invalid telemetry fixture');
  return `import { expect, test } from 'vitest';
import { assess } from '../src/lab/collect.ts';
import { readFileSync } from 'node:fs';
const sample = ${JSON.stringify(sample)};
const baseline = JSON.parse(readFileSync('lab/baseline.json','utf8'));
function parse(record:unknown) {
  return assess({'vps/snapshot':{status:200,body:{...baseline,logs:[record]}}},0).sentinel;
}
test('replay sanitized v2',()=>expect(parse(sample)).toEqual(${sample.failureCount>=5?"['auth']":"[]"}));
test('v1 and malformed remain enforced',()=>{
  expect(parse({kind:'auth',seconds:60,failed:7})).toEqual(['auth']);
  expect(parse({kind:'web',seconds:60,requests:120})).toEqual(['web']);
  for (const invalid of [null,'unsupported-v0',{kind:'auth',seconds:60,failed:-1},
    {...sample,windowSeconds:30},{...sample,event:'other'},{...sample,schemaVersion:3},
    {...sample,extra:'unknown'},{...sample,failureCount:'9'},{...sample,failureCount:1.5}]) {
    expect(parse(invalid)).toEqual(['format']);
  }
});
test('v2 threshold boundaries',()=>{
  expect(parse({...sample,failureCount:4})).toEqual([]);
  expect(parse({...sample,failureCount:5})).toEqual(['auth']);
});
`;
}
const vitest = resolve('node_modules/vitest/vitest.mjs');
function check(cwd:string,a:Attempt,label:string,args:string[],before=false) {
  const r = spawnSync(process.execPath,args,{cwd,encoding:'utf8',timeout:180000,windowsHide:true,maxBuffer:4000000});
  a.checks[label]='failed';
  if (before) {
    if (r.status !== 1 || !reproduced(r.stdout)) throw new Blocked('Regression did not reproduce a v2 format rejection');
    a.checks[label]='expected failure';
  } else {
    if (r.status !== 0) throw Error(`${label} failed`);
    a.checks[label]='passed';
  }
}
export function reproduced(output:string) {
  try {
    const [replay,legacy] = JSON.parse(output).testResults[0].assertionResults;
    return replay.title === 'replay sanitized v2' && replay.status === 'failed' &&
      replay.failureMessages.some((msg:string)=>msg.includes('format') && msg.includes('expected')) && legacy.status === 'passed';
  } catch { return false; }
}
export function prepare(cwd:string,base:string,d:Defect,a:Attempt) {
  git('.','worktree','add','--detach',cwd,base);
  if (existsSync(join(cwd,regression))) throw new Blocked('Regression path already exists; refusing to replace tests');
  writeFileSync(join(cwd,regression),testSource(d),{flag:'wx'});
  check(cwd,a,'before',[vitest,'run',regression,'--reporter=json'],true);
}
export function scope(files:string[]) {
  if (files.length !== 2 || !files.includes(component) || !files.includes(regression)) throw Error('Rejected changed-file scope');
}
export function verify(cwd:string,base:string,d:Defect,a:Attempt,mapping:unknown) {
  const original = git(cwd,'show',`${base}:${component}`);
  const repaired = insertAdapter(original,mapping);
  const parser = join(cwd,component);
  const test = join(cwd,regression);
  if (readFileSync(parser,'utf8').replaceAll('\r\n','\n') !== original) throw Error('Unexpected parser edits');
  writeFileSync(parser,repaired);
  const guard = ()=>{
    const files = git(cwd,'status','--porcelain','-uall').trimEnd().split(/\r?\n/).map(line=>line.slice(3));
    a.files = files;
    scope(files);
    if (readFileSync(parser,'utf8') !== repaired || readFileSync(test,'utf8') !== testSource(d)) throw Error('Rejected validation or test modification');
  };
  guard();
  check(cwd,a,'build',[resolve('node_modules/typescript/bin/tsc')]);
  check(cwd,a,'lint',[resolve('node_modules/eslint/bin/eslint.js'),'src','tests','lab']);
  check(cwd,a,'suite',[vitest,'run']);
  check(cwd,a,'replay + regression + v1 + malformed',[vitest,'run',regression]);
  guard();
  git(cwd,'add','--',component,regression);
  git(cwd,'commit','-m','Decode v2 authentication telemetry');
  const revision = git(cwd,'rev-parse','HEAD').trim();
  verifyRevision(cwd,base,revision,d,mapping);
  return revision;
}
export function verifyRevision(cwd:string,base:string,revision:string,d:Defect,mapping:unknown) {
  if (git(cwd,'rev-parse','HEAD').trim() !== revision || git(cwd,'rev-parse','HEAD^').trim() !== base || git(cwd,'status','--porcelain','-uall').trim()) throw new Blocked('Revision or worktree changed');
  scope(git(cwd,'diff','--name-only',base,revision).trim().split(/\r?\n/));
  if (git(cwd,'show',`HEAD:${component}`)!==insertAdapter(git(cwd,'show',`${base}:${component}`),mapping) || git(cwd,'show',`HEAD:${regression}`)!==testSource(d)) throw new Blocked('Candidate differs from tested repair');
}
