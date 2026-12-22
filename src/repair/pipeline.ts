import type { DatabaseSync } from 'node:sqlite';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { root, save, type Attempt, type Ticket } from './store.ts';
import { Blocked, propose } from './worker.ts';
import { git, prepare, testSource, verify, verifyRevision } from './verify.ts';
import { branch, sonar, project, organization, pullRequestGate } from './sonar.ts';

function tree(t:Ticket) { return resolve(root,t.defect.id,`attempt-${t.attempts.length}`); }
export function review(t:Ticket) {
  const dir = resolve(root,t.defect.id);
  mkdirSync(dir,{recursive:true});
  const label = t.mode==='simulated' ? 'SIMULATED — offline worker, no cloud approval' : 'Live ticket';
  const lines = [`# ${label}: ${t.state}`,`Evidence: ${t.defect.evidenceId} at ${t.defect.at}`,
    t.defect.rootCause,`Base: ${t.base ?? 'not assigned'}; candidate: ${t.revision ?? 'none'}`,
    `Quality gate: ${t.gate}. ${t.reason ?? ''}`,'No automatic merge, push or deployment.',
    'Rollback: before merge, discard the proposal without touching main. After an approved merge revert the actual integration commit and rerun validation.',
    '## Defect, attempts, changed files, checks and Sonar findings','```json',JSON.stringify(t,null,2),'```'];
  if (t.revision && t.base) {
    const patch = git(tree(t),'diff',t.base,t.revision,'--');
    writeFileSync(`${dir}/candidate.patch`,patch);
    writeFileSync(`${dir}/regression.txt`,testSource(t.defect));
    if (t.mode === 'live') {
      lines.push('Free plan: open the candidate PR against main and wait for SonarCloud Code Analysis. From the original workspace, set HOMEGUARD_PR to the PR number and run npm.cmd run repair:resume -- --live.',
        'Alternative for CI-based branch analysis only, with automatic analysis disabled and upload authorized:',
        '```powershell',
        `sonar-scanner "-Dsonar.organization=${organization}" "-Dsonar.projectKey=${project}" "-Dsonar.host.url=https://sonarcloud.io" "-Dsonar.branch.name=${branch(t.revision)}" "-Dsonar.branch.target=main" "-Dsonar.sources=src,lab" "-Dsonar.tests=tests" "-Dsonar.working.directory=dist/repair-analysis"`,
        '```','Use ceTaskId from dist/repair-analysis/report-task.txt as SONAR_CE_TASK_ID. Never override the SCM revision.');
    }
    lines.push(`Worktree: ${tree(t)}`,`Sonar branch: ${branch(t.revision)}`,'## Proposed patch','```diff',patch,'```');
  }
  writeFileSync(`${dir}/review.md`,lines.join('\n\n'));
  return `${dir}/review.md`;
}
export function recover(t:Ticket) {
  const last = t.attempts.at(-1);
  if (last && last.durationMs===undefined && !t.revision) last.failure='Interrupted; previous worktree quarantined';
  if (t.revision) return 'gate';
  return t.attempts.length >= 3 ? 'exhausted' : 'attempt';
}
async function attempt(db:DatabaseSync,t:Ticket) {
  const a:Attempt = {number:t.attempts.length+1,started:Date.now(),checks:{},files:[]};
  t.attempts.push(a);
  const cwd = tree(t);
  save(db,t,'TRIAGED');
  try {
    prepare(cwd,t.base!,t.defect,a);
    save(db,t,'REPRODUCED');
    save(db,t,'ASSIGNED');
    save(db,t,'REPAIRING');
    const proposed = await propose(t.mode!,t.defect);
    a.workerMs = proposed.durationMs;
    t.mapping = proposed.mapping;
    save(db,t,'TESTING');
    t.revision = verify(cwd,t.base!,t.defect,a,t.mapping);
  } catch (error) {
    a.failure = error instanceof Error ? error.message : 'Repair failed';
    throw error;
  } finally { a.durationMs = Date.now()-a.started; }
}
function confirmCandidate(t:Ticket) {
  const attempt = t.attempts.at(-1);
  const checks = attempt?.checks;
  if (!t.revision || !t.base || checks?.before !== 'expected failure' ||
      !['build','lint','suite','replay + regression + v1 + malformed'].every(key=>checks[key]==='passed')) {
    throw new Blocked('Incomplete local repair checks');
  }
  verifyRevision(tree(t),t.base,t.revision,t.defect,t.mapping);
}
export async function quality(db:DatabaseSync,t:Ticket,check=sonar,confirm=confirmCandidate) {
  save(db,t,'QUALITY_CHECK');
  if (t.mode !== 'live') {
    t.gate='NOT_RUN';
    save(db,t,'BLOCKED','SIMULATED: real Tirion and Sonar analysis required for review');
    return;
  }
  confirm(t);
  const pr = process.env.HOMEGUARD_PR;
  const result = pr !== undefined && check === sonar
    ? await pullRequestGate(t.revision!,t.base!,pr)
    : await check(t.revision!,process.env.SONAR_TOKEN,process.env.SONAR_CE_TASK_ID);
  confirm(t);
  t.analysisId = result.analysisId;
  t.findings = result.findings;
  t.gate = result.passed ? 'OK' : 'ERROR';
  if (result.passed) save(db,t,'READY_FOR_REVIEW');
  else save(db,t,'FAILED','Sonar quality gate failed');
}
export async function repair(db:DatabaseSync,t:Ticket) {
  if (t.state==='READY_FOR_REVIEW' || t.state==='FAILED') return;
  try {
    t.base ??= git('.','rev-parse','HEAD').trim();
    if (git('.','rev-parse','HEAD').trim() !== t.base) throw new Blocked('Committed base changed; manual review required');
    while (recover(t)==='attempt') {
      try { await attempt(db,t); }
      catch (error) {
        if (error instanceof Blocked || t.attempts.length>=3) throw error;
        save(db,t,'TRIAGED',t.attempts.at(-1)?.failure);
      }
    }
    if (!t.revision) throw Error('Three-attempt limit reached');
    await quality(db,t);
  } catch (error) {
    if (t.state==='QUALITY_CHECK') t.gate='BLOCKED';
    save(db,t,error instanceof Blocked ? 'BLOCKED':'FAILED',error instanceof Error ? error.message : 'Unexpected failure');
  }
}
