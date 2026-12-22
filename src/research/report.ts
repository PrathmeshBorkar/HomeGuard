import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { assessLab, rank } from './rank.ts';
import type { Research } from './scout.ts';

export const directory = 'runs/research';
export const databasePath = `${directory}/scout.sqlite`;
export function installed() {
  return (process.env.RESEARCH_INSTALLED ?? '').split(',').map(s=>s.trim()).filter(Boolean);
}
export function completed(id:string,path=databasePath):Research|undefined {
  if (!existsSync(path)) return;
  const db = new DatabaseSync(path,{readOnly:true});
  try {
    const row = db.prepare('SELECT data FROM research WHERE id=?').get(id);
    return row && JSON.parse(String(row.data));
  } finally { db.close(); }
}
export function finalProjects(db:DatabaseSync,id:string) {
  try {
    const saved = completed(id);
    if (!saved) return null;
    const lab = assessLab(db,installed());
    return {...saved,simulatedLab:lab,projects:rank(lab,saved.physical,saved.metadata,saved.choice).slice(0,3)};
  } catch { return null; }
}
export function markdown(result:Research|null) {
  const lines = ['## Next Homelab Projects'];
  if (!result) return [...lines,'No completed research. Monitoring took priority or research was unavailable.'].join('\n\n');
  const {physical:h,simulatedLab:lab,projects} = result;
  lines.push(`SCOUT · ${result.at} · ${result.model}. Local model preference: ${result.choice ?? 'unknown'}.`,
    `**Physical host** (${h.observedAt}): ${h.logicalCpus} logical CPUs, ${h.idlePercent ?? 'unknown'}% idle (500 ms sample), ${h.freeMiB}/${h.totalMiB} MiB RAM free, workspace disk free: ${h.diskMiB ?? 'unknown'} MiB.`,
    `**Simulated lab**: sample ${lab.sample}, backup ${lab.backup}, ${lab.services.length} inventory services, ${lab.endpoints.length} responding endpoints. These are not host incidents.`,
    'Pilot budgets are planning estimates, not verified minimums. Evaluate one project at a time. No installation is authorized.');
  if (!projects.length) lines.push('No additional capability fits the known constraints.');
  projects.forEach((p,i)=>{
    const meta = p.meta;
    lines.push(`### ${i+1}. [${p.name}](${meta.url}) — ${p.score} points`,
      `${p.reason} ${p.evidence.join('; ')}\n\nBenefit: ${p.benefit}.`,
      `Score: ${Object.entries(p.parts).map(([key,value])=>`${key} +${value}`).join(', ')}.`,
      `Pilot: ${p.cores} CPU, ${p.ramMiB} MiB RAM, ${p.diskMiB} MiB disk. ${p.compatibility}`,
      `Conflicts: ${p.conflict} Security: ${p.security}`,
      `Deployment after approval: ${p.pilot} Rollback: ${p.rollback}`,
      `Metadata: ${meta.repositorySource}; release: ${meta.releaseSource}. **${p.approval}.**`);
  });
  return lines.join('\n\n');
}
