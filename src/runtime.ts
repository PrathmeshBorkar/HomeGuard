import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { AgentWorkflowRunner, OmegaRuntime, ProviderRegistry, type AgentWorkflowCheckpoint } from '@future-agi/omega-core';
import { agents, fixture, observe, ollama, workflow } from './agents.ts';

export interface Shift {
  id: string;
  offline: boolean;
  durationMs?: number;
  remaining: number;
  interval: number;
  round: number;
  sample?: ReturnType<typeof observe>;
  checkpoint?: AgentWorkflowCheckpoint;
  waiting?: number;
  done?: boolean;
}

export function open(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA locking_mode=EXCLUSIVE; PRAGMA synchronous=FULL;
    BEGIN EXCLUSIVE;
    CREATE TABLE IF NOT EXISTS shifts(id TEXT PRIMARY KEY, state TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY, shift TEXT, role TEXT, result TEXT, created TEXT);
    COMMIT;`);
  return db;
}

export function save(db: DatabaseSync, s: Shift) {
  db.prepare('INSERT OR REPLACE INTO shifts VALUES (?, ?)').run(s.id, JSON.stringify(s));
}

export function pending(db: DatabaseSync): Shift | undefined {
  const row = db.prepare("SELECT state FROM shifts WHERE json_extract(state,'$.done') IS NULL").get();
  return row && JSON.parse(String(row.state));
}

export function create(db: DatabaseSync, offline: boolean, hours = 8, seconds = 300): Shift {
  if (!Number.isFinite(hours) || hours < 6 || hours > 168) throw new Error('SHIFT_HOURS must be 6–168');
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > 3600) throw new Error('INTERVAL_SECONDS must be 1–3600');
  if (pending(db)) throw new Error('Unfinished shift: use resume');
  const durationMs = Math.ceil(hours * 3600000);
  const s = { id: randomUUID(), offline, durationMs, remaining: durationMs, interval: seconds * 1000, round: 1 };
  save(db, s);
  return s;
}

type Log = (event: string, details: Record<string, unknown>) => void;

async function analyze(role: string, prompt: string, log: Log, task: string) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      return await ollama(role, prompt);
    } catch (error) {
      log('model_error', { task, attempt, reason: error instanceof Error ? error.message : 'Unknown error' });
      if (attempt < 3) await delay(500 * attempt);
    }
  }
  return `${role}: Ollama unavailable; review captured observations manually.`;
}

type Reason = (role: string, prompt: string) => Promise<string>;

export async function round(db: DatabaseSync, s: Shift, log: Log, reason?: Reason) {
  const started = performance.now();
  s.sample ??= observe(s.offline);
  save(db, s);
  const providers = new ProviderRegistry();
  for (const spec of agents) {
    const task = `${s.id}:${s.round}:${spec.id}`;
    providers.register({
      id: spec.model, supports: ['text'],
      async generate(request) {
        const existing = db.prepare('SELECT result FROM tasks WHERE id=?').get(task);
        if (existing) return { content: String(existing.result) };
        const prompt = JSON.stringify(request.messages.filter(m => m.role === 'user').map(m => m.content));
        const finding = { sentinel: s.sample?.security, keeper: s.sample?.health,
          scout: 'Inventory only. Firewall exposure and service health are unverified.' }[spec.id];
        const original = async () => s.offline ? fixture(spec.id, prompt)
          : `${finding} | ${await analyze(spec.id, prompt, log, task)}`;
        const content = reason ? await reason(spec.id, prompt) : await original();
        db.prepare('INSERT INTO tasks VALUES (?,?,?,?,?)').run(task, s.id, spec.name, content, new Date().toISOString());
        log('completed', { task, agent: spec.name, content });
        return { content };
      }
    });
  }
  const runner = new AgentWorkflowRunner({
    runtime: new OmegaRuntime({ providers }), agents, durability: 'sync',
    onCheckpoint(checkpoint) {
      if (checkpoint.phase !== 'after_superstep') return;
      s.checkpoint = checkpoint;
      save(db, s);
      log('checkpoint', { step: checkpoint.superstep });
    }
  });
  const input = { input: s.sample };
  const result = s.checkpoint ? await runner.resume(workflow, input, { checkpoint: s.checkpoint }) : await runner.run(workflow, input);
  if (result.status !== 'succeeded') throw new Error(`Omega ${result.status}: ${JSON.stringify(result.steps.at(-1)?.error)}`);
  log('observations', s.sample);
  delete s.checkpoint;
  delete s.sample;
  s.remaining = Math.max(0, s.remaining - Math.floor(performance.now() - started));
  s.waiting = Math.min(s.interval, s.remaining);
  save(db, s);
}
