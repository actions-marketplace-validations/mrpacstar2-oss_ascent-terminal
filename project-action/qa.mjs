// node --test project-action/qa.mjs
// Exercise the actual wrapper, CLI and engines on temporary synthetic checkouts.
import {tmpdir} from 'node:os'
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  rmSync, symlinkSync, writeFileSync
} from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = dirname(here)
const scratch = tmpdir()

const run = mkdtempSync(join(scratch, 'suite-'))
const code = join(run, 'code')
const script = join(code, 'project-action', 'check.mjs')
const fields = ['status','files','addedFiles','removedFiles','compared','added','removed','passing',
  'regressions','uncovered','covered','review','candidates']
after(() => {
  if (dirname(run) === scratch && basename(run).startsWith('suite-')) rmSync(run, { recursive: true })
})
mkdirSync(dirname(script), { recursive: true })
mkdirSync(join(code, 'local-mcp'))
copyFileSync(join(root, 'project-action', 'check.mjs'), script)
copyFileSync(join(root, 'project.mjs'), join(code, 'project.mjs'))
for (const module of ['project','impact','coverage','openapi','providers','check-flat','replay-calls']) {
  copyFileSync(join(root, 'local-mcp', module + '.mjs'), join(code, 'local-mcp', module + '.mjs'))
}

const old = 'baseline/contracts/'
const next = 'proposal/contracts/'
const trusted = 'baseline/contracts-calls'
const path = 'privateTeam/privateAPI.json'
const spec = (maximum = 100, name = 'privateTarget') => ({
  tools: [{
    name, description: '::notice::privateDescription', inputSchema: {
      type: 'object', required: ['privateSize'], properties: { privateSize: { type: 'integer', maximum } }
    }
  }]
})
const example = size => [{ id: 'privateExample', name: 'privateTarget', arguments: { privateSize: size } }]

function fixture() {
  const root = mkdtempSync(join(run, 'case-'))
  const ws = join(root, 'workspace')
  const tmp = join(root, 'temporary')
  mkdirSync(join(ws, 'baseline'), { recursive: true })
  mkdirSync(join(ws, 'proposal'))
  mkdirSync(tmp)
  function write(relative, doc) {
    const file = join(ws, relative)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, typeof doc === 'string' ? doc : JSON.stringify(doc))
  }
  let n = 0
  function check(status, overrides = {}) {
    const output = join(root, 'output-' + (++n))
    const env = {
      PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: tmp, TMP: tmp, TMPDIR: tmp,
      NODE_OPTIONS: '--import=data:text/javascript,globalThis.fetch%3D()%3D%3Eprocess.exit(90)',
      GITHUB_OUTPUT: output, GITHUB_WORKSPACE: ws, ASCENT_BEFORE: 'baseline/contracts',
      ASCENT_AFTER: 'proposal/contracts', ASCENT_CALLS: trusted, ...overrides
    }
    const result = spawnSync(process.execPath, [script], {
      cwd: ws, env, windowsHide: true, encoding: 'utf8', timeout: 15000
    })
    assert.ifError(result.error)
    assert.equal(result.stderr, '')
    assert.equal(result.status, status === 'block' ? 1 : status === 'error' ? 2 : 0, result.stdout)
    assert.equal(existsSync(output), true)
    const str = readFileSync(output, 'utf8')
    assert.doesNotMatch(str + result.stdout, /private|::notice::|\.json|arguments|inputSchema|::set-output/i)
    const rows = str.trim().split('\n').map(row => row.split('='))
    assert.deepEqual(rows.map(row => row[0]), status === 'error' ? ['status'] : fields)
    for (const row of rows.slice(1)) {
      assert.equal(row.length, 2)
      assert.match(row[1], /^(0|[1-9][0-9]*)$/)
    }
    const values = Object.fromEntries(rows)
    assert.equal(values.status, status)
    assert.deepEqual(readdirSync(tmp), [])
    return { ...values, log: result.stdout }
  }
  return { ws, write, check }
}

test('different relative paths with the same filename are isolated and only base calls count', () => {
  const { write, check } = fixture()
  write(old + path, spec())
  write(next + path, spec(40))
  for (const dir of [old, next]) write(dir + 'other/privateAPI.json', spec())
  write('proposal/contracts-calls/' + path, example(5))
  write(trusted + '/' + path, example(75))
  write(trusted + '/other/privateAPI.json', example(5))
  const result = check('block')
  assert.equal(result.files, '2')
  assert.equal(result.compared, '2')
  assert.equal(result.passing, '1')
  assert.equal(result.regressions, '1')
  assert.equal(result.covered, '1')
  const without = check('risk', { ASCENT_CALLS: '' })
  assert.equal(without.regressions, '0')
  assert.equal(without.uncovered, '1')
  assert.equal(without.candidates, '1')
  assert.match(without.log, /::warning::/)
})

test('missing optional examples and ordinary non-JSON files do not run anything', () => {
  const { write, check } = fixture()
  write(old + path, spec())
  write(next + path, spec())
  write(next + 'do-not-run.mjs', 'process.exit(99)')
  write('proposal/contracts-calls/' + path, 'invalid')
  const result = check('clear')
  assert.equal(result.files, '1')
  assert.doesNotMatch(result.log, /::warning::/)
  write(next + path, spec(50))
  check('risk')
  const unsupported = spec()
  unsupported.tools[0].inputSchema.properties.privateSize.multipleOf = 5
  write(next + path, unsupported)
  assert.ok(Number(check('review').review) > 0)
})

test('first contracts folder is advisory and entire folder removal blocks', () => {
  const added = fixture()
  added.write(next + path, spec())
  const result = added.check('clear')
  assert.equal(result.addedFiles, '1')
  assert.match(result.log, /::warning::/)
  assert.equal(existsSync(join(added.ws, old)), false)
  const dropped = fixture()
  dropped.write(old + path, spec())
  assert.equal(dropped.check('block').removedFiles, '1')
  assert.equal(existsSync(join(dropped.ws, next)), false)
})

test('file renames and removed declarations block even without saved calls', () => {
  const { write, check } = fixture()
  write(old + path, spec())
  write(next + 'renamed.json', spec())
  const result = check('block')
  assert.equal(result.addedFiles, '1')
  assert.equal(result.removedFiles, '1')
  write(next + path, spec(100, 'replacement'))
  assert.equal(check('block').removed, '1')
})

test('25 distinct definitions accepted and 26 rejected with no payload disclosure', () => {
  const { write, check } = fixture()
  for (let i = 1; i <= 25; ++i) {
    for (const dir of [old, next]) write(dir + 'private' + i + '.json', spec())
  }
  assert.equal(check('clear').files, '25')
  write(next + 'extra.json', spec())
  check('error')
})

test('bad input, missing checkouts, wrong roots and proposal examples cannot silently pass', () => {
  const { write, check } = fixture()
  check('error')
  write(old + path, spec())
  write(next + path, spec())
  for (const ASCENT_AFTER of ['baseline/contracts', 'proposal/contract', 'absent/contracts',
    '../proposal/contracts', 'proposal/contracts/../contracts']) check('error', { ASCENT_AFTER })
  check('error', { ASCENT_CALLS: 'proposal/contracts-calls' })
  write(next + path, '::notice::privateFailure')
  check('error')
})

test('links in the root or nested directory fail closed', () => {
  const { write, ws, check } = fixture()
  write(old + path, spec())
  symlinkSync(join(ws, old), join(ws, next.slice(0, -1)), 'junction')
  check('error')
  const nested = fixture()
  nested.write(old + path, spec())
  nested.write(next + path, spec())
  symlinkSync(join(nested.ws, old), join(nested.ws, next, 'inner'), 'junction')
  nested.check('error')
})

test('template pins steps, reads only declarations in the proposal, uses read-only permissions', () => {
  const file = subpath => readFileSync(join(root, subpath), 'utf8')
  const job = file('pr-check/ascent-project.yml')
  assert.match(job, /permissions:\s+contents: read/)
  assert.doesNotMatch(job, /pull_request_target|^\s*run:|^\s*schedule:/m)
  const refs = [...job.matchAll(/uses: [^@\s]+@(\S+)/g)].map(m => m[1])
  assert.equal(refs.length, 4)
  for (const sha of refs.slice(0, 3)) assert.match(sha, /^[a-f0-9]{40}$/)
  assert.match(refs.at(-1), /^[a-f0-9]{40}$/)
  assert.equal(job.match(/persist-credentials: false/g)?.length, 2)
  const proposed = job.slice(job.indexOf('path: proposal'), job.indexOf('- uses: actions/setup-node'))
  assert.match(proposed, /sparse-checkout: \/contracts\s*$/)
  assert.doesNotMatch(proposed, /contracts-calls/)
  const action = file('project-action/action.yml')
  assert.deepEqual([...action.matchAll(/steps\.project\.outputs\.(\w+)/g)].map(m => m[1]), fields)
})
