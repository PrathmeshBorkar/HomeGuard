import { readFileSync } from 'node:fs';
import { progress, root, selectId } from './schedule.ts';

if (process.argv[2] === 'progress') {
  const s = progress();
  console.log(JSON.stringify({...s,heartbeatAgeMs:Date.now()-s.updated,
    remainingMs:s.demo ? null : Math.max(0,s.targetMs-s.creditedMs)},null,2));
} else {
  const id = selectId(process.argv[3]);
  console.log(readFileSync(`${root}/${id}/morning.md`,'utf8'));
}
