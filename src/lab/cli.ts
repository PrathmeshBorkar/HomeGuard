import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { assess, collect } from './collect.ts';
import { execute, labDb, report } from './session.ts';

const mode = process.argv[2];
if (mode === 'check') {
  const evidence = await collect();
  const findings = assess(evidence,Date.now());
  const statuses = Object.fromEntries(Object.entries(evidence).map(([path,p]) => [path,p.status]));
  console.log({ statuses, ...findings });
  if (findings.sentinel.length || findings.keeper.length) process.exitCode = 1;
} else {
  mkdirSync('runs/lab',{recursive:true});
  const db = labDb('runs/lab/monitor.sqlite');
  try {
    if (mode === 'round') {
      const id = await execute(db,(event,details) => {
        const line = JSON.stringify({timestamp:new Date().toISOString(),event,...details});
        appendFileSync('runs/lab/events.jsonl',line+'\n');
        if (event !== 'checkpoint') console.log(line);
      });
      writeFileSync(`runs/lab/${id}.txt`,report(db));
    }
    console.log(report(db));
  } finally { db.close(); }
}
