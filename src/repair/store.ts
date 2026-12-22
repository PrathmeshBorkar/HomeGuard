import { spawnSync } from 'node:child_process';
import { executable } from '../tools.ts';
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync } from 'node:fs';
import type { Defect } from './defect.ts';

export const root = 'runs/repairs';
export type State = 'DETECTED'|'TRIAGED'|'REPRODUCED'|'ASSIGNED'|'REPAIRING'|'TESTING'|'QUALITY_CHECK'|'READY_FOR_REVIEW'|'BLOCKED'|'FAILED';
export type Mode = 'live'|'simulated';
export interface Attempt {
  number:number; started:number; durationMs?:number; failure?:string; workerMs?:number;
  files:string[]; checks:Record<string,'passed'|'failed'|'expected failure'>;
}
export interface Ticket {
  defect:Defect; state:State; mode?:Mode; base?:string; revision?:string; reason?:string;
  mapping?:unknown; attempts:Attempt[]; gate:string; findings?:unknown; analysisId?:string;
  history:{state:State;at:string;reason?:string}[];
}
export function database(path=`${root}/tickets.sqlite`) {
  if (path !== ':memory:') mkdirSync(root,{recursive:true});
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA busy_timeout=3000; PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS tickets(id TEXT PRIMARY KEY, fingerprint TEXT UNIQUE, body TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS evidence(id TEXT PRIMARY KEY, ticket TEXT, data TEXT)`);
  return db;
}
export function tickets(db:DatabaseSync):Ticket[] {
  return db.prepare('SELECT body FROM tickets ORDER BY rowid DESC').all().map(row=>JSON.parse(String(row.body)));
}
export function register(db:DatabaseSync,d:Defect):Ticket {
  const initial:Ticket = {defect:d,state:'DETECTED',attempts:[],gate:'NOT_RUN',history:[{state:'DETECTED',at:d.at}]};
  db.prepare('INSERT OR IGNORE INTO tickets VALUES (?,?,?)').run(d.id,d.fingerprint,JSON.stringify(initial));
  const row = db.prepare('SELECT * FROM tickets WHERE fingerprint=?').get(d.fingerprint)!;
  db.prepare('INSERT OR IGNORE INTO evidence VALUES (?,?,?)').run(d.evidenceId,String(row.id),JSON.stringify(d));
  return JSON.parse(String(row.body));
}
export function save(db:DatabaseSync,t:Ticket,state:State,reason?:string) {
  t.state = state;
  t.reason = reason;
  t.history.push({state,at:new Date().toISOString(),reason});
  db.prepare('UPDATE tickets SET body=? WHERE id=?').run(JSON.stringify(t),t.defect.id);
}
export function integration(t:Ticket) {
  if (t.mode==='simulated') return 'simulated';
  if (t.mode!=='live' || !t.revision || !/^[a-f0-9]{40}$/.test(t.revision)) return 'unverified';
  try {
    const result = spawnSync(executable('git'),['--no-replace-objects','merge-base','--is-ancestor',t.revision,'HEAD'],{
      timeout:3000,windowsHide:true,stdio:'ignore',env:{...process.env,GIT_NO_LAZY_FETCH:'1'}
    });
    if (result.status===0) return 'integrated';
    if (result.status===1) return 'not integrated';
  } catch { /* A missing Git installation cannot attest ancestry. */ }
  return 'unverified';
}
export function repairSummary(t:Ticket) {
  const status = integration(t);
  const pendingApproval = status==='not integrated' && t.state==='READY_FOR_REVIEW';
  const unresolved = status==='integrated' ? null : t.reason ?? (pendingApproval?'Operator review required':status);
  return {id:t.defect.id,component:t.defect.component,revision:t.revision,integration:status,
    state:t.state,mode:t.mode,attempts:t.attempts.length,gate:t.gate,tests:t.attempts.map(a=>a.checks),pendingApproval,unresolved};
}
export function engineering(path=`${root}/tickets.sqlite`) {
  if (!existsSync(path)) return {discovered:0,repairs:[]};
  const db = new DatabaseSync(path,{readOnly:true});
  try {
    const all = tickets(db);
    return {discovered:all.length,repairs:all.map(repairSummary)};
  } finally { db.close(); }
}
