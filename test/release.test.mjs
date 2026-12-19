// Run from a clean source checkout or a directory containing the extracted npm package.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8')
const pkg = JSON.parse(read('package.json'))
const cli = pkg.bin['ascent-terminal']
const gate = pkg.bin['ascent-gate']

function run(status, ...args) {
  const result = spawnSync(process.execPath, args, {
    cwd: root, encoding: 'utf8', timeout: 15000, windowsHide: true
  })
  assert.ifError(result.error)
  assert.equal(result.status, status, result.stderr)
  assert.equal(result.stderr, '')
  return result.stdout.trim()
}

test('CLI version, pinned install instructions and package licence agree', () => {
  assert.equal(run(0, cli, '--version'), pkg.version)
  assert.equal(pkg.license, 'SEE LICENSE IN LICENSE')
  assert.match(read('LICENSE'), /private repositories/)
  for (const guide of ['README.md', 'NPX.md']) {
    assert.ok(read(guide).includes('npx ascent-terminal@' + pkg.version + ' gate --demo'))
  }
  for (const guide of ['GATE.md', 'NPX.md']) {
    assert.ok(read(guide).includes('ascent-terminal-' + pkg.version + '.tgz'))
    assert.doesNotMatch(read(guide), /-rc\./)
  }
})

test('both CLI commands and the skill reproduce the same offline boundary demo', () => {
  const main = JSON.parse(run(0, cli, 'gate', '--demo'))
  assert.deepEqual([main.savedRequest, main.rejected, main.passingControl], [20, 41, 40])
  assert.deepEqual([main.firstReview, main.afterKeepingTest, main.afterRestoringLimit], ['risk', 'block', 'clear'])
  assert.equal(main.testsPassingAfterFix, 2)
  assert.equal(main.billable, false)
  assert.equal(main.executed, false)
  for (const entry of [gate, 'skills/ascent-gate/scripts/ascent-gate.mjs']) {
    const digest = createHash('sha256').update(read(entry)).digest('hex')
    assert.equal(read(entry + '.sha256').trim(), digest + '  ascent-gate.mjs')
    assert.deepEqual(JSON.parse(run(0, entry, '--demo')), main)
  }
})

test('the shipped replay blocks before repair and clears after it', () => {
  const args = [cli, 'gate', '--replay', 'examples/gate/ascent-replay.json']
  const failed = JSON.parse(run(1, ...args))
  assert.equal(failed.status, 'block')
  assert.equal(failed.regressions, 1)
  const repaired = JSON.parse(run(0, ...args, '--candidate', 'examples/gate/repaired.json'))
  assert.equal(repaired.status, 'clear')
  assert.equal(repaired.passing, 4)
})

test('the documented impact and project fixtures run through the CLI', () => {
  const impact = JSON.parse(run(0, cli, 'impact', 'examples/impact/before.json',
    'examples/impact/after.json', '--calls', 'examples/impact/calls.json', '--summary'))
  assert.equal(impact.status, 'risk')
  const project = JSON.parse(run(0, cli, 'project', '--before', 'examples/project/before',
    '--after', 'examples/project/after', '--calls', 'examples/project/calls', '--summary'))
  assert.equal(project.status, 'block')
  assert.equal(project.files, 5)
  assert.equal(project.regressions, 1)
})
