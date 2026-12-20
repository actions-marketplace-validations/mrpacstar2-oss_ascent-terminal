#!/usr/bin/env node
// Private by default: compare data only. No service calls, checkout, network, billing or hooks.
import { spawnSync } from 'node:child_process'
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { analyseImpact, approvedBatch } from './local-mcp/impact.mjs'
import { replaySavedCalls } from './local-mcp/replay-calls.mjs'
import { prepareCoverageDraft } from './local-mcp/coverage.mjs'

const STANDALONE = false
const instructions = [
  'Ascent gate | compare JSON request declarations locally; no operation is called.',
  'Use ascent-terminal gate or node ascent-gate.mjs, followed by one of:',
  '  --demo [--explain] [--out NEW_FOLDER]                   try 20, 41 and 40 locally',
  '  --replay REPLAY.json [--candidate REPAIRED.json]        local browser export, no Git needed',
  '  --staged api/tools.json [--calls tests/calls.json]     HEAD versus index, not working files',
  '  --base FULL_SHA --head FULL_SHA api/tools.json [--calls tests/calls.json]',
  '  --kit NEW_FOLDER api/tools.json [--calls tests/calls.json]    inert, review before adoption',
  'Run Git comparisons at the trusted repository root. --calls is read from the base commit only.',
  'Use a relative JSON path. An initial ./ and Windows separators are accepted.',
  'In staged mode, stagedChange=false means this file matches HEAD. Unstaged edits are ignored.',
  'The demo explains its result in a terminal. --explain also sends this to stderr in a pipe.',
  'Optional: --out NEW_FOLDER to save private evidence; --proof PATH to replay reviewed synthetic cases.',
  'Add --retain --out NEW_FOLDER to --proof or --candidate to export passing calls after repair.',
  'Optional local draft only: --out NEW_FOLDER --allow PUBLIC.json [--existing PREVIOUS.json].',
  'Exit: 0 clear or successful demo/kit; 1 regression/removal; 2 input; 3 review; 4 risk.',
  'JSON counts on stdout, never identifiers in comparison mode. Node 20+, Git with --no-lazy-fetch.'
].join('\n')
const sha = b => createHash('sha256').update(b).digest('hex')
const oid = x => typeof x === 'string' && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(x)
// Never forward exception text, filenames, arguments or Git stderr to a CI log.
class GateInputError extends Error {}
const invalid = message => { throw new GateInputError(message) }
const requireOK = (x, message) => { if (!x) invalid(message) }
const gitPathHint = 'Use a repository-relative JSON path like api/tools.json. Avoid absolute paths, spaces and parent directories.'
const gitHint = 'Git could not read the local checkout. Run from a trusted repository root with Git supporting --no-lazy-fetch.'
const fileLimit = 2097152
const callsLimit = 131072
const fitsName = name => typeof name === 'string' && name.length <= 200 && name.endsWith('.json') &&
  name.split('/').length <= 8 && name.split('/').every(p =>
    /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(p) && !p.endsWith('.') &&
    !/^(?:aux|con|prn|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p))

function gitPath(raw) {
  // Only normalize separator spelling. Never resolve traversal segments or drives.
  const name = raw.replaceAll('\\', '/').replace(/^\.\//, '')
  requireOK(fitsName(name), gitPathHint)
  return name
}

// JSON.parse would silently use the last duplicate key. Validate first, then inspect
// the validated token stream for repeated decoded keys in the same object.
function decode(bytes, max) {
  requireOK(bytes.length >= 2 && bytes.length <= max)
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  const doc = JSON.parse(text)
  const stack = []
  for (const [token] of text.matchAll(/"(?:\\.|[^"\\])*"\s*:?|[{}[\]]/g)) {
    if (token === '{' || token === '[') {
      requireOK(stack.length < 41)
      stack.push(token === '{' ? new Set() : null)
    } else if (token === '}' || token === ']') stack.pop()
    else if (token.endsWith(':')) {
      const keys = stack.at(-1), name = JSON.parse(token.slice(0, -1))
      requireOK(keys && !keys.has(name))
      keys.add(name)
    }
  }
  return doc
}
function localJSON(path, max, option) {
  let fd
  try {
    requireOK(lstatSync(path).isFile())
    fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0))
    const st = fstatSync(fd)
    requireOK(st.isFile() && st.size <= max)
    const data = readFileSync(fd)
    requireOK(st.size === data.length)
    try { return decode(data, max) }
    catch { invalid('Check ' + option + ' for valid UTF-8 JSON and duplicate keys.') }
  } catch (error) {
    if (error instanceof GateInputError && error.message) throw error
    invalid('Could not read ' + option + '. Check the file path, permissions and size limit.')
  } finally { if (fd !== undefined) closeSync(fd) }
}
function save(dir, entries) {
  requireOK(typeof dir === 'string' && dir.length > 0)
  const contents = Object.entries(entries).map(([name, data]) => [
    name, typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n'
  ])
  try {
    mkdirSync(dir, { mode: 0o700 })
    for (const [name, data] of contents)
      writeFileSync(join(dir, name), data, { flag: 'wx', mode: 0o600 })
  } catch { invalid('Could not save the report. Choose a new output folder inside a writable parent directory.') }
}

// Only object data for explicitly named files. No external diff, checkout, filters,
// remote fetch, automatic fix, repository code, model or request execution.
function git(args, maxBuffer = 4096, hint = gitHint) {
  const r = spawnSync('git', [
    '--no-pager', '--no-optional-locks', '--no-replace-objects', '--no-lazy-fetch',
    '--literal-pathspecs', '-c', 'core.fsmonitor=false', '-c', 'protocol.allow=never', ...args
  ], {
    shell: false, windowsHide: true, maxBuffer, timeout: 10000,
    stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env,
      GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '' }
  })
  requireOK(!r.error && r.status === 0 && r.stdout.length <= maxBuffer, hint)
  return r.stdout
}
function commit(ref) {
  requireOK(ref === 'HEAD' || oid(ref))
  const value = git(['rev-parse', '--verify', ref + '^{commit}'], 4096, ref === 'HEAD' ?
    'Staged comparison needs an existing commit. Check that HEAD is available locally.' :
    'Check that both full commit IDs exist locally.').toString().trim()
  requireOK(oid(value) && (ref === 'HEAD' || value === ref))
  return value
}
function lookup(tree, path) {
  requireOK(fitsName(path))
  const staged = tree === 'index'
  const rows = git(staged ? ['ls-files', '--stage', '-z', '--', path] :
    ['ls-tree', '-z', tree, '--', path]).toString('utf8').split('\0')
  if (rows.length === 1 && !rows[0]) return null
  requireOK(rows.length === 2 && rows[1] === '')
  const [metadata, actual] = rows[0].split('\t')
  requireOK(path === actual)
  const fields = metadata.split(' ')
  requireOK(fields.length === 3 && ['100644', '100755'].includes(fields[0]))
  requireOK(staged ? fields[2] === '0' : fields[1] === 'blob')
  const hash = fields[staged ? 1 : 2]
  requireOK(oid(hash))
  return hash
}
function blob(hash, max) {
  requireOK(oid(hash))
  const size = Number(git(['cat-file', '-s', hash]).toString().trim())
  requireOK(Number.isSafeInteger(size) && size > 1 && size <= max)
  const bytes = git(['cat-file', 'blob', hash], max)
  requireOK(size === bytes.length)
  return decode(bytes, max)
}
// A browser export is plain JSON for review, not an executable instruction, signed
// record or approval. Recompute the original failure before comparing any repair.
function readReplay(opts) {
  const input = localJSON(opts.replay, 262144, '--replay')
  requireOK(input && Object.keys(input).length === 3 && input.before && input.after &&
    Array.isArray(input.calls) && input.calls.length > 0 && input.calls.length <= 50,
    'A replay needs before, after and 1 to 50 synthetic calls. Use a complete browser export.')
  const { before, after, calls } = input
  const prior = review({ before, after, calls })
  if (!opts.candidate) return { before, after, calls, provenance: { mode: 'replay' }, prior }
  requireOK(prior.report.status === 'block' && prior.report.summary.regressions > 0 &&
    !prior.report.summary.review && !prior.report.summary.removed,
    'Use --candidate with a replay that reproduces a rejected call, with no removals or unresolved checks.')
  const proposed = localJSON(opts.candidate, fileLimit, '--candidate')
  requireOK(proposed)
  return { before, after: proposed, calls,
    provenance: { mode: 'candidate', previouslyRejected: prior.report.summary.regressions } }
}
function readRevision(opts) {
  requireOK(git(['rev-parse', '--show-prefix']).toString().trim() === '', 'Run from the repository root and use the path relative to it.')
  const base = commit(opts.staged ? 'HEAD' : opts.base)
  const head = opts.staged ? 'index' : commit(opts.head)
  const beforeId = lookup(base, opts.path), afterId = lookup(head, opts.path)
  requireOK(beforeId || afterId, opts.staged ?
    'The file is absent from both HEAD and the index. Check its spelling and review git diff --cached --name-only.' :
    'The file is absent from both commits. Check its repository-relative path and spelling.')
  const before = beforeId ? blob(beforeId, fileLimit) : null
  const after = afterId ? blob(afterId, fileLimit) : null
  requireOK((!beforeId || before) && (!afterId || after))
  const callId = opts.calls && lookup(base, opts.calls)
  requireOK(!opts.calls || callId, 'The --calls file must exist in the base commit. Check its path or omit --calls.')
  const calls = opts.calls ? blob(callId, callsLimit) : []
  requireOK(Array.isArray(calls), 'Use a JSON array of synthetic requests for --calls.')
  if (opts.proof) {
    const extra = localJSON(opts.proof, callsLimit, '--proof')
    requireOK(Array.isArray(extra) && extra.length > 0 && extra.length <= 50)
    calls.push(...extra)
  }
  requireOK(calls.length <= 50)
  return { before, after, calls, provenance: { base, head, beforeId, afterId } }
}

// Prefer a neighboring witness/control pair over arbitrary extremes. Keep the
// original proof if a second rule or enum defeats either side of the pair.
function nearest(example, calls) {
  if (!example) return null
  const { before, after } = example
  const previous = before.tools[0].inputSchema.properties
  const current = after.tools[0].inputSchema.properties
  const ids = new Set(calls.map(c => c.id))
  const fresh = label => {
    let id = label, i = 1
    while (ids.has(id)) id = label + '_' + i++
    ids.add(id)
    return id
  }
  const call = { ...example.call, id: fresh('ascent_boundary') }
  const control = { ...example.control, id: fresh('ascent_control') }
  const compare = (a, b) => replaySavedCalls({ before, after, calls: [a, b] }).results
  for (const issue of example.issues) {
    const key = issue.path.slice(1)
    const old = previous[key], rule = current[key]
    if (!old || !rule || old.type !== rule.type) continue
    const length = rule.type === 'string'
    if (!length && rule.type !== 'integer') continue
    const max = length ? 'maxLength' : 'maximum', min = length ? 'minLength' : 'minimum'
    for (const [limit, delta] of [[max, 1], [min, -1]]) {
      if (issue.code !== limit || !Number.isSafeInteger(rule[limit])) continue
      const x = rule[limit], val = n => length ? 'x'.repeat(n) : n
      if (length && (x + delta < 0 || x + delta > 129)) continue
      const a = { ...call, arguments: { ...call.arguments, [key]: val(x + delta) } }
      const b = { ...control, arguments: { ...call.arguments, [key]: val(x) } }
      const [fail, pass] = compare(a, b)
      if (fail.status === 'block' && pass.status === 'pass' && fail.after.issues.length === 1 &&
          fail.after.issues[0].code === limit && fail.after.issues[0].path === issue.path)
        return { ...example, call: a, control: b, issues: fail.after.issues, adjacent: true }
    }
  }
  return { ...example, call, control, adjacent: false }
}
const exitCode = { clear: 0, block: 1, review: 3, risk: 4 }
function review(input) {
  const { before, after, calls } = input
  if (!before || !after) {
    // A missing baseline is not a pass. Treat a deleted declaration file as a removal.
    const check = analyseImpact({ before: before || after, after: before || after, calls })
    const status = before ? 'block' : 'review'
    const summary = { compared: 0, added: 0, removed: 0, passing: 0, regressions: 0,
      uncovered: 0, covered: 0, review: check.report.summary.review + Number(!before) }
    return { report: { status, summary, file: before ? 'removed' : 'new', executed: false, billable: false },
      proof: null, remaining: null, candidates: [] }
  }
  const value = analyseImpact({ before, after, calls })
  const proof = nearest(value.example, calls)
  if (!proof || value.report.summary.review || value.report.summary.removed || calls.length >= 50)
    return { ...value, proof: null, remaining: null }
  // Replay the exact new fixture on the real supplied declaration formats.
  // Only surface a proof when it demonstrates one more regression and closes a missing rule.
  let withProof
  try { withProof = analyseImpact({ before, after, calls: [...calls, proof.call] }) }
  catch { return { ...value, proof: null, remaining: null } }
  const s = withProof.report.summary
  if (s.review || s.regressions !== value.report.summary.regressions + 1 || s.uncovered >= value.report.summary.uncovered)
    return { ...value, proof: null, remaining: null }
  const accepted = replaySavedCalls({ before: proof.after, after: proof.after, calls: [proof.control] })
  requireOK(accepted.status === 'pass')
  return { ...value, proof, remaining: withProof }
}
async function optionalDraft(input, result, opts) {
  if (!opts.allow) return { status: 'not_requested', draft: null }
  if (result.localOnly) return { status: 'private_snapshot', draft: null }
  if (result.report.status !== 'risk' || !result.remaining) return { status: 'skipped', draft: null }
  if (!result.remaining.report.summary.uncovered) return { status: 'free_case_sufficient', draft: null }
  const allow = localJSON(opts.allow, 8192, '--allow')
  const batch = approvedBatch(result.remaining, allow?.publicAliases)
  const existing = opts.existing ? localJSON(opts.existing, 16777216, '--existing') : undefined
  const calls = [...input.calls, result.proof.call].filter(c => allow.publicAliases.includes(c.name))
  const prepared = await prepareCoverageDraft({ ...batch, calls, allow, existing })
  return { status: prepared.report.draftStatus, draft: prepared.draft }
}
function output(result, stage, extra = {}) {
  const { report, proof, remaining } = result
  const next = report.status === 'clear' ? 'checked_rules_only' :
    report.status === 'block' ? 'restore_or_migrate' :
    report.status === 'review' ? 'manual_review' :
    proof ? 'replay_boundary' : 'inspect_change'
  return { format: 'ascent-gate/1', mode: stage, status: report.status,
    exit: exitCode[report.status], file: report.file || 'matched', ...report.summary,
    witness: Boolean(proof), adjacent: Boolean(proof?.adjacent),
    gapsAfterWitness: remaining?.report.summary.uncovered ?? null,
    extraTestTools: report.status === 'risk' ? remaining?.candidates.length ?? 0 : 0,
    next, ...extra, executed: false, billable: false }
}
function evidence(result, source, draft) {
  const entries = { 'report.json': { ...result.report, provenance: source, draftStatus: draft.status,
    gapsAfterWitness: result.remaining?.report.summary.uncovered ?? null } }
  if (result.proof) {
    entries['proof.json'] = [result.proof.call]
    entries['control.json'] = [result.proof.control]
  }
  if (!result.localOnly && result.report.status === 'risk' && result.remaining?.candidates.length) {
    const gapCount = result.remaining.report.summary.uncovered
    entries['next.md'] = [
      '# After the free example',
      '',
      'Untested rule patterns still open after adding proof.json: ' + gapCount + '.',
      'First inspect the report locally. Restore compatibility or deliberately migrate.',
      'If restoring compatibility clears the gaps, stop. Writing synthetic tests by hand is free.',
      '',
      'Optional: a generated pack can cover selected public tool changes. No purchase is required.',
      'Listing: https://apify.com/ascentterminal/ai-tool-migration-test-generator',
      'One reproduced pack is listed at $0.49 for up to ten supported pairs. Account costs can apply.',
      'Review earlier results, pending jobs, current price and terms before even considering a new run.',
      'To draft offline only, approve exact public aliases locally and rerun with --allow in a fresh output folder.',
      'A draft needs explicit spending approval for the exact input. Never submit private declarations or calls.',
      'Verify any returned dataset row locally: ascent-terminal verify-pack draft.json result.json --out reviewed',
      'Use --proof with a reviewed synthetic calls array to recheck future releases. Never auto-run paid tools.',
      ''
    ].join('\n')
  }
  if (draft.draft) entries['draft.json'] = draft.draft
  return entries
}
const interactive = Boolean(process.stdout.isTTY && process.stderr.isTTY)
function demo(opts) {
  const doc = maximum => ({ tools: [{ name: 'list_items', inputSchema: { type: 'object',
    properties: { limit: { type: 'integer', minimum: 1, maximum } },
    additionalProperties: false, required: ['limit'] } }] })
  const calls = [{ id: 'small', name: 'list_items', arguments: { limit: 20 } }]
  const before = doc(100), after = doc(40)
  const result = review({ before, after, calls })
  const { proof, remaining } = result
  requireOK(result.report.status === 'risk' && proof?.adjacent && proof.call.arguments.limit === 41 &&
    proof.control.arguments.limit === 40 && remaining.report.status === 'block')
  const repaired = review({ before, after: before, calls: [...calls, proof.call] })
  requireOK(repaired.report.status === 'clear' && repaired.report.summary.passing === 2)
  if (opts.out) save(opts.out, { 'before.json': before, 'after.json': after, 'calls.json': calls,
    ...evidence(result, { mode: 'synthetic_demo' }, { status: 'not_requested' }) })
  console.log(JSON.stringify({ format: 'ascent-gate-demo/1', synthetic: true, savedRequest: 20,
    oldLimit: 100, newLimit: 40, passingControl: proof.control.arguments.limit,
    rejected: proof.call.arguments.limit, firstReview: result.report.status,
    afterKeepingTest: remaining.report.status, afterRestoringLimit: repaired.report.status,
    testsPassingAfterFix: repaired.report.summary.passing, executed: false, billable: false }))
  if (interactive || opts.explain) {
    console.error('A request for 20 still passes after the limit drops from 100 to 40.')
    console.error('41 now fails and 40 still passes. Restoring the old limit clears both tests.')
    console.error('To check your own change, stage the intended JSON file in a trusted repository.')
    console.error('From the repository root, replace --demo with --staged api/tools.json using your file path.')
  }
}

// Written only to a fresh review folder, never to .github. No installs. In CI,
// the command and fixture baseline come from the target branch, never the PR.
function template(opts) {
  const command = 'node ../approved/.ascent/gate.mjs --base "$BASE" --head "$MERGED" ' +
    opts.path + (opts.calls ? ' --calls ' + opts.calls : '')
  return [
    '# Review runner costs, pins, paths and branch protections before enabling.',
    '# Only Ascent output is counts-only. Runner checkout itself can log repository metadata.',
    'name: Ascent contract gate',
    '"on":',
    '  pull_request:',
    '    paths:',
    "      - '" + opts.path + "'",
    ...(opts.calls ? ["      - '" + opts.calls + "'"] : []),
    "      - '.ascent/gate.mjs'",
    "      - '.github/workflows/ascent-gate.yml'",
    'permissions:',
    '  contents: read',
    'jobs:',
    '  compare:',
    '    runs-on: ubuntu-latest',
    '    timeout-minutes: 6',
    '    steps:',
    '      - name: Read the approved, committed checker',
    '        uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1',
    '        with:',
    '          ref: ' + '$' + '{{ github.event.pull_request.base.sha }}',
    '          path: approved',
    '          persist-credentials: false',
    '          sparse-checkout-cone-mode: false',
    '          sparse-checkout: /.ascent/gate.mjs',
    '      - name: Read the proposed merge revision with its base commit',
    '        uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1',
    '        with:',
    '          ref: ' + '$' + '{{ github.sha }}',
    '          path: candidate',
    '          fetch-depth: 0',
    '          persist-credentials: false',
    '      - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0',
    '        with:',
    "          node-version: '24'",
    '          package-manager-cache: false',
    '      - name: Compare synthetic inputs, do not call a service',
    '        working-directory: candidate',
    '        env:',
    '          BASE: ' + '$' + '{{ github.event.pull_request.base.sha }}',
    '          MERGED: ' + '$' + '{{ github.sha }}',
    '        run: ' + command,
    ''
  ].join('\n')
}
function kit(opts) {
  const content = readFileSync(STANDALONE ? new URL(import.meta.url) :
    new URL('./standalone/ascent-gate.mjs', import.meta.url), 'utf8')
  requireOK(content.includes('const STANDALONE = true'))
  const digest = sha(content)
  const usage = 'node gate.mjs --staged ' + opts.path + (opts.calls ? ' --calls ' + opts.calls : '')
  const notes = [
    '# Review first. Nothing has been installed.',
    '',
    '1. Inspect gate.mjs and verify its SHA-256 against a trusted release. This copy: ' + digest + '.',
    '2. In this folder: node gate.mjs --demo. It proves that 20 passes, 41 fails and 40 still works.',
    '3. In a trusted repo, review your staged declaration change from the root. Adjust the script path:',
    '',
    '    ' + usage + ' --out ../private-check-1',
    '',
    '4. If proof.json is present, inspect this synthetic fixture locally. Run:',
    '',
    '    ' + usage + ' --proof ../private-check-1/proof.json',
    '',
    '5. Restore compatibility, stage the intended repair and run step 4 again. Keep useful fixtures.',
    '   Add --retain --out ../private-check-2 only to export all passing synthetic calls after repair.',
    '   Inspect cases-for-review.json before manually promoting it to the next approved baseline.',
    '   Calls come from HEAD, not the proposed index. A selected file must be committed first.',
    '   Deliberate migrations need review. Clear means only the supported declarations passed.',
    '   The runner returns 1 for breaks, 2 for errors, 3 for manual review and 4 for risks.',
    '',
    'Optional CI: approve runner costs and inspect both pinned actions and the workflow before copying.',
    'Commit the reviewed gate.mjs to .ascent/gate.mjs on your base branch first. Check Git permissions.',
    'Only then consider copying ascent-gate.yml.example to .github/workflows/ascent-gate.yml.',
    'The example checks paths on matching pull requests. It never starts a purchase or sends a report.',
    'All non-zero statuses fail the job. Do not require a path-filtered job across unrelated changes.',
    'Review any changes to the workflow, runner and synthetic fixtures separately before merging.',
    'To remove, retire branch requirements, then remove the workflow and checker. Synthetic tests are yours.',
    'More details: https://ascentterminal.com/workflows/coverage',
    ''
  ].join('\n')
  save(opts.kit, { 'gate.mjs': content, 'gate.mjs.sha256': digest + '  gate.mjs\n',
    'ascent-gate.yml.example': template(opts), 'READ-FIRST.md': notes })
  console.log(JSON.stringify({ format: 'ascent-kit/1', checksum: digest,
    installed: false, scheduled: false, executed: false, billable: false }))
}
function parse(args) {
  requireOK(args.length, 'Start with --demo for a local example or --staged api/tools.json for a staged change.')
  const opts = Object.create(null)
  for (let i = 0; i < args.length; ++i) {
    const arg = args[i]
    if (!arg.startsWith('--')) {
      requireOK(!opts.path, 'Choose one JSON declaration path.')
      opts.path = gitPath(arg)
      continue
    }
    const key = arg.slice(2)
    requireOK(!Object.hasOwn(opts, key), 'Supply each option only once.')
    if (key === 'demo' || key === 'staged' || key === 'retain' || key === 'explain') opts[key] = true
    else {
      requireOK(['base','head','kit','calls','out','allow','existing','proof','replay','candidate'].includes(key), 'Unknown option. Run --help to see the available commands.')
      const value = args[++i]
      requireOK(value && !value.startsWith('-') && value.length <= 1024, 'Supply a value for --' + key + '.')
      opts[key] = key === 'calls' ? gitPath(value) : value
    }
  }
  requireOK(!opts.explain || opts.demo, 'Use --explain with --demo.')
  if (opts.demo) requireOK(Object.keys(opts).every(k => ['demo','out','explain'].includes(k)), 'Use --demo alone or with --out and --explain.')
  else if (opts.replay) {
    requireOK(Object.keys(opts).every(k => ['replay','candidate','out','retain'].includes(k)))
    requireOK(!opts.retain || (opts.out && opts.candidate))
  } else {
    requireOK(!opts.candidate)
    requireOK(opts.path, opts.staged ? 'Supply a staged declaration path, for example --staged api/tools.json.' : gitPathHint)
    requireOK(!opts.calls || opts.calls.toLowerCase() !== opts.path.toLowerCase(), 'Choose different files for the declaration and --calls.')
    if (opts.kit) requireOK(Object.keys(opts).every(k => ['kit','path','calls'].includes(k)))
    else {
      requireOK(opts.staged ? !opts.base && !opts.head : oid(opts.base) && oid(opts.head))
      requireOK(!opts.retain || (opts.proof && opts.out && !opts.allow))
      requireOK((!opts.allow || opts.out) && (!opts.existing || opts.allow))
    }
  }
  return opts
}
async function main(args) {
  if (args.length === 1 && ['--help','-h'].includes(args[0])) { console.log(instructions); return 0 }
  requireOK(Number(process.versions.node.split('.')[0]) >= 20, 'Install Node.js 20 or newer.')
  const opts = parse(args)
  if (opts.demo) { demo(opts); return 0 }
  if (opts.kit) { kit(opts); return 0 }
  const input = opts.replay ? readReplay(opts) : readRevision(opts)
  const result = input.prior || review(input)
  const draft = await optionalDraft(input, result, opts)
  const retain = Boolean(opts.retain && result.report.status === 'clear' &&
    result.report.summary.passing === input.calls.length)
  if (opts.out) {
    const entries = evidence(result, input.provenance, draft)
    // Export the full, reviewed synthetic suite only on explicit request and after
    // repair. Keep a portable, bounded JSON array. Never edit the project or index.
    if (retain) {
      const suite = JSON.stringify(input.calls)
      requireOK(Buffer.byteLength(suite) <= callsLimit)
      entries['cases-for-review.json'] = suite
    }
    save(opts.out, entries)
  }
  const mode = opts.replay ? input.provenance.mode : opts.staged ? 'staged' : 'committed'
  const verdict = output(result, mode,
    { privateFiles: Boolean(opts.out), retained: retain, draft: draft.status })
  if (opts.staged) {
    verdict.stagedChange = input.provenance.beforeId !== input.provenance.afterId
    if (!verdict.stagedChange && interactive)
      console.error('This file matches HEAD. Unstaged edits were ignored. Review git diff --cached --name-only.')
  }
  console.log(JSON.stringify(verdict))
  return verdict.exit
}
try { process.exitCode = await main(process.argv.slice(2)) }
catch (error) {
  const hint = error instanceof GateInputError && error.message
  console.error('Ascent gate: ' + (hint || 'Check JSON inputs, supported declarations, size limits and option combinations. Run --help.'))
  process.exitCode = 2
}
