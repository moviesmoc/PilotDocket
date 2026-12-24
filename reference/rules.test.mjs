import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createRound,step,discover,impact,sample,score,verify,review,blockedDays,receipt,validateDraft} from './engine.mjs'
const file=f=>readFileSync(new URL('./data/'+f,import.meta.url),'utf8')
const csv=n=>file('claim-'+n+'.csv')
const early='2027-01-10T10:00:00Z',late='2027-01-15T10:00:00Z'
const officer=(r,a,p)=>step(r,'officer',a,p,early)
const publish=r=>officer(r,'publish')
const apply=(r,id)=>step(r,id,'apply',{},early)
function scored(searchFirst){
  let r=createRound()
  const invite=r=>officer(r,'reach',{id:'S2'})
  r=searchFirst?publish(invite(r)):invite(publish(r))
  r=apply(apply(r,'S1'),'S2')
  r=step(r,'officer','close',{},late)
  return step(r,'expert','evaluate')
}
const trial=()=>step(scored(true),'officer','select',{alias:'Bid A',reason:'Higher technical score'})
const claim=(r,n)=>step(r,'S1','claim',{csv:csv(n)})
const sign=(r,version)=>step(r,'validator','sign',{version})
test('search before and after publication gives the same bids and scores',()=>{
 const a=scored(true),b=scored(false)
 assert.deepEqual(a.bids,b.bids)
 assert.deepEqual(a.bids.map(x=>[x.route,x.score]),[['open',83],['invited',80.5]])
})
test('draft saves are silent until publication',()=>{
 const r=officer(createRound(),'reach',{id:'S1'})
 assert.equal(r.invited.length,0)
 assert.deepEqual(publish(r).invited,['S1'])
 assert.throws(()=>officer(publish(r),'reach',{id:'S1'}))
})
test('search counts each tag once and supports an empty result',()=>{
 assert.equal(discover('routing gps routing dispatch').find(x=>x.id==='S2').match,67)
 assert.equal(discover('dairy').length,0)
})
test('turnover and experience interactions count without double counting',()=>{
 const i=impact({...sample,minTurnoverLakh:50,minYears:3})
 assert.deepEqual(i.current,['S2','S4'])
 assert.deepEqual(i.withoutTurnover,['S6'])
 assert.deepEqual(i.withoutYears,['S3'])
 assert.deepEqual(i.withoutBoth,['S1','S3','S5','S6'])
})
test('invalid terms and marks rejected',()=>{
 for(const t of [0,101,85.3])assert.throws(()=>validateDraft({...sample,target:t}))
 assert.throws(()=>score([85,101,55]))
})
test('cannot alter a published target, apply twice or pass an unmet requirement',()=>{
 const r=publish(createRound())
 assert.throws(()=>officer(r,'edit',{...sample,target:88}))
 assert.throws(()=>apply(apply(r,'S2'),'S2'))
 assert.throws(()=>apply(officer(r,'reach',{id:'S7'}),'S7'),/field readiness/)
})
test('common close is exclusive and an officer cannot close early',()=>{
 const r=publish(createRound())
 assert.throws(()=>step(r,'S1','apply',{},r.terms.closeAt))
 assert.throws(()=>step(r,'officer','close',{},early))
})
test('role separation and reason required',()=>{
 assert.throws(()=>step(scored(true),'expert','select',{alias:'Bid A',reason:'My choice'}))
 assert.throws(()=>step(scored(true),'officer','select',{alias:'Bid A',reason:''}))
 assert.throws(()=>step(trial(),'S2','claim',{csv:csv(90)}))
 assert.throws(()=>step(claim(trial(),90),'S1','sign',{version:1}))
})
for (const n of [88,89,90])test('threshold at '+n,()=>{
 const a=verify(csv(n),90)
 assert.equal(a.rows,n+6);assert.equal(a.flags.length,6)
 assert.equal(a.matched.length,n);assert.equal(a.total,100);assert.equal(a.pass,n>=90)
})
test('late, unknown, repeated and missing rows carry reasons',()=>{
 assert.deepEqual(verify(file('exceptions.csv'),90).flags.map(f=>f.reason),['repeat','late','missing log','unknown'])
 assert.throws(()=>verify('pickup_id\nP1111',90))
})
test('immutable history, failed and stale claims cannot be signed',()=>{
 const a=claim(trial(),88),b=claim(a,90)
 assert.equal(a.versions.length,1);assert.equal(b.versions.length,2)
 assert.throws(()=>sign(a,1));assert.throws(()=>sign(b,1))
 assert.equal(b.versions[0].raw,csv(88))
})
test('successful milestone with three blocked wards creates only one review',()=>{
 const a=sign(claim(trial(),90),1)
 assert.equal(review(a).payment,'Queued for review')
 assert.equal(review(a).expansion,'Waiting for clearances')
 assert.throws(()=>sign(a,1))
 const b=officer(a,'wards',{count:5})
 assert.equal(review(b).expansion,'Ready for review');assert.equal(b.queue.length,1)
 assert.equal(receipt(b).versions[0].raw,undefined)
})
test('paperwork changes the payment review independently',()=>{
 const a=sign(claim(officer(trial(),'document',{present:false}),90),1)
 assert.equal(a.queue.length,0);assert.equal(review(a).outstanding.length,2)
 const b=officer(a,'document',{present:true});assert.equal(b.queue.length,1)
})
test('overlapping delays count once',()=>{
 assert.equal(blockedDays([[0,8],[5,12]]),12)
 assert.throws(()=>blockedDays([[13,5]]))
})
test('expert may change marks but incomplete or invalid marks cannot be scored',()=>{
 let r=apply(apply(publish(createRound()),'S1'),'S2')
 r=step(r,'officer','close',{},late)
 const evaluate=scores=>step(r,'expert','evaluate',{scores},late)
 assert.throws(()=>evaluate([[50,50,50]]))
 assert.throws(()=>evaluate([[50,50,50],[101,50,50]]))
 const custom=evaluate([[50,50,55],[40,40,40]])
 assert.deepEqual(custom.bids.map(b=>b.score),[51,40])
})
test('report names new and removed matches even when totals are equal',()=>{
 const r=step(claim(trial(),88),'S1','claim',{csv:csv(88).replace('P088','P089')})
 assert.deepEqual(receipt(r).versions[1].diff,{added:['P089'],removed:['P088']})
})
test('missing municipal records generate a task for the custodian',()=>{
 const r=step(trial(),'S1','claim',{csv:file('exceptions.csv')})
 assert.ok(review(r).outstanding.some(x=>x.includes('custodian')))
})
