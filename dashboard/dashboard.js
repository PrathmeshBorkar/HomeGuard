const $ = id=>document.getElementById(id);
const display = value=>value ?? '—';
const duration = ms=>{
  if (ms==null) return '—';
  const seconds=Math.floor(ms/1000);
  return [Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(n=>String(n).padStart(2,'0')).join(':');
};
const date = ms=>ms==null?'—':new Date(ms).toISOString().slice(0,19).replace('T',' ');
const time = ms=>ms==null?'—':date(ms).slice(11);
const node = (tag,text,cls='')=>{
  const el=document.createElement(tag);
  el.className=cls;
  if (text!=null) el.textContent=text;
  return el;
};
function box(cls,...children) {
  const el=node('div',null,cls);
  el.append(...children);
  return el;
}
const label = text=>node('span',text,'label');
const metric = (title,value,cls='')=>box('metric',label(title),node('b',display(value),cls));
const line = (...children)=>box('line',...children);
const selected=$('selection');
function overview(s) {
  if (!s) return $('shift').replaceChildren(node('p','No shift snapshot available.'));
  const live=s.status==='running';
  const state=node('span',s.status,`badge ${live?'live mint':s.status==='finished'?'blue':'amber'}`);
  const identity=box('identity',line(state,label(s.demo?'DEMO · NON-QUALIFYING':s.demo===false?'ENDURANCE':'MODE UNKNOWN')),node('code',s.id));
  const metrics=box('metrics',metric('ELAPSED',duration(s.elapsed)),metric('CREDITED',duration(s.credited),'mint'),
    metric('REMAINING',s.demo?'N/A':duration(s.remaining)),metric('ROUNDS',s.rounds));
  const progress=node('progress');
  progress.max=100;
  progress.value=s.progress??0;
  progress.setAttribute('aria-label','Six-hour credited progress');
  const percent=s.progress==null?'—':`${s.progress.toFixed(1)}%`;
  const rail=box('rail',label('6H QUALIFICATION'),progress,node('strong',s.qualified?'Qualified':percent,'mint'),
    node('code',`Heartbeat age ${duration(s.age)}`),node('code',`Excluded ${duration(s.gaps)}`));
  $('shift').replaceChildren(identity,metrics,rail);
}
function agents(a) {
  const links=[];
  const cards=a.agents.map((agent,i)=>{
    const prior=a.agents[i-1];
    if (prior && prior.at!=null && agent.at!=null && agent.sample && prior.sample===agent.sample && prior.at<=agent.at) links.push(`${prior.role} → ${agent.role}`);
    const text=agent.findings?.join(' ') ?? 'No recorded finding available.';
    return box('panel agent',line(node('h3',agent.role),node('b',`${display(agent.completed)} tasks`)),
      node('p',text || 'No threshold crossed.'),
      line(node('code',time(agent.at)),node('span',`Model failures: ${display(agent.failures)}`,agent.failures?'amber':'')));
  });
  $('agents').replaceChildren(...cards);
  $('handoffs').textContent=links.length?`Recorded handoffs: ${links.join('  /  ')}`:'Handoffs unavailable';
}
function services(a,summary) {
  const names={nginx:'Nginx',app:'Application',dns:'DNS',backup:'Backup',vps:'Simulated VPS',photo:'Photo substitute',simulator:'Event simulator'};
  const grid=box('grid');
  for (const [key,name] of Object.entries(names)) {
    const status=a.services[key];
    const count=summary?.totals.find(v=>v.key===key);
    const ratio=count?.samples && count.available!=null?` · ${count.available}/${count.samples}`:'';
    const ok=['Available','Verified','Reporting','Ready'].includes(status);
    grid.append(line(node('b',name),node('span',(status??'Unknown')+ratio,ok?'mint':!status || status==='Offline'?'muted':'amber')));
  }
  const plot=box('barplot');
  for (const p of a.pulses) {
    const block=node('i',null,p.alerts?'alert':'');
    block.title=`${date(p.at)} · ${p.alerts} findings`;
    plot.append(block);
  }
  const recovery=box('recovery',label('CONTAINER RECOVERY · HG-APP'));
  const durations=Object.entries(a.recovery).map(([k,n])=>`${k} ${n==null?'—':n+' ms'}`);
  recovery.append(node('p',durations.join('  /  ')));
  $('services').replaceChildren(grid,plot,node('p',`Last ${a.pulses.length} recorded samples · Amber indicates findings · ${time(a.lastObservation)}`),recovery);
}
function incidents(a) {
  const entries=a.timeline.map(i=>box(`incident ${i.severity==='P1'?'high':''}`,
    line(node('b',`${i.severity} · ${i.code.toUpperCase()}`),node('code',date(i.first))),node('p',i.description),
    line(node('code',`Evidence ${display(i.sample)}`),node('span',i.recovered?`${a.recorded?'Resolved':'Observed clear'} ${date(i.recovered)}`:a.recorded?'Open at close':'Resolution unconfirmed',i.recovered?'mint':'amber'))));
  if (!entries.length) entries.push(node('p',a.hasEvidence?'No incidents in recorded observations.':'No incident evidence available.'));
  $('timeline').replaceChildren(...entries);
}
function engineering(rows) {
  const field=(name,value,cls='')=>box('',label(name),node('b',display(value),cls));
  const tickets=rows.map(r=>box('ticket',box('',label('OMEGA · DEFECT'),node('b',r.defect),node('code',r.ticket)),
    field(`${r.live?'TIRION':r.simulated?'SIMULATED':'UNVERIFIED'} · ${r.attempts} TRIES`,r.live && r.integration==='integrated'?'Integrated':r.state,r.live?'blue':'amber'),
    field('REGRESSION',r.regression),field('SONARQUBE',r.gate,r.gate==='OK'?'mint':''),
    box('',label('GIT ANCESTRY'),node('b',r.integration,r.integration==='integrated'?'mint':''),node('code',r.revision))));
  $('repairs').replaceChildren(...(tickets.length?tickets:[node('p','No repair receipts available.')]));
}
function archive(data,summary) {
  const options=data.history.map(h=>h.shift.id);
  if (selected.dataset.ids!==options.join()) {
    const previous=selected.value;
    selected.length=1;
    for (const {shift:s} of data.history) {
      const opt=node('option',`${date(s.started)} · ${s.id.slice(0,8)}`);
      opt.value=s.id;
      selected.append(opt);
    }
    selected.dataset.ids=options.join();
    selected.value=options.includes(previous)?previous:'';
  }
  const rows=data.history.map(({shift:s,tasks,incidents,open})=>{
    const tr=node('tr',null,s.id===data.shift?.id?'selected':'');
    const button=node('button',date(s.started));
    button.onclick=()=>{selected.value=s.id; void refresh(); $('overview').scrollIntoView();};
    const cell=node('td');
    cell.append(button);
    tr.append(cell);
    for (const value of [s.demo?'Demo':'Endurance',duration(s.credited),s.rounds,tasks,incidents,open,s.qualified?'Qualified':'Not qualified']) tr.append(node('td',display(value)));
    return tr;
  });
  const key=JSON.stringify([data.shift?.id,data.history],(name,value)=>name==='age'?undefined:value);
  if ($('history').dataset.key!==key) {
    $('history').replaceChildren(...rows);
    $('history').dataset.key=key;
  }
  $('brief').textContent=summary?`Selected report · ${date(summary.shift.ended)} UTC · Backup verified in ${display(summary.verified)} samples · ${display(data.activity.failures)} model failures · ${display(summary.open)} unresolved incidents`:'Select a completed shift to view its recorded findings and availability.';
}
let generation=0;
async function refresh() {
  const ticket=++generation;
  try {
    const res=await fetch('/api/status'+(selected.value?'/'+selected.value:''),{signal:AbortSignal.timeout(4500)});
    if (!res.ok) throw Error('Unavailable');
    const data=await res.json();
    if (ticket!==generation) return;
    const summary=data.history.find(h=>h.shift.id===data.shift?.id);
    overview(data.shift);
    agents(data.activity);
    services(data.activity,summary);
    incidents(data.activity);
    engineering(data.repairs);
    research(data.research);
    archive(data,summary);
    $('warning').hidden=data.shift?.status!=='stale';
    $('warning').textContent='Stale heartbeat. Monitoring is not confirmed; showing last recorded values.';
    $('sync').className='ok';
    $('sync').textContent=`Read only · ${time(data.now)} UTC`;
  } catch {
    if (ticket!==generation) return;
    $('sync').className='';
    $('sync').textContent='Disconnected';
    $('warning').hidden=false;
    $('warning').textContent='Dashboard feed unavailable. Displayed values may be stale.';
  }
}
selected.onchange=refresh;
void refresh();
setInterval(refresh,5000);

function research(r) {
  $('origin').textContent=r.items.length?`${r.origin} · ${date(r.at)} · Approval required`:'No recommendations available';
  $('projects').replaceChildren(...r.items.map(p=>{
    const link=node('a',`${p.name} ↗`);
    link.href=p.url;
    link.target='_blank';
    link.rel='noopener noreferrer';
    return box('panel',line(link,node('b',`${display(p.score)} pts`,'mint')),node('p',p.benefit),
      node('p',`Gap: ${p.capability} · ${p.episodes.join(', ') || 'No related episodes recorded'}`),
      node('p',`Pilot estimate: ${display(p.cpu)} CPU · ${display(p.ram)} MiB RAM · ${display(p.disk)} MiB disk`));
  }));
}
