import {test} from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {existsSync,mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {analyseImpact,approvedBatch} from './impact.mjs'
import {replaySavedCalls} from './replay-calls.mjs'

const cli=fileURLToPath(new URL('../impact.mjs',import.meta.url))
const read=file=>JSON.parse(readFileSync(file,'utf8'))
const fixture=name=>read(new URL('../examples/impact/'+name+'.json',import.meta.url))
const examples=fixture('scenarios')
const tool=(name,rule,field='quantity')=>({name,inputSchema:{type:'object',
  properties:{[field]:rule},required:[field],additionalProperties:false}})
const doc=(...tools)=>({tools})
const range=(maximum,name='order')=>tool(name,{type:'integer',minimum:1,maximum})
const call=(value,id='sample')=>({name:'order',id,arguments:{quantity:value}})
const change={before:doc(range(10)),after:doc(range(5))}

function checkProof({before,after,call,control,issues}){
  const replay=replaySavedCalls({before,after,calls:[call]})
  assert.equal(replay.status,'block')
  assert.equal(replay.results[0].before.status,'valid')
  assert.equal(replay.results[0].after.status,'invalid')
  assert.ok(issues.length)
  assert.deepEqual(replay.results[0].after.issues,issues)
  assert.equal(replaySavedCalls({before:after,after,calls:[control]}).status,'pass')
  assert.equal(control.name,call.name)
  assert.equal(before.tools.length,1)
  assert.equal(after.tools.length,1)
}

test('the sample collection covers all five formats and all four outcomes',()=>{
  assert.equal(examples.length,19)
  assert.equal(new Set(examples.map(e=>e.label)).size,19)
  const reports=examples.map(e=>analyseImpact(e).report)
  assert.deepEqual([...new Set(reports.flatMap(r=>Object.values(r.source)))].sort(),
    ['anthropic','gemini','mcp','openai','openapi'])
  assert.deepEqual(['clear','block','review','risk'].map(s=>reports.filter(r=>r.status===s).length),[4,3,2,10])
})

for(const example of examples)test('sample — '+example.label,()=>{
  const original=structuredClone(example)
  const result=analyseImpact(example)
  assert.deepEqual(example,original)
  assert.deepEqual(analyseImpact(example),result)
  const {report,example:proof,candidates}=result
  assert.equal(report.format,'ascent-impact/1')
  assert.equal(report.status,example.expected)
  assert.equal(report.executed,false)
  assert.equal(report.billable,false)
  const s=report.summary
  assert.equal(s.review,report.review.length)
  assert.equal(s.covered,report.issues.filter(i=>i.covered).length)
  assert.equal(s.uncovered,report.issues.filter(i=>!i.covered).length)
  assert.equal(s.regressions,Number(example.expected==='block'))
  assert.equal(s.covered,s.regressions)
  if(example.expected!=='review')assert.equal(s.passing+s.regressions,example.calls.length)
  if(example.expected==='risk'){
    assert.ok(s.uncovered>0)
    assert.equal(candidates.length,1)
    checkProof(proof)
    assert.ok(report.issues.some(i=>i.tool===proof.call.name&&!i.covered))
  }else{
    assert.equal(proof,null)
    assert.deepEqual(candidates,[])
  }
})

test('a passing saved call never proves a tightening safe, and a rejected one closes that gap',()=>{
  const a=analyseImpact({...change,calls:[call(5)]})
  assert.equal(a.report.status,'risk')
  assert.equal(a.report.summary.passing,1)
  assert.equal(a.report.summary.uncovered,1)
  checkProof(a.example)
  const b=analyseImpact({...change,calls:[call(5),a.example.call]})
  assert.equal(b.report.status,'block')
  assert.equal(b.report.summary.covered,1)
  assert.equal(b.report.summary.uncovered,0)
  assert.equal(b.report.summary.passing,1)
  assert.equal(b.report.summary.regressions,1)
  assert.equal(b.example,null)
  assert.throws(()=>approvedBatch(b,['order']))
})

test('Unicode length in coverage agrees with replay on both sides of the boundary',()=>{
  const str=maxLength=>doc(tool('order',{type:'string',maxLength}))
  const pair={before:str(2),after:str(1)}
  const a=analyseImpact({...pair,calls:[call('🍵')]})
  assert.equal(a.report.summary.passing,1)
  assert.equal(a.report.summary.covered,0)
  assert.equal(a.report.summary.uncovered,1)
  checkProof(a.example)
  const b=analyseImpact({...pair,calls:[call('🍵a')]})
  assert.equal(b.report.summary.regressions,1)
  assert.equal(b.report.summary.covered,1)
})

test('equivalent or wider domains produce no false boundary, draft or example',()=>{
  for(const [a,b] of [
    [{type:'integer',minimum:1,maximum:2},{type:'integer',enum:[1,2]}],
    [{type:'integer',enum:[2,1]},{type:'number',maximum:2}],
    [{type:'number',minimum:0,maximum:0},{type:'integer'}],
    [{type:'string',enum:['A','BB']},{type:'string',maxLength:2}],
    [{type:'boolean'},{type:'boolean',enum:[true,false]}],
    [{type:'string',maxLength:0},{type:'string'}],
  ]){
    const x=analyseImpact({before:doc(tool('order',a)),after:doc(tool('order',b))})
    assert.equal(x.report.status,'clear')
    assert.deepEqual(x.report.issues,[])
    assert.equal(x.example,null)
    assert.throws(()=>approvedBatch(x,['order']))
  }
})

test('synthetic witnesses catch interior values, empty strings and extreme bounds',()=>{
  for(const [a,b] of [
    [{type:'integer',minimum:0,maximum:2},{type:'integer',enum:[0,2]}],
    [{type:'number',minimum:0,maximum:1},{type:'number',enum:[0,1]}],
    [{type:'string',maxLength:0},{type:'string',minLength:1}],
    [{type:'string',minLength:128},{type:'string',maxLength:128}],
    [{type:'integer'},{type:'integer',maximum:1000000}],
    [{type:'boolean'},{type:'boolean',enum:[false]}],
  ]){
    const x=analyseImpact({before:doc(tool('order',a)),after:doc(tool('order',b))})
    assert.equal(x.report.status,'risk')
    checkProof(x.example)
  }
})

test('the number of failing calls differs from the number of rules each covers',()=>{
  const pair=examples.find(e=>e.label==='Two rules change at once')
  const calls=[{name:'find_trains',id:'first',arguments:{count:99}}]
  const result=analyseImpact({...pair,calls})
  assert.equal(result.report.summary.regressions,1)
  assert.equal(result.report.summary.covered,2)
  assert.equal(result.example,null)
  assert.equal(result.candidates.length,0)
})

test('an invalid baseline is for review and must not hide a separate confirmed failure',()=>{
  const stale=call(11,'stale')
  const a=analyseImpact({...change,calls:[stale]})
  assert.equal(a.report.status,'review')
  assert.equal(a.report.review[0].reason,'invalid_baseline')
  assert.equal(a.example,null)
  const b=analyseImpact({...change,calls:[stale,call(8)]})
  assert.equal(b.report.status,'block')
  assert.equal(b.report.summary.regressions,1)
  assert.ok(b.report.summary.review)
  assert.throws(()=>approvedBatch(b,['order']))
})

test('changed route or unsupported proposal is unresolved, never a confirmed removal',()=>{
  const before=fixture('before'),after=fixture('after')
  after.paths['/new-items']=after.paths['/items']
  delete after.paths['/items']
  const moved=analyseImpact({before,after})
  assert.equal(moved.report.review[0].reason,'operation_identity_changed')
  const nested=analyseImpact({...change,after:doc(tool('order',{type:'array',items:{type:'integer'}}))})
  for(const x of [moved,nested]){
    assert.equal(x.report.status,'review')
    assert.deepEqual(x.report.removed,[])
    assert.equal(x.report.summary.compared,0)
    assert.equal(x.example,null)
    assert.equal(x.candidates.length,0)
  }
})

test('removal blocks and unresolved calls prevent a draft even with other valid candidates',()=>{
  const removed=analyseImpact({...change,before:doc(range(10),range(10,'cancel')),after:doc(range(5),range(5,'quote'))})
  assert.equal(removed.report.status,'block')
  assert.deepEqual(removed.report.removed,['cancel'])
  assert.deepEqual(removed.report.added,['quote'])
  const unmatched=analyseImpact({...change,calls:[{...call(1),name:'missing'}]})
  assert.equal(unmatched.report.status,'review')
  assert.equal(unmatched.report.review[0].reason,'unmatched_call')
  for(const x of [removed,unmatched]){
    assert.equal(x.candidates.length,1)
    assert.throws(()=>approvedBatch(x,['order']))
  }
})

test('invalid documents, partial pages, duplicate IDs and resource limits fail closed',()=>{
  const c=call(1)
  for(const before of [null,{}, {...change.before,nextCursor:'more'}, {...change.before,messages:[]},
    {...change.before,_meta:'x'.repeat(2097152)}, {...change.before,_meta:Array(42).fill(0).reduce(v=>[v],0)}])
    assert.throws(()=>analyseImpact({...change,before}))
  for(const calls of [null,{},[c,c],[{}],[call(NaN)],[call('x'.repeat(131072))],
    Array.from({length:51},(_,i)=>call(1,'id'+i))])
    assert.throws(()=>analyseImpact({...change,calls}))
  const duplicate=analyseImpact({...change,after:doc(range(3),range(4))})
  assert.equal(duplicate.report.status,'review')
  assert.equal(duplicate.example,null)
})

test('a batch contains only explicitly selected uncovered tools, at most ten',()=>{
  const names=Array.from({length:11},(_,i)=>'item'+i)
  const tools=max=>doc(range(10,'stable'),...names.map(n=>range(max,n)))
  const result=analyseImpact({before:tools(10),after:tools(5)})
  for(const bad of [[],['stable'],['item1','item1'],['item1','missing'],names,'item1'])
    assert.throws(()=>approvedBatch(result,bad))
  const batch=approvedBatch(result,names.slice(1))
  for(const side of [batch.before,batch.after])assert.deepEqual(side.tools.map(t=>t.name),names.slice(1))
})

// All CLI writes stay in a fresh private directory, including on failure.
// Disable fetch in subprocesses and never run the proposed Actor input.
function sandbox(t){
  const cwd=mkdtempSync(join(tmpdir(),'ascent-impact-'))
  t.after(()=>rmSync(cwd,{recursive:true,force:true}))
  const file=name=>join(cwd,name)
  const put=(name,x)=>writeFileSync(file(name),JSON.stringify(x))
  const get=name=>read(file(name))
  const run=(rc,...args)=>{
    const guard='data:text/javascript,'+encodeURIComponent('globalThis.fetch=()=>process.exit(73)')
    const res=spawnSync(process.execPath,['--import',guard,cli,...args],{cwd,encoding:'utf8',timeout:15000,windowsHide:true})
    assert.ifError(res.error)
    assert.equal(res.status,rc,JSON.stringify({args,stdout:res.stdout,stderr:res.stderr}))
    if(rc===2)assert.equal(res.stdout,'')
    else assert.equal(res.stderr,'')
    return res.stdout
  }
  return {file,put,get,run}
}

test('CLI sample generates local replay files, then skips a duplicate draft and refuses overwrite',t=>{
  const {file,put,get,run}=sandbox(t)
  for(const name of ['before','after','calls','public-aliases'])put(name,fixture(name))
  const base=['before','after','--calls','calls','--allow','public-aliases','--out']
  run(4,...base,'out')
  assert.deepEqual(readdirSync(file('out')).sort(),
    ['after.json','before.json','calls.json','controls.json','draft.json','report.json'])
  const report=get('out/report.json'),draft=get('out/draft.json')
  assert.equal(report.draftStatus,'ready')
  assert.equal(draft.status,'draft')
  assert.equal(draft.approved,false)
  assert.equal(draft.executed,false)
  assert.equal(draft.billable,false)
  assert.equal(draft.requires_spending_permission,true)
  assert.equal(draft.price_usd,0.49)
  assert.match(draft.schemaDigest,/^[a-f0-9]{64}$/)
  assert.equal(draft.proposed_arguments.callOptions.maxTotalChargeUsd,0.49)
  assert.equal(draft.proposed_arguments.actor,'ascentterminal/ai-tool-migration-test-generator')
  assert.equal(draft.proposed_arguments.input.changes.length,1)
  run(1,'out/before.json','out/after.json','--calls','out/calls.json')
  run(0,'out/after.json','out/after.json','--calls','out/controls.json')
  run(2,...base,'out')
  assert.deepEqual(get('out/draft.json'),draft)
  run(4,...base,'reuse','--existing','out/draft.json')
  assert.equal(get('reuse/report.json').draftStatus,'reuse_existing')
  assert.equal(existsSync(file('reuse/draft.json')),false)
  draft.proposed_arguments.input.changes[0].before.name='changed'
  put('altered',draft)
  run(2,...base,'rejected','--existing','altered')
  assert.equal(existsSync(file('rejected')),false)
})

test('CLI deduplication ignores enum order, declaration order, annotations and saved values',t=>{
  const {file,put,get,run}=sandbox(t)
  const docs=(max,reverse=false)=>{
    const item=range(max)
    item.inputSchema.properties.zone={type:'string',enum:reverse?['B','A']:['A','B']}
    if(!reverse)item.description='ignored_note'
    const tools=[item,range(max,'quote'),range(max,'unlisted')]
    return doc(...(reverse?tools.reverse():tools))
  }
  const base=['old','new','--calls','calls','--allow','allow','--out']
  put('old',docs(10))
  put('new',docs(5))
  put('allow',{publicSchemas:true,publicAliases:['quote','order']})
  put('calls',[call(3,'saved_id')])
  run(4,...base,'one')
  const draft=get('one/draft.json')
  assert.deepEqual(draft.proposed_arguments.input.changes.map(p=>p.before.name),['order','quote'])
  assert.doesNotMatch(JSON.stringify(draft),/unlisted|ignored_note|saved_id/)
  put('old',docs(10,true))
  put('new',docs(5,true))
  put('calls',[call(2,'another_id')])
  run(4,...base,'two','--existing','one/draft.json')
  assert.equal(get('two/report.json').draftStatus,'reuse_existing')
  assert.equal(existsSync(file('two/draft.json')),false)
  put('new',docs(4,true))
  run(4,...base,'three','--existing','one/draft.json')
  assert.notEqual(get('three/draft.json').schemaDigest,draft.schemaDigest)
})

test('CLI counts-only advisory is quiet about identifiers and writes no files',t=>{
  const {file,put,run}=sandbox(t)
  assert.match(run(0,'--help'),/--summary/)
  for(const status of ['clear','review','risk','block']){
    const input=examples.find(e=>e.expected===status)
    put('old',input.before)
    put('new',input.after)
    put('calls',input.calls)
    const base=['old','new','--calls','calls']
    const result=analyseImpact(input)
    assert.deepEqual(JSON.parse(run(0,...base,'--summary')),{status,...result.report.summary})
    if(status==='review')run(3,...base)
    assert.deepEqual(readdirSync(file('.')).sort(),['calls','new','old'])
  }
})

test('CLI refuses invalid combinations and malformed input before creating output',t=>{
  const {file,put,run}=sandbox(t)
  put('a',change.before)
  put('b',change.after)
  put('allow',{publicSchemas:false,publicAliases:['order']})
  writeFileSync(file('broken'),Buffer.from([0x22,0xff,0x22]))
  for(const args of [
    ['--summary','--out','out'],['--summary','--summary'],['--existing','allow'],
    ['--allow','allow'],['--out','out','--allow','allow'],['--out','out','--calls','broken'],
    ['--out','out','--calls','.'],['--out'],['--submit'],
  ])run(2,'a','b',...args)
  assert.equal(existsSync(file('out')),false)
})

test('CLI suppresses drafts for covered risks, removal and review, and excludes supplied call values',t=>{
  const {file,put,get,run}=sandbox(t)
  const group=(max,name='order')=>tool(name,{type:'string',maxLength:max})
  put('allow',{publicSchemas:true,publicAliases:['order']})
  put('before',doc(group(60)))
  put('after',doc(group(24)))
  const base=['before','after','--calls','calls','--allow','allow','--out']
  const marker='supplied_call_value'
  put('calls',[call(marker,'sample_id')])
  run(4,...base,'ready')
  for(const name of readdirSync(file('ready')))
    assert.doesNotMatch(JSON.stringify(get('ready/'+name)),/supplied_call_value|sample_id/)
  put('calls',[call(marker.repeat(2))])
  run(1,...base,'covered')
  put('calls',[{...call(marker),name:'unknown'}])
  run(3,...base,'review')
  put('before',doc(group(60),range(10,'cancel')))
  put('calls',[])
  run(1,...base,'removed')
  for(const name of ['covered','review','removed']){
    assert.equal(get(name+'/report.json').draftStatus,'skipped')
    assert.equal(existsSync(file(name+'/draft.json')),false)
  }
})
