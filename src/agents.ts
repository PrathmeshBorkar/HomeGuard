import { agent } from '@future-agi/omega-sdk';
import { agentStep, defineWorkflow, inputStep, outputStep } from '@future-agi/omega-core';
import { freemem, totalmem, uptime, networkInterfaces } from 'node:os';

export const sentinel = agent({
  id: 'sentinel', name: 'SENTINEL', model: 'sentinel', tools: [],
  instructions: 'Review local inventory and suspicious events. Flag firewall review needs; never assume firewall state. Give KEEPER one concise defensive finding.'
}).spec;
export const keeper = agent({
  id: 'keeper', name: 'KEEPER', model: 'keeper', tools: [],
  instructions: 'Assess host health and recovery signals. Consider Docker, service, backup and DNS evidence only if supplied. Return a concise read-only finding to SCOUT.'
}).spec;
export const scout = agent({
  id: 'scout', name: 'SCOUT', model: 'scout', tools: [],
  instructions: 'Lead the shift. Prioritize findings and propose research or defect assignments for human review. Report in at most three sentences. No actions are authorized.'
}).spec;
export const agents = [sentinel, keeper, scout];
export const workflow = defineWorkflow({
  id: 'homeguard', name: 'HomeGuard round', steps: [
    inputStep(),
    agentStep('security', sentinel, { input: 'SCOUT requests inventory review: {{input.security}}' }),
    agentStep('health', keeper, { input: 'Health: {{input.health}}. SENTINEL reports: {{nodes.security.content}}' }),
    agentStep('brief', scout, { input: 'SENTINEL: {{nodes.security.content}}. KEEPER: {{nodes.health.content}}' }),
    outputStep('final', { inputFrom: 'nodes.brief.content' })
  ]
}).workflow;

export function observe(offline: boolean) {
  if (offline) return { security: 'Fixture: 7 failed logins', health: 'Fixture: backup overdue' };
  const interfaces = Object.values(networkInterfaces()).filter(list => list?.some(a => !a.internal));
  return {
    security: `Non-loopback interfaces: ${interfaces.length}; IPv4 addresses on those interfaces: ${interfaces.flat().filter(a => a && !a.internal && a.family === 'IPv4').length}`,
    health: `Uptime seconds: ${Math.floor(uptime())}; free RAM percent: ${Math.round(100 * freemem() / totalmem())}`
  };
}

export function fixture(role: string, prompt: string) {
  if (role === 'sentinel' && prompt.includes('failed logins')) return 'Review login burst';
  if (role === 'keeper' && prompt.includes('login burst') && prompt.includes('backup overdue')) return 'Backup overdue alongside login burst';
  if (role === 'scout' && prompt.includes('Backup overdue alongside')) return 'P1: investigate login burst. P2: verify backup.';
  throw new Error('Missing fixture handoff');
}

// Until we collect traffic and firewall evidence, a model may suggest a
// follow-up check, but only the collector can supply facts for the handoff.
const followUps: Record<string, string[]> = {
  sentinel: ['Compare interface counts with the next sample.', 'Collect firewall policy before assessing exposure.'],
  keeper: ['Track free memory across rounds.', 'Compare uptime with the next sample.'],
  scout: ['Review the memory trend in the morning.', 'Review inventory changes in the morning.']
};

export async function ollama(role: string, prompt: string, choices = followUps[role], researchSignal?:AbortSignal) {
  const goal = researchSignal ? 'Select the best project for the observed needs and available resources. Do not install anything.' : 'Select one routine follow-up from the allowed options.';
  const system = `${goal} Return the selected text as a JSON string. Options: ${JSON.stringify(choices)}`;
  const response = await fetch('http://127.0.0.1:11434/api/generate', {
    method: 'POST', redirect: 'error', signal: researchSignal ?? AbortSignal.timeout(60000),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'qwen3.5:9b', system, prompt, format: { type: 'string', enum: choices },
      stream: false, think: false, options: { num_predict: 80 } })
  });
  if (!response.ok) throw new Error(`Ollama HTTP ${response.status}`);
  const data = await response.json();
  if (typeof data.response !== 'string' || !data.response.trim()) throw new Error('Empty Ollama response');
  let choice: unknown;
  try {
    choice = JSON.parse(data.response);
  } catch {
    throw new Error('Invalid Ollama response format');
  }
  if (typeof choice !== 'string' || !choices.includes(choice)) throw new Error('Unsupported follow-up');
  return choice;
}
