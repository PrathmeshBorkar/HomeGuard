import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { detect } from './defect.ts';
import { repair, review } from './pipeline.ts';
import { database, register, root, tickets } from './store.ts';

const [action,...flags] = process.argv.slice(2);
if (!['demo','run','resume','list','status','report'].includes(action)) throw Error('Unknown repair action');
if (flags.length>1 || flags.some(f=>!['--offline','--live'].includes(f)) || (action==='demo' && flags.includes('--live'))) throw Error('Select --offline or --live; demo is always simulated');
const live = flags.includes('--live');
const mode = live?'live':'simulated';
const db = database(`${root}/${live?'tickets':'simulated'}.sqlite`);
console.log(live?'LIVE — no automatic publication':'SIMULATED — no Tirion or cloud result');
function intake() {
  const sample = JSON.parse(readFileSync('lab/fixtures/auth-v2.json','utf8'));
  const base = JSON.parse(readFileSync('lab/baseline.json','utf8'));
  const defect = detect({'vps/snapshot':{status:200,body:{...base,logs:[sample]}}},randomUUID(),Date.now());
  if (!defect) throw Error('No compatibility failure in current parser');
  return register(db,defect);
}
async function run() {
  if (action==='list') { console.log(JSON.stringify(tickets(db),null,2)); return; }
  const mutating = ['demo','run','resume'].includes(action);
  const lock = mutating ? new DatabaseSync(`${root}/worker.sqlite`) : undefined;
  try {
    lock?.exec('BEGIN EXCLUSIVE');
    const ticket = (action==='demo' || action==='run') ? tickets(db)[0] ?? intake() : tickets(db)[0];
    if (!ticket) throw Error('No ticket for this mode');
    if (mutating) {
      ticket.mode = mode;
      if (ticket.state==='DETECTED' || action==='resume') await repair(db,ticket);
      else if (ticket.state==='BLOCKED') console.log('Use repair:resume to retry a blocked step.');
    }
    if (action!=='status') console.log(review(ticket));
    console.log(JSON.stringify(ticket,null,2));
    if (mutating && (ticket.state==='FAILED' || (ticket.state==='BLOCKED' && (live || !ticket.revision)))) process.exitCode=1;
  } finally { lock?.close(); }
}
try { await run(); } finally { db.close(); }
