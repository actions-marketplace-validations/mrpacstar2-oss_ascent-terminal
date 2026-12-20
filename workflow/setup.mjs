import { lstatSync, mkdirSync, writeFileSync } from 'node:fs'
import { analyseImpact } from '../local-mcp/impact.mjs'
import { contracts } from './assessment.mjs'
import { blob, CALLS_LIMIT, commit, git, gitPath, lookup, oid, root, tracked } from './git.mjs'

const manifest = 'ascent.json'
const directory = 'contracts-calls'
const fixtures = directory + '/ascent.json'
const example = directory + '/starter.example.json'
const workflow = 'ascent-check.yml.example'
const invalid = (code = 'INPUT') => { throw Object.assign(new Error('Invalid setup.'), {code}) }
const need = ok => { if (!ok) invalid() }
const exists = name => lstatSync(name, {throwIfNoEntry:false})

function configuration(hash) {
  const doc = blob(hash, CALLS_LIMIT)
  need(doc?.format === 'ascent-project/1' && Object.keys(doc).length === 4 &&
    Object.hasOwn(doc,'owners') && gitPath(doc.schema) === doc.schema && gitPath(doc.calls) === doc.calls)
  const paths = [manifest, doc.schema, doc.calls, example].map(name => name.toLowerCase())
  need(new Set(paths).size === paths.length && doc.calls.startsWith(directory + '/'))
  return doc
}

function readCalls(hash, owners) {
  const calls = blob(hash, CALLS_LIMIT)
  contracts(calls, owners)
  return calls
}

// A proposed edit is review evidence only. It cannot redirect the trusted comparison.
function proposal(tree, current, after, configId, callsId) {
  try {
    const proposedId = lookup(tree, manifest)
    const proposedCalls = lookup(tree, current.calls)
    if (proposedId === configId && proposedCalls === callsId)
      return {setupChanged:false, setupValid:true}
    const next = configuration(proposedId)
    need(next.schema === current.schema && next.calls === current.calls && after !== null)
    const calls = readCalls(proposedCalls, next.owners)
    const {report} = analyseImpact({before:after, after, calls})
    return {setupChanged:true, setupValid:report.status === 'clear' && report.summary.passing === calls.length}
  } catch {
    return {setupChanged:true, setupValid:false}
  }
}

function comparison(staged, base, head) {
  const configId = lookup(base, manifest)
  if (!configId) invalid('SETUP_REQUIRED')
  const config = configuration(configId)
  const {schema, owners} = config
  const callsId = lookup(base, config.calls)
  const calls = readCalls(callsId, owners)
  const target = staged ? 'index' : head
  const beforeId = lookup(base, schema)
  const afterId = lookup(target, schema)
  const before = blob(beforeId)
  const after = afterId === null ? null : afterId === beforeId ? before : blob(afterId)
  need(before != null && (afterId === null || after != null))
  return {before, after, calls, owners, schema, base, head, staged, beforeId, afterId,
    ...(staged ? {stagedChange: beforeId !== afterId} : {}),
    ...proposal(target, config, after, configId, callsId)}
}

export function loadInputs({staged, base, head}) {
  root()
  need(staged === true ? base == null && head == null : staged === false && oid(base) && oid(head))
  return staged ? comparison(true, commit('HEAD'), null) : comparison(false, commit(base), commit(head))
}

// Use only fixed literals. Never copy examples, enum values, descriptions or defaults.
function starter(pairs) {
  const values = new Map([['string','demo'], ['integer',1], ['number',1], ['boolean',true]])
  for (const {before} of pairs.slice(0,12)) {
    const {properties = {}, required = []} = before.inputSchema
    const fields = Object.entries(properties).filter(([,spec]) => values.has(spec.type))
    for (const includeOptional of [true, false]) {
      const entries = fields.filter(([name]) => includeOptional || required.includes(name))
      const args = Object.fromEntries(entries.map(([name,spec]) => [name,values.get(spec.type)]))
      const calls = [{id:'starter',name:before.name,arguments:args}]
      const doc = {tools:[before]}
      const {report} = analyseImpact({before:doc, after:doc, calls})
      if (report.status === 'clear' && report.summary.passing === 1) return calls
    }
  }
  return null
}

function discover(base, path) {
  const candidates = path === undefined ? tracked(base) : [{path,hash:lookup(base,path)}]
  const matches = []
  for (const entry of candidates) {
    try {
      const before = blob(entry.hash)
      const {pairs, report, localOnly} = analyseImpact({before,after:before})
      if (pairs.length && report.status === 'clear') matches.push({schema:entry.path, pairs:localOnly ? [] : pairs})
    } catch {
      if (path !== undefined) invalid()
    }
  }
  return matches
}

// Activation requires an exact reviewed CLI lockfile in the approved base checkout.
const expression = key => '$' + '{{ ' + key + ' }}'
const template = [
  '# Disabled. Commit ascent-tools/package.json and package-lock.json on the trusted base first.',
  'name: Check Ascent contracts',
  'on: pull_request',
  'permissions:',
  '  contents: read',
  'jobs:',
  '  check:',
  '    runs-on: ubuntu-latest',
  '    steps:',
  '      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1',
  '        with:',
  '          ref: ' + expression('github.event.pull_request.base.sha'),
  '          path: approved',
  '          persist-credentials: false',
  '      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1',
  '        with:',
  '          ref: ' + expression('github.sha'),
  '          path: candidate',
  '          fetch-depth: 0',
  '          persist-credentials: false',
  '      - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce',
  '        with:',
  '          node-version: 24',
  '          package-manager-cache: false',
  '      - run: npm ci --ignore-scripts --no-audit --no-fund',
  '        working-directory: approved/ascent-tools',
  '      - run: node ../approved/ascent-tools/node_modules/ascent-terminal/bin/ascent-terminal.mjs check --base "$BASE" --head "$MERGE" --policy advisory',
  '        working-directory: candidate',
  '        env:',
  '          BASE: ' + expression('github.event.pull_request.base.sha'),
  '          MERGE: ' + expression('github.sha'),
  ''
].join('\n')

function save(files, base, dryRun) {
  const parent = exists(directory)
  if (parent && (!parent.isDirectory() || parent.isSymbolicLink())) invalid('COLLISION')
  const names = Object.keys(files)
  if (names.some(exists) || git(['ls-tree','-z',base,'--',...names]).length ||
      git(['ls-files','--stage','-z','--',...names]).length) invalid('COLLISION')
  if (dryRun) return
  if (!parent) mkdirSync(directory, {mode:0o700})
  for (const [name, value] of Object.entries(files)) {
    const data = typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n'
    writeFileSync(name, data, {flag:'wx', mode:0o600})
  }
}

function result(format, status, code, details, hint) {
  console.log(JSON.stringify({format, status, ...details}))
  console.error(hint)
  return code
}

function failure(format, error) {
  const hint = error.code === 'COLLISION' ? 'Setup would overwrite an existing path. Review it manually or run ascent-terminal doctor.' :
    error.code === 'GIT' ? 'Use the trusted Git root with a local commit and Git supporting --no-lazy-fetch.' :
    format === 'ascent-init/1' ? 'Try ascent-terminal init --dry-run with the path of a supported JSON file committed in HEAD.' :
      'Review the committed manifest, declarations and synthetic calls. Run from the trusted repository root.'
  return result(format, 'error', 2, {}, hint)
}

export function init(args) {
  const format = 'ascent-init/1'
  try {
    const dryRun = args.includes('--dry-run')
    const paths = args.filter(a => a !== '--dry-run')
    need(paths.length <= 1 && paths.length + Number(dryRun) === args.length)
    const path = paths.length ? gitPath(paths[0]) : undefined
    root()
    const base = commit('HEAD')
    const matches = discover(base, path)
    if (matches.length !== 1)
      return result(format,'review',3,{dryRun,matches:matches.length},
        'Choose one supported declaration committed in HEAD. Pass its path to ascent-terminal init --dry-run.')
    const {schema, pairs} = matches[0]
    const sample = starter(pairs)
    const files = {
      [manifest]:{format:'ascent-project/1',schema,calls:fixtures,owners:{}},
      [fixtures]:[], [workflow]:template, ...(sample ? {[example]:sample} : {})
    }
    save(files, base, dryRun)
    return result(format,dryRun ? 'preview' : 'created',0,
      {dryRun, schema, files:Object.keys(files), trusted:false, starter:!!sample, calls:0,
        preview:'ascent-terminal gate --staged ' + schema},
      (dryRun ? 'Rerun without --dry-run to create setup. ' : '') +
      (sample ? 'The starter is an untrusted example. ' : '') +
      'Review and commit setup separately. Use the preview command for a one-off check of the staged declaration.')
  } catch (error) { return failure(format, error) }
}

export function doctor(args) {
  const format = 'ascent-doctor/1'
  try {
    need(args.length === 0)
    root()
    const base = commit('HEAD')
    let input
    try { input = comparison(true, base, null) }
    catch (error) {
      if (error.code !== 'SETUP_REQUIRED') throw error
      const staged = lookup('index', manifest)
      let stagedChange
      if (staged) {
        const config = configuration(staged)
        const beforeId = lookup(base,config.schema)
        stagedChange = lookup('index',config.schema) !== beforeId
        const before = blob(beforeId)
        const calls = readCalls(lookup('index',config.calls),config.owners)
        const {report} = analyseImpact({before,after:before,calls})
        need(report.status === 'clear' && report.summary.passing === calls.length)
      }
      return result(format,'review',3,{trusted:false,proposed:!!staged,stagedChange},
        staged || exists(manifest) ?
          'Review and commit setup separately. Use ascent-terminal gate --staged with the declaration path for a one-off preview.' :
          'No trusted setup in HEAD. Try ascent-terminal init --dry-run.')
    }
    const {before, calls, owners, setupChanged, setupValid, stagedChange} = input
    const {report} = analyseImpact({before,after:before,calls})
    const valid = report.status === 'clear' && report.summary.passing === calls.length
    const review = !valid || setupChanged
    return result(format,review ? 'review' : 'ready',review ? 3 : 0,
      {trusted:true, calls:calls.length, owners:Object.keys(owners).length, baselineValid:valid,
       stagedChange, setupChanged, setupValid},
      !valid ? 'Review the baseline declaration and synthetic calls.' :
        setupChanged ? 'Review the proposed setup separately. Only the committed setup is trusted.' :
        (calls.length ? '' : 'Add reviewed synthetic calls for consumer coverage. ') +
        'Run ascent-terminal check --staged to evaluate the index.')
  } catch (error) { return failure(format, error) }
}
