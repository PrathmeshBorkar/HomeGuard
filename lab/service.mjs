import { createServer } from 'node:http';
import { createSocket } from 'node:dgram';
import { Resolver } from 'node:dns/promises';
import { readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';

const role = process.argv[2];
// An approved shift supplies an absolute expiry. Manual Phase 3 runs retain their own timer.
if (role === 'immich' && process.env.HG_PHOTO_UNTIL !== '0' && process.env.HG_PHOTO_UNTIL !== undefined) {
  const until = Number(process.env.HG_PHOTO_UNTIL);
  if (!Number.isSafeInteger(until) || until <= Date.now()) process.exit(0);
  setInterval(() => { if (Date.now() >= until) process.exit(0); }, 250);
}
process.on('SIGTERM', () => process.exit(0));
const read = path => JSON.parse(readFileSync(path,'utf8'));
const current = () => read('/current/state');
const records = { 'app.lab': 10, 'photos.lab': 11 };
// Authoritative fixture only: single IN A questions, no recursion or forwarding.
function serveDns() {
  const socket = createSocket('udp4');
  socket.on('message', (packet, peer) => {
    if (packet.length < 17 || packet.readUInt16BE(4) !== 1) return;
    for (const [name, last] of Object.entries(records)) {
      const question = Buffer.from(name.split('.').flatMap(label => [label.length, ...Buffer.from(label)]).concat([0,0,1,0,1]));
      if (!packet.subarray(12).equals(question)) continue;
      const ok = current().resolve;
      const header = Buffer.from([packet[0],packet[1],0x85,ok ? 0 : 3,0,1,0,Number(ok),0,0,0,0]);
      const answer = Buffer.from([192,12,0,1,0,1,0,0,0,1,0,4,192,0,2,last]);
      socket.send(Buffer.concat(ok ? [header,question,answer] : [header,question]),peer.port,peer.address);
    }
  });
  socket.bind(5353);
}
if (role === 'dns') serveDns();
async function lookup() {
  const resolver = new Resolver({ timeout: 500, tries: 1 });
  resolver.setServers(['127.0.0.1:5353']);
  return resolver.resolve4('app.lab').catch(() => []);
}

const file = '/backups/sample.txt';
const manifest = '/backups/manifest.json';
function backup(state) {
  const previous = existsSync(manifest) && read(manifest);
  if (!previous || previous.generation !== state.time || Date.now() - previous.written > 3600000) {
    const written = Date.now();
    const data = `Synthetic photo catalogue ${written}`;
    const sha256 = createHash('sha256').update(data).digest('hex');
    const created = written - (state.backup === 'stale' ? 172800000 : 0);
    if (state.backup === 'missing') rmSync(file,{force:true});
    else writeFileSync(file, state.backup === 'corrupt' ? data + '!' : data);
    writeFileSync(manifest, JSON.stringify({ generation: state.time, written, created, sha256 }));
  }
  return { ...read(manifest), data: existsSync(file) ? readFileSync(file,'utf8') : null };
}
function vps(state) {
  const snapshot = read('baseline.json');
  if (state.extra) snapshot.devices.push('unrecognized-tablet');
  if (state.changed) snapshot.firewall.push('allow lab guest');
  const logs = [
    { kind:'auth', failed:state.failures, seconds:60 },
    { kind:'connection', peer:'gateway', status:'connected' },
    { kind:'web', requests:state.requests, seconds:60, client:'192.0.2.25' }
  ];
  if (state.v2) logs.push(state.v2);
  if (state.malformed) logs.push('unsupported-v0');
  return { ...snapshot, logs, source:'Twingate VPS substitute', time:state.time };
}
async function measure(state) {
  switch (role) {
    case 'dns': return { answers: await lookup() };
    case 'backup': return backup(state);
    case 'vps': return vps(state);
    case 'immich': return { name:'Immich substitute', photos:12 };
    default: return { ready:state.ready, memoryPercent:state.memoryPercent };
  }
}
createServer(async (req,res) => {
  try {
    const state = current();
    const payload = await measure(state);
    if (role === 'app' && !state.ready && req.url !== '/snapshot') res.statusCode = 503;
    if (role === 'dns' && !payload.answers.length && req.url === '/health') res.statusCode = 503;
    const result = { role, version:'1.0.0', uptime:Math.floor(process.uptime()), ...payload };
    if (role === 'immich' || role === 'vps') console.log(JSON.stringify(result));
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify(result));
  } catch {
    res.writeHead(503).end('{}');
  }
}).listen(3000);
