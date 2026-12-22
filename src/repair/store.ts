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
export function engineering(path=`${root}/tickets.sqlite`) {
  if (!existsSync(path)) return {discovered:0,repairs:[]};
  const db = new DatabaseSync(path,{readOnly:true});
  try {
    const all = tickets(db);
    return {discovered:all.length,repairs:all.map(t=>({id:t.defect.id,component:t.defect.component,
      state:t.state,mode:t.mode,attempts:t.attempts.length,gate:t.gate,tests:t.attempts.map(a=>a.checks),
      pendingApproval:t.state==='READY_FOR_REVIEW',unresolved:t.reason ?? 'Not merged; operator review required'}))};
  } finally { db.close(); }
}
