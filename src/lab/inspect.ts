import { readFileSync } from 'node:fs';
import { progress, root, selectId } from './schedule.ts';

if (process.argv[2] === 'progress') {
  const s = progress();
  console.log(JSON.stringify({...s,heartbeatAgeMs:Date.now()-s.updated,
    remainingMs:s.demo ? null : Math.max(0,s.targetMs-s.creditedMs)},null,2));
} else {
  const id = selectId(process.argv[3]);
  const folder = `${root}/${id}`;
  const { shift, qualified, activity, unresolved } = JSON.parse(readFileSync(`${folder}/morning.json`, 'utf8'));
  console.log(`Monitored ${Number(shift.creditedMs)} ms across ${Number(shift.rounds)} rounds. Qualifying: ${qualified === true}`);
  console.log(`Tasks: ${Number(activity.completed)}/${Number(activity.expected)}. Unresolved: ${unresolved.length}`);
  console.log(`Full local report: ${folder}/morning.md`);
}
