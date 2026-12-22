import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { controls, type RecordEvent } from './keeper.ts';
import { labDb } from './session.ts';
import { acquire, complete, config, root, validateResume, type Schedule } from './schedule.ts';
import { monitor } from './runner.ts';
import { morning } from './morning.ts';

const [mode,...args] = process.argv.slice(2);
const stop = new AbortController();
process.on('SIGINT',()=>stop.abort());
process.on('SIGTERM',()=>stop.abort());

function choose(previous?:Schedule) {
  const unfinished = previous && previous.status !== 'finished';
  if (mode === 'resume') {
    if (!unfinished) throw Error('No unfinished lab shift');
    validateResume(previous,args);
    return previous;
  }
  if (unfinished) throw Error(`Unfinished shift ${previous.id}; use lab:resume`);
  if (mode !== 'demo' && mode !== 'shift') throw Error('Unknown mode');
  return config(mode === 'demo',args,process.env);
}
async function run(s:Schedule,persist:(s:Schedule)=>void) {
  const folder = `${root}/${s.id}`;
  mkdirSync(folder,{recursive:true});
  const baseline = `${folder}/baseline.json`;
  if (!existsSync(baseline)) copyFileSync('lab/baseline.json',baseline);
  const db = labDb(`${folder}/shift.sqlite`);
  const save = ()=>persist(s);
  db.exec('CREATE TABLE IF NOT EXISTS journal(at INTEGER,event TEXT,details TEXT)');
  const record:RecordEvent = (event,details={}) => {
    const at = Date.now();
    db.prepare('INSERT INTO journal VALUES (?,?,?)').run(at,event,JSON.stringify(details));
    save();
    const line = JSON.stringify({timestamp:new Date(at).toISOString(),shift:s.id,event,...details});
    appendFileSync(`${folder}/events.jsonl`,line+'\n');
    if (['started','resumed','round-completed','paused','finished','model_error'].includes(event)) console.log(line);
  };
  try {
    if (mode === 'resume' && s.status === 'running') record('interruption',{lastHeartbeat:s.updated});
    s.status = 'running';
    record(mode === 'resume' ? 'resumed' : 'started',{photos:s.photos,benchmark:s.benchmark});
    if (!readFileSync(baseline).equals(readFileSync('lab/baseline.json'))) throw Error('Restore the original shift baseline before resuming');
    await monitor(db,s,controls(s.port,s.windowEnd),stop,save,record);
    if (!complete(s)) {
      s.status = 'paused';
      record('paused');
      return;
    }
    s.ended = Date.now();
    s.status = 'finished';
    morning(db,s);
    record('finished',{rounds:s.rounds,creditedMs:s.creditedMs,folder});
  } catch (error) {
    s.status = 'paused';
    record('paused',{reason:'execution error'});
    throw error;
  } finally { db.close(); }
}
const lock = acquire();
try { await run(choose(lock.previous),lock.persist); }
finally { lock.close(); }
