import { DatabaseSync } from 'node:sqlite';
import { catalog, source, type Project } from './catalog.ts';

export function storage(path:string) {
  const db = new DatabaseSync(path);
  db.exec(`CREATE TABLE IF NOT EXISTS cache(key TEXT PRIMARY KEY, at INTEGER, data TEXT);
    CREATE TABLE IF NOT EXISTS research(id TEXT PRIMARY KEY, at INTEGER, data TEXT);
    CREATE TABLE IF NOT EXISTS activity(id TEXT, at INTEGER, agent TEXT, event TEXT)`);
  return db;
}
const day = 86400000;
function cached(db:DatabaseSync,key:string) {
  const row = db.prepare('SELECT at,data FROM cache WHERE key=?').get(key);
  return row && {at:Number(row.at),data:JSON.parse(String(row.data))};
}
function store(db:DatabaseSync,key:string,data:unknown,now:number) {
  db.prepare('INSERT OR REPLACE INTO cache VALUES (?,?,?)').run(key,now,JSON.stringify(data));
}
function safe(value:unknown) {
  return typeof value === 'string' && value.trim() ? value.slice(0,300) : 'unknown';
}
function throttle(db:DatabaseSync,response:Response,now:number) {
  const h = response.headers;
  if (![403,429].includes(response.status) && h.get('x-ratelimit-remaining')!=='0') return;
  const reset = Number(h.get('x-ratelimit-reset')) * 1000;
  const retry = Number(h.get('retry-after')) * 1000;
  store(db,'pause',Math.max(now+60000,reset || 0,now+(retry || 0)),now);
}
export interface Options {offline:boolean; signal:AbortSignal; request?:typeof fetch}
async function endpoint(db:DatabaseSync,repo:string,release:boolean,opt:Options) {
  const key = repo+(release?'/releases/latest':'');
  const previous = cached(db,key);
  const now = Date.now();
  const fresh = previous && now-previous.at < day;
  const fallback = {data:previous?.data,via:previous ? (fresh?'cached':'cached (stale)') : 'curated',at:previous?.at};
  if (fresh || opt.offline || cached(db,'pause')?.data > now) return fallback;
  try {
    const response = await (opt.request ?? fetch)(`https://api.github.com/repos/${key}`,{
      method:'GET',redirect:'error',credentials:'omit',headers:{'User-Agent':'HomeGuard-SCOUT',Accept:'application/vnd.github+json'},
      signal:AbortSignal.any([opt.signal,AbortSignal.timeout(2500)])
    });
    opt.signal.throwIfAborted();
    throttle(db,response,now);
    if (release && response.status===404) {
      store(db,key,{},now);
      return {data:{},via:'GitHub (no latest release)',at:now};
    }
    if (!response.ok) return fallback;
    const body = await response.json();
    opt.signal.throwIfAborted();
    if (!release && body.full_name?.toLowerCase()!==repo.toLowerCase()) return fallback;
    const data = release ? {tag:safe(body.tag_name),published:safe(body.published_at)} : {
      description:safe(body.description),pushed:safe(body.pushed_at),archived:typeof body.archived==='boolean'?body.archived:null,
      license:body.license?.spdx_id==='NOASSERTION'?'unknown':safe(body.license?.spdx_id)
    };
    store(db,key,data,now);
    return {data,via:'GitHub',at:now};
  } catch {
    opt.signal.throwIfAborted();
    return fallback;
  }
}
export async function lookup(db:DatabaseSync,p:Project,opt:Options) {
  if (!catalog.some(item=>item.repo===p.repo)) throw Error('Not in the public catalog');
  const repo = await endpoint(db,p.repo,false,opt);
  const release = await endpoint(db,p.repo,true,opt);
  return {name:p.name,url:source(p),description:repo.data?.description ?? p.benefit,
    lastPush:repo.data?.pushed ?? 'unknown',license:repo.data?.license ?? 'unknown',archived:repo.data?.archived ?? 'unknown',
    latestRelease:release.data?.tag ?? 'unknown',published:release.data?.published ?? 'unknown',
    repositorySource:repo.via,releaseSource:release.via,repositoryAt:repo.at,releaseAt:release.at};
}
export type Metadata = Awaited<ReturnType<typeof lookup>>;
