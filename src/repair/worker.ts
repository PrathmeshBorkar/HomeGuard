import { CommandSubagentRunner, LocalSandbox } from '@future-agi/omega-core';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { sanitize, type Defect } from './defect.ts';
import type { Mode } from './store.ts';

export class Blocked extends Error {}
const model = 'qwen3.5:9b';

// Compile a closed three-expression patch language; no arbitrary statements or paths.
export function adapter(value:unknown) {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 3) throw Error('Invalid patch shape');
  const v = value as Record<string,unknown>;
  if ((v.kind !== "'auth'" && v.kind !== '"auth"') || v.seconds !== 'entry.windowSeconds' || v.failed !== 'entry.failureCount') {
    throw Error('Rejected parser mapping');
  }
  return `  if ('schemaVersion' in entry) {
    if (Object.keys(entry).length !== 4 || entry.schemaVersion !== 2 || entry.event !== 'authentication'
      || entry.windowSeconds !== 60 || !Object.hasOwn(entry,'failureCount')) return issues.push('format');
    return checkRecord({kind:${v.kind},seconds:${v.seconds},failed:${v.failed}},issues);
  }`;
}
export function insertAdapter(source:string,mapping:unknown) {
  const anchor = "  if (entry.kind === 'connection'";
  if (source.split(anchor).length !== 2) throw new Blocked('Parser anchor changed; manual triage required');
  const newline = source.includes('\r\n') ? '\r\n' : '\n';
  return source.replace(anchor,adapter(mapping).replaceAll('\n',newline)+newline+anchor);
}
export function validateWorker(status:string,stdout:string) {
  if (status === 'timed_out') throw Error('Worker timeout');
  if (status !== 'succeeded') throw new Blocked(`Coding worker ${status}; check Tirion CLI and provider configuration`);
  try { return JSON.parse(stdout) as unknown; } catch { throw Error('Worker returned invalid JSON'); }
}
export async function propose(mode:Mode,defect:Defect,timeoutMs=150000) {
  const sample = sanitize(defect.sample);
  if (!sample) throw Error('Invalid evidence');
  const root = mkdtempSync(join(tmpdir(),'hg-worker-'));
  const env:Record<string,string> = {
    TIRION_DISABLE_TELEMETRY:'1', TIRION_DISABLE_TRACE_UPLOADS:'1',
    HOME:root, USERPROFILE:root, TIRION_HOME:join(root,'settings'), TIRION_BUILD_PROVIDER_PROFILE:'ollama',
    TIRION_BUILD_BASE_MODEL:model, OLLAMA_BASE_URL:'http://127.0.0.1:11434/api', OLLAMA_NUM_CTX:'16384'
  };
  for (const key of ['SystemRoot']) {
    const value = process.env[key];
    if (value) env[key] = value;
  }
  const sandbox = new LocalSandbox({mode:'local',root,inheritEnv:false,env,timeoutMs});
  const prompt = `SCOUT delegates a TypeScript telemetry adapter. Produce JSON mapping v1 object keys to TypeScript expression strings only. The input variable is entry. Valid v2 sample: ${JSON.stringify(sample)}. The old parser requires kind (literal 'auth' including single quotes), seconds (window in seconds), failed (failure count). Use direct entry.property expressions, no constants for counters. Validation and tests are immutable. No commands. The exact output shape is {"kind":"'auth'","seconds":"entry.<field>","failed":"entry.<field>"}. Replace each <field> with the appropriate field name. Output raw JSON only, no Markdown or explanations.`;
  const live = mode === 'live';
  try {
    const result = await new CommandSubagentRunner().run({
      task:prompt, stdin:prompt, parent:{agentId:'scout',runId:defect.id},sandbox,traceValueFree:true,
      profile:{id:live?'tirion':'simulated',name:live?'Tirion':'SIMULATED adapter',runtime:'code-agent',
        command:live?'tirion':process.execPath,timeoutMs,
        args:live ? ['--prompt','-','--deny-tool','*','--prompt-permission-mode','fail-on-ask','--ephemeral',
          '--timeout','120','--format','text','--no-memory-auto-save']
          : [resolve('lab/fixtures/simulated-worker.mjs')]}
    });
    if (result.timedOut || result.exitCode===143) throw Error('Worker timeout or termination');
    if (result.status==='failed') {
      const categories = ['provider','authentication','permission','model','network','configuration','timeout','sandbox','unrecognized','not found','setup'];
      const hints = categories.filter(key=>result.stderr.toLowerCase().includes(key));
      throw new Blocked(`Worker exit ${result.exitCode} after ${result.durationMs} ms: ${hints.join(', ') || 'no usable output'}`);
    }
    const mapping = validateWorker(result.status,result.stdout);
    adapter(mapping);
    return {mapping,durationMs:result.durationMs};
  } finally {
    await sandbox.dispose();
    try { rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:200}); }
    catch { console.warn('Worker temporary directory still locked:',root); }
  }
}
