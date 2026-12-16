import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,realpathSync,rmSync,symlinkSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'

const cli=fileURLToPath(new URL('../project.mjs',import.meta.url))
const base=['--before','old','--after','new']
const withCalls=[...base,'--calls','saved']
const relative='teams/west/catalogue.json'
const name='sample_search'
const calls=limit=>[{id:'saved_fixture',name,arguments:{limit}}]
const doc=(maximum,alias=name)=>({tools:[{name:alias,description:'ignored_annotation',
  inputSchema:{type:'object',properties:{limit:{type:'integer',minimum:1,maximum}},
    required:['limit'],additionalProperties:false}}]})
const allow={publicSchemas:true,selections:[{path:relative,name}]}

function fixture(t){
  const cwd=mkdtempSync(join(realpathSync(tmpdir()),'ascent-project-'))
  t.after(()=>rmSync(cwd,{force:true,recursive:true}))
  const file=name=>join(cwd,name)
  for(const d of ['old','new','saved'])mkdirSync(file(d))
  const put=(path,x)=>{
    const target=file(path)
    mkdirSync(dirname(target),{recursive:true})
    writeFileSync(target,Buffer.isBuffer(x)?x:JSON.stringify(x))
  }
  const get=path=>JSON.parse(readFileSync(file(path),'utf8'))
  const pair=(path=relative,alias=name)=>{
    put('old/'+path,doc(10,alias))
    put('new/'+path,doc(5,alias))
  }
  const run=(status,...args)=>{
    const guard='data:text/javascript,'+encodeURIComponent('globalThis.fetch=()=>process.exit(73)')
    const result=spawnSync(process.execPath,['--import',guard,cli,...args],
      {cwd,encoding:'utf8',timeout:15000,windowsHide:true})
    assert.ifError(result.error)
    const {stdout,stderr}=result
    assert.equal(result.status,status,JSON.stringify({args,stdout,stderr}))
    assert.doesNotMatch(stdout+stderr,/sample_search|ignored_annotation|saved_fixture|catalogue\.json|private_note/)
    if(status===2){
      assert.equal(stdout,'')
      assert.match(stderr,/--help/)
    }else assert.equal(stderr,'')
    return stdout
  }
  return {cwd,file,get,put,pair,run}
}

test('project CLI groups matching paths, preserves removals and additions, and keeps calls local',t=>{
  const {file,put,get,pair,run}=fixture(t)
  pair()
  put('saved/'+relative,calls(7))
  put('old/other/catalogue.json',doc(10))
  put('new/other/catalogue.json',doc(10))
  put('old/old.json',doc(10))
  put('new/new.json',doc(10))
  put('old/notes.md',Buffer.from('private_note'))
  run(1,...withCalls,'--out','out')
  assert.deepEqual(readdirSync(file('out')),['report.json'])
  const report=get('out/report.json')
  assert.equal(report.status,'block')
  assert.equal(report.executed,false)
  assert.equal(report.billable,false)
  assert.deepEqual(report.summary,{files:4,addedFiles:1,removedFiles:1,compared:2,added:0,removed:0,
    passing:0,regressions:1,uncovered:0,covered:1,review:0,candidates:0})
  assert.deepEqual(report.files.map(row=>row.path).sort(),
    ['new.json','old.json','other/catalogue.json',relative])
  assert.doesNotMatch(JSON.stringify(report),/ignored_annotation|saved_fixture|private_note/)
  run(2,...base,'--out','out')
  assert.deepEqual(get('out/report.json'),report)
})

test('project CLI exit codes and counts-only advisory are consistent across outcomes',t=>{
  const {cwd,file,put,pair,run}=fixture(t)
  assert.match(run(0,'--help'),/--summary/)
  pair()
  const args=['--before',file('old'),'--after','./new/','--calls','saved']
  for(const [status,rc,limit,max] of [['clear',0,3,10],['risk',4,3,5],['review',3,11,5],['block',1,7,5]]){
    put('new/'+relative,doc(max))
    put('saved/'+relative,calls(limit))
    assert.ok(run(rc,...args).includes('Ascent '+status))
    const text=run(0,...args,'--summary')
    assert.equal(text.trim().split('\n').length,1)
    const counts=JSON.parse(text)
    assert.equal(counts.status,status)
    assert.deepEqual(Object.keys(counts).sort(),['status','files','addedFiles','removedFiles','compared','added',
      'removed','passing','regressions','uncovered','covered','review','candidates'].sort())
    for(const [key,v] of Object.entries(counts))if(key!=='status')assert.ok(Number.isSafeInteger(v)&&v>=0)
    assert.equal(counts.candidates,Number(status==='risk'))
    assert.deepEqual(readdirSync(cwd).sort(),['new','old','saved'])
  }
})

test('project CLI distinguishes absent, empty and newly added snapshots',t=>{
  const {put,run}=fixture(t)
  run(2,...base,'--summary')
  put('old/a.json',doc(1))
  run(1,...base)
  run(2,'--before','old','--after','missing')
  run(2,'--before','missing','--after','old')
  run(2,...base,'--calls','missing')
  const added=JSON.parse(run(0,'--before','new','--after','old','--summary'))
  assert.equal(added.addedFiles,1)
  assert.equal(added.status,'clear')
})

test('project CLI exports one selected unsubmitted draft, then suppresses the same batch',t=>{
  const {put,get,file,pair,run}=fixture(t)
  pair()
  pair('other.json','another_tool')
  put('saved/'+relative,calls(3))
  put('public.json',allow)
  const args=[...withCalls,'--allow','public.json','--out']
  run(4,...args,'out')
  assert.deepEqual(readdirSync(file('out')).sort(),['draft.json','input.json','report.json'])
  const draft=get('out/draft.json'),input=get('out/input.json')
  assert.equal(get('out/report.json').draftStatus,'ready')
  assert.equal(draft.approved,false)
  assert.equal(draft.executed,false)
  assert.equal(draft.billable,false)
  assert.equal(draft.requires_spending_permission,true)
  assert.equal(draft.proposed_arguments.callOptions.maxTotalChargeUsd,0.49)
  assert.deepEqual(draft.proposed_arguments.input,input)
  assert.deepEqual(input.changes.map(row=>row.before.name),[name])
  assert.doesNotMatch(JSON.stringify(draft),/teams|catalogue\.json|saved_fixture|ignored_annotation|another_tool/)
  run(4,...args,'reuse','--existing','out/draft.json')
  assert.deepEqual(readdirSync(file('reuse')),['report.json'])
  assert.equal(get('reuse/report.json').draftStatus,'reuse_existing')
  draft.proposed_arguments.input.changes[0].before.name='changed'
  put('prior.json',draft)
  run(2,...args,'bad','--existing','prior.json')
  assert.equal(existsSync(file('bad')),false)
})

test('project CLI rejects unapproved, unresolved and duplicate aliases before creating output',t=>{
  const {put,file,pair,run}=fixture(t)
  pair()
  pair('other.json')
  for(const invalid of [
    {...allow,publicSchemas:false},{...allow,selections:[]},
    {...allow,selections:[{name,path:'unknown.json'}]},
    {...allow,selections:[...allow.selections,{name,path:'other.json'}]},
  ]){
    put('public.json',invalid)
    run(2,...base,'--allow','public.json','--out','bad')
    assert.equal(existsSync(file('bad')),false)
  }
})

test('project CLI rejects orphan calls, malformed JSON, bad UTF-8 and oversize files',t=>{
  const {pair,put,run}=fixture(t)
  pair()
  put('new/new.json',doc(10))
  put('saved/new.json',calls(1))
  run(2,...withCalls)
  for(const bad of [Buffer.from('{"private_note":'),Buffer.from([0x22,0xff,0x22]),null,
    Buffer.concat([Buffer.from(JSON.stringify(doc(5))),Buffer.alloc(2097152,32)])]){
    put('new/'+relative,bad)
    run(2,...base,'--summary')
  }
})

test('project CLI bounds the union of both trees and the combined raw input bytes',t=>{
  const {pair,put,run}=fixture(t)
  for(let n=0;n<25;n++)pair('f'+n+'.json')
  assert.equal(JSON.parse(run(0,...base,'--summary')).files,25)
  const padded=Buffer.concat([Buffer.from(JSON.stringify(doc(10))),Buffer.alloc(1048576,32)])
  for(let n=0;n<5;n++){
    put('old/f'+n+'.json',padded)
    put('new/f'+n+'.json',padded)
  }
  run(2,...base)
  for(let n=0;n<5;n++)pair('f'+n+'.json')
  put('new/extra.json',doc(10))
  run(2,...base)
})

test('project CLI rejects ambiguous paths, casing changes, excess depth and overlong stems',t=>{
  const {put,pair,run}=fixture(t)
  pair()
  put('old/parts/a.json',doc(5))
  for(const [i,path] of ['parts/A.json','PARTS/b.json','.hidden.json','a b.json','doc.JSON',
    'a/b/c/d/e/f/g/h/i.json','x'.repeat(60)+'.json'].entries()){
    const dir='next'+i
    put(dir+'/'+path,doc(5))
    run(2,'--before','old','--after',dir)
  }
  if(process.platform!=='win32'){
    put('device/con.json',doc(5))
    run(2,'--before','old','--after','device')
  }
})

test('project CLI blocks linked roots, ancestors, nested entries and output parents',t=>{
  const {file,pair,run}=fixture(t)
  pair()
  const link=(to,at)=>symlinkSync(file(to),file(at),process.platform==='win32'?'junction':'dir')
  link('old','alias')
  run(2,'--before','alias','--after','new')
  run(2,'--before','alias/teams','--after','new/teams')
  run(2,...base,'--out','alias/out')
  assert.equal(existsSync(file('old/out')),false)
  link('saved','new/linked')
  run(2,...base)
  if(process.platform!=='win32'){
    symlinkSync(file('new/'+relative),file('old/alias.json'))
    run(2,'--before','old','--after','saved')
  }
})

test('project CLI rejects traversal, conflicting options, unsafe output and unknown flags',t=>{
  const {pair,file,run}=fixture(t)
  pair()
  for(const extra of [
    ['--before','old'],['--summary','--out','bad'],['--existing','a.json'],['--allow','allow.json'],
    ['--out','new/report'],['--out','old/../bad'],['--out'],['--summary','--summary'],['--submit']
  ])run(2,...base,...extra)
  run(2,'--before','old/../old','--after','new')
  run(2,'--before','old')
  assert.equal(existsSync(file('bad')),false)
  assert.equal(existsSync(file('new/report')),false)
})
