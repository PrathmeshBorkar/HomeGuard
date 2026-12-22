import type { Evidence, Findings } from './collect.ts';

type Sample = { id:string; measured:number; findings:Findings; evidence:Evidence };
const mixed = ['auth','web','devices','firewall','app','dns','corrupt','format','pressure'];
const keys = [...mixed,'missing','stale'];
function expected(name:string) {
  if (name === 'healthy') return [];
  if (name === 'mixed') return mixed;
  if (name === 'schema-v2') return ['auth'];
  if (name === 'device') return ['devices'];
  return keys.includes(name) && name !== 'devices' ? [name] : null;
}

// A readiness 503 with a real payload is the simulator's intentional outage,
// unlike a gateway error (which assess also reports as app or DNS failure).
function observable(key:string, e:Evidence) {
  const ready = e['app/ready'];
  const dns = e['dns/snapshot'];
  switch (key) {
    case 'app': case 'pressure':
      if (![200,503].includes(ready?.status)) return false;
      return key === 'pressure' ? Number.isFinite(ready.body.memoryPercent) :
        ready.body.ready === false || (ready.body.ready === true &&
          e['app/health']?.status === 200 && e['app/snapshot']?.status === 200);
    case 'dns': return dns?.status === 200 && Array.isArray(dns.body.answers);
    case 'missing': case 'stale': case 'corrupt': {
      const backup = e['backup/snapshot'];
      return backup?.status === 200 && (backup.body.data === null ||
        (typeof backup.body.data === 'string' && typeof backup.body.sha256 === 'string' &&
          Number.isFinite(backup.body.created)));
    }
    default: {
      const vps = e['vps/snapshot'];
      if (vps?.status !== 200) return false;
      if (key === 'format') return true;
      if (key === 'devices' || key === 'firewall') return Array.isArray(vps.body[key]);
      const logs = vps.body.logs;
      return Array.isArray(logs) && logs.some(record => record?.kind === key &&
        record.seconds === 60 && Number.isFinite(record[key === 'auth' ? 'failed' : 'requests']));
    }
  }
}

type Episode = {
  key:string; onset:number; cleared:number|null; outcome:'tp'|'fn'|'unobservable';
  detectionMs:number|null; recoveryMs:number|null;
};

// Half-open shift and truth intervals. Keep the original onset for carry-in
// incidents, but don't infer when they were first noticed before this shift.
export function score(start:number, end:number, samples:Sample[], truth:{time:string; name:string}[]) {
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) throw Error('Invalid shift interval');
  const seen = new Set<string>();
  const observations = samples.filter(s => start <= s.measured && s.measured < end)
    .sort((a,b) => a.measured - b.measured).filter(s => {
      if (seen.has(s.id)) return false;
      seen.add(s.id);
      return true;
    });
  const changes = new Map<number,string[]|null>();
  for (const row of truth) {
    const time = Date.parse(row.time);
    if (Number.isFinite(time) && time < end) changes.set(time,expected(row.name));
  }
  const timeline = [...changes].sort(([a],[b]) => a-b);
  const episodes:Episode[] = [];
  const falsePositives:{key:string; measured:number}[] = [];
  let knownMs = 0;
  let matchedSamples = 0;
  let observableChecks = 0;
  let cursor = 0;
  const intervals = timeline.map(([time,active],i) => {
    const until = timeline[i+1]?.[0] ?? end;
    while (cursor < observations.length && observations[cursor].measured < time) cursor++;
    const first = cursor;
    while (cursor < observations.length && observations[cursor].measured < until) cursor++;
    if (active) {
      knownMs += Math.max(0,until - Math.max(start,time));
      matchedSamples += cursor - first;
    }
    return { time,until,active,observations:observations.slice(first,cursor) };
  });
  for (const key of keys) {
    let current:Episode|undefined;
    let recovering:Episode|undefined;
    let unexpected = false;
    for (const interval of intervals) {
      const { time,active } = interval;
      if (!active) {
        current = recovering = undefined;
        unexpected = false;
        continue;
      }
      if (active.includes(key)) {
        unexpected = false;
        recovering = undefined;
        if (!current) {
          current = { key,onset:time,cleared:null,outcome:'unobservable',detectionMs:null,recoveryMs:null };
        }
        if (interval.until > start && end > start && episodes.at(-1) !== current) episodes.push(current);
      } else if (current) {
        current.cleared = time;
        recovering = current.outcome === 'tp' ? current : undefined;
        current = undefined;
      }
      for (const { measured,findings,evidence } of interval.observations) {
        if (!observable(key,evidence)) continue;
        observableChecks++;
        const detected = findings.sentinel.includes(key) || findings.keeper.includes(key);
        if (current) {
          if (current.outcome === 'tp') continue;
          current.outcome = detected ? 'tp' : 'fn';
          if (detected && current.onset >= start) current.detectionMs = measured - current.onset;
        } else if (recovering && recovering.cleared !== null) {
          if (!detected) {
            recovering.recoveryMs = measured - recovering.cleared;
            recovering = undefined;
          }
        } else {
          if (detected && !unexpected) falsePositives.push({ key,measured });
          unexpected = detected;
        }
      }
    }
  }
  const count = (outcome:Episode['outcome']) => episodes.filter(e => e.outcome === outcome).length;
  return {
    tp:count('tp'), fp:falsePositives.length, fn:count('fn'), unobservable:count('unobservable'),
    coverage:{ durationMs:end-start, knownMs, samples:observations.length, matchedSamples,
      observableChecks, possibleChecks:matchedSamples * keys.length },
    episodes, falsePositives
  };
}
