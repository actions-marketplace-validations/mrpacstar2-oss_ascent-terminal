import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { checkRemit, orderedExport, remitDemo } from '../workflow/remit.mjs'

const enabled = { skip: !process.env.ASCENT_REMIT_PYTHON && 'Set ASCENT_REMIT_PYTHON to the pinned test environment' }
const read = name => readFileSync(new URL('../examples/remit/' + name, import.meta.url), 'utf8')
const names = ['workflow.rmt', 'host.rmti', 'policy.toml']
const check = async (base, head = null) => checkRemit({ base, head, staged: head === null })

async function repository(fn, overrides = {}) {
  const previous = process.cwd()
  const dir = mkdtempSync(join(tmpdir(), 'ascent-test-remit-'))
  const write = (name, text) => writeFileSync(join(dir, '.ascent', 'remit', name), text)
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)))
  const git = (...args) => execFileSync('git', ['-c', 'core.autocrlf=false', '-c', 'user.name=Tester',
    '-c', 'user.email=test@example.invalid', ...args], { encoding: 'utf8', windowsHide: true,
    env: { ...env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' } }).trim()
  function commit() {
    git('add', '--', '.ascent')
    git('commit', '--quiet', '-m', 'Local synthetic example')
    return git('rev-parse', 'HEAD')
  }
  try {
    process.chdir(dir)
    git('init', '--quiet')
    mkdirSync(join(dir, '.ascent', 'remit'), { recursive: true })
    for (const name of names) write(name, overrides[name] ?? read(name))
    const base = commit()
    await fn({ base, write, commit, git })
  } finally {
    process.chdir(previous)
    rmSync(dir, { recursive: true, force: true, maxRetries: 2 })
  }
}

test('pagination requires all 80 ordered IDs, including the page boundary', () => {
  const rows = Array.from({ length: 80 }, (_, i) => i + 1)
  const first = rows.slice(0, 40), second = rows.slice(40)
  assert.equal(orderedExport(rows, { first, second }), true)
  for (const bad of [first, [40, ...second.slice(1)], second.slice(1), [...second].reverse(),
    [...second, 81], second.map(String)]) {
    assert.equal(orderedExport(rows, { first, second: bad }), false)
  }
  assert.equal(orderedExport([...first, ...first], { first, second }), false)
})

test('missing or relative runtime, invalid revision, missing policy and oversize input fail closed', async () => {
  const trusted = process.env.ASCENT_REMIT_PYTHON
  try {
    delete process.env.ASCENT_REMIT_PYTHON
    assert.deepEqual(await remitDemo(), { status: 'error' })
    process.env.ASCENT_REMIT_PYTHON = 'python'
    assert.deepEqual(await remitDemo(), { status: 'error' })
    assert.deepEqual(await check('HEAD'), { status: 'error' })
    await repository(async ({ base, git, write }) => {
      assert.deepEqual(await check(base), { status: 'error' })
      if (trusted) process.env.ASCENT_REMIT_PYTHON = trusted
      write('workflow.rmt', 'x'.repeat(65537))
      git('add', '--', '.ascent')
      assert.deepEqual(await check(base), { status: 'error' })
      write('workflow.rmt', read('workflow.rmt'))
      git('add', '--', '.ascent')
      git('rm', '--cached', '--quiet', '--', '.ascent/remit/policy.toml')
      assert.deepEqual(await check(base), { status: 'error' })
    })
  } finally {
    if (trusted === undefined) delete process.env.ASCENT_REMIT_PYTHON
    else process.env.ASCENT_REMIT_PYTHON = trusted
  }
})

test('pinned offline example checks both shapes, blocks escalation and proves 80 ordered rows', enabled, async () => {
  assert.deepEqual(await remitDemo(), { status: 'clear', synthetic: true, oldRequestRejected: true,
    replacementsPassing: 2, widened: true, callsExceeded: true, costExceeded: true, originalCalls: 1,
    replacementCalls: 2, orderedRows: 80, liveCalls: 0 })
})

test('staged evidence ignores working edits and cannot grant itself more calls', enabled, async () => {
  await repository(async ({ base, git, write }) => {
    assert.equal((await check(base)).status, 'clear')
    write('workflow.rmt', read('candidate.rmt'))
    write('policy.toml', read('two-pages.toml'))
    write('host.rmti', 'never parse private_host_808')
    git('add', '--', '.ascent')
    write('workflow.rmt', read('workflow.rmt'))
    assert.deepEqual(await check(base), { status: 'block', widened: true, grantDenied: false,
      callsExceeded: true, costExceeded: true, hostChanged: true, policyChanged: true })
  })
})

test('explicit commit widening still needs review when both workflows are allowed', enabled, async () => {
  await repository(async ({ base, write, commit }) => {
    write('workflow.rmt', read('candidate.rmt'))
    const head = commit()
    write('workflow.rmt', 'invalid unstaged text')
    const review = await check(base, head)
    assert.equal(review.status, 'review')
    assert.equal(review.widened, true)
    assert.equal(review.hostChanged, false)
    assert.equal(review.policyChanged, false)
    assert.deepEqual(await check(base), { status: 'error' }) // base no longer HEAD
  }, { 'policy.toml': read('two-pages.toml') })
})

test('changed controls alone require review and a broken program never leaks diagnostics', enabled, async () => {
  await repository(async ({ base, write, commit }) => {
    write('policy.toml', read('two-pages.toml'))
    const review = await check(base, commit())
    assert.equal(review.status, 'review')
    assert.equal(review.policyChanged, true)
    write('workflow.rmt', 'program private_error_identifier !!!')
    assert.deepEqual(await check(base, commit()), { status: 'error' })
  })
})

test('same number of approvals with reordered resources or changed arguments needs review', enabled, async () => {
  const program = (a, b, value = 'private_argument') =>
    'program private_workflow\nuses mail.send, file.save\nfn main() {\n  ' +
    a + '("' + value + '")\n  ' + b + '("other")\n}\n'
  await repository(async ({ base, write, commit }) => {
    write('workflow.rmt', program('file.save', 'mail.send'))
    const review = await check(base, commit())
    assert.equal(review.status, 'review')
    assert.equal(review.widened, false)
    assert.equal(review.approvalsChanged, true)
    assert.doesNotMatch(JSON.stringify(review), /mail|file\.save|private_/)
    write('workflow.rmt', program('mail.send', 'file.save', 'replacement'))
    const changed = await check(base, commit())
    assert.equal(changed.status, 'review')
    assert.equal(changed.approvalContextChanged, true)
    assert.equal(changed.approvalsChanged, false)
  }, {
    'workflow.rmt': program('mail.send', 'file.save'),
    'host.rmti': 'capability mail.send(value: Str)\n  approval always\ncapability file.save(value: Str)\n  approval always\n',
    'policy.toml': '[budget]\nmax_usd = 0\n[grant."mail.send"]\nmax_calls = 1\n[grant."file.save"]\nmax_calls = 1\n'
  })
})
