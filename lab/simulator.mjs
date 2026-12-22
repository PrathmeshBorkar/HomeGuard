import { appendFileSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { createServer } from 'node:http';

const cases = ['auth','web','device','firewall','app','dns','missing','stale','corrupt','format','pressure'];
const manual = process.argv[2];
if (manual) {
  if (![...cases,'healthy','mixed','auto','schema-v2'].includes(manual)) throw Error('Unknown lab case');
  writeFileSync('/truth/request.tmp', manual);
  renameSync('/truth/request.tmp','/truth/request');
  process.exit(0);
}
let seed = Number(process.env.LAB_SEED);
const seconds = Number(process.env.LAB_SECONDS);
if (!Number.isSafeInteger(seed) || !Number.isInteger(seconds) || seconds < 5 || seconds > 86400) throw Error('Invalid seed or interval');
function random() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
}
function publish(name) {
  const time = new Date().toISOString();
  const active = key => name === key || (name === 'mixed' && !['stale','missing'].includes(key));
  const state = {
    v2: name === 'schema-v2' ? JSON.parse(readFileSync('auth-v2.json','utf8')) : undefined,
    time, failures: active('auth') ? 14 : 0, requests: active('web') ? 220 : 2,
    extra: active('device'), changed: active('firewall'), ready: !active('app'),
    resolve: !active('dns'), backup: ['missing','stale','corrupt'].find(active) ?? 'ok',
    malformed: active('format'), memoryPercent: active('pressure') ? 96 : 35
  };
  writeFileSync('/current/temp', JSON.stringify(state));
  renameSync('/current/temp','/current/state');
  appendFileSync('/truth/history.jsonl', JSON.stringify({ time, name }) + '\n');
}
let timer;
function schedule(name) {
  clearTimeout(timer);
  publish(name);
  timer = setTimeout(() => schedule(name === 'healthy' ? cases[Math.floor(random()*cases.length)] : 'healthy'), seconds * (750 + 500 * random()));
}
schedule('healthy');
createServer((_, res) => res.end('ok')).listen(3000);
setInterval(async () => {
  const { existsSync, unlinkSync } = await import('node:fs');
  if (!existsSync('/truth/request')) return;
  const name = readFileSync('/truth/request','utf8');
  unlinkSync('/truth/request');
  clearTimeout(timer);
  if (name === 'auto') schedule('healthy');
  else publish(name);
}, 200);
