import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const source = name => fileURLToPath(new URL('../' + name, import.meta.url))
const cli = [source('bin/ascent-terminal.mjs'), 'gate']
const standalone = [source('standalone/ascent-gate.mjs')]
const skill = [source('skills/ascent-gate/scripts/ascent-gate.mjs')]
const read = file => readFileSync(source(file),'utf8')
const tool = (open, type) => ({tools:[{name:'private_search',inputSchema:{
  type:'object',required:['q'],properties:{q:{type:'string'},...(type ? {limit:{type}} : {})},
  ...(open === undefined ? {} : {additionalProperties:open})
}}]})
const calls = bad => [{id:'private_example', name:'private_search', arguments:{q:'private_term',...(bad ? {limit:'all'} : {})}}]
const fixture = t => {
  const root = realpathSync(tmpdir()), cwd = mkdtempSync(join(root,'ascent-gate-'))
  t.after(() => {
    assert.equal(dirname(realpathSync(cwd)),root)
    rmSync(cwd,{recursive:true,force:true})
  })
  const env = Object.fromEntries(Object.entries(process.env).filter(([key])=>!/^GIT_/i.test(key)))
  Object.assign(env,{GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:join(cwd,'.gitconfig-test'),GIT_CEILING_DIRECTORIES:root})
  const run = (expected, program, args) => {
    // A staged check starts multiple Git processes, each with its own 10s cap.
    const r=spawnSync(program,args,{cwd,env,encoding:'utf8',timeout:90000,windowsHide:true})
    assert.ifError(r.error)
    assert.equal(r.status,expected,r.stderr + r.stdout)
    return r
  }
  const git = (...args) => run(0,'git',args)
  const gate = (entry,code,...args) => {
    const r=run(code,process.execPath,[...entry,...args])
    assert.doesNotMatch(r.stdout+r.stderr,/private_|private_folder|[a-z]:\\|\/tmp\//i)
    if (code===2) {
      assert.equal(r.stdout,'')
      assert.match(r.stderr,/^Ascent gate:/)
      return r.stderr
    }
    assert.equal(r.stderr,'')
    return JSON.parse(r.stdout)
  }
  const write = (name,data) => writeFileSync(join(cwd,name),typeof data==='string'?data:JSON.stringify(data))
  return {cwd,git,gate,write,run}
}

test('demo explanations stay off JSON stdout and agree across all entry points',t=>{
  const {gate,run}=fixture(t)
  const expected=gate(cli,0,'--demo')
  for(const entry of [cli,standalone,skill]){
    const r=run(0,process.execPath,[...entry,'--demo','--explain'])
    assert.deepEqual(JSON.parse(r.stdout),expected)
    assert.match(r.stderr,/20.*100.*40/)
    assert.match(r.stderr,/41 now fails/)
    assert.match(r.stderr,/--staged api\/tools.json/)
  }
  const version=JSON.parse(read('package.json')).version
  for (const guide of ['README.md','NPX.md']) {
    assert.ok(read(guide).includes('npx ascent-terminal@'+version+' gate --staged api/tools.json'))
    assert.match(read(guide),/stagedChange/)
  }
})

test('missing inputs and Git setup yield distinct, redacted help',t=>{
  const {gate,write}=fixture(t)
  assert.match(gate(cli,2,'--staged'),/staged declaration path/)
  assert.match(gate(cli,2,'--replay'),/value for --replay/)
  assert.match(gate(cli,2,'--replay','private_missing.json'),/Could not read --replay/)
  assert.match(gate(cli,2,'--staged','private_path.json'),/repository root/)
  write('private_bad.json','{"private_arg": invalid}')
  assert.match(gate(standalone,2,'--replay','private_bad.json'),/UTF-8 JSON/)
  write('private_dup.json','{"a":1,"a":2}')
  assert.match(gate(skill,2,'--replay','private_dup.json'),/duplicate keys/)
  assert.match(gate(cli,2,'--demo','--out','.'),/new output folder/)
  assert.match(gate(cli,2,'--private_unknown'),/Unknown option/)
})

test('Git path conveniences cannot smuggle absolute paths, traversal, devices or duplicate paths into a kit',t=>{
  const {gate}=fixture(t)
  for(const p of ['../a.json','.\\..\\a.json','x/../a.json','././a.json','C:\\a.json',
      '\\\\server\\a.json','/dir/a.json','./.git/a.json','x\\con.json','a//x.json','x/*.json','a b.json']){
    assert.match(gate(standalone,2,'--kit','private_folder',p),/repository-relative JSON/)
  }
  assert.match(gate(standalone,2,'--staged','api/tools.json','--calls','.\\api\\tools.json'),/different files/)
})

test('a clean index, an unstaged edit and a staged edit give distinct evidence',t=>{
  const {cwd,git,gate,write}=fixture(t)
  const path='api/private_decl.json'
  mkdirSync(join(cwd,'api'))
  git('init','-q')
  assert.match(gate(cli,2,'--staged',path),/HEAD/)
  write(path,tool(true))
  write('api/private_calls.json',calls(true))
  git('add','--','api')
  git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-qm','Synthetic baseline')
  assert.match(gate(cli,2,'--staged','api/private_absent.json'),/absent from both/)
  assert.match(gate(cli,2,'--staged',path,'--calls','private_none.json'),/base commit/)
  const clean=gate(cli,0,'--staged','./'+path)
  assert.equal(clean.stagedChange,false)
  write(path,tool(true,'integer'))
  assert.deepEqual(gate(standalone,0,'--staged','.\\api\\private_decl.json'),clean)
  git('add','--',path)
  write(path,tool(true))
  const risk=gate(cli,4,'--staged','api\\private_decl.json')
  assert.equal(risk.stagedChange,true)
  assert.equal(risk.witness,true)
  const blocked=gate(skill,1,'--staged','./'+path,'--calls','.\\api\\private_calls.json')
  assert.equal(blocked.stagedChange,true)
  assert.equal(blocked.regressions,1)
})

test('an optional constraint restricts an open object but enlarges a closed one',t=>{
  const {gate,write}=fixture(t)
  for(const open of [true,undefined,false]){
    write('case.json',{before:tool(open),after:tool(open,'integer'),calls:calls(false)})
    const r=gate(cli,open===false?0:4,'--replay','case.json')
    assert.equal(r.status,open===false?'clear':'risk')
    assert.equal(r.witness,open!==false)
  }
})
