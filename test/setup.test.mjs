import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { init, doctor, loadInputs } from '../workflow/setup.mjs'
import { decode, gitPath, tracked, commit } from '../workflow/git.mjs'
import { assess } from '../workflow/assessment.mjs'

const schema = 'api/tools.json'
const fixtures = 'contracts-calls/ascent.json'
const starter = 'contracts-calls/starter.example.json'
const template = 'ascent-check.yml.example'
const config = 'ascent.json'
const declaration = maximum => ({tools:[{name:'lookup',inputSchema:{
  type:'object',properties:{limit:{type:'integer',minimum:1,maximum,description:'hidden-metadata'}},
  required:['limit'],additionalProperties:false}}]})
const call = {id:'weekly',name:'lookup',arguments:{limit:80}}
const owner = {consumer:'export',owner:'analytics'}
const read = path => readFileSync(path, 'utf8')
const json = path => JSON.parse(read(path))
const write = (path, data) => writeFileSync(path, JSON.stringify(data))
const stage = () => loadInputs({staged:true})
const compare = (base,head) => loadInputs({staged:false,base,head})
const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key))),
  GIT_CONFIG_NOSYSTEM:'1', GIT_CONFIG_GLOBAL:'/dev/null' }
const git = (...args) => execFileSync('git',['-c','core.autocrlf=false','-c','user.name=Test',
  '-c','user.email=test@example.invalid',...args],{encoding:'utf8',windowsHide:true,env}).trim()
const save = () => {
  git('add','-A')
  git('commit','-qm','Synthetic setup')
  return git('rev-parse','HEAD')
}

function repository(t) {
  const previous = process.cwd()
  const dir = mkdtempSync(join(tmpdir(),'ascent-setup-'))
  t.after(() => {
    process.chdir(previous)
    assert.equal(dirname(realpathSync(dir)), realpathSync(tmpdir()))
    rmSync(dir,{recursive:true,force:true,maxRetries:2})
  })
  process.chdir(dir)
  git('init','-q')
  mkdirSync('api')
  write(schema,declaration(100))
  return save()
}

function run(fn, args = [], code = 0) {
  const {log,error} = console
  const lines = [], warnings = []
  try {
    console.log = x => lines.push(x)
    console.error = x => warnings.push(x)
    assert.equal(fn(args),code, warnings.join(' '))
  } finally { Object.assign(console,{log,error}) }
  assert.equal(lines.length,1)
  assert.ok(warnings.length)
  assert.doesNotMatch(warnings.join(' '), /hidden-metadata|lookup|weekly|analytics|\.git\b|Secret|api\/tools/)
  return JSON.parse(lines[0])
}

function adopt(t) {
  repository(t)
  run(init)
  write(fixtures,[call])
  write(config,{...json(config),owners:{weekly:owner}})
  return save()
}

test('setup is inert until committed, with an independently valid untrusted starter', t => {
  repository(t)
  write(schema,declaration(0)) // Unstaged edits cannot change the generated sample.
  const preview = run(init,['--dry-run'])
  assert.equal(preview.preview,'ascent-terminal gate --staged api/tools.json')
  assert.equal(preview.status,'preview')
  assert.ok(preview.files.every(file => !existsSync(file)))
  const result = run(init,['.\\api\\tools.json'])
  assert.equal(result.status,'created')
  assert.equal(result.trusted,false)
  assert.deepEqual(json(fixtures),[])
  assert.deepEqual(json(config),{format:'ascent-project/1',schema,calls:fixtures,owners:{}})
  assert.deepEqual(json(starter),[{id:'starter',name:'lookup',arguments:{limit:1}}])
  assert.doesNotMatch(read(starter),/hidden-metadata/)
  assert.match(read(template),/working-directory: approved\/ascent-tools/)
  assert.match(read(template),/check --base "\$BASE" --head "\$MERGE" --policy advisory/)
  assert.doesNotMatch(read(template),/pull_request_target|npx|contents: write/)
  assert.equal(existsSync('.github'),false)
  assert.equal(git('diff','--cached','--name-only'),'')
  assert.throws(stage,{code:'SETUP_REQUIRED'})
  git('add','--',config,fixtures)
  assert.throws(stage,{code:'SETUP_REQUIRED'})
  const diagnosis = run(doctor,[],3)
  assert.equal(diagnosis.proposed,true)
  assert.equal(diagnosis.trusted,false)
  git('commit','-qm','Reviewed setup')
  const input = stage()
  assert.equal(input.head,null)
  assert.equal(input.stagedChange,false)
  assert.equal(input.setupChanged,false)
  assert.deepEqual(input.before,declaration(100))
  assert.deepEqual(input.calls,[])
  assert.equal(run(doctor).status,'ready')
})

test('staged and committed replacements cannot remove evidence of a failing consumer', t => {
  const base = adopt(t)
  write(schema,declaration(40))
  write(fixtures,[])
  write(config,{...json(config),owners:{}})
  git('add','-A')
  write(schema,declaration(100))
  const staged = stage()
  assert.equal(staged.stagedChange,true)
  const head = git('write-tree')
  assert.throws(() => compare(base,head))
  git('commit','-qm','Proposed removal of coverage')
  for (const input of [staged,compare(base,git('rev-parse','HEAD'))]) {
    assert.equal(input.setupChanged,true)
    assert.equal(input.setupValid,true)
    assert.deepEqual(input.calls,[call])
    assert.deepEqual(input.owners,{weekly:owner})
    const check = assess(input)
    assert.equal(check.summary.status,'block')
    assert.equal(check.summary.affectedConsumers,1)
    assert.equal(check.consumers[0].owner,'analytics')
  }
})

test('malformed or redirected setup remains untrusted, and deletion is a block', t => {
  adopt(t)
  write(fixtures,[call,call])
  git('add',fixtures)
  let input = stage()
  assert.equal(input.setupValid,false)
  assert.equal(assess(input).summary.status,'review')
  write(config,{...json(config),schema:'Secret.json'})
  write('Secret.json',declaration(100))
  git('add','-A')
  git('rm','-q',schema)
  input = stage()
  assert.equal(input.setupValid,false)
  assert.equal(input.after,null)
  assert.equal(assess(input).summary.status,'block')
  assert.equal(run(doctor,[],3).setupValid,false)
})

test('discovery is bounded, ignores untracked data, and never overwrites output', t => {
  repository(t)
  write('mcp.json',declaration(100))
  assert.equal(run(init,['--dry-run']).schema,schema)
  save()
  assert.equal(run(init,[],3).matches,2)
  write(template,'keep')
  assert.equal(run(init,[schema],2).status,'error')
  assert.equal(json(template),'keep')
  assert.equal(existsSync(config),false)
  for (let i=0;i<11;i++) write('tools-'+i+'.json',declaration(100))
  const base = save()
  assert.throws(() => tracked(base),{code:'DISCOVERY'})
})

test('rejects a linked output directory', t => {
  repository(t)
  mkdirSync('elsewhere')
  symlinkSync(realpathSync('elsewhere'),'contracts-calls',process.platform === 'win32' ? 'junction' : 'dir')
  assert.equal(run(init,[schema],2).status,'error')
  assert.equal(existsSync('elsewhere/ascent.json'),false)
  assert.equal(existsSync(config),false)
})

test('rejects a linked schema in the index even if its blob looks like valid JSON', t => {
  adopt(t)
  const hash = git('rev-parse','HEAD:' + schema)
  git('update-index','--add','--cacheinfo','120000',hash,schema)
  assert.throws(stage,{code:'GIT_INPUT'})
})

test('JSON and path checks reject aliases, devices, traversal and invalid UTF-8', () => {
  assert.equal(gitPath('.\\API\\Tools.json'),'API/Tools.json')
  for (const value of ['Secret.JSON','\\\\server\\x.json','../x.json','dir/con.json','x/../y.json',
    'a./b.json','/etc/file.json','././tools.json','a b.json','C:\\tools.json','dir/.x.json']) {
    assert.throws(() => gitPath(value),{code:'PATH'})
  }
  for (const bytes of [Buffer.from('{"a":1,"\\u0061":2}'),Buffer.from('{"a":1e999}'),
    Buffer.from([34,0xff,34]),Buffer.from('['.repeat(42)+']'.repeat(42))]) {
    assert.throws(() => decode(bytes),{code:'JSON'})
  }
  assert.throws(() => commit('HEAD~1'))
})
