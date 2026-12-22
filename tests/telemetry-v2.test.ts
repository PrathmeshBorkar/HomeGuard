import { expect, test } from 'vitest';
import { assess } from '../src/lab/collect.ts';
import { readFileSync } from 'node:fs';
const sample = {"schemaVersion":2,"event":"authentication","windowSeconds":60,"failureCount":9};
const baseline = JSON.parse(readFileSync('lab/baseline.json','utf8'));
function parse(record:unknown) {
  return assess({'vps/snapshot':{status:200,body:{...baseline,logs:[record]}}},0).sentinel;
}
test('replay sanitized v2',()=>expect(parse(sample)).toEqual(['auth']));
test('v1 and malformed remain enforced',()=>{
  expect(parse({kind:'auth',seconds:60,failed:7})).toEqual(['auth']);
  expect(parse({kind:'web',seconds:60,requests:120})).toEqual(['web']);
  for (const invalid of [null,'unsupported-v0',{kind:'auth',seconds:60,failed:-1},
    {...sample,windowSeconds:30},{...sample,event:'other'},{...sample,schemaVersion:3},
    {...sample,extra:'unknown'},{...sample,failureCount:'9'},{...sample,failureCount:1.5}]) {
    expect(parse(invalid)).toEqual(['format']);
  }
});
test('v2 threshold boundaries',()=>{
  expect(parse({...sample,failureCount:4})).toEqual([]);
  expect(parse({...sample,failureCount:5})).toEqual(['auth']);
});
