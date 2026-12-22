import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { snapshot } from './evidence.ts';
import { uuid } from './activity.ts';

export const host='127.0.0.1';
export const port=3000;
const files = new Map([['/',['index.html','text/html']],['/dashboard.css',['dashboard.css','text/css']],['/dashboard.js',['dashboard.js','text/javascript']]]);
export function dashboard(root='runs') {
  const cache = new Map<string,{at:number;data:string}>();
  return createServer((req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Content-Type-Options','nosniff');
    if (req.headers.host!==`${host}:${port}` || (req.headers.origin && req.headers.origin!==`http://${host}:${port}`)) return res.writeHead(403).end();
    if (req.method!=='GET') return res.writeHead(405,{Allow:'GET'}).end();
    try {
      const path=req.url??'';
      const asset=files.get(path);
      if (asset) {
        const content=readFileSync(`dashboard/${asset[0]}`);
        return res.writeHead(200,{'Content-Type':`${asset[1]}; charset=utf-8`}).end(content);
      }
      const id=path.startsWith('/api/status/')?path.slice(12):'';
      if (path!=='/api/status' && !uuid(id)) return res.writeHead(404).end();
      let entry=cache.get(id);
      if (!entry || Date.now()-entry.at>4000) {
        const state=snapshot(root,id);
        if (id && !state.shift) return res.writeHead(404).end();
        entry={at:Date.now(),data:JSON.stringify(state)};
        if (cache.size>=8) cache.clear();
        cache.set(id,entry);
      }
      res.writeHead(200,{'Content-Type':'application/json'}).end(entry.data);
    } catch { res.writeHead(503).end('Evidence unavailable'); }
  });
}
