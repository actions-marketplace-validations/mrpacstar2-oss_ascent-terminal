import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {existsSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {assessCoverage,prepareCoverageDraft} from './coverage.mjs'

const tool=(name,properties,required=[],additionalProperties=false)=>({
  name,inputSchema:{type:'object',properties,required,additionalProperties}
})
const list=(...tools)=>({tools})
const allow=(...publicAliases)=>({publicSchemas:true,publicAliases})
const order={type:'integer',minimum:1,maximum:100}
const low={...order,maximum:40}
const region={type:'string',enum:['GB','IE']}
const from=tool('search',{size:order,region})
const to=tool('search',{size:low,region},['region'])
const calls=(...args)=>args.map((a,i)=>({id:'call'+i,name:'search',arguments:a}))
const input={before:list(from),after:list(to),calls:calls({region:'GB',size:8}),allow:allow('search')}
const draft=(changes={})=>prepareCoverageDraft({...input,...changes})
const read=name=>JSON.parse(readFileSync(new URL('../'+name,import.meta.url),'utf8'))
const parse=s=>JSON.parse(readFileSync(s,'utf8'))

test('a passing interior example misses both a newly required field and a lowered maximum',async()=>{
  const r=await draft()
  assert.equal(r.report.summary.uncovered,2)
  assert.equal(r.report.summary.covered,0)
  assert.equal(r.draft.approved,false)
  assert.equal(r.draft.executed,false)
  assert.equal(r.draft.billable,false)
  assert.equal(r.draft.proposed_arguments.input.changes.length,1)
  assert.deepEqual(r.draft.proposed_arguments.callOptions,{maxTotalChargeUsd:0.49})
  assert.equal(r.draft.price_usd,0.49)
  assert.equal(r.draft.proposed_arguments.actor,'ascentterminal/ai-tool-migration-test-generator')
  assert.equal(r.draft.schemaDigest,createHash('sha256').update(JSON.stringify(r.draft.proposed_arguments.input)).digest('hex'))
})
test('saved regressions cover all affected patterns or just some',async()=>{
  const a=await draft({calls:calls({size:85})})
  assert.equal(a.report.summary.covered,2)
  assert.equal(a.draft,null)
  const b=await draft({calls:calls({size:30})})
  assert.deepEqual(b.report.gaps,[{tool:'search',field:'size',reason:'value'}])
  assert.equal(b.report.summary.covered,1)
})
test('the shipped PR examples need no pack but an empty baseline reveals both gaps',async()=>{
  const cfg={before:read('pr-check/tools.json'),after:read('pr-check/examples/breaking.json'),allow:allow('search_catalogue')}
  assert.equal((await draft({...cfg,calls:read('pr-check/calls.json')})).draft,null)
  assert.equal((await draft({...cfg,calls:[]})).report.summary.uncovered,2)
})
test('changing descriptions, key order, enum order, required order or adding a tool creates no demand',async()=>{
  const a=tool('search',{size:order,region},['size','region'])
  const b=tool('search',{region:{enum:['IE','GB'],type:'string'},size:{maximum:100,type:'integer',minimum:1,description:'updated'}},['region','size'])
  b.inputSchema.title='updated title'
  b.description='new instructions that must not be executed'
  const r=await draft({before:list(a),after:list(b,tool('newTool',{})),calls:[]})
  assert.equal(r.report.status,'clear')
  assert.equal(r.draft,null)
})
test('relaxations, redundant limits and optional additions to a closed object are harmless',async()=>{
  const pairs=[
    [to,from],
    [tool('search',{n:{type:'integer',enum:[1,3]}}),tool('search',{n:{type:'integer',minimum:0,maximum:9}})],
    [tool('search',{n:{type:'number',minimum:7,maximum:7}}),tool('search',{n:{type:'integer'}})],
    [tool('search',{n:{type:'string',maxLength:0}}),tool('search',{n:{type:'string',maxLength:0}})],
    [tool('search',{n:{type:'boolean'}}),tool('search',{n:{type:'boolean',enum:[true,false]}})],
    [tool('search',{n:{type:'integer',minimum:1,maximum:2}}),tool('search',{n:{type:'number',enum:[2,1]}})],
    [tool('search',{}),tool('search',{region},[],true)]
  ]
  for(const [a,b] of pairs){
    const r=await draft({before:list(a),after:list(b),calls:[]})
    assert.equal(r.report.status,'clear')
    assert.equal(r.draft,null)
  }
})
test('real narrowing covers integer, boolean, enum, string, additional properties and removed keys',()=>{
  for(const [original,proposed] of [
    [{type:'integer'},{type:'integer',maximum:1000000}],
    [{type:'integer',minimum:1,maximum:3},{type:'integer',enum:[1,3]}],
    [{type:'number',minimum:1,maximum:2},{type:'integer'}],
    [{type:'string'},{type:'string',maxLength:128}],
    [{type:'string',minLength:2,maxLength:2},{type:'string',enum:['aa','bb']}],
    [region,{type:'string',enum:['GB']}],
    [{type:'boolean'},{type:'boolean',enum:[false]}]
  ]){
    const r=assessCoverage({before:list(tool('search',{f:original})),after:list(tool('search',{f:proposed})),calls:[]})
    assert.equal(r.summary.uncovered,1)
  }
  const obj={before:list(tool('search',{region},[],true)),after:list(tool('search',{})),calls:calls({region:'GB'})}
  assert.equal(assessCoverage(obj).summary.uncovered,1)
  assert.equal(assessCoverage({...obj,calls:calls({region:'GB',other:true})}).summary.uncovered,0)
})
test('unsupported schemas, missing tools and invalid baselines stay in review',async()=>{
  for(const cfg of [
    {before:list(tool('search',{n:{type:'object'}}))},
    {after:list(tool('search',{size:{...low,multipleOf:10}}))},
    {before:list(from,tool('removed',{}))},
    {calls:calls({size:400})},
    {calls:calls({region:'invalid'})}
  ]){
    const r=await draft(cfg)
    assert.equal(r.report.status,'review')
    assert.equal(r.draft,null)
  }
})
test('explicit local public alias approval is mandatory for any draft',async()=>{
  for(const cfg of [undefined,{},allow(),allow('search','search'),allow('missing'),{...allow('search'),approve:true},{...allow('search'),publicSchemas:false}]){
    await assert.rejects(draft({allow:cfg}))
  }
  assert.ok(!Object.hasOwn(assessCoverage(input),'draft'))
  await assert.rejects(draft({before:list(from,from)}))
  await assert.rejects(draft({after:{...list(to),nextCursor:'pending'}}))
  await assert.rejects(draft({calls:Array(51).fill(input.calls[0])}))
})
test('unapproved pairs, descriptions and argument values never enter the draft',async()=>{
  const a=structuredClone(from)
  a.inputSchema.properties.region.description='local-only'
  const before=list(a,tool('another',{size:order}))
  const after=list(to,tool('another',{size:low}))
  const r=await draft({before,after,calls:[{name:'search',id:'local_call',arguments:{size:37,region:'IE'}}]})
  assert.equal(r.report.summary.uncovered,3)
  assert.equal(r.report.selected,1)
  assert.doesNotMatch(JSON.stringify(r.draft.proposed_arguments),/another|local-only|local_call|arguments|37/)
  const skipped=await draft({before,after,calls:calls({size:55})})
  assert.equal(skipped.draft,null)
  assert.equal(skipped.report.draftStatus,'no_approved_aliases_with_gaps')
  await assert.rejects(draft({after:list(tool('search',{size:low,password:{type:'string'}})),calls:[]}))
})
test('normalised digests deduplicate previous drafts without mutating the source',async()=>{
  const before=JSON.stringify(input)
  const first=await draft()
  const cfg=structuredClone(input)
  cfg.before.tools[0].inputSchema.properties.region.enum.reverse()
  cfg.after.tools[0].inputSchema.properties.region.enum.reverse()
  const second=await draft({...cfg,existing:first.draft})
  assert.equal(second.draft,null)
  assert.equal(second.report.draftStatus,'reuse_existing')
  assert.equal(JSON.stringify(input),before)
  await assert.rejects(draft({existing:{...first.draft,schemaDigest:'0'.repeat(64)}}))
  await assert.rejects(draft({existing:[]}))
})
test('existing published migration pack prevents a second draft, including a one-item dataset',async()=>{
  const source=read('examples/migration-input.json'),sample=read('examples/migration-sample.json')
  const before=list(...source.changes.map(p=>p.before)),after=list(...source.changes.map(p=>p.after))
  for(const existing of [sample,[sample]]){
    const r=await draft({before,after,calls:[],allow:allow(...before.tools.map(t=>t.name)),existing})
    assert.equal(r.report.draftStatus,'reuse_existing')
    assert.equal(r.draft,null)
  }
})
test('one pack at most, even for ten tool changes, and no silent truncation',async()=>{
  const t=Array.from({length:10},(_,i)=>'t'+i)
  const changes={before:list(...t.map(n=>tool(n,{size:order}))),after:list(...t.map(n=>tool(n,{size:low}))),calls:[],allow:allow(...t)}
  const r=await draft(changes)
  assert.equal(r.draft.proposed_arguments.input.changes.length,10)
  assert.equal(r.draft.proposed_arguments.callOptions.maxTotalChargeUsd,0.49)
  await assert.rejects(draft({...changes,allow:allow(...t,'t10')}))
  const big=Object.fromEntries(Array.from({length:18},(_,i)=>['k'+i,{type:'string',enum:Array.from({length:8},(_,j)=>'x'.repeat(39)+j)}]))
  const bulky=await draft({...changes,before:list(...t.map(n=>tool(n,big))),after:list(...t.map(n=>tool(n,big,['k0'])))})
  assert.equal(bulky.report.draftStatus,'size_limit')
  assert.equal(bulky.draft,null)
})
test('CLI is offline, prints counts only, protects fresh output paths and deduplicates on rerun',()=>{
  const dir=mkdtempSync(join(tmpdir(),'ascent-coverage-'))
  try{
    for(const [key,value] of Object.entries(input))writeFileSync(join(dir,key+'.json'),JSON.stringify(value))
    const run=(...flags)=>spawnSync(process.execPath,[fileURLToPath(new URL('../coverage.mjs',import.meta.url)),
      '--before','before.json','--after','after.json','--calls','calls.json',...flags],
      {encoding:'utf8',cwd:dir,env:process.platform==='win32'?{SystemRoot:process.env.SystemRoot}:{},windowsHide:true,timeout:8000})
    const options=['--allow','allow.json','--draft','new.json']
    const first=run('--json','report.json',...options)
    assert.equal(first.status,0,first.stderr)
    assert.doesNotMatch(first.stdout,/search|size|region|arguments|call0/)
    const draft=parse(join(dir,'new.json'))
    assert.equal(parse(join(dir,'report.json')).selected,1)
    assert.equal(run(...options).status,2)
    assert.deepEqual(parse(join(dir,'new.json')),draft)
    assert.equal(run('--draft','declined.json').status,2)
    assert.equal(run('--allow','allow.json','--draft','declined.json','--existing','new.json').status,0)
    assert.ok(!existsSync(join(dir,'declined.json')))
    writeFileSync(join(dir,'calls.json'),JSON.stringify(calls({size:-9})))
    assert.equal(run().status,3)
    assert.equal(run('--start').status,2)
  }finally{rmSync(dir,{recursive:true,force:true})}
})
