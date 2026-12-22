import { OmegaRuntime, ProviderRegistry } from '@future-agi/omega-core';
import type { DatabaseSync } from 'node:sqlite';
import { ollama, scout } from '../agents.ts';
import { catalog } from './catalog.ts';
import { lookup, type Metadata, type Options } from './github.ts';
import { host, rank, type Host, type Lab } from './rank.ts';

async function choose(lab:Lab,physical:Host,metadata:Metadata[],signal:AbortSignal) {
  const eligible = rank(lab,physical,metadata);
  if (!eligible.length) return {model:'No eligible projects',choice:undefined};
  const names = eligible.map(p=>p.name);
  // Never send raw log fields or upstream descriptions to the model.
  const input = JSON.stringify({physical,simulatedBackup:lab.backup,
    candidates:eligible.map(({name,benefit,reason,score,conflict,ramMiB,diskMiB})=>({name,benefit,reason,score,conflict,ramMiB,diskMiB}))});
  const providers = new ProviderRegistry().register({id:scout.model,supports:['text'],
    async generate() { return {content:await ollama(scout.id,input,names,signal)}; }
  });
  const result = await new OmegaRuntime({providers}).run(scout,{input,signal});
  if (typeof result.content !== 'string' || !names.includes(result.content)) throw Error('No validated project choice');
  return {model:'Omega SCOUT / local qwen3.5:9b',choice:result.content};
}
export function assemble(id:string,lab:Lab,physical:Host,metadata:Metadata[],model:string,choice?:string) {
  const projects = rank(lab,physical,metadata,choice).slice(0,3);
  return {id,at:new Date().toISOString(),agent:'SCOUT',model,choice,physical,simulatedLab:lab,metadata,projects};
}
export type Research = ReturnType<typeof assemble>;
export function receipt(db:DatabaseSync,id:string):Research|undefined {
  const row = db.prepare('SELECT data FROM research WHERE id=?').get(id);
  return row && JSON.parse(String(row.data));
}
export async function research(db:DatabaseSync,id:string,lab:Lab,opt:Options,snapshot?:Host) {
  const previous = receipt(db,id);
  if (previous) return previous;
  const record = (event:string)=>db.prepare('INSERT INTO activity VALUES(?,?,?,?)').run(id,Date.now(),scout.name,event);
  record('started');
  const physical = snapshot ?? await host(opt.signal);
  const metadata:Metadata[] = [];
  for (const p of catalog) {
    opt.signal.throwIfAborted();
    metadata.push(await lookup(db,p,opt));
    record(`catalog: ${p.name}`);
  }
  let decision:{model:string;choice?:string} = {model:'Deterministic fallback — local inference unavailable'};
  try {
    const signal = AbortSignal.any([opt.signal,AbortSignal.timeout(18000)]);
    decision = await choose(lab,physical,metadata,signal);
  } catch { opt.signal.throwIfAborted(); }
  opt.signal.throwIfAborted();
  const result = assemble(id,lab,physical,metadata,decision.model,decision.choice);
  db.prepare('INSERT OR IGNORE INTO research VALUES (?,?,?)').run(id,Date.now(),JSON.stringify(result));
  record('completed');
  return receipt(db,id)!;
}
