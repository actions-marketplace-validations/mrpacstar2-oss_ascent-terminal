import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, existsSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { verifyMigrationPack, importMigrationPack } from './pack-import.mjs'
import { replaySavedCalls } from './replay-calls.mjs'

const repo = fileURLToPath(new URL('../',import.meta.url))
const read = file => JSON.parse(readFileSync(file,'utf8'))
const source = read(join(repo,'examples/migration-input.json'))
const sample = read(join(repo,'examples/migration-sample.json'))
const actor = 'ascentterminal/ai-tool-migration-test-generator'
const draft = {status:'draft',schemaDigest:sample.schemaDigest,proposed_arguments:{actor,input:source}}
const args = [join(repo,'examples/migration-input.json'),join(repo,'examples/migration-sample.json')]
const cli = 'verify-pack.mjs'

function run(file, ...args) {
  const p = spawnSync(process.execPath,[
    '--import','data:text/javascript,globalThis.fetch%3D()%3D%3Eprocess.exit(73)',
    join(repo,file),...args
  ],{encoding:'utf8',timeout:20000,windowsHide:true})
  assert.ifError(p.error)
  return p
}
function temp(t) {
  const path = mkdtempSync(join(tmpdir(),'ascent-pack-'))
  t.after(()=>rmSync(path,{recursive:true,force:true}))
  return path
}
function digest(value) {
  const canonical = JSON.stringify(value, (_,item) =>
    !item || typeof item !== 'object' || Array.isArray(item)
    ? item : Object.fromEntries(Object.entries(item).sort(([a],[b])=>a<b?-1:a>b?1:0)))
  return createHash('sha256').update(canonical).digest('hex')
}
function synthetic(count = 10, cases = 24, fill = 'x') {
  const keys = Array.from({length:18},(_,j)=>'field'+j)
  const tool = (name,minLength) => ({name,inputSchema:{
    type:'object', required:keys, additionalProperties:false,
    properties:Object.fromEntries(keys.map(k=>[k,{type:'string',minLength,maxLength:128}]))
  }})
  const changes = Array.from({length:count},(_,i)=>({before:tool('lookup'+i,0),after:tool('lookup'+i,1)}))
  const tests=[], results=[]
  for (const [index,{before,after}] of changes.entries()) {
    results.push({before:before.name,after:after.name,failures:cases,probes:50,
      status:cases?'incompatibility_reproduced':'no_witness_in_sample'})
    const valid = Object.fromEntries(keys.map(k=>[k,fill.repeat(128)]))
    for (let j=1;j<=cases;j++) {
      const values={...valid}, reasons=[]
      for (let n=0;n<5;n++) if (j & (1<<n)) {
        values[keys[n]]=''
        reasons.push('value:'+keys[n])
      }
      tests.push({
        id:'tool-'+(index+1)+'-case-'+j,
        oldCall:{name:before.name,arguments:values}, passingControl:{name:after.name,arguments:valid},
        expectedOld:'accept',expectedNew:'reject',expectedControl:'accept',reasons
      })
    }
  }
  return [{changes},{format:'ascent-migration/1',schemaDigest:digest({changes}),toolCount:count,
    caseCount:tests.length,results,tests}]
}

test('accepts a free sample, the local or hosted draft, and a single-row dataset',()=>{
  const expected=verifyMigrationPack(source,sample)
  assert.equal(expected.caseCount,3)
  assert.equal(expected.batches.length,2)
  assert.deepEqual(verifyMigrationPack(draft,[sample]),expected)
  const hosted={...draft}
  delete hosted.schemaDigest
  assert.deepEqual(verifyMigrationPack(hosted,sample),expected)
  assert.equal(importMigrationPack(source,[sample]).calls.length,3)
  assert.deepEqual(Object.keys(expected.batches[0].calls[0]),['id','name','arguments'])
})

test('requires a matching original digest and rejects ambiguous data',()=>{
  const changed=structuredClone(source)
  changed.changes[1].before.inputSchema.properties.quantity.maximum=101
  for(const [input,result] of [
    [changed,sample],[{...draft,schemaDigest:'0'.repeat(64)},sample],
    [{...draft,proposed_arguments:{actor:'wrong',input:source}},sample],
    [{...source,...draft},sample],[source,[sample,sample]],[source,[]]
  ]) assert.throws(()=>verifyMigrationPack(input,result),{code:2})
  for (const mutate of [
    p=>delete p.schemaDigest,p=>p.format='other',p=>p.toolCount++,p=>p.caseCount++,
    p=>p.results[0].failures=25,p=>p.results[1].probes=0,p=>p.results[0].before='other',
    p=>p.tests.reverse(),p=>p.tests[1].id=p.tests[0].id,p=>p.tests[0].expectedNew='accept',
    p=>p.tests[0].oldCall.arguments.extra={nested:true},p=>p.tests[1].passingControl.arguments.market='x'.repeat(130)
  ]) {
    const candidate=structuredClone(sample)
    mutate(candidate)
    assert.throws(()=>verifyMigrationPack(source,candidate),{code:2})
  }
})

test('old failures, passing controls and distinct error patterns must all reproduce',()=>{
  for (const mutate of [
    p=>p.tests[0].reasons=['value:market'],
    p=>p.tests[1].passingControl=p.tests[1].oldCall,
    p=>p.tests[1].oldCall=p.tests[1].passingControl,
    p=>p.tests[1].oldCall.arguments.market='unknown',
    p=>p.tests[1]={...p.tests[0],id:'tool-1-case-2'}
  ]) {
    const candidate=structuredClone(sample)
    mutate(candidate)
    assert.throws(()=>verifyMigrationPack(source,candidate),{code:1})
  }
  assert.throws(()=>verifyMigrationPack(...synthetic(1,0)),{code:3})
})

test('verifies renamed tools per pair and identifies pairs without a witness',()=>{
  const [input,result]=synthetic(2,1)
  input.changes[0].after.name='replacement'
  result.schemaDigest=digest(input)
  result.tests[0].passingControl.name='replacement'
  result.tests[0].reasons=['tool_renamed']
  result.results[0].after='replacement'
  result.results[1].failures=0
  result.results[1].status='no_witness_in_sample'
  result.tests.pop()
  result.caseCount--
  const verified=verifyMigrationPack(input,result)
  assert.deepEqual(verified.unconfirmedPairs,[2])
  assert.equal(verified.batches[0].controls[0].name,'replacement')
})

test('verifies 240 cases and exports all controls in independently replayable batches',t=>{
  const dir=temp(t), out=join(dir,'verified')
  const [input,result]=synthetic()
  const first=join(dir,'input.json'), second=join(dir,'dataset.json')
  writeFileSync(first,JSON.stringify(input))
  writeFileSync(second,JSON.stringify([result]))
  assert.ok(Buffer.byteLength(JSON.stringify(result))>256*1024)
  const child=run(cli,first,second,'--out',out)
  assert.equal(child.status,0,child.stderr)
  assert.throws(()=>importMigrationPack(input,result),{code:2})
  const manifest=read(join(out,'manifest.json'))
  assert.equal(manifest.schemaDigest,result.schemaDigest)
  assert.equal(manifest.caseCount,240)
  assert.equal(manifest.batches.length,10)
  const ids=new Set()
  for(const {folder,caseCount} of manifest.batches) {
    const [before,after,calls,controls]=['before','after','calls','controls'].map(key=>read(join(out,folder,key+'.json')))
    assert.equal(calls.length,caseCount)
    assert.equal(controls.length,caseCount)
    assert.equal(replaySavedCalls({before,after,calls}).summary.regressions,caseCount)
    assert.equal(replaySavedCalls({before:after,after,calls:controls}).summary.passing,caseCount)
    for(const call of calls)ids.add(call.id)
  }
  assert.equal(ids.size,240)
})

test('chunking also respects the 256 KiB combined byte limit with heavily escaped strings',()=>{
  const verified=verifyMigrationPack(...synthetic(1,24,'\u0000'))
  assert.ok(verified.batches.length>1)
  for(const {before,after,calls,controls} of verified.batches) {
    assert.ok(Buffer.byteLength(JSON.stringify({before,after,calls}))<=262144)
    assert.ok(Buffer.byteLength(JSON.stringify({before:after,after,calls:controls}))<=262144)
  }
})

test('preserves the single-file CLI and refuses to overwrite an existing export',t=>{
  const dir=temp(t)
  const output=join(dir,'calls.json')
  assert.equal(run('convert-pack.mjs',...args,output).status,0)
  assert.deepEqual(read(output),importMigrationPack(source,sample).calls)
  assert.equal(run('convert-pack.mjs',...args,output).status,2)
  assert.equal(run(cli,...args,'--out',dir).status,2)
  assert.ok(!existsSync(join(dir,'manifest.json')))
})

test('the CLI checks file limits and inconsistent reports before making any directory',t=>{
  const dir=temp(t), out=join(dir,'bad-output'), report=join(dir,'pack.json')
  const altered=structuredClone(sample)
  altered.tests[0].reasons=['value:incorrect']
  writeFileSync(report,JSON.stringify(altered))
  assert.equal(run(cli,args[0],report,'--out',out).status,1)
  writeFileSync(report,' '.repeat(16*1024*1024+1))
  assert.equal(run(cli,args[0],report,'--out',out).status,2)
  const [input,empty]=synthetic(1,0)
  const first=join(dir,'input.json')
  writeFileSync(first,JSON.stringify(input))
  writeFileSync(report,JSON.stringify(empty))
  assert.equal(run(cli,first,report,'--out',out).status,3)
  assert.equal(existsSync(out),false)
})
