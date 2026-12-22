import { performance } from 'node:perf_hooks';
import { workerData } from 'node:worker_threads';
import { mkdirSync } from 'node:fs';
import { databasePath, directory } from './report.ts';
import { research } from './scout.ts';
import { storage } from './github.ts';

mkdirSync(directory,{recursive:true});
const db = storage(databasePath);
try {
  const {id,lab,offline,ms} = workerData;
  const remaining = Math.floor(ms - 1000 - (performance.now() - (workerData.started ?? performance.now())));
  if (remaining>0) await research(db,id,lab,{offline,signal:AbortSignal.timeout(remaining)});
} finally { db.close(); }
