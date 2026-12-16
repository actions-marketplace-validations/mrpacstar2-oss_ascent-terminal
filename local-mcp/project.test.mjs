import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {analyseProject,prepareProjectDraft} from './project.mjs'
const read=name=>JSON.parse(readFileSync(new URL('../examples/project/'+name+'.json',import.meta.url)))
function item(key){
 return {path:key+'.json',before:read('before/'+key),after:read('after/'+key),calls:read('calls/'+key)}
}
const run=(...files)=>analyseProject({files})
const demo=()=>run(...['catalogue','delivery','bookings','queue','prices'].map(item))
const pub=()=>read('public')

test('combines all five formats, preserving the highest priority and both untested boundaries',()=>{
 const {report:r,examples}=demo()
 assert.deepEqual(r.summary,{files:5,addedFiles:0,removedFiles:0,compared:5,added:0,removed:0,passing:4,regressions:1,uncovered:2,covered:1,review:0,candidates:2})
 assert.equal(r.status,'block')
 assert.equal(r.files[0].path,'bookings.json')
 assert.equal(examples.length,2)
 assert.ok(!JSON.stringify(r).includes('A42'))
 assert.ok(!JSON.stringify(r).includes('arguments'))
 assert.equal(r.executed||r.billable,false)
})
test('replaying the repaired contract leaves separate coverage gaps intact',()=>{
 const b=item('bookings')
 b.after=b.before
 const {report:r}=run(item('catalogue'),b)
 assert.equal(r.status,'risk')
 assert.equal(r.summary.passing,2)
 assert.equal(r.summary.uncovered,1)
 assert.equal(run(b).report.status,'clear')
})
test('changing a relative path is a removal plus an addition, never an implicit rename',()=>{
 const {before,after}=item('prices')
 const {report:r}=run({path:'v1/x.json',before},{path:'v2/x.json',after})
 assert.equal(r.status,'block')
 assert.equal(r.summary.addedFiles,1)
 assert.equal(r.summary.removedFiles,1)
 assert.equal(r.summary.compared,0)
 assert.equal(r.summary.candidates,0)
 assert.equal(run({path:'v2/x.json',after}).report.status,'clear')
})
test('review and removed files never mask a known failure in another file',()=>{
 const x=item('catalogue')
 x.calls[0].arguments.limit=500
 assert.equal(run(x).report.status,'review')
 const r=run(item('bookings'),x,{path:'z.json',before:x.before}).report
 assert.equal(r.status,'block')
 assert.equal(r.summary.regressions,1)
 assert.equal(r.summary.review,1)
 assert.equal(r.summary.removedFiles,1)
 assert.equal(r.opportunities.length,0)
})
test('rejects ambiguous file identities, missing snapshots and malformed calls',()=>{
 const f=item('prices')
 for(const path of ['x/../d.json','/absolute.json','m.json\n','a\\b.json','nul.json','z./a.json','z.JSON','x/'.repeat(8)+'z.json','a'.repeat(190)+'.json'])assert.throws(()=>run({...f,path}))
 assert.throws(()=>run(f,{...f,path:'Prices.json'}))
 assert.throws(()=>run({path:'a.json'}))
 assert.throws(()=>run({...f,before:null}))
 assert.throws(()=>run({...f,calls:[{id:'no',name:'missing'}]}))
 assert.throws(()=>run({...f,calls:[...f.calls,...f.calls]}))
 assert.throws(()=>analyseProject({files:[f],execute:true}))
 assert.throws(()=>run())
})
test('25 snapshots are supported, larger projects require an explicit split',()=>{
 const group=Array.from({length:25},(_,i)=>({...item('prices'),path:'team/'+i+'.json'}))
 assert.equal(run(...group).report.summary.files,25)
 assert.throws(()=>run(...group,item('catalogue')))
})
test('two public operations form one deterministic capped draft with no project metadata',async()=>{
 const result=demo(),allow=pub()
 const {draft:d,status}=await prepareProjectDraft(result,allow)
 assert.equal(status,'ready')
 assert.deepEqual([d.approved,d.executed,d.billable],[false,false,false])
 assert.equal(d.proposed_arguments.input.changes.length,2)
 assert.deepEqual(d.proposed_arguments.callOptions,{maxTotalChargeUsd:0.49})
 assert.doesNotMatch(JSON.stringify(d),/catalogue\.json|delivery\.json|find_booking|A42|"demo"|"calls"/)
 allow.selections.reverse()
 const again=await prepareProjectDraft(result,allow,d)
 assert.deepEqual(again,{draft:null,status:'reuse_existing'})
 allow.selections.pop()
 assert.equal((await prepareProjectDraft(result,allow,d)).draft.proposed_arguments.input.changes.length,1)
 d.proposed_arguments.input.changes.pop()
 await assert.rejects(prepareProjectDraft(result,allow,d))
})
test('selecting a file is not permission to share all its operations',async()=>{
 const result=demo(),permit=pub()
 for(const a of [null,{}, {...permit,publicSchemas:false},{...permit,execute:true},{...permit,selections:[]},
  {...permit,selections:[{name:'find_booking',path:'bookings.json'}]},
  {...permit,selections:[{name:'quote_delivery',path:'catalogue.json'}]},
  {...permit,selections:Array(11).fill(permit.selections[0])}]){
   await assert.rejects(prepareProjectDraft(result,a))
 }
})
test('selections must distinguish files even when aliases collide',async()=>{
 const f=item('catalogue')
 const a=run(f,{...f,path:'other.json'})
 const first=pub().selections[0]
 const second={...first,path:'other.json'}
 await assert.rejects(prepareProjectDraft(a,{publicSchemas:true,selections:[first,second]}))
 assert.equal((await prepareProjectDraft(a,{publicSchemas:true,selections:[second]})).status,'ready')
})
