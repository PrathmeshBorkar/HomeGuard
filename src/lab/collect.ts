import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const baseline = JSON.parse(readFileSync('lab/baseline.json','utf8'));
type Fields = Record<string, unknown>;
export type Probe = { status: number; body: Fields; raw?: string };
export type Evidence = Record<string, Probe>;
const endpoints = ['health','app/health','app/ready','app/snapshot','vps/snapshot','backup/snapshot','dns/snapshot'];
function object(value: unknown): value is Fields {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
async function probe(url: string): Promise<Probe> {
  let raw = '';
  let status = 0;
  try {
    const res = await fetch(url, { redirect:'error', signal:AbortSignal.timeout(4000) });
    status = res.status;
    raw = (await res.text()).slice(0,32768);
    const body = JSON.parse(raw);
    if (object(body)) return { status, body };
  } catch { /* Preserve truncated unsupported responses, including gateway errors. */ }
  return { status, raw, body:{} };
}
export async function collect(photos = process.env.LAB_PHOTOS === '1', port = Number(process.env.LAB_PORT ?? 18080)): Promise<Evidence> {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid LAB_PORT');
  const paths = photos ? [...endpoints,'immich/health'] : endpoints;
  return Object.fromEntries(await Promise.all(paths.map(async path => [path,await probe(`http://127.0.0.1:${port}/${path}`)])));
}

function backupIssue({ data, created, sha256 }: Fields, now: number) {
  if (data === null) return 'missing';
  if (typeof data !== 'string' || !Number.isSafeInteger(created) || typeof created !== 'number' || created > now + 60000 || typeof sha256 !== 'string') return 'invalid';
  if (createHash('sha256').update(data).digest('hex') !== sha256) return 'corrupt';
  if (now - created > 86400000) return 'stale';
  return '';
}

function checkRecord(entry: unknown, issues: string[]) {
  if (!object(entry)) return issues.push('format');
  if ('schemaVersion' in entry) {
    if (Object.keys(entry).length !== 4 || entry.schemaVersion !== 2 || entry.event !== 'authentication'
      || entry.windowSeconds !== 60 || !Object.hasOwn(entry,'failureCount')) return issues.push('format');
    return checkRecord({kind:'auth',seconds:entry.windowSeconds,failed:entry.failureCount},issues);
  }
  if (entry.kind === 'connection' && typeof entry.peer === 'string') return;
  if (entry.kind !== 'auth' && entry.kind !== 'web') return issues.push('format');
  const count = entry.kind === 'auth' ? entry.failed : entry.requests;
  if (entry.seconds !== 60 || typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) {
    return issues.push('format');
  }
  if (count >= (entry.kind === 'auth' ? 5 : 100)) issues.push(entry.kind);
}

function security(snapshot: Fields, issues: string[]) {
  for (const key of ['devices','firewall','services']) {
    const list = snapshot[key];
    if (!Array.isArray(list) || !list.every(item => typeof item === 'string')) issues.push('format');
    else {
      const compare = (a: string, b: string) => a.localeCompare(b);
      const expected: string[] = baseline[key];
      if (JSON.stringify(list.toSorted(compare)) !== JSON.stringify(expected.toSorted(compare))) issues.push(key);
    }
  }
  const logs = snapshot.logs;
  if (!Array.isArray(logs)) return issues.push('format');
  for (const entry of logs) checkRecord(entry,issues);
}
export const guidance: Record<string,string> = {
  auth:'At least five failed logins/min. Review synthetic auth records.',
  web:'At least 100 requests/min. Check client rate for possible automation.',
  devices:'Device inventory differs. Confirm ownership.', firewall:'Firewall drift. Compare with approved rules.',
  services:'Service inventory differs. Verify expected inventory.', format:'Unsupported telemetry. Inspect raw records.',
  vps:'VPS telemetry unavailable. Check producer health.', nginx:'Gateway unavailable. Check lab port.',
  app:'App unavailable or not ready. Check readiness and uptime.', dns:'DNS answer missing or wrong. Verify app.lab.',
  pressure:'Synthetic memory at least 90%. Compare next sample.', immich:'Photo substitute unavailable. Verify profile.',
  missing:'Backup missing. Review generation.', stale:'Backup older than 24 hours. Verify schedule.',
  corrupt:'SHA-256 mismatch. Validate a known-good copy.', invalid:'Invalid backup manifest. Check timestamp and digest.',
  backup:'Backup telemetry unavailable. Verify storage service.'
};
export function assess(e: Evidence, now: number) {
  const sentinel: string[] = [];
  const keeper: string[] = [];
  const good = (path:string) => e[path]?.status === 200;
  if (good('vps/snapshot')) security(e['vps/snapshot'].body,sentinel);
  else sentinel.push('vps');
  if (!good('health') || e.health.body.ok !== true) keeper.push('nginx');
  const app = e['app/ready']?.body;
  if (!good('app/health') || !good('app/ready') || app?.ready !== true || !good('app/snapshot')) keeper.push('app');
  if (typeof app?.memoryPercent === 'number' && app.memoryPercent >= 90) keeper.push('pressure');
  if (e['immich/health'] && !good('immich/health')) keeper.push('immich');
  const answers = e['dns/snapshot']?.body.answers;
  if (!good('dns/snapshot') || !Array.isArray(answers) || answers.length !== 1 || answers[0] !== '192.0.2.10') keeper.push('dns');
  const issue = good('backup/snapshot') ? backupIssue(e['backup/snapshot'].body,now) : 'backup';
  if (issue) keeper.push(issue);
  const uptime = e['app/snapshot']?.body.uptime;
  return { sentinel:[...new Set(sentinel)], keeper, uptime: typeof uptime === 'number' ? uptime : null };
}
export type Findings = ReturnType<typeof assess>;
