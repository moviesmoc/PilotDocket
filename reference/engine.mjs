// PS12 rules for one simulated round. Trusted callers supply the actor from a session in production.
// The local walkthrough supplies named personas. No live authority, payment or registration checks.
import {readFileSync} from 'node:fs'
const read=name=>readFileSync(new URL('./data/'+name,import.meta.url),'utf8')
export const sample = JSON.parse(read('challenge.json'))
export const roster = [
  ['S1','LoopRoute',18,2,true,true,'routing gps dispatch', [90,80,70]],
  ['S2','WardPath',72,5,true,true,'routing gps', [80,75,90]],
  ['S3','CivicLoop',55,2,true,true,'routing dispatch', [78,72,80]],
  ['S4','CleanArc',95,4,true,true,'gps dispatch', [78,80,85]],
  ['S5','StreetLeaf',12,1,true,true,'dispatch', [75,75,69]],
  ['S6','RouteWorks',22,3,true,true,'routing gps', [77,70,82]],
  ['S7','UrbanTrace',83,6,true,false,'routing gps dispatch', [86,85,85]],
  ['S8','WardFleet',66,4,false,true,'routing gps dispatch', [82,84,85]]
].map(([id,name,lakh,years,verified,ready,tags,marks])=>({id,name,lakh,years,verified,ready,tags:tags.split(' '),marks}))
const requireThat=(ok,msg)=>{ if(!ok) throw new Error(msg) }
function number(n,max){return Number.isSafeInteger(n)&&n>=0&&n<=max}
export function validateDraft(x){
  requireThat(x && typeof x==='object','Expected a challenge object')
  for(const k of ['title','outcome'])requireThat(typeof x[k]==='string'&&x[k].trim()&&x[k].length<=250,'Invalid '+k)
  requireThat(Array.isArray(x.tags)&&x.tags.length>=1&&x.tags.length<=8&&x.tags.every(t=>typeof t==='string'&&/^[a-z0-9-]{1,25}$/.test(t)),'Use 1 to 8 lowercase tags')
  requireThat(number(x.target,100)&&x.target>0,'Target must be 1 to 100')
  requireThat(number(x.budgetINR,1e9)&&x.budgetINR>0,'Check pilot budget')
  requireThat(number(x.minTurnoverLakh,100000)&&number(x.minYears,100),'Invalid discretionary thresholds')
  requireThat(typeof x.closeAt==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(Z|[+-]\d\d:\d\d)$/.test(x.closeAt)&&Number.isFinite(Date.parse(x.closeAt)),'Supply a closing time with a timezone')
  return {title:x.title.trim(),outcome:x.outcome.trim(),tags:[...new Set(x.tags)],target:x.target,budgetINR:x.budgetINR,minTurnoverLakh:x.minTurnoverLakh,minYears:x.minYears,closeAt:x.closeAt}
}
export function eligibility(s,d){
  const reasons=[]
  if(!s.verified)reasons.push('verification')
  if(!s.ready)reasons.push('field readiness')
  if(s.lakh<d.minTurnoverLakh)reasons.push('turnover')
  if(s.years<d.minYears)reasons.push('experience')
  return reasons
}
export function impact(d,rows=roster){
  const ids=over=>rows.filter(s=>!eligibility(s,{...d,...over}).length).map(s=>s.id)
  const current=ids({})
  const extras=over=>ids(over).filter(id=>!current.includes(id))
  return {current,withoutTurnover:extras({minTurnoverLakh:0}),withoutYears:extras({minYears:0}),withoutBoth:extras({minYears:0,minTurnoverLakh:0})}
}
export function discover(query,rows=roster){
  const tags=[...new Set(query.toLowerCase().split(/[^a-z0-9-]+/).filter(Boolean))]
  return rows.map(s=>{
    const hits=tags.filter(t=>s.tags.includes(t))
    return {...s,hits,match:tags.length?Math.round(100*hits.length/tags.length):0}
  }).filter(s=>!tags.length||s.hits.length).sort((a,b)=>b.match-a.match||a.id.localeCompare(b.id))
}
export function score(marks){
  requireThat(Array.isArray(marks)&&marks.length===3&&marks.every(n=>number(n,100)),'Expected three marks from 0 to 100')
  const [quality,rollout,costValue]=marks
  return (quality*50+rollout*30+costValue*20)/100
}
// The trial uses a single column of IDs. The department controls both reference files.
function lines(csv,head){
  const a=csv.trim().split(/\r?\n/).map(x=>x.trim())
  requireThat(a.shift()===head&&a.length&&a.length<=2000,'Expected '+head+' header and 1 to 2000 rows')
  return a
}
const validID=id=>/^P\d{3}$/.test(id)
export function reference(plan,log){
  function build(raw,heading){
    const m=new Map()
    for(const line of lines(raw,heading)){
      const a=line.split(',')
      requireThat(a.length===2&&validID(a[0])&&!m.has(a[0])&&Number.isFinite(Date.parse(a[1])),'Invalid or repeated reference row')
      m.set(a[0],Date.parse(a[1]))
    }
    return m
  }
  const due=build(plan,'pickup_id,due_at'), actual=build(log,'pickup_id,completed_at')
  requireThat(due.size>0&&[...actual.keys()].every(id=>due.has(id)),'Log ID outside schedule')
  return {due,actual}
}
export const city=reference(read('schedule.csv'),read('municipal.csv'))
export function verify(csv,target,refs=city){
  requireThat(number(target,100)&&target>0,'Invalid threshold')
  const ids=lines(csv,'pickup_id'), seen=new Set(), matched=[], flags=[]
  ids.forEach((id,i)=>{
    requireThat(validID(id),'Malformed pickup ID on row '+(i+2))
    const reason=seen.has(id)?'repeat':!refs.due.has(id)?'unknown':!refs.actual.has(id)?'missing log':refs.actual.get(id)>refs.due.get(id)?'late':null
    seen.add(id)
    if(reason)flags.push({line:i+2,id,reason})
    else matched.push(id)
  })
  const total=refs.due.size
  return {rows:ids.length,matched,flags,total,required:Math.ceil(total*target/100),pass:matched.length*100>=target*total}
}
// No double counting concurrent blocks. Ranges are half-open pilot-day intervals.
export function blockedDays(blocks){
  const days=new Set()
  for(const [start,end] of blocks){
    requireThat(number(start,30)&&number(end,30)&&start<end,'Invalid interval')
    for(let d=start;d<end;d++)days.add(d)
  }
  return days.size
}
// Compare accepted IDs, even when the count stays the same.
export function changes(previous, current){
  const before=new Set(previous.matched), after=new Set(current.matched)
  return {added:[...after].filter(id=>!before.has(id)),removed:[...before].filter(id=>!after.has(id))}
}
export function createRound(){
  return {draft:validateDraft(sample),terms:null,saved:[],invited:[],bids:[],stage:'draft',winner:null,
    versions:[],signed:null,clearances:2,document:true,queue:[],events:[]}
}
function find(id){const row=roster.find(s=>s.id===id);requireThat(row,'Unknown profile');return row}
export function review(r){
  const v=r.versions.at(-1)
  const signed=!!v&&v.report.pass&&v.number===r.signed
  const outstanding=[]
  if(!v)outstanding.push('Startup uploads the first claim')
  else if(!v.report.pass)outstanding.push('Startup corrects the claim or requests review')
  else if(!signed)outstanding.push('Independent reviewer checks the current evidence')
  if(v?.report.flags.some(f=>f.reason==='missing log'))outstanding.push('Municipal custodian checks missing completion logs')
  if(!r.document)outstanding.push('Startup supplies the milestone certificate')
  if(r.clearances<5)outstanding.push('Department obtains '+(5-r.clearances)+' ward clearances')
  return {performance:!v?'Awaiting evidence':!v.report.pass?'Below target':!signed?'Awaiting sign-off':'Signed',
    payment:!signed?'Awaiting verified result':!r.document?'Certificate due':'Queued for review',
    expansion:!signed?'Pilot pending':r.clearances<5?'Waiting for clearances':'Ready for review',outstanding}
}
// Pure update. Keep the old round for comparisons. The caller commits only on success.
export function step(prev,actor,action,p={},now=new Date().toISOString()){
  const r=structuredClone(prev)
  const is=(...allowed)=>requireThat(allowed.includes(actor),'Wrong role')
  const stage=(...allowed)=>requireThat(allowed.includes(r.stage),'Wrong stage')
  const open=()=>requireThat(Date.parse(now)<Date.parse(r.terms.closeAt),'Submission deadline reached')
  let note=''
  switch(action){
    case 'edit':
      is('officer');stage('draft');r.draft=validateDraft(p);note='Reviewed draft';break
    case 'reach':
      is('officer');stage('draft','open');find(p.id)
      if(r.stage==='open')open()
      const list=r.stage==='draft'?r.saved:r.invited
      requireThat(!list.includes(p.id),'Already recorded')
      list.push(p.id);note=(r.stage==='draft'?'Saved ':'Invitation simulated for ')+p.id;break
    case 'publish':
      is('officer');stage('draft');r.terms=validateDraft(r.draft);open()
      r.invited=r.saved.slice();r.stage='open';note='Round VAD-01 published. Invitations '+(r.invited.join(', ')||'none');break
    case 'apply': {
      stage('open');open();const s=find(actor)
      requireThat(!r.bids.some(b=>b.id===actor),'One application per startup')
      const reasons=eligibility(s,r.terms)
      requireThat(!reasons.length,'Blocked by '+reasons.join(', '))
      const alias='Bid '+String.fromCharCode(65+r.bids.length)
      r.bids.push({id:actor,alias,route:r.invited.includes(actor)?'invited':'open'})
      note=alias+' received';break
    }
    case 'close':
      is('officer');stage('open')
      requireThat(Date.parse(now)>=Date.parse(r.terms.closeAt),'Bidding still open')
      requireThat(r.bids.length>=2,'Demo needs two eligible bids')
      r.stage='closed';note='Submission window closed';break
    case 'evaluate':
      is('expert');stage('closed')
      if(p.scores!==undefined)requireThat(Array.isArray(p.scores)&&p.scores.length===r.bids.length,'Score each bid')
      r.bids=r.bids.map((b,i)=>{
        const marks=p.scores===undefined?find(b.id).marks:p.scores[i]
        return {...b,score:score(marks),marks:[...marks]}
      })
      r.stage='scored';note='Expert marks recorded in simulation';break
    case 'select': {
      is('officer');stage('scored')
      const b=r.bids.find(b=>b.alias===p.alias)
      requireThat(b&&typeof p.reason==='string'&&p.reason.trim().length>=5&&p.reason.length<=240,'Select a bid and record a reason')
      r.winner=b.id;r.stage='trial';note=b.alias+' / '+p.reason.trim();break
    }
    case 'claim': {
      stage('trial');is(r.winner)
      const report=verify(p.csv,r.terms.target)
      const number=r.versions.length+1
      const diff=number>1?changes(r.versions.at(-1).report,report):null
      r.versions.push({number,report,diff,raw:p.csv,actor,now})
      note='v'+number+' / '+report.matched.length+' of '+report.total+' matched';break
    }
    case 'sign':
      is('validator');stage('trial')
      requireThat(r.versions.at(-1)?.report.pass,'Target unmet')
      requireThat(p.version===r.versions.length,'Stale evidence version')
      r.signed=p.version;r.stage='signed';note='Independent sign-off for v'+p.version;break
    case 'document':
      is('officer');stage('trial','signed')
      requireThat(!r.queue.length&&typeof p.present==='boolean','Document check locked or invalid')
      r.document=p.present;note='Certificate '+(p.present?'on file':'missing');break
    case 'wards':
      is('officer');stage('trial','signed');requireThat(number(p.count,5),'Invalid ward count')
      r.clearances=p.count;note=p.count+' of 5 clearances';break
    default: throw new Error('Unknown action')
  }
  if(r.signed&&r.document&&!r.queue.length)r.queue.push({id:'VAD-01/M1',version:r.signed,amount:r.terms.budgetINR})
  r.events.push({index:r.events.length+1,now,actor,action,note})
  return r
}
export function receipt(r){
  return {label:'SIMULATION / VAD-01',terms:r.terms,bids:r.bids,selected:r.winner,versions:r.versions.map(({raw,...v})=>v),
    signed:r.signed,clearances:r.clearances,certificate:r.document,paymentReview:r.queue,status:review(r),events:r.events}
}
