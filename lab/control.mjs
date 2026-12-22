import { execFileSync } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import { executable } from '../src/tools.ts';
const compose = (...args) => execFileSync(executable('docker'),['compose','-p','homeguard-lab','-f','lab/compose.yaml',...args],{stdio:'inherit'});
const [name = 'mixed', start, duration] = process.argv.slice(2);
if (name === 'photos') {
  const times = [Number(start),Number(duration)];
  if (!times.every(n => Number.isInteger(n) && n >= 0 && n <= 86400) || !times[1]) throw Error('Use photos delaySeconds durationSeconds');
  await wait(times[0]*1000);
  compose('--profile','photos','up','-d','--wait','hg-immich');
  try { await wait(times[1]*1000); }
  finally { compose('--profile','photos','stop','hg-immich'); }
} else {
  compose('exec','-T','hg-simulator','node','simulator.mjs',name);
  await wait(500);
}
