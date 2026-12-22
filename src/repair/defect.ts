import { createHash, randomUUID } from 'node:crypto';
import { assess, type Evidence } from '../lab/collect.ts';

export const component = 'src/lab/collect.ts';
export const regression = 'tests/telemetry-v2.test.ts';
export const fingerprint = createHash('sha256').update(`${component}:authentication:v2:format`).digest('hex');
export function sanitize(value:unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const v = value as Record<string,unknown>;
  if (Object.keys(v).length !== 4 || v.schemaVersion !== 2 || v.event !== 'authentication' || v.windowSeconds !== 60) return;
  if (typeof v.failureCount !== 'number' || !Number.isSafeInteger(v.failureCount) || v.failureCount < 0) return;
  return {schemaVersion:2,event:'authentication',windowSeconds:60,failureCount:v.failureCount};
}
export function detect(e:Evidence,id:string,measured:number) {
  const source = e['vps/snapshot'];
  const logs = source?.body.logs;
  if (source?.status !== 200 || !Array.isArray(logs)) return;
  const sample = logs.map(sanitize).find(Boolean);
  if (!sample) return;
  // Replay one record, so a malformed neighbour cannot implicate a supported schema.
  const actual = assess({'vps/snapshot':{status:200,body:{...source.body,logs:[sample]}}},measured).sentinel;
  if (!actual.includes('format')) return;
  return {fingerprint,component,id:randomUUID(),evidenceId:id,at:new Date(measured).toISOString(),sample,
    expected:'v2 authentication: windowSeconds=60; failureCount nonnegative safe integer; alert at 5',
    actual:'format',rootCause:'checkRecord dispatches on v1 kind and cannot decode the v2 event and counter names.'};
}
export type Defect = NonNullable<ReturnType<typeof detect>>;
