/* Finance Advisor – app logic. No AI, no external services except Firebase (login + storage). */
const DEFAULT_CATS=['Eat','Living','Entertainment','Date','Vehicle','Groceries','Monthly','Loan Payment','Adjustment','Other'];
const ENTRY_TYPES=['expense','income','saving','withdrawal','loan'];
const TERMS=['Short Term','Long Term'];
const WDR_REASONS=['Emergency','Purchase','Loan Payment','Other'];

let entries=[],savingTarget=1000000,savedPlans=[],catTags={},customCats=[...DEFAULT_CATS];
let curType='expense',curCat='Eat',incomeCat='Salary',monthlySub='Fixed',lpSub='Short Term',loanType='Short Term',planPrio='Urgent',wdrReason='Emergency',linkedLoanId=null;
let lastPlan=null,pendWdr=null;
let summaryMode='month';   // 'month' | 'alltime' | 'daily'
let summaryMonth=null;     // 'YYYY-MM'

/* ── small helpers ── */
function localISO(d){d=d||new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');}
function todayStr(){return localISO();}
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
function rp(n){return'Rp '+Math.round(n).toLocaleString('id-ID');}
function fmtMonth(ym){const[y,m]=ym.split('-');const months=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];return months[parseInt(m)-1]+' '+y;}
function $(id){return document.getElementById(id);}
function show(id){const el=$(id);if(el)el.style.display='block';}
function hide(id){const el=$(id);if(el)el.style.display='none';}
function copyText(text,okMsg){
  const fb=()=>{const ta=document.createElement('textarea');ta.value=text;ta.style.cssText='position:fixed;opacity:0';document.body.appendChild(ta);ta.focus();ta.select();try{document.execCommand('copy');alert(okMsg);}catch(e){alert('Could not copy automatically.');}document.body.removeChild(ta);};
  if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(text).then(()=>alert(okMsg)).catch(fb);}else fb();
}

/* ── data validation (protects against broken/foreign backup files) ── */
function str(v,max){return v==null?'':String(v).slice(0,max);}
function sanitizeEntry(e){
  if(!e||typeof e!=='object')return null;
  if(!ENTRY_TYPES.includes(e.type))return null;
  const amount=Number(e.amount);if(!isFinite(amount)||amount<=0)return null;
  if(typeof e.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(e.date))return null;
  let id=Number(e.id);if(!isFinite(id))id=Date.now()+Math.floor(Math.random()*100000);
  const dflt={income:'Income',saving:'Saving',loan:'Loan',withdrawal:'Withdrawal',expense:'Other'}[e.type];
  const o={id,type:e.type,amount,date:e.date,category:str(e.category,40)||dflt,desc:str(e.desc,200)};
  if(e.incomeCategory)o.incomeCategory=str(e.incomeCategory,40);
  if(e.isAdjustment)o.isAdjustment=true;
  if(e.monthlySub==='Fixed'||e.monthlySub==='Variable')o.monthlySub=e.monthlySub;
  if(TERMS.includes(e.loanPaySub))o.loanPaySub=e.loanPaySub;
  if(e.linkedLoanId!=null&&isFinite(Number(e.linkedLoanId)))o.linkedLoanId=Number(e.linkedLoanId);
  if(TERMS.includes(e.loanType))o.loanType=e.loanType;
  if(e.loanTotal!=null&&isFinite(Number(e.loanTotal))&&Number(e.loanTotal)>0)o.loanTotal=Number(e.loanTotal);
  if(WDR_REASONS.includes(e.wdrReason))o.wdrReason=e.wdrReason;
  return o;
}
function sanitizePlan(p){
  if(!p||typeof p!=='object')return null;
  const n=v=>isFinite(Number(v))?Number(v):0;
  if(!p.item)return null;
  return{id:isFinite(Number(p.id))?Number(p.id):Date.now(),item:str(p.item,80),price:n(p.price),monthly:n(p.monthly),alreadySaved:n(p.alreadySaved),months:Math.max(0,Math.round(n(p.months))),dateStr:str(p.dateStr,40),walletTotal:n(p.walletTotal),monthsWithWallet:Math.max(0,Math.round(n(p.monthsWithWallet))),prio:p.prio==='Want'?'Want':'Urgent',remaining:n(p.remaining),created:str(p.created,10)};
}
function sanitizeSettings(s){
  const out={savingTarget:1000000,savedPlans:[],catTags:{},customCats:[...DEFAULT_CATS],userCategories:[],ui:{tutorialEnabled:true,tutorialDone:false,guideHidden:false}};
  if(!s||typeof s!=='object')return out;
  if(isFinite(Number(s.savingTarget))&&Number(s.savingTarget)>=0)out.savingTarget=Number(s.savingTarget);
  if(Array.isArray(s.savedPlans))out.savedPlans=s.savedPlans.map(sanitizePlan).filter(Boolean);
  if(s.catTags&&typeof s.catTags==='object'){for(const k of Object.keys(s.catTags)){if(k==='__proto__')continue;const v=s.catTags[k];if(v==='Urgent'||v==='Want')out.catTags[str(k,40)]=v;}}
  if(Array.isArray(s.customCats)){const c=s.customCats.filter(x=>typeof x==='string'&&/^[\w &\-]{1,30}$/.test(x));if(c.length)out.customCats=c;}
  if(Array.isArray(s.userCategories)){const seen=new Set();for(const c of s.userCategories){const k=sanitizeUserCat(c);if(!k)continue;const key=k.kind+':'+k.name.toLowerCase();if(seen.has(key)||out.userCategories.length>=60)continue;seen.add(key);out.userCategories.push(k);}}
  if(s.ui&&typeof s.ui==='object'){for(const f of['tutorialEnabled','tutorialDone','guideHidden'])if(typeof s.ui[f]==='boolean')out.ui[f]=s.ui[f];}
  return out;
}
function applySettings(s){savingTarget=s.savingTarget;savedPlans=s.savedPlans;catTags=s.catTags;customCats=s.customCats;userCategories=s.userCategories;ui=s.ui;}

/* ── cloud saving (diff-based: only changed months are written) ── */
let cloudUser=null;                       // {uid,userId} while logged in
let lastSaved={months:{},settings:null};  // what the cloud is known to hold
let saveTimer=null,timerPending=false,inflight=0,saveFailed=false,retryTimer=null;
function monthKey(e){return(e.date||'').slice(0,7)||'undated';}
function groupByMonth(list){const g={};for(const e of list){const k=monthKey(e);(g[k]=g[k]||[]).push(e);}return g;}
function settingsJson(){return JSON.stringify({savingTarget,savedPlans,catTags,customCats,userCategories,ui});}
function persist(){updateSessBar();scheduleSave();}
function scheduleSave(){
  if(!cloudUser)return;
  timerPending=true;setSync();
  clearTimeout(saveTimer);saveTimer=setTimeout(flushSave,400);
}
function flushSave(){
  clearTimeout(saveTimer);timerPending=false;
  const FA=window.FA_CLOUD;
  if(!cloudUser||!FA||!FA.saveMonth){setSync();return;}
  const groups=groupByMonth(entries);
  const jobs=[];
  for(const k of Object.keys(groups)){
    const j=JSON.stringify(groups[k]);
    if(lastSaved.months[k]!==j){const prev=lastSaved.months[k];lastSaved.months[k]=j;
      jobs.push({run:()=>FA.saveMonth(k,j),undo:()=>{if(lastSaved.months[k]===j){if(prev===undefined)delete lastSaved.months[k];else lastSaved.months[k]=prev;}}});}
  }
  for(const k of Object.keys(lastSaved.months)){
    if(!groups[k]){const prev=lastSaved.months[k];delete lastSaved.months[k];
      jobs.push({run:()=>FA.deleteMonth(k),undo:()=>{if(!(k in lastSaved.months))lastSaved.months[k]=prev;}});}
  }
  const sj=settingsJson();
  if(sj!==lastSaved.settings){const prev=lastSaved.settings;lastSaved.settings=sj;
    jobs.push({run:()=>FA.saveSettings(sj),undo:()=>{if(lastSaved.settings===sj)lastSaved.settings=prev;}});}
  for(const job of jobs){
    inflight++;
    let p;try{p=Promise.resolve(job.run());}catch(err){p=Promise.reject(err);}
    p.then(()=>{inflight--;saveFailed=false;setSync();})
     .catch(err=>{inflight--;job.undo();saveFailed=true;setSync();clearTimeout(retryTimer);retryTimer=setTimeout(flushSave,5000);console.error('Save failed',err);});
  }
  setSync();
}
function setSync(){
  const chip=$('sync-chip'),txt=$('sync-txt');if(!chip||!txt)return;
  let cls='ok',t='Saved';
  if(saveFailed){cls='err';t='Not saved – retrying';}
  else if(inflight>0||timerPending){cls='busy';t=navigator.onLine===false?'Offline – will sync':'Saving…';}
  else if(navigator.onLine===false){cls='busy';t='Offline';}
  chip.className='sync '+cls;txt.textContent=t;
}
window.addEventListener('online',()=>{setSync();if(cloudUser)flushSave();});
window.addEventListener('offline',setSync);
window.addEventListener('beforeunload',e=>{if(inflight>0||timerPending){e.preventDefault();e.returnValue='';}});
function flushNow(){if(timerPending)flushSave();}
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')flushNow();});
window.addEventListener('pagehide',flushNow);

function updateSessBar(){
  const el=$('sess-info');if(!el)return;
  const{balance}=walletBal();
  const inc=entries.filter(e=>e.type==='income').reduce((s,e)=>s+e.amount,0);
  const exp=entries.filter(e=>e.type==='expense').reduce((s,e)=>s+e.amount,0);
  el.textContent=`${entries.length} entries · ${rp(inc)} income · ${rp(exp)} exp · ${rp(balance)} wallet`;
}
function walletBal(){
  const ts=entries.filter(e=>e.type==='saving').reduce((s,e)=>s+e.amount,0);
  const tw=entries.filter(e=>e.type==='withdrawal').reduce((s,e)=>s+e.amount,0);
  return{totalSaved:ts,totalWithdrawn:tw,balance:ts-tw};
}



/* ── NAV ── */
function nav(t){
  document.querySelectorAll('.tab-content').forEach(el=>el.classList.remove('on'));
  document.querySelectorAll('.nav-btn').forEach(el=>el.classList.remove('on'));
  document.getElementById('tab-'+t).classList.add('on');
  const tabs=['home','log','wallet','loans','summary','report','backup','plan'];
  document.querySelectorAll('.nav-btn')[tabs.indexOf(t)].classList.add('on');
  if(t==='home')renderHome();
  if(t==='summary'){renderSummaryTab();}
  if(t==='wallet')renderWallet();
  if(t==='loans')renderLoans();
  if(t==='plan')renderReminders();
  if(t==='report'){buildReportPeriods();renderTagEditor();renderReport();}
  if(t==='backup')renderAccount();
}

/* ── TYPE SWITCHING ── */
function setType(t){
  curType=t;
  ['expense','income','saving','withdrawal','loan'].forEach(x=>{const el=document.getElementById('t-'+x);if(el)el.classList.toggle('on',x===t);});
  document.getElementById('cat-wrap').style.display=t==='expense'?'block':'none';
  document.getElementById('income-cat-wrap').style.display=t==='income'?'block':'none';
  document.getElementById('loan-wrap').style.display=t==='loan'?'block':'none';
  document.getElementById('saving-note-wrap').style.display=t==='saving'?'block':'none';
  document.getElementById('withdrawal-wrap').style.display=t==='withdrawal'?'block':'none';
  document.getElementById('wdr-confirm').style.display='none';
  document.getElementById('note-req').style.display=(t==='loan'||t==='withdrawal')?'inline':'none';
  document.getElementById('add-btn').style.display='block';
  document.getElementById('desc').placeholder=t==='loan'?'Required: lender, purpose, terms...':t==='withdrawal'?'Required: why are you taking out saving?':t==='saving'?'Optional note...':'Short description...';
  if(t==='income'){incomeCat='Salary';renderIncomeCatPills();document.getElementById('income-adj-info').style.display='none';}
  if(t==='expense'){if(!curCat||!expenseNames().includes(curCat))curCat='Eat';renderCatPills();resetCatSubs();}
  if(t==='loan'){document.getElementById('short-loan-warn').style.display='block';}
}
function resetCatSubs(){
  document.getElementById('monthly-sub').style.display='none';
  document.getElementById('loan-pay-sub').style.display='none';
  document.getElementById('adj-info').style.display='none';
  document.getElementById('note-tip').style.display='none';
}
function setCat(el,cat){
  curCat=cat;
  document.querySelectorAll('#cat-pills-wrap .pill').forEach(p=>p.classList.remove('on'));
  el.classList.add('on');
  document.getElementById('note-tip').style.display=cat==='Other'?'block':'none';
  document.getElementById('monthly-sub').style.display=cat==='Monthly'?'block':'none';
  document.getElementById('loan-pay-sub').style.display=cat==='Loan Payment'?'block':'none';
  document.getElementById('adj-info').style.display=cat==='Adjustment'?'block':'none';
  if(cat==='Loan Payment')populateLoanDropdown();
}
function setIncomeCat(el,cat){
  incomeCat=cat;
  document.querySelectorAll('#income-cat-pills .pill').forEach(p=>p.classList.remove('on'));
  el.classList.add('on');
  document.getElementById('income-adj-info').style.display=cat==='Adjustment'?'block':'none';
}
function setMonthlySub(el,v){monthlySub=v;document.querySelectorAll('#monthly-sub .pill').forEach(p=>p.classList.remove('on'));el.classList.add('on');}
function setLoanPaySub(el,v){lpSub=v;document.querySelectorAll('#loan-pay-sub .pill').forEach(p=>p.classList.remove('on'));el.classList.add('on');}
function setLoanType(el,v){loanType=v;document.querySelectorAll('#loan-wrap .pill').forEach(p=>p.classList.remove('on'));el.classList.add('on');document.getElementById('short-loan-warn').style.display=v==='Short Term'?'block':'none';}
function setPlanPrio(p){planPrio=p;document.getElementById('pl-urgent').classList.toggle('on',p==='Urgent');document.getElementById('pl-want').classList.toggle('on',p==='Want');}
function setWdrReason(el,r){wdrReason=r;document.querySelectorAll('#wdr-reason-pills .pill').forEach(p=>p.classList.remove('on'));el.classList.add('on');}
function saveTarget(){const v=parseInt(document.getElementById('saving-target').value||'1000000');savingTarget=isNaN(v)?1000000:v;persist();renderWallet();alert('Target set to '+rp(savingTarget));}

/* ── LOAN DROPDOWN FOR PAYMENTS ── */
function populateLoanDropdown(){
  const sel=document.getElementById('loan-link-sel');
  const loans=entries.filter(e=>e.type==='loan');
  sel.innerHTML='<option value="">-- Select loan (optional) --</option>'+loans.map(e=>`<option value="${e.id}">${esc(e.desc||'Loan')} — ${rp(e.loanTotal||e.amount)} (${esc(e.loanType||'')})</option>`).join('');
  sel.onchange=()=>{linkedLoanId=sel.value?parseInt(sel.value):null;};
}

/* ── ADD ENTRY ── */
function handleAdd(){
  if(curType==='withdrawal'){
    const amount=parseFloat(document.getElementById('amount').value||'0');
    const desc=document.getElementById('desc').value.trim();
    const date=document.getElementById('edate').value||todayStr();
    if(!amount||amount<=0){alert('Enter a valid amount.');return;}
    if(!desc){alert('Note is required for withdrawals.');return;}
    const{balance}=walletBal();
    if(amount>balance){alert('Insufficient wallet balance! Available: '+rp(balance));return;}
    document.getElementById('wdr-detail').innerHTML=`Withdraw <strong>${rp(amount)}</strong><br>Reason: ${esc(wdrReason)} — ${esc(desc)}<br>Remaining after: <strong>${rp(balance-amount)}</strong>`;
    pendWdr={amount,desc,date,wdrReason};
    document.getElementById('wdr-confirm').style.display='block';
    document.getElementById('add-btn').style.display='none';
  }else addEntry();
}
function confirmWdr(){
  if(!pendWdr)return;
  entries.push({id:Date.now(),type:'withdrawal',category:'Withdrawal',amount:pendWdr.amount,desc:pendWdr.desc,date:pendWdr.date,wdrReason:pendWdr.wdrReason});
  persist();
  document.getElementById('amount').value='';document.getElementById('desc').value='';
  document.getElementById('wdr-confirm').style.display='none';document.getElementById('add-btn').style.display='block';
  pendWdr=null;alert('Withdrawal recorded.');
}
function cancelWdr(){pendWdr=null;document.getElementById('wdr-confirm').style.display='none';document.getElementById('add-btn').style.display='block';}

function addEntry(){
  const amount=parseFloat(document.getElementById('amount').value||'0');
  const saveNote=(document.getElementById('saving-note')||{}).value||'';
  const descVal=document.getElementById('desc').value.trim();
  const date=document.getElementById('edate').value||todayStr();
  if(!amount||amount<=0){alert('Enter a valid amount.');return;}
  if(curType==='expense'&&curCat==='Other'&&!descVal){alert('Note required for "Other"!');return;}
  if(curType==='loan'&&!descVal){alert('Note required for loans.');return;}


  const e={id:Date.now(),type:curType,amount,desc:curType==='saving'?saveNote.trim():descVal,date};

  if(curType==='income'){
    e.category='Income';e.incomeCategory=incomeCat;
    if(incomeCat==='Adjustment')e.isAdjustment=true;
  } else if(curType==='saving'){
    e.category='Saving';
  } else if(curType==='loan'){
    e.category='Loan';e.loanType=loanType;
    const lt=parseFloat(document.getElementById('loan-total').value||'0');
    e.loanTotal=lt>0?lt:amount;
  } else if(curType==='expense'){
    e.category=curCat;
    if(curCat==='Monthly')e.monthlySub=monthlySub;
    if(curCat==='Loan Payment'){e.loanPaySub=lpSub;if(linkedLoanId)e.linkedLoanId=linkedLoanId;}
    if(curCat==='Adjustment')e.isAdjustment=true;
  }
  entries.push(e);persist();
  document.getElementById('amount').value='';document.getElementById('desc').value='';
  if(document.getElementById('saving-note'))document.getElementById('saving-note').value='';
  if(document.getElementById('loan-total'))document.getElementById('loan-total').value='';
  linkedLoanId=null;
  alert('Entry added!');
}

function activeTab(){const on=document.querySelector('.tab-content.on');return on?on.id.replace('tab-',''):'log';}
function refreshCurrent(){
  const t=activeTab();
  if(t==='home')renderHome();
  else if(t==='summary'){if(summaryMode==='daily')renderDailySummary();else{if(summaryMode==='month')buildMonthTabs();renderSummary();}}
  else if(t==='wallet')renderWallet();else if(t==='loans')renderLoans();else if(t==='plan')renderReminders();
  else if(t==='report'){buildReportPeriods();renderTagEditor();renderReport();}
}
function deleteEntry(id){if(!confirm('Delete this entry?'))return;entries=entries.filter(e=>e.id!==id);persist();refreshCurrent();}

/* ── FILTER ── */
function filterPeriod(ym){
  // ym = 'YYYY-MM' or 'all'
  if(!ym||ym==='all')return entries;
  return entries.filter(e=>(e.date||'').slice(0,7)===ym);
}
function getAvailableMonths(){
  const months=new Set();
  entries.forEach(e=>{if(e.date)months.add(e.date.slice(0,7));});
  return [...months].sort().reverse();
}

/* ── SUMMARY ── */
function setSummaryView(mode){
  summaryMode=mode;
  ['month','alltime','daily'].forEach(m=>document.getElementById('sv-'+m).classList.toggle('on',m===mode));
  document.getElementById('month-tabs').style.display=mode==='month'?'flex':'none';
  document.getElementById('daily-picker-wrap').style.display=mode==='daily'?'block':'none';
  const showMonthly=(mode==='month'||mode==='alltime');
  document.getElementById('sum-metrics').style.display=showMonthly?'grid':'none';
  document.getElementById('sum-status').style.display=showMonthly?'block':'none';
  document.querySelectorAll('#tab-summary .card').forEach(c=>{
    if(c.querySelector('#cat-bars')||c.querySelector('#sum-trend')||c.querySelector('#all-entries'))c.style.display=showMonthly?'block':'none';
  });
  document.getElementById('daily-view-wrap').style.display=mode==='daily'?'block':'none';
  if(mode==='month'){buildMonthTabs();renderSummary();}
  else if(mode==='alltime'){renderSummary();}
  else if(mode==='daily'){
    const picker=document.getElementById('daily-date-picker');
    if(!picker.value)picker.value=todayStr();
    renderDailySummary();
  }
}
function renderSummaryTab(){
  setSummaryView(summaryMode||'month');
}
function buildMonthTabs(){
  const months=getAvailableMonths();
  const now=new Date();
  const currentYM=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}`;
  if(!summaryMonth||!months.includes(summaryMonth))summaryMonth=months[0]||currentYM;
  const tabsEl=document.getElementById('month-tabs');
  tabsEl.innerHTML=months.map(ym=>`<button class="month-tab${summaryMonth===ym?' on':''}" onclick="selectMonth('${ym}')">${fmtMonth(ym)}</button>`).join('');
}
function selectMonth(ym){
  summaryMonth=ym;
  buildMonthTabs();renderSummary();
}
function renderSummary(){
  const ym=summaryMode==='alltime'?'all':summaryMonth;

  const f=filterPeriod(ym);
  const inc=f.filter(e=>e.type==='income').reduce((s,e)=>s+e.amount,0);
  const exp=f.filter(e=>e.type==='expense').reduce((s,e)=>s+e.amount,0);
  const sav=f.filter(e=>e.type==='saving').reduce((s,e)=>s+e.amount,0);
  const wdr=f.filter(e=>e.type==='withdrawal').reduce((s,e)=>s+e.amount,0);
  const net=sav-wdr;const bal=inc-exp;
  const minT=Math.max(savingTarget,inc*0.2);
  const adjInc=f.filter(e=>e.type==='income'&&e.isAdjustment).reduce((s,e)=>s+e.amount,0);
  const adjExp=f.filter(e=>e.type==='expense'&&e.isAdjustment).reduce((s,e)=>s+e.amount,0);

  document.getElementById('sum-metrics').innerHTML=`
    <div class="metric"><div class="m-lbl">Income</div><div class="m-val g">${rp(inc)}</div></div>
    <div class="metric"><div class="m-lbl">Expenses</div><div class="m-val r">${rp(exp)}</div></div>
    <div class="metric"><div class="m-lbl">Saved</div><div class="m-val b">${rp(sav)}</div></div>
    <div class="metric"><div class="m-lbl">Withdrawn</div><div class="m-val o">${rp(wdr)}</div></div>
    <div class="metric"><div class="m-lbl">Net Saving</div><div class="m-val ${net>=minT?'g':'r'}">${rp(net)}</div></div>
    <div class="metric"><div class="m-lbl">Balance</div><div class="m-val ${bal>=0?'g':'r'}">${rp(bal)}</div></div>`;

  let sh='';
  if(adjInc>0||adjExp>0)sh+=`<div class="alert alert-blue">ℹ Adjustments this period: +${rp(adjInc)} income / -${rp(adjExp)} expense (reconciliation entries).</div>`;
  if(inc>0){if(wdr>0)sh+=`<div class="alert alert-orange">⚠ Withdrew ${rp(wdr)} from savings this period.</div>`;sh+=net>=minT?`<div class="alert alert-green">Saving target met! ${rp(net)} of ${rp(minT)}.</div>`:`<div class="alert alert-orange">Need ${rp(minT-net)} more to hit ${rp(minT)} target.</div>`;}
  document.getElementById('sum-status').innerHTML=sh;

  renderPie('sum');renderTrend('sum');

  const chip=$('cat-filter-chip');
  if(chip)chip.innerHTML=catFilter?`<div class="chip">Showing only: <strong>${esc(catFilter.name)}</strong> (${esc(catFilter.kind)}) <button class="link-btn" onclick="clearCatFilter()">✕ Clear</button></div>`:'';
  const sorted=[...f.filter(e=>!catFilter||matchesCat(e,catFilter))].sort((a,b)=>{const d=new Date(b.date)-new Date(a.date);if(d!==0)return d;return b.id-a.id;});
  document.getElementById('all-entries').innerHTML=sorted.length===0?'<div style="color:var(--text-dim);font-size:12px;padding:10px 0">No entries yet</div>':sorted.map(e=>{
    let cls=e.type==='income'?'e-inc':e.type==='saving'?'e-sav':e.type==='loan'?'e-loan':e.type==='withdrawal'?'e-wdr':'e-exp';
    if(e.isAdjustment&&e.type==='income')cls='e-adj-pos';
    if(e.isAdjustment&&e.type==='expense')cls='e-adj-neg';
    const sign=e.type==='income'||e.type==='saving'||e.type==='loan'?'+':e.type==='withdrawal'?'-':'-';
    const sub=e.monthlySub?`<span class="tag ${e.monthlySub==='Fixed'?'tag-fixed':'tag-variable'}">${e.monthlySub}</span>`:
      e.loanPaySub?`<span class="tag ${e.loanPaySub==='Short Term'?'tag-short':'tag-long'}">${e.loanPaySub}</span>`:
      e.loanType?`<span class="tag ${e.loanType==='Short Term'?'tag-short':'tag-long'}">${e.loanType}</span>`:
      e.wdrReason?`<span class="tag tag-wdr">${e.wdrReason}</span>`:
      e.isAdjustment?`<span class="tag tag-adj">ADJ</span>`:'';
    const catLabel=e.type==='income'?(e.incomeCategory||'Income'):e.category;
    return `<div class="entry-row"><div><div class="e-name">${sub} ${esc(e.desc||catLabel)}</div><div class="e-meta">${esc(catLabel)} · ${esc(e.date)}</div></div><div style="display:flex;align-items:center"><span class="e-amt ${cls}">${sign}${rp(e.amount)}</span><button class="del" onclick="deleteEntry(${e.id})">✕</button></div></div>`;
  }).join('');
}

/* ── DAILY SUMMARY ── */
function renderDailySummary(){
  const picker=document.getElementById('daily-date-picker');
  const dateStr=picker.value||todayStr();
  const dayEntries=entries.filter(e=>e.date===dateStr);

  const inc=dayEntries.filter(e=>e.type==='income').reduce((s,e)=>s+e.amount,0);
  const exp=dayEntries.filter(e=>e.type==='expense').reduce((s,e)=>s+e.amount,0);
  const sav=dayEntries.filter(e=>e.type==='saving').reduce((s,e)=>s+e.amount,0);
  const wdr=dayEntries.filter(e=>e.type==='withdrawal').reduce((s,e)=>s+e.amount,0);
  // Balance change uses the same formula as the app's overall balance: income - expense - net saving
  const balanceChange=inc-exp;

  document.getElementById('daily-metrics').innerHTML=`
    <div class="metric"><div class="m-lbl">Income</div><div class="m-val g">${rp(inc)}</div></div>
    <div class="metric"><div class="m-lbl">Expenses</div><div class="m-val r">${rp(exp)}</div></div>
    <div class="metric"><div class="m-lbl">Balance Change</div><div class="m-val ${balanceChange>=0?'g':'r'}">${balanceChange>=0?'+':''}${rp(balanceChange)}</div></div>`;

  // Cumulative ALL-TIME balance up to and including this date: income - expense - net saving (matches app-wide Balance formula)
  function cumulativeBalance(uptoDateStr){
    const upTo=entries.filter(e=>e.date<=uptoDateStr);
    const cInc=upTo.filter(e=>e.type==='income').reduce((s,e)=>s+e.amount,0);
    const cExp=upTo.filter(e=>e.type==='expense').reduce((s,e)=>s+e.amount,0);
    const cSav=upTo.filter(e=>e.type==='saving').reduce((s,e)=>s+e.amount,0);
    const cWdr=upTo.filter(e=>e.type==='withdrawal').reduce((s,e)=>s+e.amount,0);
    return cInc-cExp;
  }
  const cumBalance=cumulativeBalance(dateStr);
  const prevDate=new Date(dateStr);prevDate.setDate(prevDate.getDate()-1);
  const prevDateStr=prevDate.toISOString().split('T')[0];
  const prevBalance=cumulativeBalance(prevDateStr);

  document.getElementById('daily-balance-change').innerHTML=`
    <div class="lbl">All-time balance change on ${dateStr}</div>
    <div style="display:flex;align-items:center;gap:10px;margin-top:4px;flex-wrap:wrap">
      <span style="font-size:13px;color:var(--text-dim)">${rp(prevBalance)}</span>
      <span style="color:var(--text-dim)">→</span>
      <span style="font-size:15px;font-weight:700" class="${cumBalance>=prevBalance?'g':'r'}">${rp(cumBalance)}</span>
      <span style="font-size:12px;padding:2px 8px;border-radius:6px;background:${balanceChange>=0?'var(--green-dim)':'var(--red-dim)'};color:${balanceChange>=0?'#6EE7B7':'#FCA5A5'}">${balanceChange>=0?'+':''}${rp(balanceChange)}</span>
    </div>
    <div style="font-size:11px;color:var(--text-dim);margin-top:6px">Reflects your running balance across all entries, not just this month.</div>`;

  const sortedDay=[...dayEntries].sort((a,b)=>b.id-a.id);
  document.getElementById('daily-entries').innerHTML=sortedDay.length===0?`<div style="color:var(--text-dim);font-size:12px;padding:10px 0">No entries on ${dateStr}</div>`:sortedDay.map(e=>{
    let cls=e.type==='income'?'e-inc':e.type==='saving'?'e-sav':e.type==='loan'?'e-loan':e.type==='withdrawal'?'e-wdr':'e-exp';
    if(e.isAdjustment&&e.type==='income')cls='e-adj-pos';
    if(e.isAdjustment&&e.type==='expense')cls='e-adj-neg';
    const sign=e.type==='income'||e.type==='saving'||e.type==='loan'?'+':'-';
    const catLabel=e.type==='income'?(e.incomeCategory||'Income'):e.category;
    return `<div class="entry-row"><div><div class="e-name">${esc(e.desc||catLabel)}</div><div class="e-meta">${esc(catLabel)}</div></div><div style="display:flex;align-items:center"><span class="e-amt ${cls}">${sign}${rp(e.amount)}</span><button class="del" onclick="deleteEntry(${e.id})">✕</button></div></div>`;
  }).join('');
}

/* ── WALLET ── */
function renderWallet(){
  const{totalSaved,totalWithdrawn,balance}=walletBal();
  document.getElementById('wh-val').textContent=rp(balance);
  document.getElementById('wh-sub').textContent=`Saved: ${rp(totalSaved)}${totalWithdrawn>0?' · Withdrawn: '+rp(totalWithdrawn):''}`;
  const now=new Date();
  const mSaved=entries.filter(e=>e.type==='saving'&&(()=>{const d=new Date(e.date);return d.getMonth()===now.getMonth()&&d.getFullYear()===now.getFullYear();})()).reduce((s,e)=>s+e.amount,0);
  const mWdr=entries.filter(e=>e.type==='withdrawal'&&(()=>{const d=new Date(e.date);return d.getMonth()===now.getMonth()&&d.getFullYear()===now.getFullYear();})()).reduce((s,e)=>s+e.amount,0);
  const mInc=entries.filter(e=>{if(e.type!=='income')return false;const d=new Date(e.date);return d.getMonth()===now.getMonth()&&d.getFullYear()===now.getFullYear();}).reduce((s,e)=>s+e.amount,0);
  const minT=Math.max(savingTarget,mInc*0.2);
  const net=mSaved-mWdr;
  const pct=minT>0?Math.min(100,Math.round((net/minT)*100)):0;
  document.getElementById('wh-bar').style.width=pct+'%';
  document.getElementById('wh-bar').style.background=pct>=100?'#10B981':pct>=50?'#60A5FA':'#EF4444';
  document.getElementById('wh-pct').textContent=pct+'%';
  document.getElementById('wallet-metrics').innerHTML=`<div class="card"><div class="metric-grid"><div class="metric"><div class="m-lbl">Wallet</div><div class="m-val b">${rp(balance)}</div></div><div class="metric"><div class="m-lbl">Net this month</div><div class="m-val ${net>=minT?'g':'r'}">${rp(net)}</div></div><div class="metric"><div class="m-lbl">Target</div><div class="m-val">${rp(minT)}</div></div></div>${mWdr>0?`<div style="font-size:11px;color:var(--gold);margin-top:4px">⚠ Withdrawn this month: ${rp(mWdr)}</div>`:''}</div>`;
  const sortByDateThenId=(a,b)=>{const d=new Date(b.date)-new Date(a.date);if(d!==0)return d;return b.id-a.id;};
  const savE=entries.filter(e=>e.type==='saving').sort(sortByDateThenId);
  const wdrE=entries.filter(e=>e.type==='withdrawal').sort(sortByDateThenId);
  document.getElementById('wallet-entries').innerHTML=savE.length===0?'<div style="color:var(--text-dim);font-size:12px;padding:10px 0">No saving entries yet.</div>':savE.map(e=>`<div class="entry-row"><div><div class="e-name">${esc(e.desc||'Saving')}</div><div class="e-meta">${esc(e.date)}</div></div><div style="display:flex;align-items:center"><span class="e-amt e-sav">+${rp(e.amount)}</span><button class="del" onclick="deleteEntry(${e.id})">✕</button></div></div>`).join('');
  const wc=document.getElementById('wdr-history-card');
  if(wdrE.length>0){wc.style.display='block';document.getElementById('wdr-entries').innerHTML=wdrE.map(e=>`<div class="entry-row"><div><div class="e-name"><span class="tag tag-wdr">${esc(e.wdrReason||'WDR')}</span>${esc(e.desc)}</div><div class="e-meta">${esc(e.date)}</div></div><div style="display:flex;align-items:center"><span class="e-amt e-wdr">-${rp(e.amount)}</span><button class="del" onclick="deleteEntry(${e.id})">✕</button></div></div>`).join('');}else wc.style.display='none';
  const lines=[];
  if(savE.length>0){
    if(net>=minT)lines.push('<span class="g">Saving target met this month.</span>');
    else lines.push(`<span class="r">Need ${rp(minT-net)} more to hit target.</span>`);
    if(mInc>0){const sr=Math.round((net/mInc)*100);lines.push(`Net saving rate: <strong>${sr}%</strong>${sr>=20?' — on track.':' — below 20% rule.'}`);} 
    if(totalWithdrawn>0)lines.push(`<span class="o">Total withdrawn: ${rp(totalWithdrawn)}.</span>`);
  }
  document.getElementById('wallet-insight').innerHTML=lines.length?lines.join('<br>'):'Log saving entries to see insight.';
}

/* ── LOANS ── */
function renderLoans(){
  const loans=entries.filter(e=>e.type==='loan');
  const payments=entries.filter(e=>e.category==='Loan Payment');
  const shortLoans=loans.filter(e=>e.loanType==='Short Term');
  const longLoans=loans.filter(e=>e.loanType==='Long Term');
  const al=document.getElementById('loans-alert');
  if(shortLoans.length>0){al.style.display='block';al.textContent=`⚠ ${shortLoans.length} short term loan(s) totalling ${rp(shortLoans.reduce((s,e)=>s+e.amount,0))}. Clear ASAP!`;}else al.style.display='none';

  // Helper: build a loan card (with progress for new loans that have loanTotal)
  function loanCard(loan){
    const paid=payments.filter(p=>p.linkedLoanId===loan.id).reduce((s,p)=>s+p.amount,0);
    const total=loan.loanTotal||loan.amount;
    const remaining=Math.max(0,total-paid);
    const pct=total>0?Math.min(100,Math.round((paid/total)*100)):0;
    const hasProgress=!!loan.loanTotal; // only show bar for new loans with loanTotal
    const termClass=loan.loanType==='Short Term'?'short-term':'long-term';
    const barColor=pct>=100?'#10B981':pct>=60?'#60A5FA':'#F59E0B';
    return `<div class="loan-card ${termClass}">
      <div class="loan-card-header">
        <div>
          <div class="loan-card-title">${esc(loan.desc||'Loan')}</div>
          <div class="loan-card-meta">${esc(loan.date)} · <span class="tag ${loan.loanType==='Short Term'?'tag-short':'tag-long'}">${loan.loanType||''}</span></div>
        </div>
        <div>
          <div class="loan-card-amount ${loan.loanType==='Short Term'?'r':'p'}">${rp(total)}</div>
          <div style="font-size:10px;color:var(--text-dim);text-align:right;margin-top:2px">total</div>
        </div>
      </div>
      ${hasProgress?`
        <div class="loan-progress-bar"><div class="loan-progress-fill" style="width:${pct}%;background:${barColor}"></div></div>
        <div class="loan-progress-labels">
          <span>Paid: ${rp(paid)}</span>
          <span>${pct}%</span>
          <span>Remaining: ${rp(remaining)}</span>
        </div>
      `:`<div style="font-size:11px;color:var(--text-dim)">Paid so far: ${rp(paid)} (no progress bar — existing loan)</div>`}
      <div style="margin-top:10px;display:flex;justify-content:flex-end"><button class="del" onclick="deleteEntry(${loan.id})">✕ Remove</button></div>
    </div>`;
  }

  document.getElementById('loans-short-list').innerHTML=shortLoans.length===0?'<div style="color:var(--text-dim);font-size:12px;padding:8px 0">None</div>':shortLoans.map(loanCard).join('');
  document.getElementById('loans-long-list').innerHTML=longLoans.length===0?'<div style="color:var(--text-dim);font-size:12px;padding:8px 0">None</div>':longLoans.map(loanCard).join('');
  document.getElementById('loan-payments-list').innerHTML=payments.length===0?'<div style="color:var(--text-dim);font-size:12px;padding:8px 0">No payments logged</div>':payments.sort((a,b)=>{const d=new Date(b.date)-new Date(a.date);if(d!==0)return d;return b.id-a.id;}).map(e=>{
    const linked=e.linkedLoanId?entries.find(l=>l.id===e.linkedLoanId):null;
    return `<div class="entry-row"><div><div class="e-name">${esc(e.desc||'Loan payment')} <span class="tag ${e.loanPaySub==='Short Term'?'tag-short':'tag-long'}">${e.loanPaySub||''}</span>${linked?`<span style="font-size:10px;color:var(--text-dim);margin-left:4px">→ ${esc(linked.desc||'loan')}</span>`:''}</div><div class="e-meta">${esc(e.date)}</div></div><div style="display:flex;align-items:center"><span class="e-amt e-exp">-${rp(e.amount)}</span><button class="del" onclick="deleteEntry(${e.id})">✕</button></div></div>`;
  }).join('');
}

/* ── REPORT (built on-device with plain rules and formulas — no AI) ── */
function renderTagEditor(){
  const cats=[...new Set(entries.filter(e=>e.type==='expense').map(e=>e.isAdjustment?'Adjustment':e.category))];
  const box=$('tag-editor');
  if(!cats.length){box.innerHTML='<div style="color:var(--text-dim);font-size:12px">No expense categories yet.</div>';return;}
  box.innerHTML=cats.map(cat=>{
    const cur=tagOf(cat);
    return `<div class="tag-row" style="display:flex;justify-content:space-between;align-items:center;padding:7px 0;border-bottom:0.5px solid var(--border)"><span style="font-size:13px">${esc(cat)}</span><div class="pills" style="margin:0;gap:4px"><button class="pill ${cur==='Urgent'?'on':''}" style="padding:3px 10px;font-size:11px" data-cat="${esc(cat)}" onclick="setCatTag(this.dataset.cat,'Urgent',this)">Urgent</button><button class="pill ${cur==='Want'?'on':''}" style="padding:3px 10px;font-size:11px" data-cat="${esc(cat)}" onclick="setCatTag(this.dataset.cat,'Want',this)">Want</button></div></div>`;
  }).join('');
}
function setCatTag(cat,tag,el){
  if(cat==='__proto__')return;
  catTags[cat]=tag;persist();
  el.closest('.tag-row').querySelectorAll('.pill').forEach(p=>p.classList.remove('on'));el.classList.add('on');
  renderReport();
}
function buildReportPeriods(){
  const sel=$('rep-period');const months=getAvailableMonths();const cur=sel.value;
  sel.innerHTML=months.map(m=>`<option value="${esc(m)}">${esc(fmtMonth(m))}</option>`).join('')+'<option value="all">All time</option>';
  sel.value=([...sel.options].some(o=>o.value===cur)&&cur)?cur:(months[0]||'all');
}
function prevMonth(ym){const[y,m]=ym.split('-').map(Number);const d=new Date(y,m-2,1);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0');}
function daysInMonth(ym){const[y,m]=ym.split('-').map(Number);return new Date(y,m,0).getDate();}
const sumT=(arr,t)=>arr.filter(e=>e.type===t).reduce((s,e)=>s+e.amount,0);
function catTotals(list){const map=Object.create(null);list.filter(e=>e.type==='expense').forEach(e=>{const k=e.isAdjustment?'Adjustment':e.category;map[k]=(map[k]||0)+e.amount;});return map;}
function loanStatus(){
  return entries.filter(e=>e.type==='loan').map(l=>{
    const total=l.loanTotal||l.amount;
    const paid=entries.filter(p=>p.category==='Loan Payment'&&p.linkedLoanId===l.id).reduce((s,p)=>s+p.amount,0);
    return{name:l.desc||'Loan',type:l.loanType||'',date:l.date,total,paid,remaining:Math.max(0,total-paid),tracked:!!l.loanTotal};
  });
}
function computeReport(period){
  const f=filterPeriod(period);
  const inc=sumT(f,'income'),exp=sumT(f,'expense'),sav=sumT(f,'saving'),wdr=sumT(f,'withdrawal');
  const net=sav-wdr,bal=inc-exp,minT=Math.max(savingTarget,inc*0.2),rate=inc>0?net/inc:0;
  const ct=catTotals(f);
  const cats=Object.entries(ct).sort((a,b)=>b[1]-a[1]).map(([name,amt])=>({name,amt,pct:exp>0?amt/exp:0,tag:tagOf(name)}));
  const urgent=cats.filter(c=>c.tag==='Urgent').reduce((s,c)=>s+c.amt,0);
  const want=exp-urgent;
  const loans=loanStatus();
  const wallet=walletBal();
  const adjInc=f.filter(e=>e.type==='income'&&e.isAdjustment).reduce((s,e)=>s+e.amount,0);
  const adjExp=f.filter(e=>e.type==='expense'&&e.isAdjustment).reduce((s,e)=>s+e.amount,0);
  const months=getAvailableMonths();
  const insMonth=period!=='all'?period:(months[0]||null);
  const m={period,periodLabel:period==='all'?'All time':fmtMonth(period),inc,exp,sav,wdr,net,bal,minT,rate,cats,urgent,want,loans,wallet,adjInc,adjExp,insMonth,monthly:[],weekly:[],weeks:[]};
  if(insMonth)buildInsights(m);
  return m;
}
function buildInsights(m){
  const ym=m.insMonth;const f=filterPeriod(ym);
  const inc=sumT(f,'income'),exp=sumT(f,'expense'),sav=sumT(f,'saving'),wdr=sumT(f,'withdrawal');
  const net=sav-wdr,minT=Math.max(savingTarget,inc*0.2),free=inc-exp-net;
  const ct=catTotals(f),prevCt=catTotals(filterPeriod(prevMonth(ym)));
  const wantAmt=Object.entries(ct).filter(([k])=>tagOf(k)==='Want').reduce((s,[,v])=>s+v,0);
  const mo=m.monthly,wk=m.weekly;const add=(arr,t,text)=>arr.push({t,text});
  const lbl=fmtMonth(ym);
  if(inc>0){
    if(net>=minT)add(mo,'good',`Saving target met for ${lbl}: ${rp(net)} saved vs a ${rp(minT)} target (${Math.round(net/inc*100)}% of income).`);
    else add(mo,'warn',`Saving is ${rp(minT-net)} short of the ${rp(minT)} target. Move about ${rp(Math.ceil((minT-net)/4/1000)*1000)} per week into savings, or cut that much from Want-type spending.`);
    const r=exp/inc;
    if(r>0.8)add(mo,'warn',`Expenses are ${Math.round(r*100)}% of income, leaving little room. Aim to stay under 80%.`);
    else add(mo,'info',`Expenses are ${Math.round(r*100)}% of income.`);
  }else add(mo,'info',`No income logged for ${lbl} yet, so saving targets can't be checked.`);
  const top=Object.entries(ct).sort((a,b)=>b[1]-a[1]).slice(0,3);
  if(top.length)add(mo,'info','Biggest categories: '+top.map(([k,v])=>`${k} ${rp(v)} (${exp>0?Math.round(v/exp*100):0}%)`).join(', ')+'.');
  if(exp>0&&wantAmt/exp>0.3)add(mo,'warn',`Want-tagged spending is ${Math.round(wantAmt/exp*100)}% of expenses (${rp(wantAmt)}). Trimming a quarter of it would free about ${rp(wantAmt/4)} a month.`);
  if(exp>0&&(ct['Other']||0)/exp>0.1)add(mo,'warn',`"Other" (an older category) is ${Math.round(ct['Other']/exp*100)}% of spending. Use your own categories for new entries to see where money goes.`);
  const jumps=Object.entries(ct).filter(([k,v])=>prevCt[k]>0&&v>prevCt[k]*1.3&&v-prevCt[k]>=100000).sort((a,b)=>(b[1]-prevCt[b[0]])-(a[1]-prevCt[a[0]])).slice(0,2);
  jumps.forEach(([k,v])=>add(mo,'warn',`${k} is up ${Math.round((v/prevCt[k]-1)*100)}% vs last month (+${rp(v-prevCt[k])}).`));
  const shortRem=m.loans.filter(l=>l.type==='Short Term').reduce((s,l)=>s+l.remaining,0);
  const longRem=m.loans.filter(l=>l.type==='Long Term').reduce((s,l)=>s+l.remaining,0);
  if(shortRem>0){
    const per=Math.ceil(shortRem/3/1000)*1000;
    add(mo,'warn',`Short-term loans outstanding: ${rp(shortRem)}. Paying about ${rp(per)} a month clears them in 3 months.`+(inc>0&&free<per?` That is more than this month's free cash (${rp(Math.max(0,free))}), so reduce Want spending first.`:''));
    add(wk,'warn',`Set aside about ${rp(Math.ceil(per/4/1000)*1000)} each week for the short-term loan so the monthly payment is never a surprise.`);
  }
  if(longRem>0)add(mo,'info',`Long-term loans outstanding: ${rp(longRem)}. Keep installments on schedule.`);
  if(wdr>0)add(mo,'warn',`${rp(wdr)} was taken out of savings in ${lbl}, which lowers net saving.`);
  if(m.adjInc>0||m.adjExp>0)add(mo,'info',`Reconciliation adjustments in the selected period: +${rp(m.adjInc)} income, -${rp(m.adjExp)} expense.`);
  if(inc>0&&free<0)add(mo,'warn',`Spending plus saving exceeded income by ${rp(-free)} in ${lbl}.`);
  // weekly
  const dim=daysInMonth(ym);const weeks=[0,0,0,0];const wkRange=['1–7','8–14','15–21',`22–${dim}`];
  f.filter(e=>e.type==='expense'&&!e.isAdjustment).forEach(e=>{const d=parseInt(e.date.slice(8,10),10);weeks[Math.min(3,Math.floor((d-1)/7))]+=e.amount;});
  m.weeks=weeks.map((v,i)=>({label:`Week ${i+1} (day ${wkRange[i]})`,amt:v}));
  const totalW=weeks.reduce((a,b)=>a+b,0);
  if(totalW>0){
    const maxI=weeks.indexOf(Math.max(...weeks));
    add(wk,'info',`Busiest week: ${m.weeks[maxI].label} with ${rp(weeks[maxI])}. Average weekly spending: ${rp(totalW/4)}.`);
    if(inc>0){
      const budget=Math.max(0,(inc-minT)/(dim/7));
      add(wk,totalW/4>budget?'warn':'good',`To still reach your saving target, keep spending near ${rp(budget)} per week (about ${rp(budget/7)} per day). ${totalW/4>budget?'Your average is above that.':'Your average is within that.'}`);
      const over=weeks.map((v,i)=>v>budget*1.15?i:-1).filter(i=>i>=0);
      if(over.length)add(wk,'warn',`Over budget: ${over.map(i=>m.weeks[i].label.split(' (')[0]).join(', ')}. After a heavy week, plan the next one lighter.`);
    }
  }else add(wk,'info',`No expenses logged for ${lbl} yet.`);
  add(wk,'info','Habit: log every expense the same day and review the Summary tab once a week.');
}

const R_CSS=`body{font-family:Arial,Helvetica,sans-serif;font-size:10pt;color:#111827}h1{font-size:17pt;color:#0F2A4A;margin:0}h2{font-size:11pt;color:#1F4E79;border-bottom:1.5pt solid #1F4E79;margin:12pt 0 4pt;text-transform:uppercase}.sub{color:#6B7280;font-size:9pt}table{width:100%;border-collapse:collapse}th{background:#1F4E79;color:#ffffff;text-align:left;padding:3pt 5pt;font-size:9pt}td{padding:2pt 5pt;border-bottom:0.5pt solid #D1D5DB;font-size:9.5pt}td.n,th.n{text-align:right}tr.tot td{font-weight:bold;background:#F3F4F6}.urg{background:#FADBD8;color:#922B21;font-weight:bold}.wnt{background:#FDEBD0;color:#9A5B00;font-weight:bold}.good{color:#1E8449;font-weight:bold}.bad{color:#C0392B;font-weight:bold}.alertbox{background:#FADBD8;color:#922B21;padding:4pt 6pt;font-weight:bold}.foot{color:#9CA3AF;font-size:8pt;text-align:center;margin-top:10pt}`;
function pctS(x){return Math.round(x*100)+'%';}
function reportHTML(m){
  const uid=cloudUser&&cloudUser.userId?cloudUser.userId:'';
  const hasData=filterPeriod(m.period).length>0;
  const li=(arr)=>arr.length?'<ul>'+arr.map(x=>`<li class="${x.t==='good'?'good':x.t==='warn'?'bad':''}" style="${x.t==='info'?'':'font-weight:600'}">${esc(x.text)}</li>`).join('')+'</ul>':'<div class="sub">Nothing to report yet.</div>';
  let h=`<h1>Personal Finance Report</h1><div class="sub">${esc(m.periodLabel)}${uid?' · Account '+esc(uid):''} · Generated ${esc(todayStr())}</div>`;
  if(!hasData)return h+'<p>No entries for this period yet.</p>';
  const ok=m.net>=m.minT;
  h+=`<div class="rp-grid"><div><h2>Summary</h2><table>
   <tr><td>Income</td><td class="n good">${rp(m.inc)}</td></tr>
   <tr><td>Expenses</td><td class="n bad">${rp(m.exp)}</td></tr>
   <tr><td>Saved</td><td class="n">${rp(m.sav)}</td></tr>
   <tr><td>Taken out of savings</td><td class="n">${rp(m.wdr)}</td></tr>
   <tr><td>Net saving</td><td class="n ${ok?'good':'bad'}">${rp(m.net)}</td></tr>
   <tr class="tot"><td>Balance (income − expenses)</td><td class="n ${m.bal>=0?'good':'bad'}">${rp(m.bal)}</td></tr>
   <tr><td>Saving target (20% or Rp 1.000.000, higher)</td><td class="n">${rp(m.minT)}</td></tr>
   <tr><td>Saving rate</td><td class="n ${m.rate>=0.2?'good':'bad'}">${pctS(m.rate)} ${m.rate>=0.2?'(on track)':'(below 20%)'}</td></tr></table></div>
  <div><h2>Urgent vs Want</h2><table>
   <tr><th>Type</th><th class="n">Amount</th><th class="n">Share</th></tr>
   <tr><td class="urg">Urgent</td><td class="n">${rp(m.urgent)}</td><td class="n">${m.exp>0?pctS(m.urgent/m.exp):'0%'}</td></tr>
   <tr><td class="wnt">Want</td><td class="n">${rp(m.want)}</td><td class="n">${m.exp>0?pctS(m.want/m.exp):'0%'}</td></tr></table>
   <h2>Wallet (savings)</h2><table>
   <tr><td>Wallet balance (all time)</td><td class="n good">${rp(m.wallet.balance)}</td></tr>
   <tr><td>Total saved / taken out (all time)</td><td class="n">${rp(m.wallet.totalSaved)} / ${rp(m.wallet.totalWithdrawn)}</td></tr></table></div></div>`;
  h+=`<h2>Spending by category</h2><table><tr><th>Category</th><th class="n">Amount</th><th class="n">Share</th><th>Tag</th></tr>`+
    (m.cats.length?m.cats.map(c=>`<tr><td>${esc(c.name)}</td><td class="n">${rp(c.amt)}</td><td class="n">${pctS(c.pct)}</td><td class="${c.tag==='Urgent'?'urg':'wnt'}">${esc(c.tag)}</td></tr>`).join('')+`<tr class="tot"><td>Total</td><td class="n">${rp(m.exp)}</td><td class="n">100%</td><td></td></tr>`:'<tr><td colspan="4">No expenses.</td></tr>')+`</table>`;
  const shortRem=m.loans.filter(l=>l.type==='Short Term').reduce((s,l)=>s+l.remaining,0);
  h+=`<h2>Loans (as of today)</h2>`;
  if(shortRem>0)h+=`<div class="alertbox">Short-term loans still outstanding: ${rp(shortRem)}. Clear these first.</div>`;
  h+=m.loans.length?`<table><tr><th>Loan</th><th>Term</th><th class="n">Total</th><th class="n">Paid</th><th class="n">Remaining</th><th class="n">Progress</th></tr>`+m.loans.map(l=>`<tr><td>${esc(l.name)}</td><td>${esc(l.type)}</td><td class="n">${rp(l.total)}</td><td class="n">${rp(l.paid)}</td><td class="n">${rp(l.remaining)}</td><td class="n">${l.tracked&&l.total>0?pctS(Math.min(1,l.paid/l.total)):'–'}</td></tr>`).join('')+`</table>`:'<div class="sub">No loans.</div>';
  const insLbl=m.insMonth?fmtMonth(m.insMonth):'';
  h+=`<h2>Monthly insight${insLbl?' – '+esc(insLbl):''}</h2>${li(m.monthly)}`;
  h+=`<h2>Weekly insight${insLbl?' – '+esc(insLbl):''}</h2>`;
  if(m.weeks.length)h+=`<table><tr>${m.weeks.map(w=>`<th class="n">${esc(w.label)}</th>`).join('')}</tr><tr>${m.weeks.map(w=>`<td class="n">${rp(w.amt)}</td>`).join('')}</tr></table>`;
  h+=li(m.weekly);
  h+=`<div class="foot">Generated on your device from your own entries. No AI is used.</div>`;
  return h;
}
function renderReport(){
  const sel=$('rep-period');if(!sel||!sel.value)return;
  $('report-view').innerHTML=reportHTML(computeReport(sel.value));
}
function reportFileLabel(m){return m.period==='all'?'all-time':m.period;}
function printReport(){renderReport();window.print();}

async function deliverFile(blob,filename){
  const isIOS=/iP(hone|ad|od)/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
  try{
    if(isIOS&&navigator.canShare&&typeof File==='function'){
      const file=new File([blob],filename,{type:blob.type});
      if(navigator.canShare({files:[file]})){await navigator.share({files:[file],title:filename});return;}
    }
  }catch(e){if(e&&e.name==='AbortError')return;}
  const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=filename;document.body.appendChild(a);a.click();
  setTimeout(()=>{URL.revokeObjectURL(url);a.remove();},2000);
}
function downloadWord(){
  const sel=$('rep-period');if(!sel||!sel.value){alert('Nothing to export yet.');return;}
  const m=computeReport(sel.value);
  const html='<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8"><title>Finance Report</title><style>'+R_CSS+'</style></head><body>'+reportHTML(m)+'</body></html>';
  deliverFile(new Blob(['\ufeff',html],{type:'application/msword'}),'finance-report-'+reportFileLabel(m)+'.doc');
}
function buildWorkbook(period){
  if(typeof XLSX==='undefined')throw new Error('Excel library not loaded');
  const m=computeReport(period);const f=filterPeriod(period);
  const wb=XLSX.utils.book_new();
  const fmt=(ws,cols,z,fromRow)=>{const r=XLSX.utils.decode_range(ws['!ref']);for(let R=fromRow;R<=r.e.r;R++)for(const C of cols){const c=ws[XLSX.utils.encode_cell({r:R,c:C})];if(c&&typeof c.v==='number')c.z=z;}};
  const addSheet=(name,aoa,widths,moneyCols,headerRow)=>{const ws=XLSX.utils.aoa_to_sheet(aoa);ws['!cols']=widths.map(w=>({wch:w}));fmt(ws,moneyCols,'#,##0',headerRow+1);XLSX.utils.book_append_sheet(wb,ws,name);return ws;};
  // Summary
  const sRows=[['Finance Advisor – Report'],['Period',m.periodLabel],['Generated',todayStr()],[],['Metric','Amount (Rp)'],
   ['Income',m.inc],['Expenses',m.exp],['Saved',m.sav],['Taken out of savings',m.wdr],['Net saving',m.net],['Balance (income − expenses)',m.bal],
   ['Saving target (20% or Rp 1.000.000, higher)',m.minT],['Saving rate',m.rate],['Urgent expenses',m.urgent],['Want expenses',m.want],[],['Wallet balance (all time)',m.wallet.balance]];
  const ws1=addSheet('Summary',sRows,[46,20],[1],4);
  const rateCell=ws1[XLSX.utils.encode_cell({r:12,c:1})];if(rateCell)rateCell.z='0.0%';
  // Entries
  const eff=e=>e.type==='income'?e.amount:(e.type==='expense'?-e.amount:0);
  const sorted=[...f].sort((a,b)=>a.date<b.date?-1:a.date>b.date?1:a.id-b.id);
  const eRows=[['Date','Type','Category','Detail','Description','Amount','Balance effect','Linked loan']];
  sorted.forEach(e=>{
    const detail=e.monthlySub||e.loanPaySub||e.loanType||e.wdrReason||(e.isAdjustment?'Adjustment':'');
    const linked=e.linkedLoanId?(entries.find(l=>l.id===e.linkedLoanId)||{}).desc||'':'';
    eRows.push([e.date,e.type,e.type==='income'?(e.incomeCategory||'Income'):e.category,detail,e.desc||'',e.amount,eff(e),linked]);
  });
  addSheet('Entries',eRows,[12,12,18,14,34,16,16,22],[5,6],0);
  // By category
  const cRows=[['Category','Tag','Amount','Share of expenses']];
  m.cats.forEach(c=>cRows.push([c.name,c.tag,c.amt,c.pct]));
  cRows.push(['TOTAL','',m.exp,m.exp>0?1:0]);
  const ws3=addSheet('By category',cRows,[24,10,18,18],[2],0);
  fmt(ws3,[3],'0.0%',1);
  // Daily (running balance is all-time)
  const dates=[...new Set(entries.map(e=>e.date))].sort();let run=0;const dRows=[['Date','Income','Expenses','Saved','Taken out','Balance change','Running balance (all time)']];
  dates.forEach(d=>{
    const de=entries.filter(e=>e.date===d);const i=sumT(de,'income'),x=sumT(de,'expense'),s=sumT(de,'saving'),w=sumT(de,'withdrawal');const ch=i-x;run+=ch;
    if(period==='all'||d.slice(0,7)===period)dRows.push([d,i,x,s,w,ch,run]);
  });
  addSheet('Daily',dRows,[12,16,16,16,16,16,24],[1,2,3,4,5,6],0);
  // Loans
  const lRows=[['Loan','Term','Date','Total','Paid','Remaining','Progress']];
  m.loans.forEach(l=>lRows.push([l.name,l.type,l.date,l.total,l.paid,l.remaining,l.tracked&&l.total>0?Math.min(1,l.paid/l.total):'n/a (older loan)']));
  const ws5=addSheet('Loans',lRows,[26,12,12,16,16,16,18],[3,4,5],0);
  fmt(ws5,[6],'0%',1);
  // Wallet
  let wrun=0;const wl=entries.filter(e=>e.type==='saving'||e.type==='withdrawal').sort((a,b)=>a.date<b.date?-1:a.date>b.date?1:a.id-b.id);
  const wRows=[['Date','Kind','Reason','Note','Amount','Wallet balance']];
  wl.forEach(e=>{wrun+=e.type==='saving'?e.amount:-e.amount;wRows.push([e.date,e.type==='saving'?'Saving':'Take out',e.wdrReason||'',e.desc||'',e.type==='saving'?e.amount:-e.amount,wrun]);});
  addSheet('Wallet',wRows,[12,12,16,34,16,18],[4,5],0);
  return{wb,m};
}
function downloadXlsx(){
  const sel=$('rep-period');if(!sel||!sel.value){alert('Nothing to export yet.');return;}
  try{
    const{wb,m}=buildWorkbook(sel.value);
    const out=XLSX.write(wb,{bookType:'xlsx',type:'array'});
    deliverFile(new Blob([out],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),'finance-report-'+reportFileLabel(m)+'.xlsx');
  }catch(e){alert('Could not create the Excel file: '+e.message);}
}

/* ── PLAN ── */
function calcPlan(){
  const item=document.getElementById('plan-item').value.trim();
  const price=parseFloat(document.getElementById('plan-price').value||'0');
  const monthly=parseFloat(document.getElementById('plan-monthly').value||'0');
  const alreadySaved=parseFloat(document.getElementById('plan-saved').value||'0');
  if(!item){alert('Enter what you want to buy.');return;}
  if(!price||price<=0){alert('Enter the target price.');return;}
  if(!monthly||monthly<=0){alert('Enter monthly saving amount.');return;}
  const rem=Math.max(0,price-alreadySaved);
  const months=rem<=0?0:Math.ceil(rem/monthly);
  const td=new Date();td.setMonth(td.getMonth()+months);
  const dateStr=td.toLocaleDateString('en-ID',{month:'long',year:'numeric'});
  const{balance:wt}=walletBal();
  const mww=Math.max(0,rem-wt)<=0?0:Math.ceil(Math.max(0,rem-wt)/monthly);
  lastPlan={item,price,monthly,alreadySaved,months,dateStr,walletTotal:wt,monthsWithWallet:mww,prio:planPrio,remaining:rem};
  document.getElementById('plan-result').style.display='block';
  document.getElementById('pr-name').textContent=item+' — '+planPrio;
  document.getElementById('pr-months').textContent=months===0?'Ready to buy now!':months+' month'+(months===1?'':'s')+' to go';
  document.getElementById('pr-date').textContent=months>0?'Target: '+dateStr:'You already have enough!';
  const rows=[['Target price',rp(price)],['Already saved',rp(alreadySaved)],['Still needed',rp(rem)],['Monthly saving',rp(monthly)],['Estimated months',months===0?'Ready':months+' months']];
  if(wt>0){rows.push(['Net wallet',rp(wt)]);rows.push(['Months w/ wallet',mww===0?'Ready':mww+' months']);}
  document.getElementById('pr-rows').innerHTML=rows.map(([l,v])=>`<div class="plan-row"><span style="color:var(--text-dim)">${l}</span><span style="font-weight:600">${v}</span></div>`).join('');
  const adv=months===0?'You can purchase this right away!':planPrio==='Urgent'?`<strong>Urgent</strong>: Prioritize ${rp(monthly)}/month.${mww<months?' Using wallet, cut to <strong>'+mww+' months</strong>.':''}`:
    `<strong>Want</strong>: Save ${rp(monthly)}/month.${mww<months?' With wallet, reach in <strong>'+mww+' months</strong>.':''}`;
  document.getElementById('pr-advice').innerHTML=adv;
}
function savePlan(){
  if(!lastPlan)return;
  savedPlans=savedPlans.filter(p=>p.item!==lastPlan.item);
  savedPlans.push({...lastPlan,id:Date.now(),created:todayStr()});
  persist();renderReminders();alert('Saved as reminder!');
}
function delPlan(id){savedPlans=savedPlans.filter(p=>p.id!==id);persist();renderReminders();}
function renderReminders(){
  const urg=savedPlans.filter(p=>p.prio==='Urgent').sort((a,b)=>a.months-b.months);
  const wnt=savedPlans.filter(p=>p.prio==='Want').sort((a,b)=>a.months-b.months);
  const mkC=(p,cls)=>`<div class="${cls}" style="margin-bottom:8px"><div style="display:flex;justify-content:space-between;align-items:flex-start"><div><div style="font-size:13px;font-weight:600">${esc(p.item)}</div><div style="font-size:11px;color:var(--text-dim);margin-top:2px">${rp(p.price)} · ${p.months===0?'Ready':p.months+' months'} · ${rp(p.monthly)}/mo</div></div><button class="del" onclick="delPlan(${p.id})">✕</button></div></div>`;
  document.getElementById('rem-urgent').innerHTML=urg.length?urg.map(p=>mkC(p,'reminder-card')).join(''):'<div style="color:var(--text-dim);font-size:12px;margin-bottom:8px">No urgent reminders</div>';
  document.getElementById('rem-want').innerHTML=wnt.length?wnt.map(p=>mkC(p,'reminder-card want')).join(''):'<div style="color:var(--text-dim);font-size:12px;margin-bottom:8px">No want reminders</div>';
}

/* ═══════════ v2: CATEGORIES, GUIDE, TUTORIAL ═══════════ */
const CAT_ICONS=['🍔','☕','🛒','🏠','🚗','⛽','🎬','🎮','💊','🏋️','✈️','🎁','📱','💡','👕','📚','🐶','👶','💼','💰','📈','🏦','🧾','⭐'];
const CAT_COLORS=['#3B82F6','#10B981','#F59E0B','#EF4444','#8B5CF6','#EC4899','#06B6D4','#84CC16'];
const NAME_RE=/^[\p{L}\p{N}][\p{L}\p{N} &\-\/.,+']{0,23}$/u;
const BLOCKED_NAMES=['constructor','prototype','tostring','valueof','hasownproperty','isprototypeof','propertyisenumerable','tolocalestring','__proto__'];
const INCOME_DEFAULTS=[{name:'Salary'},{name:'Bonus'},{name:'Freelance'},{name:'Investment'},{name:'Gift'},{name:'Adjustment',label:'Adjustment (+)'}];
let userCategories=[];
let ui={tutorialEnabled:true,tutorialDone:false,guideHidden:false};
let catFilter=null;   // {kind,name} while "View transactions" is active in Summary
let catEd=null;       // category editor state

function sanitizeUserCat(c){
  if(!c||typeof c!=='object')return null;
  if(c.kind!=='expense'&&c.kind!=='income')return null;
  const name=String(c.name==null?'':c.name).trim();
  if(!NAME_RE.test(name)||BLOCKED_NAMES.includes(name.toLowerCase()))return null;
  const id=/^[A-Za-z0-9\-]{1,24}$/.test(String(c.id))?String(c.id):'c'+Math.random().toString(36).slice(2,10);
  return{id,kind:c.kind,name,icon:CAT_ICONS.includes(c.icon)?c.icon:'',color:/^#[0-9A-Fa-f]{6}$/.test(String(c.color))?String(c.color):CAT_COLORS[0]};
}
function tagOf(name){return Object.prototype.hasOwnProperty.call(catTags,name)?catTags[name]:'Urgent';}
function userCats(kind){return userCategories.filter(c=>c.kind===kind);}
function expenseNames(){return[...customCats.filter(c=>c!=='Other'),...userCats('expense').map(c=>c.name)];}
function catColor(name){const u=userCategories.find(c=>c.kind==='expense'&&c.name===name);return u?u.color:null;}
function matchesCat(e,f){
  if(f.kind==='expense')return e.type==='expense'&&!e.isAdjustment&&e.category===f.name;
  return e.type==='income'&&!e.isAdjustment&&(e.incomeCategory||'Income')===f.name;
}
function usageOf(kind,name){const l=entries.filter(e=>matchesCat(e,{kind,name}));return{n:l.length,total:l.reduce((s,e)=>s+e.amount,0)};}
function catPill(c,on,fn){
  const dot=c.color?`<span class="cdot" style="background:${esc(c.color)}"></span>`:'';
  return`<button class="pill${on?' on':''}" data-cat="${esc(c.name)}" onclick="${fn}(this,this.dataset.cat)">${dot}${c.icon?esc(c.icon)+' ':''}${esc(c.label||c.name)}</button>`;
}
function createPill(kind){return`<button class="pill create" onclick="openCategoryEditor(null,'${kind}')">＋ Create Your Own Category</button>`;}
function renderCatPills(){
  const wrap=$('cat-pills-wrap');if(!wrap)return;
  const list=[...customCats.filter(c=>c!=='Other').map(name=>({name})),...userCats('expense')];
  wrap.innerHTML=list.map(c=>catPill(c,curCat===c.name,'setCat')).join('')+createPill('expense');
}
function renderIncomeCatPills(){
  const wrap=$('income-cat-pills');if(!wrap)return;
  const list=[...INCOME_DEFAULTS,...userCats('income')];
  wrap.innerHTML=list.map(c=>catPill(c,incomeCat===c.name,'setIncomeCat')).join('')+createPill('income');
}
function renderAllCatPills(){renderCatPills();renderIncomeCatPills();}

/* modal + toast */
function openModal(html){$('modal-box').innerHTML=html;$('modal').classList.add('show');}
function closeModal(){const m=$('modal');if(m){m.classList.remove('show');$('modal-box').innerHTML='';}}
let toastTimer=null;
function showToast(msg){const t=$('toast');if(!t)return;t.textContent=msg;t.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.classList.remove('show'),3200);}

/* category editor (create / edit) */
function newCatId(){return'c'+Date.now().toString(36)+Math.random().toString(36).slice(2,6);}
function validateCatName(name,kind,selfId){
  if(!name)return'Enter a name for your category.';
  if(name.length>24)return'Keep the name to 24 characters or fewer.';
  if(!NAME_RE.test(name)||BLOCKED_NAMES.includes(name.toLowerCase()))return'Use letters, numbers, spaces and & - / . , + only.';
  const low=name.toLowerCase();
  const reserved=kind==='expense'?DEFAULT_CATS:[...INCOME_DEFAULTS.map(c=>c.name),'Other Income','Income','Other'];
  if(reserved.some(r=>r.toLowerCase()===low))return`"${name}" is a built-in or retired name. Please choose another.`;
  if(userCategories.some(c=>c.kind===kind&&c.id!==selfId&&c.name.toLowerCase()===low))return`You already have a ${kind} category called "${name}".`;
  if(!selfId&&userCategories.length>=60)return'You have reached the limit of 60 custom categories.';
  return'';
}
function openCategoryEditor(id,kind){
  const ex=id?userCategories.find(c=>c.id===id):null;
  catEd={id:ex?ex.id:null,kind:ex?ex.kind:kind,oldName:ex?ex.name:'',icon:ex?ex.icon:'',color:ex?ex.color:CAT_COLORS[0]};
  const used=ex?usageOf(ex.kind,ex.name):{n:0};
  openModal(`<h3 style="font-family:'Syne',sans-serif;font-size:16px;margin-bottom:12px">${ex?'Edit category':'Create Your Own Category'}</h3>
   ${ex?`<div style="font-size:12px;color:var(--text-mid);margin-bottom:10px">Type: <strong>${ex.kind==='expense'?'Expense':'Income'}</strong></div>`:`<div class="lbl">Type</div><div class="pills" id="ce-kind"><button class="pill${kind==='expense'?' on':''}" onclick="edKind('expense')">Expense</button><button class="pill${kind==='income'?' on':''}" onclick="edKind('income')">Income</button></div>`}
   <div class="lbl" style="margin-top:6px">Name</div>
   <input id="ce-name" type="text" maxlength="24" placeholder="e.g. Gym, Side gig" value="${esc(ex?ex.name:'')}" oninput="edPreview()" autocomplete="off"/>
   <div class="lbl" style="margin-top:12px">Icon (optional)</div>
   <div class="emoji-grid" id="ce-icons"><button class="${catEd.icon===''?'on':''}" data-i="" onclick="edIcon(this)">–</button>${CAT_ICONS.map(i=>`<button class="${catEd.icon===i?'on':''}" data-i="${i}" onclick="edIcon(this)">${i}</button>`).join('')}</div>
   <div class="lbl" style="margin-top:12px">Color</div>
   <div class="swatches" id="ce-colors">${CAT_COLORS.map(c=>`<button class="swatch${catEd.color===c?' on':''}" style="background:${c}" data-c="${c}" onclick="edColor(this)" aria-label="Color ${c}"></button>`).join('')}</div>
   <div class="lbl" style="margin-top:12px">Preview</div><div id="ce-prev" class="pills"></div>
   ${ex&&used.n>0?`<div class="alert alert-blue" style="margin-top:8px">${used.n} past transaction${used.n>1?'s':''} use this category. If you rename it, they will show the new name. Amounts, dates and notes are not changed.</div>`:''}
   <div class="alert alert-red auth-err" id="ce-err" style="display:none"></div>
   <div style="display:flex;gap:8px;margin-top:14px"><button class="btn btn-primary" style="flex:1" onclick="saveCategory()">${ex?'Save changes':'Create category'}</button><button class="btn" onclick="${ex?'openManage()':'closeModal()'}">Cancel</button></div>`);
  edPreview();
  const inp=$('ce-name');if(inp&&!('ontouchstart' in window))inp.focus();
}
function edKind(k){catEd.kind=k;document.querySelectorAll('#ce-kind .pill').forEach((p,i)=>p.classList.toggle('on',(i===0)===(k==='expense')));}
function edIcon(el){catEd.icon=el.dataset.i;document.querySelectorAll('#ce-icons button').forEach(b=>b.classList.remove('on'));el.classList.add('on');edPreview();}
function edColor(el){catEd.color=el.dataset.c;document.querySelectorAll('#ce-colors .swatch').forEach(b=>b.classList.remove('on'));el.classList.add('on');edPreview();}
function edPreview(){
  const name=($('ce-name')||{value:''}).value.trim()||'Category name';
  const p=$('ce-prev');if(p)p.innerHTML=`<span class="pill on" style="pointer-events:none"><span class="cdot" style="background:${esc(catEd.color)}"></span>${catEd.icon?esc(catEd.icon)+' ':''}${esc(name)}</span>`;
}
function saveCategory(){
  const name=$('ce-name').value.trim().replace(/\s+/g,' ');
  const err=validateCatName(name,catEd.kind,catEd.id);
  const box=$('ce-err');
  if(err){box.textContent=err;box.style.display='block';return;}
  if(!catEd.id){
    const c={id:newCatId(),kind:catEd.kind,name,icon:catEd.icon,color:catEd.color};
    userCategories.push(c);persist();closeModal();
    if(c.kind==='expense'&&curType==='expense'){curCat=name;resetCatSubs();}
    if(c.kind==='income'&&curType==='income')incomeCat=name;
    renderAllCatPills();
    showToast(`Category "${name}" created and ready to use.`);
  }else{
    const c=userCategories.find(x=>x.id===catEd.id);if(!c){closeModal();return;}
    const old=c.name;let renamed=0;
    c.name=name;c.icon=catEd.icon;c.color=catEd.color;
    if(old!==name){
      entries.forEach(e=>{if(c.kind==='expense'&&e.type==='expense'&&!e.isAdjustment&&e.category===old){e.category=name;renamed++;}
        else if(c.kind==='income'&&e.type==='income'&&!e.isAdjustment&&e.incomeCategory===old){e.incomeCategory=name;renamed++;}});
      if(Object.prototype.hasOwnProperty.call(catTags,old)){catTags[name]=catTags[old];delete catTags[old];}
      if(curCat===old)curCat=name;if(incomeCat===old)incomeCat=name;
    }
    persist();renderAllCatPills();refreshCurrent();openManage();
    showToast(`Category updated${renamed?` (${renamed} transaction${renamed>1?'s':''} now show the new name)`:''}.`);
  }
}

/* manage / delete / view */
function openManage(){
  const row=(c)=>{const u=usageOf(c.kind,c.name);return`<div class="entry-row" style="align-items:center"><div><div class="e-name"><span class="cdot" style="background:${esc(c.color)}"></span>${c.icon?esc(c.icon)+' ':''}${esc(c.name)}</div><div class="e-meta">${u.n} transaction${u.n===1?'':'s'}</div></div><div style="display:flex;gap:2px;flex-shrink:0"><button class="link-btn" onclick="viewCat('${c.kind}',${JSON.stringify(c.name).replace(/"/g,'&quot;')})">View</button><button class="link-btn" onclick="openCategoryEditor('${esc(c.id)}')">Edit</button><button class="link-btn" style="color:var(--red)" onclick="askDeleteCat('${esc(c.id)}')">Delete</button></div></div>`;};
  const sect=(title,kind)=>{const l=userCats(kind);return`<div class="lbl" style="margin-top:12px">${title}</div>${l.length?l.map(row).join(''):'<div style="font-size:12px;color:var(--text-dim);padding:4px 0 8px">None yet.</div>'}`;};
  const legacy=[['expense','Other',usageOf('expense','Other')],['income','Other Income',usageOf('income','Other Income')]].filter(x=>x[2].n>0);
  openModal(`<h3 style="font-family:'Syne',sans-serif;font-size:16px;margin-bottom:4px">Your categories</h3>
   <div style="font-size:12px;color:var(--text-dim)">Built-in categories can't be edited. Create your own for anything else.</div>
   ${sect('Expense categories','expense')}${sect('Income categories','income')}
   ${legacy.length?`<div class="lbl" style="margin-top:12px">Legacy (retired from the picker)</div>${legacy.map(([k,n,u])=>`<div class="entry-row" style="align-items:center"><div><div class="e-name">${esc(n)}</div><div class="e-meta">${u.n} transaction${u.n===1?'':'s'} · ${rp(u.total)} · kept exactly as recorded</div></div><button class="link-btn" onclick="viewCat('${k}','${n}')">View</button></div>`).join('')}<div style="font-size:11px;color:var(--text-dim);margin-top:4px">These past transactions stay in your history, summaries and reports.</div>`:''}
   <div style="display:flex;gap:8px;margin-top:16px"><button class="btn btn-primary" style="flex:1" onclick="openCategoryEditor(null,'${curType==='income'?'income':'expense'}')">＋ New category</button><button class="btn" onclick="closeModal()">Close</button></div>`);
}
function askDeleteCat(id){
  const c=userCategories.find(x=>x.id===id);if(!c)return;
  const u=usageOf(c.kind,c.name);
  openModal(`<h3 style="font-family:'Syne',sans-serif;font-size:16px;margin-bottom:10px">Delete "${esc(c.name)}"?</h3>
   ${u.n>0?`<div class="alert alert-orange"><strong>${u.n} transaction${u.n>1?'s':''} (${rp(u.total)}) use this category.</strong><br>Nothing is deleted from your history. These transactions keep the name "${esc(c.name)}" and stay visible in your lists, summaries and reports. You just won't be able to pick it for new entries (unless you create it again).</div>`:`<div style="font-size:13px;color:var(--text-mid);margin-bottom:10px">No transactions use this category.</div>`}
   <div style="display:flex;gap:8px;margin-top:10px"><button class="btn btn-danger" style="flex:1" onclick="doDeleteCat('${esc(c.id)}')">Delete category</button><button class="btn" onclick="openManage()">Cancel</button></div>`);
}
function doDeleteCat(id){
  const c=userCategories.find(x=>x.id===id);if(!c)return;
  const u=usageOf(c.kind,c.name);
  userCategories=userCategories.filter(x=>x.id!==id);
  if(c.kind==='expense'&&curCat===c.name){curCat='Eat';resetCatSubs();}
  if(c.kind==='income'&&incomeCat===c.name)incomeCat='Salary';
  persist();renderAllCatPills();refreshCurrent();openManage();
  showToast(`Category "${c.name}" deleted.${u.n?` ${u.n} past transaction${u.n>1?'s':''} kept.`:''}`);
}
function viewCat(kind,name){
  closeModal();catFilter={kind,name};nav('summary');setSummaryView('alltime');
}
function clearCatFilter(){catFilter=null;renderSummary();}

/* getting-started guide */
function renderGuide(){
  const g=$('guide-card'),s=$('guide-show');if(!g||!s)return;
  g.style.display=ui.guideHidden?'none':'block';s.style.display=ui.guideHidden?'block':'none';
}
function hideGuide(){ui.guideHidden=true;persist();renderGuide();showToast('Guide hidden. Bring it back from the ? button or the link at the bottom of Home.');}
function showGuide(){ui.guideHidden=false;persist();closeModal();if(activeTab()!=='home')nav('home');renderGuide();window.scrollTo(0,0);}

/* help menu */
function openHelp(){
  openModal(`<h3 style="font-family:'Syne',sans-serif;font-size:16px;margin-bottom:12px">Help &amp; tutorial</h3>
   <button class="btn btn-primary btn-full" onclick="startTour()">▶ Start the tutorial</button>
   <button class="btn btn-full" id="tut-toggle" onclick="toggleTutorial()">Show tutorial automatically: ${ui.tutorialEnabled?'ON (tap to turn off)':'OFF (tap to turn on)'}</button>
   <button class="btn btn-full" onclick="showGuide()">📘 ${ui.guideHidden?'Show':'Go to'} the getting-started guide</button>
   <button class="btn btn-full" onclick="closeModal();openManage()">🏷 Manage my categories</button>
   <button class="btn btn-full" onclick="closeModal();nav('backup')">👤 Account &amp; backup</button>
   <button class="btn" onclick="closeModal()">Close</button>`);
}
function toggleTutorial(){
  ui.tutorialEnabled=!ui.tutorialEnabled;
  if(ui.tutorialEnabled)ui.tutorialDone=false;   // turning it back on = show it again next time
  persist();openHelp();
  showToast(ui.tutorialEnabled?'Tutorial turned on. It will show the next time you open the app.':'Tutorial turned off. You can still start it any time.');
}

/* guided tour (spotlight + tooltip) */
const TOUR_STEPS=[
  {tab:'home',sel:null,title:'Welcome! 👋',text:'This quick tour shows you around in about a minute. You can skip it at any time and reopen it later from the ? button.'},
  {tab:'home',sel:'#home-hero',title:'Your home page',text:'Your total balance (income − expenses, all time) and the money in and out for the month you pick. Use the month picker at the top to look back.'},
  {tab:'home',sel:'#home-pie',title:'Charts that explore',text:'Tap a slice or a row to see where your money goes. Below it, compare income and expenses by month or over all time.'},
  {tab:'home',sel:'#guide-card',alt:'#guide-show',title:'Getting-started guide',text:'This card explains accounts, categories, summaries and how your data is stored. Hide it whenever you like. It stays one tap away.'},
  {tab:'log',sel:'#entry-type-pills',title:'1. Choose what to record',text:'Expense, Income, Saving, Take Out Saving (move money out of your wallet) or Loan.'},
  {tab:'log',sel:'#cat-pills-wrap',title:'2. Pick a category',text:'Categories group your money. Need your own? Tap “＋ Create Your Own Category” to add a name, icon and color. Use ⚙ Manage to edit or delete them.'},
  {tab:'log',sel:'#amount-row',title:'3. Amount and date',text:'Enter the amount in Rupiah and the date. A short note helps you remember it later.'},
  {tab:'log',sel:'#add-btn',title:'4. Add the entry',text:'Entries save to your account automatically. Watch the Saved indicator at the top of the screen.'},
  {tab:'log',sel:'.nav',title:'Your sections',text:'Home, Log, Wallet (savings), Loans, Summary, Report, Backup and Plan. Swipe this bar sideways on a phone.'},
  {tab:'wallet',sel:'.wallet-hero',title:'Wallet',text:'Your savings balance and progress toward the monthly target: 20% of income or Rp 1.000.000, whichever is higher.'},
  {tab:'loans',sel:'#tab-loans .card',title:'Loans',text:'Each loan gets its own card. Log loan payments as an expense and link them to a loan to see its progress bar.'},
  {tab:'summary',sel:'#summary-views',title:'Summaries',text:'View a month, all time, or a single day, with the same charts as Home. Balance = income − expenses. Every past entry is listed below, newest first.'},
  {tab:'report',sel:'#tab-report .card',title:'Reports',text:'Choose a month, tag categories as Urgent or Want, then print or download a PDF, Excel or Word report.'},
  {tab:'backup',sel:'#tab-backup .card',title:'Your account',text:'Your User ID lives here. You need it and your PIN to log in on another device. You can also back up, restore and log out.'},
  {tab:'plan',sel:'#tab-plan .card',title:'Plan a purchase',text:'See how many months it takes to save for something, and keep reminders for what you want to buy.'},
  {tab:'home',sel:'#help-btn',noScroll:true,title:'You\'re all set 🎉',text:'Tap the ? button any time to restart this tutorial, turn it on or off, reopen the guide or manage your categories.'}
];
let tour={on:false,i:0};
function resolveTourTarget(s){
  const pick=q=>{const el=q?document.querySelector(q):null;return el&&(el.offsetParent!==null||getComputedStyle(el).position==='fixed')?el:null;};
  return pick(s.sel)||pick(s.alt);
}
function startTour(){closeModal();tour={on:true,i:0};$('tour').classList.add('on');showTourStep();}
function showTourStep(){
  const s=TOUR_STEPS[tour.i];
  if(s.tab&&activeTab()!==s.tab)nav(s.tab);
  if(s.tab==='log'&&curType!=='expense'&&s.sel!=='#help-btn')setType('expense');
  const last=tour.i===TOUR_STEPS.length-1;
  $('tour-card').innerHTML=`<div style="font-size:10px;color:var(--text-dim);letter-spacing:.08em;text-transform:uppercase;margin-bottom:4px">Step ${tour.i+1} of ${TOUR_STEPS.length}</div>
   <div style="font-family:'Syne',sans-serif;font-weight:700;font-size:15px;margin-bottom:6px">${s.title}</div>
   <div style="font-size:13px;color:var(--text-mid);line-height:1.55;margin-bottom:12px">${s.text}</div>
   <div style="display:flex;align-items:center;gap:8px">
     <button class="link-btn" style="margin-right:auto;color:var(--text-dim)" onclick="endTour(true,true)">${last?'':'Skip tutorial'}</button>
     ${tour.i>0?'<button class="btn" style="padding:6px 12px" onclick="tourBack()">Back</button>':''}
     <button class="btn btn-primary" style="padding:6px 14px" onclick="tourNext()">${last?'Done':(tour.i===0?'Start':'Next')}</button>
   </div>`;
  const t=resolveTourTarget(s);
  if(t&&!s.noScroll&&t.scrollIntoView)t.scrollIntoView({block:'center'});
  if(s.noScroll)window.scrollTo(0,0);
  requestAnimationFrame(()=>{positionTour();requestAnimationFrame(positionTour);});
}
function positionTour(){
  if(!tour.on)return;
  const s=TOUR_STEPS[tour.i],t=resolveTourTarget(s),hl=$('tour-hl'),card=$('tour-card'),tb=$('tour-block');
  if(!t){hl.style.display='none';tb.classList.add('dim');card.style.left='50%';card.style.top='50%';card.style.transform='translate(-50%,-50%)';return;}
  tb.classList.remove('dim');hl.style.display='block';card.style.transform='none';
  const r=t.getBoundingClientRect(),pad=6,vw=window.innerWidth,vh=window.innerHeight;
  hl.style.left=(r.left-pad)+'px';hl.style.top=(r.top-pad)+'px';hl.style.width=(r.width+pad*2)+'px';hl.style.height=(r.height+pad*2)+'px';
  const ch=card.offsetHeight,cw=card.offsetWidth,below=vh-(r.bottom+pad),above=r.top-pad;
  let top;if(below>=ch+14)top=r.bottom+pad+10;else if(above>=ch+14)top=r.top-pad-ch-10;else top=vh-ch-12;
  card.style.top=Math.max(8,top)+'px';
  card.style.left=Math.min(Math.max(12,r.left+r.width/2-cw/2),vw-cw-12)+'px';
}
function tourNext(){if(tour.i>=TOUR_STEPS.length-1){endTour(true,false);return;}tour.i++;showTourStep();}
function tourBack(){if(tour.i>0){tour.i--;showTourStep();}}
function endTour(markDone,skipped){
  if(!tour.on)return;
  tour.on=false;$('tour').classList.remove('on');
  if(markDone&&!ui.tutorialDone){ui.tutorialDone=true;persist();}
  if(markDone)window.scrollTo(0,0);
  if(skipped)showToast('Tutorial skipped. Reopen it any time from the ? button.');
}
window.addEventListener('resize',()=>{if(tour.on)positionTour();});
window.addEventListener('scroll',()=>{if(tour.on)requestAnimationFrame(positionTour);},{passive:true});
document.addEventListener('keydown',e=>{
  if(tour.on){if(e.key==='Escape')endTour(true,true);else if(e.key==='ArrowRight')tourNext();else if(e.key==='ArrowLeft')tourBack();return;}
  if(e.key==='Escape')closeModal();
});

/* ═══════════ v3: HOME DASHBOARD + SHARED CHARTS (used by Home and Summary) ═══════════ */
const MON=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const DEF_CAT_COLORS={Living:'#5AB0FF',Eat:'#FF9F43',Other:'#B28DFF',Vehicle:'#2CC38F',Entertainment:'#FF6FA5',Groceries:'#FFC93C',Date:'#F472B6',Monthly:'#38BDF8','Monthly (Fixed)':'#38BDF8','Monthly (Variable)':'#818CF8','Loan Payment':'#F87171','Loan Payment (Short Term)':'#F87171','Loan Payment (Long Term)':'#A78BFA',Adjustment:'#94A3B8'};
const FALLBACK_COLORS=['#34D399','#FB923C','#60A5FA','#F472B6','#A3E635','#FBBF24','#22D3EE','#C084FC'];
const C_INC='#34D399',C_EXP='#FF7A7A',C_BAL='#FFD84D';
let homeScope='month';   // pie scope on Home: 'month' | 'all'
const freshCH=()=>({sel:-1,mode:'monthly',tsel:null,show:{inc:true,exp:true,bal:true}});
let CH={home:freshCH(),sum:freshCH()};

function curYM(){return todayStr().slice(0,7);}
function curMonth(){return summaryMonth||curYM();}
function ymAdd(ym,n){const[y,m]=ym.split('-').map(Number);const d=new Date(y,m-1+n,1);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0');}
function monShort(ym,withYear){const[y,m]=ym.split('-');return MON[+m-1]+(withYear?" '"+y.slice(2):'');}
function pc(x){return(x*100).toFixed(1).replace('.',',')+'%';}
function short(n){const a=Math.abs(n),s=n<0?'-':'';if(a>=1e9)return s+(a/1e9).toFixed(1).replace('.',',').replace(',0','')+' M';if(a>=1e6)return s+(a/1e6).toFixed(1).replace('.',',').replace(',0','')+' jt';if(a>=1e3)return s+Math.round(a/1e3)+' rb';return s+Math.round(a);}
function niceCeil(x){if(x<=0)return 1;const p=Math.pow(10,Math.floor(Math.log10(x))),n=x/p;return(n<=1?1:n<=2?2:n<=2.5?2.5:n<=5?5:10)*p;}
/* One definition of balance everywhere: income minus expenses */
function totalsOf(list){const inc=sumT(list,'income'),exp=sumT(list,'expense');return{inc,exp,bal:inc-exp};}
function slugColor(name){
  const u=catColor(name);if(u)return u;
  if(Object.prototype.hasOwnProperty.call(DEF_CAT_COLORS,name))return DEF_CAT_COLORS[name];
  let h=0;for(const ch of name)h=(h*31+ch.charCodeAt(0))>>>0;return FALLBACK_COLORS[h%FALLBACK_COLORS.length];
}
function catSlices(list){
  const map=Object.create(null);
  list.filter(e=>e.type==='expense').forEach(e=>{
    let k=e.isAdjustment?'Adjustment':e.category;
    if(!e.isAdjustment){if(e.monthlySub)k+=` (${e.monthlySub})`;if(e.loanPaySub)k+=` (${e.loanPaySub})`;}
    map[k]=(map[k]||0)+e.amount;
  });
  const total=Object.values(map).reduce((a,b)=>a+b,0);
  return{total,slices:Object.entries(map).sort((a,b)=>b[1]-a[1]).map(([name,amt])=>({name,amt,pct:total>0?amt/total:0,color:slugColor(name)}))};
}
function countUp(el,to){
  const fin=rp(to);
  if(!el)return;
  if((window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches)||Math.abs(to)<1){el.textContent=fin;return;}
  const t0=performance.now(),D=650;
  const step=t=>{if(!el.isConnected)return;const p=Math.min(1,(t-t0)/D),e=1-Math.pow(1-p,3);if(p<1){el.textContent=rp(to*e);requestAnimationFrame(step);}else el.textContent=fin;};
  requestAnimationFrame(step);
}
function wiggle(el){el.classList.remove('wig');void el.getBoundingClientRect();el.classList.add('wig');}

/* ── donut ("Where does my money go?") ── */
function renderPie(key){
  const host=$(key==='home'?'home-pie':'cat-bars');if(!host)return;
  const st=CH[key];
  const all=key==='home'?homeScope==='all':summaryMode==='alltime';
  const label=all?'all time':fmtMonth(curMonth());
  const{total,slices}=catSlices(all?entries:filterPeriod(curMonth()));
  if(st.sel>=slices.length)st.sel=-1;
  const head=key==='home'?`<div class="row-b"><h2 class="hd">Where does my money go?</h2><div class="seg"><button class="${all?'':'on'}" onclick="setHomeScope('month')">This month</button><button class="${all?'on':''}" onclick="setHomeScope('all')">All time</button></div></div>`:'';
  if(!total){host.innerHTML=head+`<div class="empty">No spending recorded for ${esc(label)} yet. Add an expense and your chart will pop up here.</div>`;return;}
  const C=2*Math.PI*40;let off=0,arcs='';
  slices.forEach((s,i)=>{
    const l=s.pct*C,sel=st.sel===i;
    arcs+=`<circle class="sl${st.sel>=0&&!sel?' dim':''}" cx="50" cy="50" r="40" fill="none" stroke="${s.color}" stroke-width="${sel?20:16}" stroke-dasharray="${Math.max(l-0.8,0.5).toFixed(2)} ${C.toFixed(2)}" stroke-dashoffset="${(-off).toFixed(2)}" transform="rotate(-90 50 50)" tabindex="0" role="button" aria-label="${esc(s.name)}: ${rp(s.amt)}, ${pc(s.pct)}" onclick="pieSelect('${key}',${i})" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();pieSelect('${key}',${i})}"/>`;
    off+=l;
  });
  const s=st.sel>=0?slices[st.sel]:null;
  const center=s?`<text x="50" y="45" text-anchor="middle" font-size="6.2" fill="#94A3B8">${esc(s.name.length>14?s.name.slice(0,13)+'…':s.name)}</text><text x="50" y="55" text-anchor="middle" font-size="7.6" font-weight="700" fill="#F1F5F9">${short(s.amt)}</text><text x="50" y="63" text-anchor="middle" font-size="6" fill="#94A3B8">${pc(s.pct)}</text>`
    :`<text x="50" y="47" text-anchor="middle" font-size="6.2" fill="#94A3B8">Total spent</text><text x="50" y="57" text-anchor="middle" font-size="8" font-weight="700" fill="#F1F5F9">${short(total)}</text>`;
  const lg=slices.map((x,i)=>`<button class="pl${st.sel===i?' on':''}" onclick="pieSelect('${key}',${i})"><i style="background:${x.color}"></i><span class="pn">${esc(x.name)}</span><span class="pa">${rp(x.amt)}</span><span class="pp">${pc(x.pct)}</span></button>`).join('');
  const detail=s?`<b>${esc(s.name)}</b>: ${rp(s.amt)} is ${pc(s.pct)} of what you spent (${esc(label)}).`:`You spent <b>${rp(total)}</b> (${esc(label)}). Most of it goes to <b>${esc(slices[0].name)}</b> (${pc(slices[0].pct)}). Tap a slice or a row to explore.`;
  host.innerHTML=head+`<div class="pie-wrap"><svg class="donut" viewBox="0 0 100 100" role="group" aria-label="Spending by category, ${esc(label)}">${arcs}${center}</svg><div class="pie-lg">${lg}</div></div><div class="detail">${detail}</div>`;
}
function pieSelect(key,i){CH[key].sel=CH[key].sel===i?-1:i;renderPie(key);}
function setHomeScope(s){homeScope=s;CH.home.sel=-1;renderPie('home');}

/* ── income vs expenses trend ── */
function monthTotals(){
  const m=Object.create(null);
  entries.forEach(e=>{if(e.type!=='income'&&e.type!=='expense')return;const k=(e.date||'').slice(0,7);if(!k)return;const o=m[k]||(m[k]={inc:0,exp:0});if(e.type==='income')o.inc+=e.amount;else o.exp+=e.amount;});
  return m;
}
function renderTrend(key){
  const host=$(key==='home'?'home-trend':'sum-trend');if(!host)return;
  const st=CH[key],ym=curMonth(),mt=monthTotals(),keys=Object.keys(mt).sort(),mono=st.mode==='monthly';
  const head=`<div class="row-b"><h2 class="hd">Money in vs out</h2><div class="seg"><button class="${mono?'on':''}" onclick="trendMode('${key}','monthly')">Monthly</button><button class="${mono?'':'on'}" onclick="trendMode('${key}','alltime')">All time</button></div></div>`;
  if(!keys.length){host.innerHTML=head+`<div class="empty">Your trend will appear here once you log income and expenses.</div>`;return;}
  const months=[],inc=[],exp=[],bal=[];
  if(mono){for(let i=-5;i<=0;i++){const k=ymAdd(ym,i);months.push(k);const o=mt[k]||{inc:0,exp:0};inc.push(o.inc);exp.push(o.exp);bal.push(o.inc-o.exp);}}
  else{
    let last=keys[keys.length-1];if(curYM()>last)last=curYM();
    let k=keys[0],ci=0,ce=0;
    for(let g=0;g<600;g++){months.push(k);const o=mt[k]||{inc:0,exp:0};ci+=o.inc;ce+=o.exp;inc.push(ci);exp.push(ce);bal.push(ci-ce);if(k>=last)break;k=ymAdd(k,1);}
  }
  const n=months.length;let sel=st.tsel;if(sel==null||sel<0||sel>=n)sel=n-1;
  const vis=[];if(st.show.inc)vis.push(inc);if(st.show.exp)vis.push(exp);if(!mono&&st.show.bal)vis.push(bal);
  let mx=0,mn=0;vis.forEach(a=>a.forEach(v=>{if(v>mx)mx=v;if(v<mn)mn=v;}));
  const top=mx>0?niceCeil(mx):1,bot=mn<0?-niceCeil(-mn):0;
  const W=340,H=190,L=44,R=8,T=10,B=24,pw=W-L-R,ph=H-T-B,slot=pw/n;
  const y=v=>T+(top-v)/(top-bot)*ph,f1=v=>v.toFixed(1);
  let g='';
  [top,(top+bot)/2,bot].forEach(v=>{g+=`<line x1="${L}" x2="${W-R}" y1="${f1(y(v))}" y2="${f1(y(v))}" stroke="rgba(255,255,255,.08)"/><text x="${L-5}" y="${f1(y(v)+3)}" text-anchor="end" font-size="8.5" fill="#64748B">${short(v)}</text>`;});
  if(bot<0)g+=`<line x1="${L}" x2="${W-R}" y1="${f1(y(0))}" y2="${f1(y(0))}" stroke="rgba(255,255,255,.22)"/>`;
  g+=`<rect x="${f1(L+sel*slot)}" y="${T}" width="${f1(slot)}" height="${ph}" rx="8" fill="rgba(255,255,255,.07)"/>`;
  if(mono){
    const bw=Math.min(slot*0.3,22);
    for(let i=0;i<n;i++){const cx=L+(i+.5)*slot;
      if(st.show.inc&&inc[i]>0){const h=inc[i]/top*ph;g+=`<rect class="bar" x="${f1(cx-bw-1)}" y="${f1(T+ph-h)}" width="${f1(bw)}" height="${f1(h)}" rx="4" fill="${C_INC}"/>`;}
      if(st.show.exp&&exp[i]>0){const h=exp[i]/top*ph;g+=`<rect class="bar" x="${f1(cx+1)}" y="${f1(T+ph-h)}" width="${f1(bw)}" height="${f1(h)}" rx="4" fill="${C_EXP}"/>`;}
    }
  }else{
    const line=(arr,c,dot)=>{
      const pts=arr.map((v,i)=>`${f1(L+(i+.5)*slot)},${f1(y(v))}`);
      return(n>1?`<polyline class="ln" points="${pts.join(' ')}" fill="none" stroke="${c}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"${dot?' stroke-dasharray="0.1 6"':''}/>`:'')
        +(n<=14?arr.map((v,i)=>`<circle cx="${f1(L+(i+.5)*slot)}" cy="${f1(y(v))}" r="${i===sel?4.5:2.6}" fill="${c}"/>`).join(''):`<circle cx="${f1(L+(sel+.5)*slot)}" cy="${f1(y(arr[sel]))}" r="4.5" fill="${c}"/>`);
    };
    if(st.show.inc)g+=line(inc,C_INC);if(st.show.exp)g+=line(exp,C_EXP);if(st.show.bal)g+=line(bal,C_BAL,true);
  }
  const every=n>8?Math.ceil(n/8):1,wy=months[0].slice(0,4)!==months[n-1].slice(0,4);
  for(let i=0;i<n;i++){
    if(i%every===0)g+=`<text x="${f1(L+(i+.5)*slot)}" y="${H-7}" text-anchor="middle" font-size="9" fill="${i===sel?'#F1F5F9':'#94A3B8'}">${monShort(months[i],wy)}</text>`;
    g+=`<rect x="${f1(L+i*slot)}" y="${T}" width="${f1(slot)}" height="${ph+B}" fill="transparent" style="cursor:pointer" tabindex="0" role="button" aria-label="${esc(fmtMonth(months[i]))}" onclick="trendPick('${key}',${i})" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();trendPick('${key}',${i})}"/>`;
  }
  const lab=fmtMonth(months[sel]);
  const det=mono?`<b>${lab}</b>: in ${rp(inc[sel])} · out ${rp(exp[sel])} · balance ${rp(bal[sel])}`:`<b>Up to ${lab}</b> (running totals): in ${rp(inc[sel])} · out ${rp(exp[sel])} · balance ${rp(bal[sel])}`;
  const chip=(k,c,t)=>`<button class="${st.show[k]?'on':''}" onclick="trendToggle('${key}','${k}')"><i style="background:${c}"></i>${t}</button>`;
  host.innerHTML=head+`<div class="cap">${mono?'Last 6 months, ending '+esc(fmtMonth(ym))+'. Tap a month for details.':'Running totals since your first entry. Tap a point for details.'}</div><div class="tchips">${chip('inc',C_INC,'Income')}${chip('exp',C_EXP,'Expenses')}${mono?'':chip('bal',C_BAL,'Balance')}</div><svg class="trend" viewBox="0 0 ${W} ${H}" role="group" aria-label="Income versus expenses, ${mono?'monthly':'all time'}">${g}</svg><div class="detail">${det}</div>`+(!mono&&n===1?'<div class="cap" style="margin-top:6px">Log entries in more months to see the lines grow.</div>':'');
}
function trendMode(key,m){const st=CH[key];st.mode=m;st.tsel=null;renderTrend(key);}
function trendToggle(key,k){const st=CH[key];st.show[k]=!st.show[k];renderTrend(key);}
function trendPick(key,i){CH[key].tsel=i;renderTrend(key);}

/* ── HOME ── */
function homeMonths(){const s=new Set(getAvailableMonths());s.add(curYM());s.add(curMonth());return[...s].sort();}
function homeSetMonth(ym){summaryMonth=ym;CH.home.tsel=null;CH.sum.tsel=null;CH.home.sel=-1;renderHome();}
function homeStep(d){const l=homeMonths(),i=l.indexOf(curMonth());homeSetMonth(l[Math.min(l.length-1,Math.max(0,i+d))]);}
function renderHome(){
  if(!$('home-hero'))return;
  const ym=curMonth(),lab=fmtMonth(ym),all=totalsOf(entries),mo=totalsOf(filterPeriod(ym));
  const hasMonth=filterPeriod(ym).some(e=>e.type==='income'||e.type==='expense');
  const mouth=all.bal>0?'M23 38q9 9 18 0':all.bal<0?'M23 44q9-8 18 0':'M24 40h16';
  const msg=!entries.length?'A fresh start! Add your first entry and watch this page come alive.':all.bal>0?"You're in the green. Nice work!":all.bal<0?'A little in the red. Small steps will turn it around.':'Perfectly balanced.';
  const months=homeMonths();const li=months.indexOf(ym);
  $('home-top').innerHTML=`<div class="row-b" style="margin-bottom:12px"><h1 class="hd" style="font-size:18px">Home</h1><div class="mo"><button aria-label="Previous month" onclick="homeStep(-1)"${li<=0?' disabled':''}>&lsaquo;</button><select aria-label="Choose month" onchange="homeSetMonth(this.value)">${months.slice().reverse().map(m=>`<option value="${m}"${m===ym?' selected':''}>${esc(fmtMonth(m))}</option>`).join('')}</select><button aria-label="Next month" onclick="homeStep(1)"${li>=months.length-1?' disabled':''}>&rsaquo;</button></div></div>`;
  $('home-hero').innerHTML=`<div><small>Hi there! Your total balance is</small><b class="big" id="home-bal">${rp(all.bal)}</b><span>${msg}</span><small style="margin-top:6px">Income minus expenses, all time</small></div><svg class="coin" viewBox="0 0 64 64" role="img" aria-label="Friendly coin" onclick="wiggle(this)"><circle cx="32" cy="32" r="30" fill="#fff"/><circle cx="32" cy="32" r="22" fill="#FFC93C"/><circle cx="25" cy="28" r="3" fill="#1B1B3A"/><circle cx="39" cy="28" r="3" fill="#1B1B3A"/><path d="${mouth}" fill="none" stroke="#1B1B3A" stroke-width="3" stroke-linecap="round"/></svg>`;
  const mmsg=!hasMonth?`Nothing logged for ${lab} yet.`:mo.exp>mo.inc?'Spending is ahead of income this month. Easy does it!':mo.inc>0?'Income is ahead of spending. Keep it up!':'No income logged yet this month.';
  $('home-month').innerHTML=`<div class="two"><div class="mc in rise"><span>Money in · ${esc(lab)}</span><b id="home-minc">${rp(mo.inc)}</b></div><div class="mc out rise" style="animation-delay:.06s"><span>Money out · ${esc(lab)}</span><b id="home-mexp">${rp(mo.exp)}</b></div></div><div class="mbal ${mo.bal>=0?'pos':'neg'} rise" style="animation-delay:.12s"><span>${esc(lab)} balance</span><b id="home-mbal">${mo.bal<0?'-':''}${rp(Math.abs(mo.bal))}</b><small>${esc(mmsg)}</small></div>`;
  $('home-alltime').innerHTML=`<div class="all rise" style="animation-delay:.18s"><div><small>All-time balance</small><b>${rp(all.bal)}</b></div><div><small>All-time income</small><b>${rp(all.inc)}</b></div><div><small>All-time expenses</small><b>${rp(all.exp)}</b></div></div>`;
  countUp($('home-bal'),all.bal);countUp($('home-minc'),mo.inc);countUp($('home-mexp'),mo.exp);
  renderPie('home');renderTrend('home');renderGuide();
}

/* ── BACKUP (optional extra copy; your data is already saved to your account) ── */
function getBkPayload(){return JSON.stringify({version:'fa-cloud-1',exportedAt:new Date().toISOString(),entries,savingTarget,savedPlans,catTags,customCats,userCategories},null,2);}
function exportBackup(){copyText(getBkPayload(),'✓ Backup copied!\n\n1. Open Notepad / Notes\n2. Paste\n3. Save as finance_backup.json');}
function showBackupData(){const ta=$('backup-ta');ta.style.display=ta.style.display==='none'?'block':'none';if(ta.style.display==='block')ta.value=getBkPayload();}
function restoreBackup(){
  const txt=$('restore-ta').value.trim();const st=$('restore-status');
  const say=(c,m)=>{st.style.display='block';st.style.color=c;st.textContent=m;};
  if(!txt){say('var(--red)','Paste backup data first.');return;}
  try{
    const d=JSON.parse(txt);if(!d||!Array.isArray(d.entries))throw new Error('Invalid format');
    const clean=d.entries.map(sanitizeEntry).filter(Boolean);const skipped=d.entries.length-clean.length;
    if(!confirm(`Restore ${clean.length} entries${skipped?` (${skipped} invalid skipped)`:''}?\nThis REPLACES your current ${entries.length} entries in your account.`))return;
    const s=sanitizeSettings({savingTarget:d.savingTarget,savedPlans:d.savedPlans,catTags:d.catTags,customCats:d.customCats,userCategories:Array.isArray(d.userCategories)?d.userCategories:userCategories});
    s.ui=ui;   // tutorial/guide preferences are not part of a backup
    entries=clean;applySettings(s);persist();
    $('saving-target').value=savingTarget;$('restore-ta').value='';renderAllCatPills();
    say('var(--green)',`✓ Restored ${entries.length} entries.`+(skipped?` ${skipped} invalid skipped.`:''));
  }catch(err){say('var(--red)','Failed: '+err.message);}
}
function clearAll(){
  if(!confirm('Delete ALL entries, plans and settings from your account? This also deletes them in the cloud and cannot be undone.'))return;
  if(!confirm('Last check: really delete everything? (Tip: copy a backup first.)'))return;
  entries=[];{const s=sanitizeSettings(null);s.ui=ui;applySettings(s);}persist();$('saving-target').value=savingTarget;curCat='Eat';incomeCat='Salary';renderAllCatPills();alert('All data cleared.');
}
function renderAccount(){const el=$('acct-id');if(el)el.textContent=cloudUser?cloudUser.userId:'–';}
function copyUserId(){if(cloudUser)copyText(cloudUser.userId,'User ID copied: '+cloudUser.userId);}

/* ── LOGIN / ACCOUNT ── */
let FA=null,registering=false,pendingUser=null,pendingNewId='';
function showErr(msg){const el=$('auth-err');el.textContent=msg;el.style.display='block';}
function clearErr(){const el=$('auth-err');if(el){el.style.display='none';el.textContent='';}}
function setBusy(id,b){const el=$(id);if(el)el.disabled=b;}
function authTab(t){
  $('atab-login').classList.toggle('on',t==='login');$('atab-register').classList.toggle('on',t==='register');
  $('auth-login').style.display=t==='login'?'block':'none';$('auth-register').style.display=t==='register'?'block':'none';clearErr();
}
function showAuthScreen(){
  $('app-shell').style.display='none';$('auth-screen').style.display='flex';
  hide('auth-newid');hide('auth-loaderr');if(FA&&FA.configured)show('auth-main');
}
async function doLogin(){
  clearErr();const id=$('li-id').value,pin=$('li-pin').value;
  if(!FA.parseId(id)){showErr('Enter your User ID, for example FA-7K3Q-9XM2.');return;}
  if(!/^\d{6}$/.test(pin)){showErr('PIN must be exactly 6 digits.');return;}
  setBusy('li-btn',true);
  try{await FA.login(id,pin,$('li-remember').checked);$('li-pin').value='';}
  catch(e){showErr(FA.friendlyError(e));}
  finally{setBusy('li-btn',false);}
}
async function doRegister(){
  clearErr();const pin=$('rg-pin').value,pin2=$('rg-pin2').value;
  if(!/^\d{6}$/.test(pin)){showErr('PIN must be exactly 6 digits.');return;}
  if(pin!==pin2){showErr('The two PINs do not match.');return;}
  if(/^(\d)\1{5}$/.test(pin)||['123456','234567','345678','456789','654321','987654','012345'].includes(pin)){showErr('That PIN is too easy to guess. Pick a less obvious one.');return;}
  setBusy('rg-btn',true);registering=true;pendingUser=null;
  try{
    pendingNewId=await FA.register(pin,$('rg-remember').checked);
    $('rg-pin').value='';$('rg-pin2').value='';
    hide('auth-main');$('newid-val').textContent=pendingNewId;$('newid-ok').checked=false;$('newid-go').disabled=true;show('auth-newid');
  }catch(e){registering=false;showErr(FA.friendlyError(e));}
  finally{setBusy('rg-btn',false);}
}
function copyNewId(){copyText(pendingNewId,'User ID copied: '+pendingNewId);}
function continueAfterRegister(){
  registering=false;hide('auth-newid');
  const u=pendingUser||(FA.currentUser&&FA.currentUser());
  if(u)enterApp(u);else showAuthScreen();
}
async function doLogout(){
  flushNow();
  if(inflight>0&&!confirm('Some changes are still saving. Log out anyway?'))return;
  try{await FA.logout();}catch(e){alert('Could not log out: '+e.message);}
}
function resetState(){
  endTour(false,false);closeModal();catFilter=null;
  clearTimeout(saveTimer);clearTimeout(retryTimer);timerPending=false;inflight=0;saveFailed=false;
  cloudUser=null;entries=[];lastSaved={months:{},settings:null};applySettings(sanitizeSettings(null));
  savedPlans=[];lastPlan=null;pendWdr=null;summaryMode='month';summaryMonth=null;homeScope='month';CH={home:freshCH(),sum:freshCH()};curType='expense';curCat='Eat';
  ['restore-ta','backup-ta','amount','desc','saving-note','loan-total','plan-item','plan-price','plan-monthly','plan-saved','daily-date-picker'].forEach(id=>{const el=$(id);if(el)el.value='';});
  const rv=$('report-view');if(rv)rv.innerHTML='';
  const ba=$('backup-ta');if(ba)ba.style.display='none';
}
function onAuthChanged(u){
  hide('auth-loading');
  if(!u){resetState();showAuthScreen();return;}
  if(registering){pendingUser=u;return;}   // wait until the new User ID has been shown
  enterApp(u);
}
async function enterApp(u){
  cloudUser=u;hide('auth-main');hide('auth-newid');hide('auth-loaderr');show('auth-loading');$('auth-screen').style.display='flex';
  let data;
  try{data=await FA.loadAll();}
  catch(err){console.error(err);hide('auth-loading');show('auth-loaderr');return;}   // never open the app on a failed load (would risk overwriting saved data)
  entries=[];lastSaved={months:{},settings:null};
  for(const k of Object.keys(data.months).sort()){
    try{const arr=JSON.parse(data.months[k]);if(Array.isArray(arr))for(const x of arr){const s=sanitizeEntry(x);if(s)entries.push(s);}}catch(e){console.warn('Skipping unreadable month',k);}
  }
  let sObj=null;try{sObj=data.settings?JSON.parse(data.settings):null;}catch(e){}
  applySettings(sanitizeSettings(sObj));
  const g=groupByMonth(entries);for(const k of Object.keys(g))lastSaved.months[k]=JSON.stringify(g[k]);
  lastSaved.settings=settingsJson();
  hide('auth-loading');$('auth-screen').style.display='none';$('app-shell').style.display='block';
  $('user-id-label').textContent='ID: '+u.userId;
  $('saving-target').value=savingTarget;$('edate').value=todayStr();
  curCat='Eat';incomeCat='Salary';summaryMonth=curYM();homeScope='month';CH={home:freshCH(),sum:freshCH()};renderAllCatPills();renderGuide();setType('expense');nav('home');updateSessBar();setSync();
  if(ui.tutorialEnabled&&!ui.tutorialDone)setTimeout(()=>{if(cloudUser&&!tour.on)startTour();},500);
}
function retryLoad(){if(cloudUser){hide('auth-loaderr');enterApp(cloudUser);}}
function initCloud(){
  FA=window.FA_CLOUD;
  hide('auth-loading');
  if(!FA.configured){show('auth-setup');return;}
  show('auth-loading');
  FA.onAuth(onAuthChanged);
}
window.__faCloudFailed=function(){hide('auth-loading');show('auth-loadfail');};
if(window.FA_CLOUD)initCloud();else window.addEventListener('fa-cloud-ready',initCloud,{once:true});
setTimeout(()=>{if(!window.FA_CLOUD){hide('auth-loading');show('auth-loadfail');}},12000);
