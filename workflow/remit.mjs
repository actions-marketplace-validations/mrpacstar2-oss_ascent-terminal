// Opt-in only. Never execute program text, tests, fixtures or adapters from Git.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstatSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { replaySavedCalls } from '../local-mcp/replay-calls.mjs'
import { commit, git, oid, root } from './git.mjs'

const files = ['workflow.rmt', 'host.rmti', 'policy.toml']
const example = [...files, 'candidate.rmt', 'two-pages.toml', 'pages.json'].sort()
const examplePin = '919924f3f26e5920a56a735db7e91d60fdeeb690f69b27fcf5def4fcecda6888'
const maxInput = 64 * 1024
const utf8 = new TextDecoder('utf-8', { fatal: true })
const need = ok => { if (!ok) throw new Error('Incomplete Remit evidence') }

// The interpreter and its environment are operator supplied. Verify the installed
// source before importing Remit. Use fresh bytecode paths even in editable installs.
const bootstrap = String.raw`
import sys, os
if sys.platform.startswith("linux"):
    import resource
    resource.setrlimit(resource.RLIMIT_AS, (256 << 20, 256 << 20))
    resource.setrlimit(resource.RLIMIT_CPU, (5, 5))
import hashlib, importlib.metadata, importlib.util, pathlib, tomllib, math
def require(ok):
    if not ok: sys.exit(2)
require(sys.version_info >= (3,11) and importlib.metadata.version("remit-lang") == "0.1.0")
src = pathlib.Path(importlib.util.find_spec("remit").origin).parent
h = hashlib.sha256()
for path in sorted(src.glob("*.py"), key=lambda p: p.name):
    h.update(path.name.encode() + b"\0" + path.read_bytes().replace(b"\r\n", b"\n") + b"\0")
require(h.hexdigest() == "f35ee878da4aa6cc53c1406d83d4d8f539f53ca34cbcb8235672bec5b75e689f")
if "--policy" in sys.argv:
    with open(sys.argv[sys.argv.index("--policy")+1], "rb") as f:
        policy = tomllib.load(f)
    budget = policy["budget"]["max_usd"]
    require(type(budget) in (float,int) and math.isfinite(budget) and budget >= 0)
    for grant in policy["grant"].values():
        require(type(grant["max_calls"]) is int and 0 <= grant["max_calls"] <= 9007199254740991)
sys.pycache_prefix = os.path.abspath("no-cache")
from remit.cli import main
sys.exit(main())
`

function invoke(dir, args) {
  const python = process.env.ASCENT_REMIT_PYTHON
  need(python && isAbsolute(python))
  const env = { TMPDIR: dir, TMP: dir, TEMP: dir }
  if (process.platform === 'win32') env.SystemRoot = process.env.SystemRoot
  const proc = spawnSync(python, ['-I', '-B', '-c', bootstrap, ...args], {
    cwd: dir, env, shell: false, windowsHide: true, timeout: 10000,
    maxBuffer: 512 * 1024, stdio: ['ignore', 'pipe', 'pipe']
  })
  need(!proc.error && !proc.signal && [0, 1, 4].includes(proc.status))
  return { exit: proc.status, data: JSON.parse(utf8.decode(proc.stdout)) }
}

function isolated(inputs, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'ascent-remit-'))
  try {
    for (const [file, text] of Object.entries(inputs)) {
      need(example.includes(file))
      writeFileSync(join(dir, file), text, { flag: 'wx', mode: 0o600 })
    }
    return fn(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 2 })
  }
}

// One snapshot per revision, including the index. Only the three exact
// non-executable regular blobs qualify. No checkout, filters or lazy fetch.
function snapshot(tree) {
  const paths = files.map(file => '.ascent/remit/' + file)
  const staged = tree === 'index'
  const cmd = staged ? ['ls-files', '-z', '--stage'] : ['ls-tree', '-z', tree]
  const rows = utf8.decode(git([...cmd, '--', ...paths], 4096)).split('\0')
  need(rows.pop() === '' && rows.length === files.length)
  const hashes = new Map()
  for (const row of rows) {
    const [fields, path, extra] = row.split('\t')
    const [mode, kind, stage, more] = fields.split(' ')
    const hash = staged ? kind : stage
    need(!extra && !more && paths.includes(path) && !hashes.has(path))
    need(mode === '100644' && oid(hash) && (staged ? stage === '0' : kind === 'blob'))
    hashes.set(path, hash)
  }
  return Object.fromEntries(files.map((name, index) => [name, hashes.get(paths[index])]))
}

function source(hash) {
  const length = Number(git(['cat-file', '-s', hash]).toString().trim())
  need(Number.isSafeInteger(length) && length > 0 && length <= maxInput)
  const bytes = git(['cat-file', 'blob', hash], maxInput)
  need(bytes.length === length && !bytes.includes(0))
  return utf8.decode(bytes)
}

function approvals(manifest) {
  // Compare approval mode, reasons and resource even when the count stays fixed.
  // Keep repetitions. Line numbers alone are not meaningful approval evidence.
  return manifest.approval_sites.map(site => {
    need(typeof site.resource === 'string' && ['always', 'possible'].includes(site.approval))
    need(Array.isArray(site.reasons) && site.reasons.every(r => typeof r === 'string'))
    return JSON.stringify([site.resource, site.approval, [...site.reasons].sort(),
      site.retry, site.timeout_s, site.fallback])
  })
}

function inspect(dir, policy = 'policy.toml') {
  const names = ['workflow.rmt', 'candidate.rmt']
  const { data, exit } = invoke(dir, ['check', ...names, '--host', 'host.rmti',
    '--policy', policy, '--require-policy', '--json'])
  need(Array.isArray(data) && data.length === 2)
  const errors = data.map((item, index) => {
    need(item.policy === policy && item.file === names[index] && Array.isArray(item.diagnostics))
    const codes = item.diagnostics.filter(d => d.severity === 'error').map(d => d.code)
    need(item.ok === !codes.length && (item.ok ? !!item.manifest : item.manifest === null))
    return codes
  })
  const [base, head] = data
  need(!errors[0].length && exit === (head.ok ? 0 : 1))
  if (!head.ok && !errors[1].every(code => /^E050[123]$/.test(code))) {
    // A rejected data flow is a hard stop. Invalid or incomplete input is an error.
    need(errors[1].includes('E0301'))
    return { status: 'block', dataFlowDenied: true }
  }
  // diff does not apply a policy. A clean diff alone can never grant permission.
  const diff = invoke(dir, ['diff', ...names, '--host', 'host.rmti', '--json'])
  const { widened, changes } = diff.data
  need(typeof widened === 'boolean' && Array.isArray(changes) && widened === !!changes.length)
  need(diff.exit === (widened ? 4 : 0))
  if (!head.ok) return {
    status: 'block', widened, grantDenied: errors[1].includes('E0501'),
    callsExceeded: errors[1].includes('E0502'), costExceeded: errors[1].includes('E0503')
  }
  const before = approvals(base.manifest), after = approvals(head.manifest)
  const approvalsChanged = !isDeepStrictEqual(before, after)
  // The manifest omits argument expressions. Even equal signatures cannot
  // establish that an approval still covers the same arguments after an edit.
  const approvalContextChanged = (before.length > 0 || after.length > 0) &&
    !readFileSync(join(dir, names[0])).equals(readFileSync(join(dir, names[1])))
  return { status: widened || approvalsChanged || approvalContextChanged ? 'review' : 'clear',
    widened, approvalsChanged, approvalContextChanged }
}

export async function checkRemit({ base, head, staged } = {}) {
  try {
    root()
    need(oid(base) && commit(base) === base && typeof staged === 'boolean')
    need(staged ? head === null && commit('HEAD') === base : oid(head) && commit(head) === head)
    const old = snapshot(base), next = snapshot(staged ? 'index' : head)
    const hostChanged = old['host.rmti'] !== next['host.rmti']
    const policyChanged = old['policy.toml'] !== next['policy.toml']
    const inputs = Object.fromEntries(files.map(name => [name, source(old[name])]))
    inputs['candidate.rmt'] = source(next['workflow.rmt'])
    const result = isolated(inputs, dir => inspect(dir))
    if ((hostChanged || policyChanged) && result.status === 'clear') result.status = 'review'
    return { ...result, hostChanged, policyChanged }
  } catch { return { status: 'error' } }
}

function pinnedExample() {
  const hash = createHash('sha256')
  const inputs = {}
  for (const name of example) {
    const url = new URL('../examples/remit/' + name, import.meta.url)
    const stat = lstatSync(url)
    need(stat.isFile() && stat.size <= maxInput)
    inputs[name] = utf8.decode(readFileSync(url)).replaceAll('\r\n', '\n')
    hash.update(name + '\0' + inputs[name] + '\0')
  }
  need(hash.digest('hex') === examplePin)
  return inputs
}

function runExample(dir, file, policy) {
  const result = invoke(dir, ['run', file, '--host', 'host.rmti', '--policy', policy,
    '--fixtures', 'pages.json'])
  need(result.exit === 0)
  const runs = join(dir, '.remit', 'runs')
  const events = readdirSync(runs).flatMap(name => {
    const path = join(runs, name)
    need(lstatSync(path).size <= maxInput)
    const rows = utf8.decode(readFileSync(path)).trim().split('\n').map(line => JSON.parse(line))
    return rows[0].path === file ? rows : []
  })
  need(events[0].mode === 'fixtures:pages.json' && events.at(-1).status === 'ok')
  const calls = events.filter(e => e.event === 'call').map(e => {
    need(e.status === 'ok' && e.meta.adapter === 'fixture' && e.resource === 'items.page')
    return { name: e.resource, arguments: e.args }
  })
  return { result: result.data, calls }
}

export function orderedExport(original, pages) {
  if (!Array.isArray(original) || original.length !== 80 ||
      !Array.isArray(pages?.first) || pages.first.length !== 40 ||
      !Array.isArray(pages?.second) || pages.second.length !== 40) return false
  const expected = Array.from({ length: 80 }, (_, i) => i + 1)
  return isDeepStrictEqual(original, expected) &&
    isDeepStrictEqual([...pages.first, ...pages.second], expected)
}

export async function remitDemo() {
  try {
    return isolated(pinnedExample(), dir => {
      const blocked = inspect(dir)
      need(blocked.status === 'block' && blocked.callsExceeded && blocked.costExceeded && blocked.widened)
      const baseline = runExample(dir, 'workflow.rmt', 'policy.toml')
      const migrated = runExample(dir, 'candidate.rmt', 'two-pages.toml')
      need(orderedExport(baseline.result, migrated.result))
      need(baseline.calls.length === 1 && migrated.calls.length === 2)
      const tools = maximum => [{ name: 'items.page', inputSchema: { type: 'object',
        properties: { page_size: { type: 'integer', minimum: 1, maximum },
          offset: { type: 'integer', minimum: 0 } },
        required: ['page_size', 'offset'], additionalProperties: false } }]
      const calls = [...baseline.calls, ...migrated.calls].map((call, i) => ({ ...call, id: 'page_' + i }))
      const replay = replaySavedCalls({ before: tools(100), after: tools(40), calls })
      need(isDeepStrictEqual(replay.results.map(r => r.status), ['block', 'pass', 'pass']))
      return { status: 'clear', synthetic: true, oldRequestRejected: true, replacementsPassing: 2,
        widened: true, callsExceeded: true, costExceeded: true, originalCalls: 1, replacementCalls: 2,
        orderedRows: 80, liveCalls: 0 }
    })
  } catch { return { status: 'error' } }
}
