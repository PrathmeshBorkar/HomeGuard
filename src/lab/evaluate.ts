import { execFileSync } from 'node:child_process';
import { executable } from '../tools.ts';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { activity, samples } from './morning.ts';
import { atomic, progress, root, selectId, type Schedule } from './schedule.ts';
import { score } from './score.ts';

// No monitoring module imports this command. Truth never enters the model or shift database.
function evaluate() {
  const id = selectId(process.argv[2]);
  const folder = `${root}/${id}`;
  if (progress().status !== 'finished') throw Error('Finish the current lab shift before evaluating');
  const s:Schedule = JSON.parse(readFileSync(`${folder}/morning.json`,'utf8')).shift;
  if (s.id !== id || s.status !== 'finished' || !s.ended) throw Error('No completed shift');
  const raw = execFileSync(executable('docker'),[
    '--host','npipe:////./pipe/dockerDesktopLinuxEngine','compose','-p','homeguard-lab','-f','lab/compose.yaml',
    'exec','-T','hg-simulator','cat','/truth/history.jsonl'
  ],{encoding:'utf8',timeout:30000,maxBuffer:32*1024*1024});
  const truth = raw.trim().split(/\r?\n/).map(line=>{
    const item = JSON.parse(line);
    if (!Number.isFinite(Date.parse(item.time)) || typeof item.name !== 'string') throw Error('Invalid truth record');
    return {time:String(item.time),name:String(item.name)};
  });
  const db = new DatabaseSync(`${folder}/shift.sqlite`,{readOnly:true});
  try {
    const result = score(s.started,s.ended,samples(db),truth);
    const {possibleChecks,observableChecks,durationMs} = result.coverage;
    const evaluation = {id,...result,activity:activity(db),
      sensorCoverage:possibleChecks ? observableChecks/possibleChecks : null,
      monitoredFraction:durationMs ? s.creditedMs/durationMs : null};
    atomic(`${folder}/evaluation.json`,evaluation);
    console.log(JSON.stringify(evaluation,null,2));
  } finally { db.close(); }
}
evaluate();
