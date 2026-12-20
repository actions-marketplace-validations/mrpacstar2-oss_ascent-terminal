// Source-only checks for the separate pull request checker.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
const source = name => fileURLToPath(new URL('../pr-check/' + name,import.meta.url))
const runner = source('ascent.mjs')

test('the PR checker and published manifest pin the same executable',()=>{
  const digest=createHash('sha256').update(readFileSync(runner)).digest('hex')
  assert.equal(readFileSync(source('ascent.mjs.sha256'),'utf8').trim(),digest+'  ascent.mjs')
  assert.ok(readFileSync(source('check.mjs'),'utf8').includes("const expected = '"+digest+"'"))
})

test('the PR checker distinguishes new optional constraints on open and closed inputs', t=>{
  const root=realpathSync(tmpdir()), cwd=mkdtempSync(join(root,'ascent-pr-test-'))
  t.after(()=>{
    assert.equal(dirname(realpathSync(cwd)),root)
    rmSync(cwd,{recursive:true,force:true})
  })
  const tools=(open,props)=>({tools:[{name:'lookup',inputSchema:{
    type:'object',properties:{q:{type:'string'},...props},required:['q'],additionalProperties:open
  }}]})
  for(const open of [true,undefined,false]){
    writeFileSync(join(cwd,'old.json'),JSON.stringify(tools(open,{})))
    writeFileSync(join(cwd,'new.json'),JSON.stringify(tools(open,{limit:{type:'integer'}})))
    const result=spawnSync(process.execPath,[runner,'gate','--before','old.json','--after','new.json'],
      {cwd,encoding:'utf8',timeout:20000,windowsHide:true})
    assert.ifError(result.error)
    assert.equal(result.status,open===false?0:1,result.stdout+result.stderr)
  }
})
