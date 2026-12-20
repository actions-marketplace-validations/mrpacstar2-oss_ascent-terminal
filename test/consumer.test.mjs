import {test} from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,rmSync,readdirSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {assess,reviewForAgent,demo,verifyPlan} from '../workflow/assessment.mjs'
import {decision} from '../workflow/command.mjs'
import {htmlReport} from '../workflow/reports.mjs'

const cli = fileURLToPath(new URL('../bin/ascent-terminal.mjs',import.meta.url))
const limit = doc => doc.tools[0].inputSchema.properties.limit

test('individual synthetic callers, affected consumer count and verified boundaries',()=>{
  const input = demo()
  input.calls.push({...input.calls[1],id:'sameTeam'})
  input.owners.sameTeam = input.owners.export80
  const result = assess(input)
  assert.deepEqual(result.consumers.map(c=>c.status),['pass','block','block'])
  assert.equal(result.summary.affectedConsumers,1)
  assert.equal(result.summary.affectedContracts,2)
  const {plan} = result.repair
  assert.deepEqual(plan.patch.map(p=>p.op),['test','test','replace'])
  assert.deepEqual(plan.evidence,{rejected:41,control:40,restored:100,stillRejected:101})
  const fixed = verifyPlan(result,plan)
  assert.equal(limit(input.after).maximum,40)
  assert.equal(limit(fixed).maximum,100)
  assert.equal(assess({...input,after:fixed}).summary.status,'clear')
  assert.throws(()=>verifyPlan(result,{...plan,patch:[]}))
  input.after.tools.push({name:'other',description:'new metadata',inputSchema:{type:'object'}})
  assert.throws(()=>verifyPlan(assess(input),plan))
  const next = assess(input)
  assert.equal(verifyPlan(next,next.repair.plan).tools[1].description,'new metadata')
})

test('no saved failure remains a risk, even after a partial repair',()=>{
  const x = demo()
  x.calls.pop()
  delete x.owners.export80
  assert.equal(assess(x).summary.status,'risk')
  limit(x.after).maximum=41
  const r=assess(x)
  assert.equal(r.summary.status,'risk')
  assert.equal(r.repair.plan.evidence.rejected,42)
  assert.equal(r.summary.affectedConsumers,0)
})
test('removals, invalid history, unsupported fields and ambiguous rules never yield a patch',()=>{
  const x = demo()
  const removed = assess({...x,after:null})
  assert.equal(removed.summary.status,'block')
  assert.equal(removed.repair,null)
  assert.equal(removed.summary.passing,0)
  assert.equal(removed.summary.affectedConsumers,2)
  const unsupported=demo()
  limit(unsupported.after).multipleOf = 2
  assert.equal(assess(unsupported).summary.status,'review')
  assert.equal(assess(unsupported).repair,null)
  const mixed=demo()
  limit(mixed.after).minimum=5
  assert.equal(assess(mixed).repair,null)
  const invalid=demo()
  invalid.calls[1].arguments.limit=500
  assert.equal(assess(invalid).summary.status,'review')
  assert.equal(assess(invalid).repair,null)
  const invalidOnly=assess({...invalid,after:invalid.before})
  assert.equal(invalidOnly.summary.invalidBaselines,1)
  assert.equal(decision(invalidOnly.summary,'not_evaluated','advisory').exit,3)
  const changed=demo()
  changed.after.tools[0].annotations={destructiveHint:true}
  assert.equal(assess(changed).repair,null)
  const unmapped=assess({...demo(),owners:{}})
  assert.equal(unmapped.summary.unmappedAffected,1)
  assert.equal(assess({...x,setupChanged:true}).repair,null)
})
test('one invalid baseline cannot hide a second regression on the same tool',()=>{
  const input=demo()
  input.calls[0].arguments.limit=101
  const r=assess(input)
  assert.equal(r.summary.status,'block')
  assert.deepEqual(r.consumers.map(c=>c.status),['baseline_invalid','block'])
  assert.equal(r.summary.affectedConsumers,1)
  assert.equal(r.summary.affectedContracts,1)
  assert.equal(r.repair,null)
})

test('owner and call shape restrictions prevent unmatched or private fields reaching output',()=>{
  const x=demo()
  assert.throws(()=>reviewForAgent({...x,owners:{noSuchID:x.owners.ui20}}))
  assert.throws(()=>reviewForAgent({...x,owners:{ui20:{...x.owners.ui20,email:'sensitive'}}}))
  assert.throws(()=>reviewForAgent({...x,calls:[x.calls[0],x.calls[0]]}))
  assert.throws(()=>reviewForAgent({...x,out:'no'}))
  assert.throws(()=>reviewForAgent({...x,owners:{ui20:{owner:'<html>',consumer:'bad'}}}))
  assert.throws(()=>reviewForAgent({...x,after:null}))
})
test('share preview is built from counts only and has no active content',()=>{
  const x=demo()
  const a=assess(x)
  a.summary.remit='not_evaluated'
  const html=htmlReport(a,true)
  assert.match(html,/Share preview/)
  assert.doesNotMatch(html,/export80|nightly-export|search-panel|\bproduct\b|41 now|<script|https?:|limit|\.json/)
  a.issues[0].change='<script>steal()</script>'
  const privateHtml=htmlReport(a)
  assert.match(privateHtml,/nightly-export/)
  assert.match(privateHtml,/&lt;script&gt;/)
  assert.doesNotMatch(privateHtml,/<script>/)
})
test('policy changes exit handling only and never waives an explicit Remit check',()=>{
  const states=['clear','block','review','risk']
  const exits = policy => states.map(status=>decision({status,setupValid:true},'not_evaluated',policy).exit)
  assert.deepEqual(exits('strict'),[0,1,3,4])
  assert.deepEqual(exits('confirmed'),[0,1,0,0])
  assert.deepEqual(exits('advisory'),[0,0,0,0])
  for (const p of ['advisory','confirmed','strict']) {
    assert.deepEqual(decision({status:'clear',setupValid:true},'review',p),{status:'review',exit:3})
    assert.equal(decision({status:'block',setupValid:true},'error',p).exit,2)
    assert.equal(decision({status:'clear',setupValid:true},'block',p).exit,1)
  }
})

test('end-to-end staged checks, reviewed plan, isolated candidate and trusted CI base',t=>{
  const cwd = mkdtempSync(join(tmpdir(),'ascent-consumers-'))
  t.after(()=>rmSync(cwd,{recursive:true,force:true}))
  const env={...Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^GIT_/i.test(k))),GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:join(cwd,'.no-global-git-config'),
    GIT_AUTHOR_NAME:'ascent',GIT_COMMITTER_NAME:'ascent',
    GIT_AUTHOR_EMAIL:'local@example.invalid',GIT_COMMITTER_EMAIL:'local@example.invalid'}
  delete env.ASCENT_REMIT_PYTHON
  const call = (status,cmd,...args) => {
    const r = spawnSync(cmd,args,{cwd,env,encoding:'utf8',windowsHide:true,timeout:45000})
    assert.ifError(r.error)
    assert.equal(r.status,status,r.stdout+r.stderr)
    if (cmd===process.execPath) assert.doesNotMatch(r.stdout+r.stderr,/export80|nightly-export|search-panel|PRIVATE_MARKER/)
    return r.stdout.trim()
  }
  const git=(...args)=>call(0,'git',...args)
  const run=(status,...args)=>call(status,process.execPath,cli,...args)
  const read=name=>JSON.parse(readFileSync(join(cwd,name)))
  const write=(name,value)=>writeFileSync(join(cwd,name),JSON.stringify(value))
  const {before,after,calls,owners}=demo()
  git('init','-q')
  mkdirSync(join(cwd,'contracts-calls'))
  const fixture='contracts-calls/ascent.json'
  before.tools[0].description='PRIVATE_MARKER'
  write('tools.json',before)
  git('add','tools.json')
  git('commit','-qm','initial')
  assert.equal(JSON.parse(run(3,'check','--staged')).setupRequired,true)
  write('ascent.json',{format:'ascent-project/1',schema:'tools.json',calls:fixture,owners})
  write(fixture,calls)
  git('add','.')
  git('commit','-qm','approved')
  const base=git('rev-parse','HEAD')
  after.tools[0].description='PRIVATE_MARKER'
  write('tools.json',after)
  git('add','tools.json')
  write('tools.json',before)
  const checked=JSON.parse(run(1,'check','--staged','--out','private'))
  assert.equal(checked.affectedConsumers,1)
  assert.equal(checked.remit,'not_evaluated')
  assert.equal(read('private/report.json').consumers[1].status,'block')
  assert.equal(JSON.parse(run(2,'check','--staged','--remit','--policy','advisory')).remit,'error')
  run(1,'check','--staged','--share-preview','--out','shared')
  assert.deepEqual(readdirSync(join(cwd,'shared')),['preview.html'])
  assert.doesNotMatch(readFileSync(join(cwd,'shared','preview.html'),'utf8'),/export80|search|PRIVATE_MARKER/)
  run(1,'fix','--plan','--out','repair')
  run(2,'fix','--plan','--out','repair')
  run(1,'fix','--verify','repair/plan.json','--out','reviewed')
  assert.equal(limit(read('reviewed/candidate.json')).maximum,100)
  assert.equal(read('reviewed/candidate.json').tools[0].description,'PRIVATE_MARKER')
  assert.deepEqual(read('tools.json'),before)
  assert.deepEqual(JSON.parse(git('show',':tools.json')),after)
  write(fixture,[])
  git('add',fixture)
  git('commit','-qm','candidate removes fixtures')
  const head=git('rev-parse','HEAD')
  const ci=JSON.parse(run(1,'check','--base',base,'--head',head,'--policy','confirmed'))
  assert.equal(ci.setupChanged,true)
  assert.equal(ci.affectedContracts,1)
  assert.equal(ci.repairAvailable,false)
  git('reset','--soft',base)
  run(2,'fix','--verify','repair/plan.json','--out','obsolete')
  run(2,'check','--base','HEAD','--head',head)
  run(2,'check','--staged','--policy','unknown')
})
