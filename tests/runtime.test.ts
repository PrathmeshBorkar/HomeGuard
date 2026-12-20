import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { create, open, pending, round } from '../src/runtime.ts';
import { ollama } from '../src/agents.ts';

let dir: string;
let db: ReturnType<typeof open>;
afterEach(() => {
  vi.unstubAllGlobals();
  db.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

test('reopens a checkpoint after SENTINEL and runs only the outstanding agents', async () => {
  dir = mkdtempSync(join(tmpdir(), 'homeguard-'));
  const path = join(dir, 'test.sqlite');
  db = open(path);
  const shift = create(db, true);
  const completed: unknown[] = [];
  await expect(round(db, shift, (event, details) => {
    if (event === 'completed') completed.push(details.agent);
    if (event === 'checkpoint' && completed.length === 1) throw new Error('interrupted');
  })).rejects.toThrow();
  db.close();
  db = open(path);
  const saved = pending(db)!;
  expect(saved.id).toBe(shift.id);
  expect(saved.checkpoint?.completedNodeIds).toContain('security');
  await round(db, saved, (event, details) => {
    if (event === 'completed') completed.push(details.agent);
  });
  expect(completed).toEqual(['SENTINEL', 'KEEPER', 'SCOUT']);
  expect(pending(db)?.waiting).toBe(300000);
  expect(db.prepare('SELECT count(*) AS n FROM tasks').get()?.n).toBe(3);
});

test('local mode sends observations and downstream findings to loopback Ollama', async () => {
  db = open(':memory:');
  const generate = vi.fn(async (_url: string, options: RequestInit) => {
    const { format } = JSON.parse(String(options.body));
    return Response.json({ response: JSON.stringify(format.enum[0]) });
  });
  vi.stubGlobal('fetch', generate);
  await round(db, create(db, false), vi.fn());
  expect(generate).toHaveBeenCalledTimes(3);
  expect(generate).toHaveBeenNthCalledWith(1, 'http://127.0.0.1:11434/api/generate', expect.objectContaining({ body: expect.stringContaining('Non-loopback') }));
  expect(generate).toHaveBeenNthCalledWith(3, expect.any(String), expect.objectContaining({ body: expect.stringContaining('Compare interface counts') }));
});

test('rejects unsupported exposure claims before handoff', async () => {
  db = open(':memory:');
  vi.stubGlobal('fetch', async () => Response.json({ response: JSON.stringify('Firewall bypass confirmed') }));
  await expect(ollama('sentinel', 'Four interfaces')).rejects.toThrow('Unsupported follow-up');
});

test('enforces overnight limits and one active shift', () => {
  db = open(':memory:');
  for (const h of [NaN, Infinity, 5.9]) expect(() => create(db, false, h)).toThrow(/SHIFT_HOURS/);
  expect(() => create(db, false, 6, 0)).toThrow(/INTERVAL/);
  expect(create(db, false).remaining).toBe(28800000);
  expect(() => create(db, true)).toThrow(/resume/);
});
