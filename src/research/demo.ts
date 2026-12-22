import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { root, type Schedule } from '../lab/schedule.ts';
import { engineering } from '../repair/store.ts';
import { Worker } from 'node:worker_threads';
import { once } from 'node:events';
import { assessLab } from './rank.ts';
import { completed, directory, installed, markdown } from './report.ts';

function completedShift() {
  const shifts:Schedule[] = [];
  for (const id of readdirSync(root)) {
    if (!/^[a-f0-9-]{36}$/.test(id)) continue;
    const path = `${root}/${id}/morning.json`;
    if (!existsSync(path)) continue;
    const {shift} = JSON.parse(readFileSync(path,'utf8'));
    if (shift?.status==='finished' && shift.id===id && shift.ended) shifts.push(shift);
  }
  const latest = shifts.sort((a,b)=>Number(b.ended)-Number(a.ended))[0];
  if (!latest) throw Error('No completed lab shift with recorded evidence');
  return latest.id;
}
const shift = completedShift();
const evidence = new DatabaseSync(`${root}/${shift}/shift.sqlite`,{readOnly:true});
const lab = (()=>{ try { return assessLab(evidence,installed()); } finally { evidence.close(); } })();
const id = `demo-${randomUUID()}`;
const folder = `${directory}/${id}`;
mkdirSync(folder,{recursive:true});
async function runDemo() {
  const offline = process.env.RESEARCH_OFFLINE==='1' || process.argv.includes('--offline');
  const worker = new Worker(new URL(import.meta.url.endsWith('.ts')?'./worker.ts':'./worker.js',import.meta.url),{workerData:{id,lab,offline,ms:70000}});
  const [code] = await once(worker,'exit');
  const nextHomelabProjects = completed(id);
  if (code!==0 || !nextHomelabProjects) throw Error('SCOUT did not produce a research receipt');
  const live = engineering();
  const simulated = engineering('runs/repairs/simulated.sqlite');
  const report = {shift,offline,nextHomelabProjects,engineering:live,simulatedRepairs:simulated};
  writeFileSync(`${folder}/research.json`,JSON.stringify(report,null,2));
  const text = [`# Research demo — completed shift ${shift}`,markdown(nextHomelabProjects),'## Repairs',
    ...[...live.repairs,...simulated.repairs].map(r=>`${r.id}: ${r.integration}; pending approval: ${r.pendingApproval}`)].join('\n\n');
  writeFileSync(`${folder}/research.md`,text);
  console.log(text,`\n\nReports: ${folder}`);
}
await runDemo();
