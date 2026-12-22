import { describe, expect, it } from 'vitest';
import { score } from '../src/lab/score.ts';
import type { Evidence } from '../src/lab/collect.ts';

const change = (ms:number,name:string) => ({ time:new Date(ms).toISOString(), name });
const evidence:Evidence = {
  'vps/snapshot':{ status:200, body:{ devices:[],firewall:[],logs:[
    { kind:'auth',failed:14,seconds:60 }, { kind:'web',requests:220,seconds:60 },'unsupported-v0'
  ] } },
  'app/ready':{ status:503,body:{ ready:false,memoryPercent:96 } },
  'dns/snapshot':{ status:200,body:{ answers:[] } },
  'backup/snapshot':{ status:200,body:{ data:'bad',sha256:'hash',created:0 } }
};
const sample = (measured:number,keys:string[],sensors:Evidence = evidence) => ({
  id:String(measured),measured,evidence:sensors,findings:{ sentinel:keys,keeper:[],uptime:null }
});

describe('post-shift event scoring', () => {
  it('expands mixed into nine signals and merges continuous device drift', () => {
    const keys = ['auth','web','devices','firewall','app','pressure','format','dns','corrupt'];
    const result = score(0,100,[sample(10,keys),sample(25,['devices'])],
      [change(20,'device'),change(0,'mixed')]);
    expect(result).toMatchObject({ tp:9,fp:0,fn:0,unobservable:0 });
    expect(result.episodes.find(e => e.key === 'devices')).toMatchObject({ onset:0,cleared:null });
  });

  it('deduplicates samples and incidents and waits for observable recovery', () => {
    const hit = sample(12,['auth']);
    const result = score(0,100,[sample(33,[]),hit,hit,sample(18,['auth']),sample(21,[],{}),
      sample(23,['auth']),sample(40,['auth']),sample(42,['auth'])],
      [change(10,'auth'),change(20,'healthy')]);
    expect(result).toMatchObject({ tp:1,fp:1,fn:0,coverage:{ samples:7,knownMs:90 },
      episodes:[{ detectionMs:2,recoveryMs:13 }],falsePositives:[{ key:'auth',measured:40 }] });
  });

  it('distinguishes missed events, unavailable sensors, and unsampled intervals', () => {
    const result = score(0,100,[sample(1,[]),sample(23,['dns','app'],{
      'dns/snapshot':{ status:502,body:{} },'app/ready':{ status:503,body:{} }
    })],[change(0,'web'),change(20,'dns'),change(30,'missing')]);
    expect(result).toMatchObject({ tp:0,fn:1,fp:0,unobservable:2,
      coverage:{ observableChecks:11,possibleChecks:22 } });
  });

  it('uses half-open boundaries and does not time carry-in detection', () => {
    const result = score(10,30,[sample(9,['web']),sample(10,['auth']),sample(20,[]),sample(30,['dns'])],
      [change(0,'web'),change(5,'auth'),change(20,'healthy'),change(30,'dns')]);
    expect(result).toMatchObject({ tp:1,fp:0,fn:0,unobservable:0,coverage:{ samples:2,knownMs:20 },
      episodes:[{ onset:5,detectionMs:null,recoveryMs:0 }] });
  });

  it('never assumes healthy before truth or during unknown states', () => {
    const samples = [sample(1,['auth']),sample(15,['web']),sample(25,['dns'])];
    expect(score(0,30,samples,[])).toMatchObject({ fp:0,coverage:{ matchedSamples:0,knownMs:0 } });
    expect(score(0,30,samples,[change(10,'healthy'),change(20,'unknown')]))
      .toMatchObject({ fp:1,coverage:{ matchedSamples:1,knownMs:10 } });
  });
});
