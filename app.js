{
const $=i=>document.getElementById(i),esc=s=>String(s??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const usd=v=>(v<0?'−$':'$')+Math.abs(Number(v)||0).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const mName=id=>/^\d{4}-\d\d$/.test(id)?new Date(+id.slice(0,4),+id.slice(5)-1,1).toLocaleDateString('en-US',{month:'long',year:'numeric'}):String(id);
const day=s=>/^\d{4}-\d\d-\d\d$/.test(s||'')?new Date(+s.slice(0,4),+s.slice(5,7)-1,+s.slice(8)).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}):'';
$('doors').innerHTML=[0,1,2,3,4].map(i=>`<g transform="translate(${17+i*37} 38)"><path d="M0 0h28v18H0z" fill="#1240e0"/><path d="M13 0h2v18h-2z" fill="#dfe7ff"/><path d="M8 26h13v26H8z" fill="#ff7a4d"/><circle cx="18" cy="40" r="1.2" fill="#fff"/></g>`).join('');
const D={units:{},settings:{},months:{},payments:{},budgets:{},records:{},issues:{},dues:{}},got={};
let db=null,edit=false,month='',cur=null,armed=false;
const ICON={quick:'<path d="M12 3c4 2.500 5 7 4 11H8c-1-4 0-8.500 4-11zM8 11l-3 4 3 1M16 11l3 4-3 1M10 17l2 4 2-4"/>',check:'<path d="M5 12.500l4.500 4.500L19 7.500"/>',logo:'<path d="M3 5h18v14H3zM3 16l5-5 4 4 3-3 6 5"/>',save:'<path d="M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 0 1 7 0v3"/>',share:'<path d="M3 6h18v12H3zM3 7l9 7 9-7"/>',overview:'<path d="M3 17V9M8.5 17V4M14 17v-6M3 20h18M19.500 17V7"/>',units:'<path d="M4 20V10l8-6 8 6v10zM10 20v-6h4v6"/>',payments:'<path d="M3 6h18v12H3zM3 10h18M7 15h4"/>',vendors:'<path d="M4 9l1.500-5h13L20 9M4 9v11h16V9M4 9h16M9 20v-6h6v6"/>',budget:'<circle cx="12" cy="12" r="8.500"/><path d="M12 3.500V12l6 6"/>',financials:'<path d="M6 3h9l4 4v14H6zM9 12h7M9 16h7M9 8h3"/>',issues:'<path d="M14.500 6.500a4 4 0 0 1 5-2l-2.700 2.700 2 2L21.500 6.500a4 4 0 0 1-5.500 5L8 19.500a2 2 0 0 1-3-3l8-8a4 4 0 0 1 1.500-2z"/>',records:'<path d="M3 6h6l2 2h10v11H3z"/>'};
const VIEWS={quick:'Quick start',overview:'Dashboard',units:'Units',payments:'Payments',vendors:'Vendors',budget:'Budget',financials:'Reports',issues:'Requests',records:'Documents'};
const GROUP_START=['payments','issues'];
const list=k=>Object.entries(D[k]).map(([id,v])=>({id,...v}));
const btn=(kind,id,text,go)=>edit?`<button type="button" ${go?'class="go"':''} data-k="${esc(kind)}" data-id="${esc(id)}">${esc(text)}</button>`:'';
const view=()=>{const h=location.hash.slice(1);return h==='quick'&&!edit?'overview':VIEWS[h]?h:h==='dues'?'units':/^unit-\d+$/.test(h)?'unit':'overview'};

const DONE='Done';
let booted=false;
// Quick start: each step is ticked from the records themselves, so it is never marked done by hand.
function steps(){const st=D.settings.main||{},real=!st.sample,y=(Object.keys(D.months).sort().pop()||String(new Date().getFullYear())).slice(0,4),ids=unitIds(),named=ids.filter(i=>(D.units[i]||{}).owner).length,docs=list('records').filter(d=>d.status==='Available').length,s=HOAstore.state();
 return[
 {i:'overview',t:'Clear the sample data',d:'Remove the fictional names and amounts so you can enter your own.',done:real,b:['clear','Clear sample data']},
 {i:'units',t:'Name your HOA',d:'Enter the association name and the number of units.',done:real&&!!st.name,b:['settings','Open settings']},
 {i:'logo',t:'Upload a logo',d:'Optional. It replaces the building picture in the menu.',done:real&&!!st.logo,b:['logo',st.logo?'Change logo':'Choose image']},
 {i:'units',t:'Add units and owners',d:real?named+' of '+ids.length+' units have an owner name.':'Enter each owner, with tags such as a parking space.',done:real&&named===ids.length,b:['#units','Open units']},
 {i:'financials',t:'Enter starting balances',d:'Add the first month: bank balances, reserve fund and dues for each unit.',done:real&&Object.keys(D.months).length>0,b:['month',Object.keys(D.months).length?'Add next month':'Add first month']},
 {i:'budget',t:'Enter the '+y+' budget',d:'Use the approved monthly amount for each category.',done:real&&!!D.budgets[y],b:['budget','Enter budget',y]},
 {i:'payments',t:'Record payments',d:'Enter payments already made, with the board approval date.',done:real&&list('payments').length>0,b:['payment','Add payment']},
 {i:'records',t:'Add documents',d:'Link to the budget, insurance, bylaws and minutes. Links are not protected by the portal password.',done:real&&docs>0,b:['record','Add document']},
 {i:'save',t:'Set the password and save',d:'Create the encrypted file, then upload it to GitHub.',done:real&&s.encrypted&&!s.dirty,b:['save','Save encrypted file']},
 {i:'share',t:'Invite homeowners',d:'Copy a ready message with the link. Send the password separately.',done:false,b:['invite','Copy invitation']}]}
let ui={q:'',sort:'unit',mode:'cards'};try{ui={...ui,...JSON.parse(localStorage.getItem('units-view')||'{}'),q:''}}catch{}
const keep=()=>{try{localStorage.setItem('units-view',JSON.stringify({sort:ui.sort,mode:ui.mode}))}catch{}};
const unitIds=()=>[...new Set([...Array.from({length:+(D.settings.main||{}).units||5},(_,i)=>String(i+1)),...Object.keys(D.units)])].sort((a,b)=>a-b);
// One row per unit for a month: balance and dues come from the dues record, requests from open issues.
const unitRow=(id,m)=>{const d=((D.dues[m]||{}).units||[]).find(x=>x.unit===id),u=D.units[id]||{};return{id,name:'Unit '+id,owner:u.owner||'',tags:u.tags||[],note:u.note||'',has:!!d,balance:d?HOA.unitBalance(d):0,billed:d?d.billed:0,open:list('issues').filter(i=>i.unit==='Unit '+id&&i.status!==DONE).length}};
// The role only chooses the starting page and the menu. It is not a permission: everyone with the password can read everything.
let role='',myUnit='',asking=false;try{const x=JSON.parse(localStorage.getItem('role')||'{}');if(['owner','board','manager'].includes(x.role)){role=x.role;myUnit=String(x.unit||'')}}catch{}
const ROLE={owner:['Homeowner','See your dues, your requests and the HOA finances.','<g class="b"><circle cx="34" cy="17" r="9"/><path d="M22 90V50h-4V38c0-6 5-9 10-9h12c6 0 10 3 10 9v6M28 29l6 7 6-7M22 90h22"/></g><g class="g"><path d="M42 62l24-19 24 19M48 58v32h36V58M60 90V72h12v18"/></g>'],board:['HOA board member','Start with the dashboard, the budget and open requests.','<g class="b"><path d="M35 43l25-17M35 57l25 17M72 35v30"/><circle cx="72" cy="21" r="14"/><circle cx="72" cy="79" r="14"/><circle cx="72" cy="17" r="5"/><path d="M63 31c0-10 18-10 18 0"/><circle cx="72" cy="75" r="5"/><path d="M63 89c0-10 18-10 18 0"/></g><g class="g"><circle cx="22" cy="50" r="15"/><circle cx="22" cy="46" r="5"/><path d="M13 61c0-10 18-10 18 0"/></g>'],manager:['Property manager','Set up the portal and update the records.','<g class="g"><path d="M12 90V22h30v68M20 22v-8h14v8M27 14V6M42 38h20v10M12 90h34M19 34h16M19 46h16M19 58h16M19 70h16"/></g><g class="b"><circle cx="66" cy="56" r="9"/><path d="M46 90V80c0-7 6-10 12-10h16c6 0 12 3 12 10v10zM62 70l4 5 4-5M66 75v10"/></g>']};
const setRole=(x,u)=>{role=x;myUnit=u||'';asking=false;try{localStorage.setItem('role',JSON.stringify({role,unit:myUnit}))}catch{}
 if((x==='manager')!==edit)$('emode').click();
 const h=x==='owner'?'#unit-'+myUnit:x==='board'?'#overview':'#quick';if(location.hash===h)draw();else location.hash=h;scrollTo(0,0)};
const roleScreen=()=>asking?`<div class="roles"><h2>Which unit is yours?</h2><div class="pick">${unitIds().map(i=>`<button type="button" data-unit="${esc(i)}">Unit ${esc(i)}</button>`).join('')}</div><p><button type="button" data-back>Back</button></p></div>`:`<div class="roles"><h2>Select the option that best describes you</h2><div class="opts">${Object.entries(ROLE).map(([k,[t,d,p]])=>`<button type="button" data-role="${k}"><svg viewBox="0 0 100 96" aria-hidden="true">${p}</svg><b>${t}</b><span class="mute">${d}</span></button>`).join('')}</div></div>`;
function shownUnits(){const q=ui.q.trim().toLowerCase();return unitIds().map(id=>unitRow(id,month)).filter(u=>!q||[u.name,u.owner,...u.tags].join(' ').toLowerCase().includes(q)).sort((a,b)=>ui.sort==='balance'?b.balance-a.balance||a.id-b.id:ui.sort==='open'?b.open-a.open||a.id-b.id:a.id-b.id)}
const WALL=['#e9c8a6','#b9cbe8','#e7b7a4','#cfd6c0','#d9c3dc'],DOOR=['#1240e0','#a63d2f','#24563f','#7a3d86','#b0571a'];
const pic=id=>{const k=(id-1)%5;return `<svg viewBox="0 0 300 150" aria-hidden="true"><path d="M0 0h300v150H0z" fill="#cfe3f7"/><path d="M0 26h300v104H0z" fill="${WALL[k]}"/><path d="M0 18h300v12H0z" fill="#5a4636"/><path d="M0 30h300v7H0z" fill="#0002"/><g fill="#fff"><path d="M28 52h92v54H28zM232 52h44v54h-44z"/></g><g fill="#6f93bd"><path d="M33 57h38v44H33zM77 57h38v44H77zM237 57h34v44h-34z"/></g><path d="M33 57h38l-38 30zM77 57h38l-38 30z" fill="#fff5"/><path d="M152 46h52v84h-52z" fill="#fff"/><path d="M157 51h42v79h-42z" fill="${DOOR[k]}"/><circle cx="192" cy="94" r="2.500" fill="#fff"/><text x="178" y="78" text-anchor="middle" font-family="Space Grotesk,sans-serif" font-size="22" font-weight="600" fill="#fff">${esc(id)}</text><path d="M0 130h300v20H0z" fill="#b8b3aa"/><path d="M140 130h76l8 20h-92z" fill="#d9d5cd"/><path d="M24 130c0-18 26-20 32-8 8-12 34-8 34 8zM234 130c0-16 22-18 27-7 6-9 25-6 25 7z" fill="#3f7d4e"/></svg>`};
const badges=u=>(u.balance>0?'<span class="badge l">Balance due</span>':'')+(u.open?`<span class="badge r">${u.open} open ${u.open===1?'request':'requests'}</span>`:'');
const chips=t=>t.length?`<div class="chips">${t.map(x=>`<span class="chip">${esc(x)}</span>`).join('')}</div>`:'';
function unitList(){const us=shownUnits();if(!us.length)return '<p>No unit matches that search.</p>';
 if(ui.mode==='list')return `<section><table class="stack"><thead><tr><th>Unit</th><th>Owner</th><th>Tags</th><th class="n">Open requests</th><th class="n">Monthly dues</th><th class="n">Balance</th></tr></thead><tbody>${us.map(u=>`<tr><td><a href="#unit-${esc(u.id)}">${esc(u.name)}</a></td><td>${esc(u.owner)}</td><td>${esc(u.tags.join(', '))}</td><td class="n">${u.open}</td><td class="n">${u.has?usd(u.billed):''}</td><td class="n${u.balance>0?' bad':''}">${u.has?usd(u.balance):'No record'}</td></tr>`).join('')}</tbody></table></section>`;
 return `<div class="cards">${us.map(u=>`<article class="card"><div class="pic">${pic(u.id)}${badges(u)}</div><div class="in"><h3><a href="#unit-${esc(u.id)}">${esc(u.name)}</a></h3><small class="mute">${esc(u.owner||'Owner not entered')}</small></div><div class="kv"><b${u.balance>0?' class="bad"':''}>${u.has?usd(u.balance):'No record'}</b><small class="mute">Outstanding balance</small></div><div class="kv"><b>${u.has?usd(u.billed):'No record'}</b><small class="mute">Monthly dues</small></div>${u.tags.length?`<div class="kv">${chips(u.tags)}</div>`:''}${edit?`<div class="kv">${btn('unit',u.id,'Edit unit')}</div>`:''}</article>`).join('')}</div>`}
// Text that starts like a formula is quoted so a spreadsheet does not run it.
const cell=v=>{let t=String(v??'');if(typeof v==='string'&&/^[=+\-@\t\r]/.test(t))t="'"+t;return '"'+t.replace(/"/g,'""')+'"'};
function exportUnits(){const rows=[['Unit','Owner','Tags','Open requests','Monthly dues','Balance','Month'],...shownUnits().map(u=>[u.name,u.owner,u.tags.join('; '),u.open,u.has?u.billed:'',u.has?u.balance:'',month])];
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\ufeff'+rows.map(r=>r.map(cell).join(',')).join('\r\n')],{type:'text/csv'}));a.download='units-'+(month||'list')+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),10000)}

const V={
quick(){const a=steps(),st=D.settings.main||{},n=a.filter(x=>x.done).length;return `<p class="mute" style="margin-bottom:16px">${st.sample?'Complete these steps to replace the sample with your HOA records.':n+' of '+(a.length-1)+' setup steps are done. The invitation comes last.'}</p><ol class="steps">${a.map((x,k)=>{const off=st.sample&&k>0;return `<li${off?' class="off"':''}><span class="ic${x.done?' ok':''}"><svg viewBox="0 0 24 24" aria-hidden="true">${ICON[x.done?'check':x.i]}</svg></span><div><h3>${esc(x.t)}${x.done?' <small class="tag">Done</small>':''}</h3><small class="mute">${off?'Available after you clear the sample data.':esc(x.d)}</small></div>${off||(x.b[0]==='clear'&&x.done)?'':`<button type="button" data-step="${esc(x.b[0])}" data-arg="${esc(x.b[2]||'')}"${!x.done&&x===a.find(z=>!z.done&&z.i!=='logo')?' class="go"':''}>${esc(x.b[1])}</button>`}</li>`}).join('')}</ol><input id="logofile" type="file" accept="image/png,image/jpeg,image/webp" hidden><p id="qmsg" role="status" class="mute"></p>`},
overview(m,s){
 const ok=!s.op.difference&&!s.res.difference,open=list('issues').filter(i=>i.status!=='Done').sort((a,b)=>(a.due||'9')<(b.due||'9')?-1:1);
 const max=Math.max(1,...s.lines.map(l=>Math.max(l.actual,l.budget)));
 return `<p class="lead">${ok?'Both accounts match the bank for '+esc(mName(month)):'The books and the bank do not match for '+esc(mName(month))}</p>
 <div class="figs">${[['Operating cash',s.op.end],['Reserve fund',s.res.end],['Spent this month',s.spent],['Dues still owed',s.owed]].map(([a,b])=>`<div><span class="fig">${usd(b)}</span><small class="mute">${a}</small></div>`).join('')}</div>
 ${m.note?`<section><h2>Note for owners</h2><p>${esc(m.note)}</p></section>`:''}
 <div class="two"><section><h2>${s.hasBudget?(s.spent<=s.planned?usd(s.planned-s.spent)+' under budget':usd(s.spent-s.planned)+' over budget'):'Spending by category'}</h2>${s.hasBudget?'<small class="mute">The vertical mark is the monthly budget.</small>':'<small class="mute">No budget has been entered for this year.</small>'}
 ${s.lines.map(l=>`<div class="row"><div><span>${esc(l.name)}</span><span class="n">${usd(l.actual)}</span></div><div class="track"><i style="width:${Math.max(0,l.actual)/max*100}%"></i>${s.hasBudget?`<b style="left:calc(${Math.max(0,l.budget)/max*100}% - 1px)"></b>`:''}</div></div>`).join('')}</section>
 <section><h2>${open.length} open ${open.length===1?'request':'requests'}</h2>${open.map(i=>`<div class="item"><div><h3>${esc(i.title)}</h3><small class="mute">${i.due?'Due '+day(i.due):'No due date'}</small></div><span class="tag">${esc(i.status)}</span></div>`).join('')||'<p>Nothing is open.</p>'}</section></div>`},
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
records(){return `<section><h2>Association documents</h2>${list('records').sort((a,b)=>a.title<b.title?-1:1).map(r=>`<div class="item"><div><h3>${/^https:\/\//.test(r.link||'')?`<a href="${esc(r.link)}" target="_blank" rel="noopener">${esc(r.title)}</a>`:esc(r.title)}</h3><small class="mute">${esc([r.type,day(r.date),r.note].filter(Boolean).join(' · '))}</small></div><div class="acts" style="align-items:center"><span class="tag">${esc(r.status)}</span>${btn('record',r.id,'Edit')}</div></div>`).join('')||'<p>No documents have been added yet.</p>'}</section>`},
issues(){const o={'Open':0,'In progress':1,'Done':2};return `<section><h2>Maintenance and board requests</h2>${list('issues').sort((a,b)=>o[a.status]-o[b.status]||((a.due||'9')<(b.due||'9')?-1:1)).map(r=>`<div class="item"><div><h3>${esc(r.title)}</h3><small class="mute">${esc([r.unit,r.due&&(r.status==='Done'?'Date ':'Due ')+day(r.due),r.note].filter(Boolean).join(' · '))}</small></div><div class="acts" style="align-items:center"><span class="tag">${esc(r.status)}</span>${btn('issue',r.id,'Edit')}</div></div>`).join('')||'<p>No requests have been added yet.</p>'}</section>`},
units(){return `<div class="tools"><input id="uq" type="search" placeholder="Search unit, owner or tag" aria-label="Search units" value="${esc(ui.q)}"><select id="us" aria-label="Sort units">${[['unit','Sort by unit'],['balance','Highest balance first'],['open','Most open requests first']].map(([k,t])=>`<option value="${k}"${ui.sort===k?' selected':''}>${t}</option>`).join('')}</select><button type="button" data-mode="cards" aria-pressed="${ui.mode==='cards'}">Cards</button><button type="button" data-mode="list" aria-pressed="${ui.mode==='list'}">List</button><button type="button" id="ucsv">Export CSV</button></div><div id="ulist">${unitList()}</div>`},
unit(){const id=location.hash.slice(6),u=unitRow(id,month),ms=Object.keys(D.dues).sort().reverse(),q=list('issues').filter(i=>i.unit==='Unit '+id);
 if(!unitIds().includes(id))return '<p>This unit does not exist.</p>';
 return `<div class="two"><article class="card"><div class="pic">${pic(id)}${badges(u)}</div><div class="in"><h2>${esc(u.name)}</h2><p class="mute">${esc(u.owner||'Owner not entered')}</p></div>${u.tags.length?`<div class="kv">${chips(u.tags)}</div>`:''}${u.note?`<div class="kv">${esc(u.note)}</div>`:''}</article><section><h2>Requests</h2>${q.map(i=>`<div class="item"><div><h3>${esc(i.title)}</h3><small class="mute">${i.due?day(i.due):'No date'}</small></div><span class="tag">${esc(i.status)}</span></div>`).join('')||'<p>No requests for this unit.</p>'}</section></div>
 <section style="margin-top:20px"><h2>Dues by month</h2><table class="stack"><thead><tr><th>Month</th><th class="n">Previous balance</th><th class="n">Billed</th><th class="n">Paid</th><th class="n">Balance</th></tr></thead><tbody>${ms.map(m=>{const x=D.dues[m].units.find(y=>y.unit===id);return x?`<tr><td>${esc(mName(m))}</td><td class="n">${usd(x.prior)}</td><td class="n">${usd(x.billed)}</td><td class="n">${usd(x.paid)}</td><td class="n${HOA.unitBalance(x)>0?' bad':''}">${usd(HOA.unitBalance(x))}</td></tr>`:''}).join('')||'<tr><td>No dues have been entered.</td></tr>'}</tbody></table></section>`},
vendors(){const vs=HOA.vendorTotals(list('payments'),month);return `<section><h2>Vendors paid in ${esc(month.slice(0,4))}, through ${esc(mName(month))}</h2><table class="stack"><thead><tr><th>Vendor</th><th>Category</th><th>Last payment</th><th class="n">Payments</th><th class="n">Total</th></tr></thead><tbody>${vs.map(v=>`<tr><td>${esc(v.payee)}</td><td>${esc(v.categories.join(', '))}</td><td>${day(v.last)}</td><td class="n">${v.count}</td><td class="n">${usd(v.total)}</td></tr>`).join('')||'<tr><td>No payments have been entered this year.</td></tr>'}</tbody></table></section>`},
budget(m,s){const y=month.slice(0,4),t=HOA.yearSpending(list('payments'),month),b=D.budgets[y],max=Math.max(1,...s.lines.map(l=>Math.max(t[l.name]||0,l.budget*12)));
 if(!b)return '<section><h2>No budget for '+esc(y)+'</h2><p>The yearly budget will appear here once it is entered.</p></section>';
 return `<section><h2>${esc(y)} spending against the yearly budget</h2><p class="mute">Recorded payments through ${esc(mName(month))}. The full bar is the largest yearly budget; the vertical mark is each category's budget.</p>${s.lines.map(l=>`<div class="row"><div><span>${esc(l.name)}</span><span class="n">${usd(t[l.name]||0)} of ${usd(l.budget*12)}</span></div><div class="track"><i style="width:${Math.max(0,t[l.name]||0)/max*100}%"></i><b style="left:calc(${l.budget*12/max*100}% - 1px)"></b></div></div>`).join('')}</section>`}
};
const TOP={quick:()=>'',overview:()=>btn('month',month,'Edit month')+btn('month','','Add next month',1),financials:()=>btn('budget',month.slice(0,4),'Edit budget')+btn('month',month,'Edit month'),payments:()=>btn('payment','','Add payment',1),records:()=>btn('record','','Add document',1),issues:()=>btn('issue','','Add request',1),units:()=>btn('month',month,'Edit dues'),unit:()=>btn('unit',location.hash.slice(6),'Edit unit')+btn('issue','','Add request',1),vendors:()=>btn('payment','','Add payment',1),budget:()=>btn('budget',month.slice(0,4),'Edit budget')};

function draw(){
 const v=view(),ids=Object.keys(D.months).sort().reverse();
 $('nav').innerHTML=(role==='owner'&&unitIds().includes(myUnit)?`<a href="#unit-${esc(myUnit)}"${location.hash==='#unit-'+myUnit?' aria-current="page"':''}><svg viewBox="0 0 24 24" aria-hidden="true">${ICON.units}</svg>My unit</a>`:'')+Object.entries(VIEWS).filter(([k])=>k!=='quick'||edit).map(([k,t])=>`${GROUP_START.includes(k)?'<div class="gap"></div>':''}<a href="#${k}"${k===v||(v==='unit'&&k==='units'&&!(role==='owner'&&location.hash==='#unit-'+myUnit))?' aria-current="page"':''}><svg viewBox="0 0 24 24" aria-hidden="true">${ICON[k]}</svg>${t}</a>`).join('');
 const st=D.settings.main||{};$('name').textContent=st.name||'HOA owner portal';const okLogo=/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(st.logo||'');$('logo').hidden=!okLogo;$('mark').toggleAttribute('hidden',okLogo);if(okLogo&&$('logo').src!==st.logo)$('logo').src=st.logo;$('sample').hidden=!st.sample;
 if(!['months','payments','budgets','records','issues','dues','units'].every(k=>got[k]))return;
 $('status').hidden=true;document.body.classList.toggle('picking',!role);if(!role){$('view').innerHTML=roleScreen();return}
 $('emode').hidden=role==='owner';
 if(!booted){booted=true;if(role==='manager'&&!edit){$('emode').click();return}}
 if(!ids.includes(month))month=ids[0]||'';
 const dated=!['quick','records','issues','unit'].includes(v)&&!(v==='units'&&!month);
 if(dated&&!month){$('view').innerHTML=`<p class="lead">No months have been entered yet</p>${edit?btn('month','','Add the first month',1):'<p>Figures will appear here once the first month is added.</p>'}`;return}
 $('view').innerHTML=`<div class="bar"><div class="acts" style="align-items:center;gap:18px"><h2>${v==='unit'?'<a href="#units">All units</a>':VIEWS[v]}</h2>${dated?`<label>Month <select id="mon">${ids.map(i=>`<option value="${esc(i)}"${i===month?' selected':''}>${esc(mName(i))}</option>`).join('')}</select></label>`:''}</div><div class="acts">${TOP[v]()}</div></div>`+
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
 if(kind==='settings'){const m=D.settings.main||{};return{title:'Portal settings',help:'Set the number of units before you add the first month.',v:{name:m.name,units:m.units||5,sample:m.sample?'Yes':'No'},f:[{k:'name',l:'Association name',r:1},{k:'units',l:'Number of units',t:'number',r:1},opt('sample','Show the sample data label',['Yes','No'])],save:x=>db.doc('settings/main').set({...m,name:x.name,units:Math.max(1,Math.round(x.units)),sample:x.sample==='Yes'})}}
 if(kind==='budget'){const b=D.budgets[id]||{lines:{}},v={};HOA.CATEGORIES.forEach((c,i)=>v['l'+i]=b.lines[c]||0);return{title:id+' monthly budget',help:'Enter the approved amount per month.',v,f:HOA.CATEGORIES.map((c,i)=>money('l'+i,c)),save:x=>db.doc('budgets/'+id).set({lines:Object.fromEntries(HOA.CATEGORIES.map((c,i)=>[c,x['l'+i]]))})}}
 if(kind==='unit'){const u=D.units[id]||{};return{title:'Edit unit '+id,help:'Every owner who has the password can see these details.',v:{owner:u.owner,tags:(u.tags||[]).join(', '),note:u.note},f:[{k:'owner',l:'Owner'},{k:'tags',l:'Tags, separated by commas'},{k:'note',l:'Note',t:'area'}],save:x=>db.doc('units/'+id).set({owner:x.owner,tags:x.tags.split(',').map(t=>t.trim()).filter(Boolean),note:x.note})}}
 const T={payment:['payments','payment',[{k:'date',l:'Date',t:'date',r:1},{k:'check',l:'Check number'},{k:'payee',l:'Payee',r:1},{k:'description',l:'What it was for'},opt('category','Category',HOA.CATEGORIES),{...money('amount','Amount'),r:1},{k:'approved',l:'Board approval date',t:'date'},{k:'cleared',l:'Month it cleared the bank',t:'month'}],{date:month?month+'-01':'',category:HOA.CATEGORIES[0]}],
 record:['records','document',[{k:'title',l:'Title',r:1},opt('type','Type',['Financial','Governing','Insurance','Meetings','Contracts','Other']),opt('status','Status',['Needed','Requested','Available']),{k:'date',l:'Document date',t:'date'},{k:'link',l:'Link (must start with https://)',t:'url'},{k:'note',l:'Note',t:'area'}],{status:'Needed',type:'Financial'}],
 issue:['issues','request',[{k:'title',l:'Title',r:1},opt('unit','Where',['Common area',...unitIds().map(i=>'Unit '+i)]),opt('status','Status',['Open','In progress','Done']),{k:'due',l:'Date',t:'date'},{k:'note',l:'Note',t:'area'}],{status:'Open',unit:view()==='unit'?'Unit '+location.hash.slice(6):'Common area'}]}[kind];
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
$('view').addEventListener('click',e=>{const b=e.target.closest('[data-role],[data-unit],[data-back]');if(!b)return;
 if(b.dataset.role==='owner'){asking=true;draw()}else if(b.dataset.role)setRole(b.dataset.role);else if(b.dataset.unit)setRole('owner',b.dataset.unit);else{asking=false;draw()}$('view').querySelector('button,select')?.focus()});
$('view').addEventListener('click',async e=>{const b=e.target.closest('[data-step]');if(!b||!edit)return;const k=b.dataset.step;
 if(k==='clear'){if(!(D.settings.main||{}).sample)return;if(b.dataset.sure)HOAstore.clear();else{b.dataset.sure='1';b.textContent='Clear everything?'}}
 else if(k==='settings')open('settings','main');else if(k==='logo')$('logofile').click();else if(k==='save')$('esave').click();
 else if(k==='invite'){const n=(D.settings.main||{}).name||'our HOA',t=`Hello,\n\nThe owner portal for ${n} is ready. It shows the finances, payments, dues, documents and open requests. It is view only.\n\n${location.origin+location.pathname}\n\nI will send you the password separately. Please keep it private.\n\nThank you`;
  try{await navigator.clipboard.writeText(t);$('qmsg').textContent='The invitation was copied. Paste it into an email.'}catch{$('qmsg').textContent=t}}
 else if(k[0]==='#')location.hash=k;else open(k,b.dataset.arg)});
$('view').addEventListener('change',async e=>{if(e.target.id!=='logofile'||!e.target.files[0])return;
 try{const im=await createImageBitmap(e.target.files[0]),z=Math.min(1,320/im.width,160/im.height),c=document.createElement('canvas');c.width=Math.max(1,Math.round(im.width*z));c.height=Math.max(1,Math.round(im.height*z));c.getContext('2d').drawImage(im,0,0,c.width,c.height);await db.doc('settings/main').set({...D.settings.main,logo:c.toDataURL('image/png')})}catch{$('qmsg').textContent='That image could not be read. Try a PNG or JPG file.'}});
$('chrole').addEventListener('click',()=>{role='';asking=false;draw();scrollTo(0,0);$('view').querySelector('button')?.focus()});
$('view').addEventListener('input',e=>{if(e.target.id==='uq'){ui.q=e.target.value;$('ulist').innerHTML=unitList()}});
$('view').addEventListener('click',e=>{const m=e.target.closest('[data-mode]');if(m){ui.mode=m.dataset.mode;keep();draw();document.querySelector('[data-mode='+ui.mode+']').focus()}if(e.target.id==='ucsv')exportUnits()});
$('view').addEventListener('change',e=>{if(e.target.id==='us'){ui.sort=e.target.value;keep();$('ulist').innerHTML=unitList()}if(e.target.id==='mon'){month=e.target.value;draw();$('mon').focus()}});
window.HOAapp={setEdit(v){edit=v;draw()},settings(){open('settings','main')},redraw:()=>draw()};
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
 const need=['settings','months','payments','budgets','records','issues','dues','units'];
 for(const k of need)db.collection(k).limit(1000).onSnapshot(q=>{D[k]=Object.fromEntries(q.docs.map(x=>[x.id,x.data()]));
  if(!q.metadata.fromCache||q.docs.length)got[k]=1;if(!q.metadata.fromCache)got[k+'!']=1;
  if(need.every(n=>got[n+'!']))clearTimeout(slow);draw();
  if(form&&edit&&need.every(n=>got[n+'!'])){const f=form;form=null;open(f.kind,f.id,f.v)}},()=>{clearTimeout(slow);fail('The connection to the records was lost. Reload the page to try again.')});
}
window.claude?.hot?.ready?window.claude.hot.ready(start):start(window.claude?.hot?.data);
}
