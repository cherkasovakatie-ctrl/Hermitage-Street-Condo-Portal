{
const $=i=>document.getElementById(i),esc=s=>String(s??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const usd=v=>(v<0?'−$':'$')+Math.abs(Number(v)||0).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const mName=id=>/^\d{4}-\d\d$/.test(id)?new Date(+id.slice(0,4),+id.slice(5)-1,1).toLocaleDateString('en-US',{month:'long',year:'numeric'}):String(id);
const day=s=>/^\d{4}-\d\d-\d\d$/.test(s||'')?new Date(+s.slice(0,4),+s.slice(5,7)-1,+s.slice(8)).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}):'';
$('doors').innerHTML=[0,1,2,3,4].map(i=>`<g transform="translate(${17+i*37} 38)"><path d="M0 0h28v18H0z" fill="#1240e0"/><path d="M13 0h2v18h-2z" fill="#fff"/><path d="M8 26h13v26H8z" fill="#ff7a4d"/><circle cx="18" cy="40" r="1.2" fill="#fff"/></g>`).join('');
const D={settings:{},months:{},payments:{},budgets:{},records:{},issues:{},dues:{}},got={};
let db=null,edit=false,month='',cur=null,armed=false;
const VIEWS={overview:'Overview',financials:'Financials',payments:'Payments',records:'Records',issues:'Issues',dues:'Dues by unit'};
const list=k=>Object.entries(D[k]).map(([id,v])=>({id,...v}));
const btn=(kind,id,text,go)=>edit?`<button type="button" ${go?'class="go"':''} data-k="${esc(kind)}" data-id="${esc(id)}">${esc(text)}</button>`:'';
const view=()=>{const h=location.hash.slice(1);return VIEWS[h]?h:'overview'};

const V={
overview(m,s){
 const ok=!s.op.difference&&!s.res.difference,open=list('issues').filter(i=>i.status!=='Done').sort((a,b)=>(a.due||'9')<(b.due||'9')?-1:1);
 const max=Math.max(1,...s.lines.map(l=>Math.max(l.actual,l.budget)));
 return `<p class="lead">${ok?'Both accounts match the bank for '+esc(mName(month)):'The books and the bank do not match for '+esc(mName(month))}</p>
 <div class="figs">${[['Operating cash',s.op.end],['Reserve fund',s.res.end],['Spent this month',s.spent],['Dues still owed',s.owed]].map(([a,b])=>`<div><span class="fig">${usd(b)}</span><small class="mute">${a}</small></div>`).join('')}</div>
 ${m.note?`<section><h2>Note for owners</h2><p>${esc(m.note)}</p></section>`:''}
 <div class="two"><section><h2>${s.hasBudget?(s.spent<=s.planned?usd(s.planned-s.spent)+' under budget':usd(s.spent-s.planned)+' over budget'):'Spending by category'}</h2>${s.hasBudget?'<small class="mute">The vertical mark is the monthly budget.</small>':'<small class="mute">No budget has been entered for this year.</small>'}
 ${s.lines.map(l=>`<div class="row"><div><span>${esc(l.name)}</span><span class="n">${usd(l.actual)}</span></div><div class="track"><i style="width:${Math.max(0,l.actual)/max*100}%"></i>${s.hasBudget?`<b style="left:calc(${Math.max(0,l.budget)/max*100}% - 1px)"></b>`:''}</div></div>`).join('')}</section>
 <section><h2>${open.length} open ${open.length===1?'issue':'issues'}</h2>${open.map(i=>`<div class="item"><div><h3>${esc(i.title)}</h3><small class="mute">${i.due?'Due '+day(i.due):'No due date'}</small></div><span class="tag">${esc(i.status)}</span></div>`).join('')||'<p>Nothing is open.</p>'}</section></div>`},
financials(m,s){
 const rec=(title,rows,diff)=>`<section><h2>${title}</h2><table>${rows.map(r=>`<tr${r[2]?' class="t"':''}><td>${r[0]}</td><td class="n">${usd(r[1])}</td></tr>`).join('')}<tr class="t"><td>${diff?'Difference to investigate':'Difference'}</td><td class="n${diff?' bad':''}">${usd(diff)}</td></tr></table></section>`;
 const L=HOA.ledger(month,m,list('payments'));
 return `<section><h2>Income and expenses against budget</h2><table class="stack"><thead><tr><th>Line</th><th class="n">Budget</th><th class="n">Actual</th><th class="n">Difference</th></tr></thead><tbody>
 <tr class="t"><td>Assessments billed</td><td class="n"></td><td class="n">${usd(s.income)}</td><td class="n"></td></tr>
 ${s.lines.map(l=>`<tr><td>${esc(l.name)}</td><td class="n">${s.hasBudget?usd(l.budget):''}</td><td class="n">${usd(l.actual)}</td><td class="n${s.hasBudget&&l.variance>0?' bad':''}">${s.hasBudget?usd(l.variance):''}</td></tr>`).join('')}
 <tr class="t"><td>Total expenses</td><td class="n">${s.hasBudget?usd(s.planned):''}</td><td class="n">${usd(s.spent)}</td><td class="n">${s.hasBudget?usd(s.spent-s.planned):''}</td></tr><tr class="t"><td>Net operating income</td><td class="n"></td><td class="n">${usd(s.net)}</td><td class="n"></td></tr></tbody></table></section>
 <div class="two">${rec('Operating account',[['Opening balance',s.op.start],['Assessments collected',s.op.collected],['Payments issued',-s.op.spent],['Transfer to reserve',-s.op.transfer],['Balance per books',s.op.end,1],['Bank statement balance',s.op.bank],['Deposits in transit',s.op.transit],['Uncleared payments',-s.op.outstanding],['Adjusted bank balance',s.op.adjusted,1]],s.op.difference)}
 ${rec('Reserve account',[['Opening balance',s.res.start],['Transfer from operating',s.res.transfer],['Interest earned',s.res.interest],['Reserve spending',-s.res.spent],['Balance per books',s.res.end,1],['Bank statement balance',s.res.bank,1]],s.res.difference)}</div>
 <section><h2>General ledger</h2><table class="stack"><thead><tr><th>Date</th><th>Entry</th><th>Account</th><th class="n">Debit</th><th class="n">Credit</th></tr></thead><tbody>${L.rows.map(r=>`<tr><td>${day(r.date)}</td><td>${esc(r.text)}</td><td>${esc(r.account)}</td><td class="n">${r.debit?usd(r.debit):''}</td><td class="n">${r.credit?usd(r.credit):''}</td></tr>`).join('')}<tr class="t"><td></td><td>Totals</td><td></td><td class="n">${usd(L.debits)}</td><td class="n">${usd(L.credits)}</td></tr></tbody></table></section>`},
payments(m,s){return `<section><h2>${s.payments.length} ${s.payments.length===1?"payment":"payments"}, ${usd(s.spent)}</h2><table class="stack"><thead><tr><th>Date</th><th>Check</th><th>Payee</th><th>For</th><th>Approved</th><th>Bank</th><th class="n">Amount</th>${edit?'<th>Edit</th>':''}</tr></thead><tbody>${s.payments.map(p=>`<tr><td>${day(p.date)}</td><td>${esc(p.check)}</td><td>${esc(p.payee)}</td><td>${esc(p.description||p.category)}</td><td${p.approved?'':' class="bad"'}>${day(p.approved)||'No date recorded'}</td><td>${p.cleared&&p.cleared<=month?'Cleared':'Not cleared'}</td><td class="n">${usd(p.amount)}</td>${edit?`<td>${btn('payment',p.id,'Edit')}</td>`:''}</tr>`).join('')}</tbody></table></section>`},
records(){return `<section><h2>Association records</h2>${list('records').sort((a,b)=>a.title<b.title?-1:1).map(r=>`<div class="item"><div><h3>${/^https:\/\//.test(r.link||'')?`<a href="${esc(r.link)}" target="_blank" rel="noopener">${esc(r.title)}</a>`:esc(r.title)}</h3><small class="mute">${esc([r.type,day(r.date),r.note].filter(Boolean).join(' · '))}</small></div><div class="acts" style="align-items:center"><span class="tag">${esc(r.status)}</span>${btn('record',r.id,'Edit')}</div></div>`).join('')||'<p>No records have been added yet.</p>'}</section>`},
issues(){const o={'Open':0,'In progress':1,'Done':2};return `<section><h2>Maintenance and board issues</h2>${list('issues').sort((a,b)=>o[a.status]-o[b.status]||((a.due||'9')<(b.due||'9')?-1:1)).map(r=>`<div class="item"><div><h3>${esc(r.title)}</h3><small class="mute">${esc([r.due&&(r.status==='Done'?'Date ':'Due ')+day(r.due),r.note].filter(Boolean).join(' · '))}</small></div><div class="acts" style="align-items:center"><span class="tag">${esc(r.status)}</span>${btn('issue',r.id,'Edit')}</div></div>`).join('')||'<p>No issues have been added yet.</p>'}</section>`},
dues(){const u=(D.dues[month]||{}).units||[];return `<section><h2>Dues by unit</h2><table class="stack"><thead><tr><th>Unit</th><th class="n">Previous balance</th><th class="n">Billed</th><th class="n">Paid</th><th class="n">Balance</th></tr></thead><tbody>${u.map(x=>`<tr><td>Unit ${esc(x.unit)}</td><td class="n">${usd(x.prior)}</td><td class="n">${usd(x.billed)}</td><td class="n">${usd(x.paid)}</td><td class="n${HOA.unitBalance(x)>0?' bad':''}">${usd(HOA.unitBalance(x))}</td></tr>`).join('')}</tbody></table></section>`}
};
const TOP={overview:()=>btn('month',month,'Edit month')+btn('month','','Add next month',1),financials:()=>btn('budget',month.slice(0,4),'Edit budget')+btn('month',month,'Edit month'),payments:()=>btn('payment','','Add payment',1),records:()=>btn('record','','Add record',1),issues:()=>btn('issue','','Add issue',1),dues:()=>btn('month',month,'Edit dues')};

function draw(){
 const v=view(),ids=Object.keys(D.months).sort().reverse();
 $('nav').innerHTML=Object.entries(VIEWS).map(([k,t])=>`<a href="#${k}"${k===v?' aria-current="page"':''}>${t}</a>`).join('');
 const st=D.settings.main||{};if(st.name)$('name').textContent=st.name;$('sample').hidden=!st.sample;
 if(!['months','payments','budgets','records','issues','dues'].every(k=>got[k]))return;
 $('status').hidden=true;if(!ids.includes(month))month=ids[0]||'';
 const dated=v!=='records'&&v!=='issues';
 if(dated&&!month){$('view').innerHTML=`<p class="lead">No months have been entered yet</p>${edit?btn('month','','Add the first month',1):'<p>Figures will appear here once the first month is added.</p>'}`;return}
 $('view').innerHTML=`<div class="bar">${dated?`<label>Month <select id="mon">${ids.map(i=>`<option value="${esc(i)}"${i===month?' selected':''}>${esc(mName(i))}</option>`).join('')}</select></label>`:'<span></span>'}<div class="acts">${TOP[v]()}</div></div>`+
 (dated?V[v](D.months[month],HOA.summarize(month,D.months[month],list('payments'),D.budgets[month.slice(0,4)])):V[v]());
}

const money=(k,l)=>({k,l,t:'number'}),opt=(k,l,o)=>({k,l,o});
function spec(kind,id){
 if(kind==='month'){
  const ids=Object.keys(D.months).sort(),last=ids[ids.length-1],base=last&&HOA.summarize(last,D.months[last],list('payments'));
  const now=new Date(),nid=id||(last?HOA.nextMonth(last):now.getFullYear()+'-'+String(now.getMonth()+1).padStart(2,'0'));
  const n=+(D.settings.main||{}).units||5,prev=((D.dues[last]||{}).units)||Array.from({length:n},(_,i)=>({unit:String(i+1),billed:0}));
  const units=id?((D.dues[id]||{}).units||prev):prev.map(u=>({unit:u.unit,prior:HOA.unitBalance(u),billed:u.billed,paid:0}));
  const v=id?{...D.months[id]}:{opStart:base?base.op.end:0,resStart:base?base.res.end:0,transfer:last?D.months[last].transfer:0};
  v.month=nid;units.forEach((u,i)=>{v['p'+i]=u.prior;v['b'+i]=u.billed;v['c'+i]=u.paid});
  return{title:id?'Edit '+mName(id):'Add '+mName(nid),help:'Copy the bank balances from the statements. Opening balances come from the previous month.',v,
   f:[{h:'Operating account'},money('opStart','Opening balance'),money('opBank','Bank statement balance'),money('opTransit','Deposits in transit'),money('transfer','Transfer to reserve'),{h:'Reserve account'},money('resStart','Opening balance'),money('resBank','Bank statement balance'),money('interest','Interest earned'),money('resSpent','Reserve spending'),
   ...units.flatMap((u,i)=>[{h:'Unit '+u.unit+' dues'},money('p'+i,'Previous balance'),money('b'+i,'Billed'),money('c'+i,'Paid')]),{k:'note',l:'Note for owners',t:'area'}],
   async save(x){const us=units.map((u,i)=>({unit:u.unit,prior:x['p'+i],billed:x['b'+i],paid:x['c'+i]}));const m={};['opStart','opBank','opTransit','transfer','resStart','resBank','interest','resSpent','note'].forEach(k=>m[k]=x[k]);
    await db.doc('dues/'+nid).set({units:us});await db.doc('months/'+nid).set({...m,...HOA.duesTotals(us)});month=nid}}
 }
 if(kind==='settings'){const m=D.settings.main||{};return{title:'Portal settings',help:'Set the number of units before you add the first month.',v:{name:m.name,units:m.units||5,sample:m.sample?'Yes':'No'},f:[{k:'name',l:'Association name',r:1},{k:'units',l:'Number of units',t:'number',r:1},opt('sample','Show the sample data label',['Yes','No'])],save:x=>db.doc('settings/main').set({name:x.name,units:Math.max(1,Math.round(x.units)),sample:x.sample==='Yes'})}}
 if(kind==='budget'){const b=D.budgets[id]||{lines:{}},v={};HOA.CATEGORIES.forEach((c,i)=>v['l'+i]=b.lines[c]||0);return{title:id+' monthly budget',help:'Enter the approved amount per month.',v,f:HOA.CATEGORIES.map((c,i)=>money('l'+i,c)),save:x=>db.doc('budgets/'+id).set({lines:Object.fromEntries(HOA.CATEGORIES.map((c,i)=>[c,x['l'+i]]))})}}
 const T={payment:['payments','payment',[{k:'date',l:'Date',t:'date',r:1},{k:'check',l:'Check number'},{k:'payee',l:'Payee',r:1},{k:'description',l:'What it was for'},opt('category','Category',HOA.CATEGORIES),{...money('amount','Amount'),r:1},{k:'approved',l:'Board approval date',t:'date'},{k:'cleared',l:'Month it cleared the bank',t:'month'}],{date:month?month+'-01':'',category:HOA.CATEGORIES[0]}],
 record:['records','record',[{k:'title',l:'Title',r:1},opt('type','Type',['Financial','Governing','Insurance','Meetings','Contracts','Other']),opt('status','Status',['Needed','Requested','Available']),{k:'date',l:'Document date',t:'date'},{k:'link',l:'Link (must start with https://)',t:'url'},{k:'note',l:'Note',t:'area'}],{status:'Needed',type:'Financial'}],
 issue:['issues','issue',[{k:'title',l:'Title',r:1},opt('status','Status',['Open','In progress','Done']),{k:'due',l:'Date',t:'date'},{k:'note',l:'Note',t:'area'}],{status:'Open'}]}[kind];
 return{title:(id?'Edit ':'Add ')+T[1],help:kind==='payment'?'This records a payment already made. It does not send money.':'',f:T[2],v:id?D[T[0]][id]:T[3],save:x=>(id?db.doc(T[0]+'/'+id):db.collection(T[0]).doc()).set(x),del:id&&(()=>db.doc(T[0]+'/'+id).delete())}
}
function open(kind,id,vals){
 cur={kind,id,s:spec(kind,id)};armed=false;const s=cur.s,v=vals||s.v||{};
 $('dt').textContent=s.title;$('dh').textContent=s.help||'';$('err').textContent='';$('del').hidden=!s.del;$('del').textContent='Delete';$('save').disabled=false;
 $('fields').innerHTML=s.f.map(f=>f.h?`<h3>${esc(f.h)}</h3>`:`<label${f.t==='area'?' class="wide"':''}>${esc(f.l)}${f.o?`<select id="x-${f.k}">${f.o.map(o=>`<option>${esc(o)}</option>`).join('')}</select>`:f.t==='area'?`<textarea id="x-${f.k}" rows="3"></textarea>`:`<input id="x-${f.k}" type="${f.t||'text'}"${f.t==='number'?' step="0.01" inputmode="decimal"':''}${f.t==='month'?' placeholder="YYYY-MM" pattern="\\d{4}-\\d{2}"':''}${f.t==='url'?' pattern="https://.*"':''}${f.r?' required':''}>`}</label>`).join('');
 s.f.forEach(f=>{if(f.k)$('x-'+f.k).value=v[f.k]??(f.o?f.o[0]:f.t==='number'?(f.r?'':0):'')});
 if(!$('dlg').open)$('dlg').showModal();
}
const read=raw=>Object.fromEntries(cur.s.f.filter(f=>f.k).map(f=>{const x=$('x-'+f.k).value;return[f.k,f.t==='number'&&!raw?Math.round((+x||0)*100)/100:x.trim()]}));
async function run(fn){$('save').disabled=true;$('err').textContent='';try{await fn();$('dlg').close();draw()}catch(e){$('err').textContent=e&&e.code==='quota_exceeded'?'The portal storage is full, so this was not saved.':'This was not saved. Check your connection and try again.'}$('save').disabled=false}
$('form').addEventListener('submit',e=>{e.preventDefault();const x=read();run(()=>cur.s.save(x))});
$('cancel').addEventListener('click',()=>$('dlg').close());$('dlg').addEventListener('close',()=>cur=null);
$('del').addEventListener('click',()=>{if(!armed){armed=true;$('del').textContent='Delete permanently?';return}run(cur.s.del)});
$('view').addEventListener('click',e=>{const b=e.target.closest('[data-k]');if(b&&edit)open(b.dataset.k,b.dataset.id)});
$('view').addEventListener('change',e=>{if(e.target.id==='mon'){month=e.target.value;draw();$('mon').focus()}});
window.HOAapp={setEdit(v){edit=v;draw()},settings(){open('settings','main')},isOpen:()=>!!cur};
addEventListener('hashchange',()=>{draw();scrollTo(0,0)});
new MutationObserver(()=>{for(const c of document.querySelectorAll('.stack td:not([data-l])')){let i=0,p=c;while(p=p.previousElementSibling)i+=p.colSpan;c.dataset.l=c.closest('table').rows[0].cells[i]?.textContent||''}}).observe($('view'),{childList:true,subtree:true});

const fail=t=>{$('status').hidden=false;$('status').textContent=t};
async function start(saved){
 draw();const hot=window.claude?.hot;if(saved?.month)month=saved.month;
 hot?.snapshot(()=>({month,form:cur&&{kind:cur.kind,id:cur.id,v:read(true)}}));
 const slow=setTimeout(()=>fail('The records cannot be reached yet. This page will update when they can.'),10000);
 const [d,u]=await Promise.all([window.claude?.use?.('db'),window.claude?.use?.('user')]);
 if(!d){clearTimeout(slow);fail('The records could not be opened. Reload the page to try again.');return}
 db=d;edit=(await u?.canEdit())??false;let form=saved?.form;
 const need=['settings','months','payments','budgets','records','issues','dues'];
 for(const k of need)db.collection(k).limit(1000).onSnapshot(q=>{D[k]=Object.fromEntries(q.docs.map(x=>[x.id,x.data()]));
  if(!q.metadata.fromCache||q.docs.length)got[k]=1;if(!q.metadata.fromCache)got[k+'!']=1;
  if(need.every(n=>got[n+'!']))clearTimeout(slow);draw();
  if(form&&edit&&need.every(n=>got[n+'!'])){const f=form;form=null;open(f.kind,f.id,f.v)}},()=>{clearTimeout(slow);fail('The connection to the records was lost. Reload the page to try again.')});
}
window.claude?.hot?.ready?window.claude.hot.ready(start):start(window.claude?.hot?.data);
}
