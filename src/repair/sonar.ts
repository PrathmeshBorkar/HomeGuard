import { Blocked } from './worker.ts';

export const project = 'PrathmeshBorkar_HomeGuard';
export const organization = 'prathmeshborkar';
const repository = 'PrathmeshBorkar/HomeGuard';
const sonarAppId = 12526;

// Only public GitHub requests. Never forward credentials to the Checks API.
async function github(path:string, request:typeof fetch) {
  try {
    const response = await request(`https://api.github.com/repos/${repository}/${path}`, {
      redirect:'error', signal:AbortSignal.timeout(15000)
    });
    if (!response.ok) throw new Blocked(`GitHub HTTP ${response.status}. Retry after checking the PR and rate limit.`);
    return await response.json();
  } catch (error) {
    if (error instanceof Blocked) throw error;
    throw new Blocked('GitHub verification unavailable');
  }
}

export async function pullRequestGate(revision:string, base:string, number:string, request=fetch) {
  if (!/^[1-9]\d*$/.test(number)) throw new Blocked('Invalid HomeGuard pull request number');
  const head = branch(revision);
  async function confirmPull() {
    const pr = await github(`pulls/${number}`,request);
    if (String(pr?.number)!==number || pr.state!=='open' || pr.head?.repo?.full_name!==repository ||
        pr.head.ref!==head || pr.head.sha!==revision || pr.base?.repo?.full_name!==repository ||
        pr.base.ref!=='main' || pr.base.sha!==base) {
      throw new Blocked('Expected an open HomeGuard PR for the tested candidate and main base');
    }
  }
  await confirmPull();
  const result = await github(`commits/${revision}/check-runs?app_id=${sonarAppId}&filter=latest`, request);
  const runs = Array.isArray(result?.check_runs) ? result.check_runs : [];
  const matches = runs.filter((run:{name:string})=>run.name==='SonarCloud Code Analysis');
  if (matches.length!==1) throw new Blocked('Waiting for an unambiguous SonarCloud check');
  const check = matches[0];
  if (check.app?.id!==sonarAppId || check.head_sha!==revision || check.status!=='completed' ||
      !Number.isSafeInteger(check.id) || !URL.canParse(check.details_url)) {
    throw new Blocked('Incomplete or mismatched SonarCloud check');
  }
  const url = new URL(check.details_url);
  if (url.origin!=='https://sonarcloud.io' || url.searchParams.get('id')!==project ||
      url.searchParams.get('pullRequest')!==number) throw new Blocked('Sonar check belongs to a different project or PR');
  const passed = check.conclusion==='success' && check.output?.title==='Quality Gate passed';
  const failed = check.conclusion==='failure' && check.output?.title==='Quality Gate failed';
  if (!passed && !failed) throw new Blocked('No definitive Sonar quality gate result');
  await confirmPull();
  return {analysisId:undefined, passed, findings:{source:'github-check',checkId:check.id,
    pullRequest:number,revision,detailsUrl:url.href,title:check.output.title}};
}
export function branch(revision:string) {
  if (!/^[a-f0-9]{40}$/.test(revision)) throw new Blocked('Invalid repair revision');
  return `repair-${revision}`;
}
export async function sonar(revision:string,token:string|undefined,taskId:string|undefined,request=fetch) {
  if (!token) throw new Blocked('SONAR_TOKEN missing; quality gate not verified');
  if (!taskId || !/^[\w-]+$/.test(taskId)) throw new Blocked('Missing SONAR_CE_TASK_ID from a supported repair branch scan');
  const name = branch(revision);
  async function api(endpoint:string,query:Record<string,string>) {
    const url = new URL(`/api/${endpoint}`,'https://sonarcloud.io');
    url.search = new URLSearchParams(query).toString();
    try {
      const response = await request(url,{headers:{Authorization:`Bearer ${token}`},redirect:'error',signal:AbortSignal.timeout(15000)});
      if (!response.ok) throw new Blocked(`Sonar ${endpoint}: HTTP ${response.status}; verify permissions and branch capability`);
      return await response.json();
    } catch (error) {
      if (error instanceof Blocked) throw error;
      throw new Blocked(`Sonar ${endpoint} unavailable or invalid`);
    }
  }
  const {task} = await api('ce/task',{id:taskId});
  if (task?.componentKey !== project || task.id !== taskId || task.status !== 'SUCCESS' || !task.analysisId || task.branch !== name || task.pullRequest !== undefined) {
    throw new Blocked('No successful compute task for this repair branch and project');
  }
  const {branches} = await api('project_branches/list',{project});
  if (!Array.isArray(branches) || !branches.some(b=>b.name===name && b.isMain===false)) throw new Blocked('Non-main repair branch not found; check plan and scanner mode');
  async function confirm() {
    const {analyses} = await api('project_analyses/search',{project,branch:name,ps:'1'});
    const analysis = analyses?.[0];
    if (analysis?.key !== task.analysisId || analysis.revision !== revision) throw new Blocked('Analysis ID or candidate revision mismatch');
  }
  await confirm();
  const {projectStatus} = await api('qualitygates/project_status',{analysisId:task.analysisId});
  if (!['OK','ERROR'].includes(projectStatus?.status) || !Array.isArray(projectStatus.conditions) || !projectStatus.conditions.length || projectStatus.ignoredConditions === true) throw new Blocked('Missing or incomplete quality gate');
  const {issues,total} = await api('issues/search',{componentKeys:project,branch:name,resolved:'false',ps:'100'});
  if (!Array.isArray(issues)) throw new Blocked('Issue data unavailable');
  await confirm();
  return {analysisId:task.analysisId as string,passed:projectStatus.status==='OK',findings:{conditions:projectStatus.conditions,total,
    issues:issues.map(({key,rule,severity,component,line})=>({key,rule,severity,component,line}))}};
}
