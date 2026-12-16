// Offline verification against a trusted public change set. No tool is run.
// Match the Actor's flat-schema error labels, then run the local PR checker
// on each export to ensure that the fixtures can actually be reused.
import { createHash } from 'node:crypto'
import { validate } from './check-flat.mjs'
import { replaySavedCalls } from './replay-calls.mjs'

const actor = 'ascentterminal/ai-tool-migration-test-generator'
const record = x => x !== null && typeof x === 'object' && !Array.isArray(x)
const exact = (x, keys) => record(x) && Object.keys(x).length === keys.length && keys.every(k => Object.hasOwn(x,k))
const bounded = (n, lo, hi) => Number.isSafeInteger(n) && n >= lo && n <= hi
const alias = k => typeof k === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,47}$/.test(k) &&
  !['constructor','prototype','__proto__'].includes(k)
const bytes = value => Buffer.byteLength(JSON.stringify(value))
const maximum = 256 * 1024

export class PackError extends Error {
  constructor(message, code = 2) { super(message); this.code = code }
}
function check(ok) {
  if (!ok) throw new PackError('Invalid changes or migration report. Supply the original change set and one ascent-migration/1 result.')
}
function reproduce(ok) {
  if (!ok) throw new PackError('A failure, its reasons or a passing control did not reproduce. Review the original result.', 1)
}

function stable(value) {
  if (Array.isArray(value)) return value.map(stable)
  if (!record(value)) return value
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]))
}
function changeSet(source) {
  const draft = source?.status === 'draft'
  if (draft) check(source.proposed_arguments?.actor === actor && !Object.hasOwn(source, 'changes'))
  const input = draft ? source.proposed_arguments.input : source
  check(exact(input, ['changes']) && Array.isArray(input.changes) && bounded(input.changes.length, 1, 10))
  const seen = new Set()
  for (const pair of input.changes) {
    check(exact(pair,['before','after']))
    validate(pair.before)
    validate(pair.after)
    check(!seen.has(pair.before.name))
    seen.add(pair.before.name)
  }
  const digest = createHash('sha256').update(JSON.stringify(stable(input))).digest('hex')
  if (draft && Object.hasOwn(source,'schemaDigest') && source.schemaDigest !== digest)
    throw new PackError('The draft digest does not match the changes. Check the saved original.')
  return { changes: input.changes, digest }
}

function callShape(call) {
  return exact(call, ['name','arguments']) && alias(call.name) && record(call.arguments) &&
    Object.keys(call.arguments).length <= 19 && Object.entries(call.arguments).every(([k,v]) =>
      alias(k) && (typeof v === 'boolean' || Number.isFinite(v) || (typeof v === 'string' && v.length <= 129)))
}
function fits(field, value) {
  if (field.type === 'integer' ? !Number.isSafeInteger(value) : typeof value !== field.type) return false
  if (field.enum && !field.enum.includes(value)) return false
  if (typeof value === 'string') return value.length >= (field.minLength ?? 0) && value.length <= (field.maxLength ?? Infinity)
  if (typeof value === 'number') return value >= (field.minimum ?? -Infinity) && value <= (field.maximum ?? Infinity)
  return true
}
function errors(tool, call) {
  if (tool.name !== call.name) return ['tool_renamed']
  const schema = tool.inputSchema
  const issues = []
  for (const key of schema.required)
    if (!Object.hasOwn(call.arguments, key)) issues.push('required:' + key)
  for (const [key,value] of Object.entries(call.arguments)) {
    if (!Object.hasOwn(schema.properties, key)) {
      if (!schema.additionalProperties) issues.push('unexpected:' + key)
    } else if (!fits(schema.properties[key], value)) issues.push('value:' + key)
  }
  return issues
}

function reusable(before, after, calls, controls) {
  const original = replaySavedCalls({before,after,calls})
  const revised = replaySavedCalls({before:after,after,calls:controls})
  reproduce(original.summary.regressions === calls.length && revised.summary.passing === controls.length)
}
function chunksFor(pair, pairNumber, examples) {
  const before = { tools: [pair.before] }, after = { tools: [pair.after] }
  const batches = []
  let calls = [], controls = []
  function fitsBatch() {
    return bytes({before,after,calls}) <= maximum && bytes({before:after,after,calls:controls}) <= maximum
  }
  function flush() {
    if (!calls.length) return
    check(fitsBatch())
    reusable(before,after,calls,controls)
    const folder = 'pair-' + pairNumber + '-' + (batches.length + 1)
    batches.push({folder, before, after, calls, controls})
    calls = []
    controls = []
  }
  for (const item of examples) {
    const call = {id:item.id, name:item.oldCall.name, arguments:item.oldCall.arguments}
    const control = {id:item.id, name:item.passingControl.name, arguments:item.passingControl.arguments}
    calls.push(call)
    controls.push(control)
    if (!fitsBatch()) {
      calls.pop()
      controls.pop()
      flush()
      calls.push(call)
      controls.push(control)
    }
  }
  flush()
  return batches
}

export function verifyMigrationPack(source, data) {
  const {changes, digest} = changeSet(source)
  const pack = Array.isArray(data) && data.length === 1 ? data[0] : data
  check(pack?.format === 'ascent-migration/1')
  if (pack.schemaDigest !== digest)
    throw new PackError('The report digest does not match the supplied changes. Find the matching original draft and report.')
  check(pack.toolCount === changes.length && Array.isArray(pack.results) && pack.results.length === changes.length &&
    Array.isArray(pack.tests) && bounded(pack.caseCount,0,24*changes.length) && pack.tests.length === pack.caseCount)
  const batches = [], unconfirmedPairs = []
  let cursor = 0
  for (const [i,pair] of changes.entries()) {
    const row = pack.results[i]
    check(row?.before === pair.before.name && row.after === pair.after.name && bounded(row.failures,0,24) &&
      bounded(row.probes, Math.max(1,row.failures), 10000) &&
      row.status === (row.failures ? 'incompatibility_reproduced' : 'no_witness_in_sample'))
    if (!row.failures) unconfirmedPairs.push(i+1)
    const patterns = new Set()
    const start = cursor
    for (let j=1; j<=row.failures; j++) {
      const item = pack.tests[cursor++]
      check(item?.id === 'tool-'+(i+1)+'-case-'+j && item.expectedOld === 'accept' &&
        item.expectedNew === 'reject' && item.expectedControl === 'accept' &&
        callShape(item.oldCall) && callShape(item.passingControl) &&
        Array.isArray(item.reasons) && bounded(item.reasons.length,1,37) && item.reasons.every(r=>typeof r === 'string'))
      // A JSON export may reorder argument keys. Compare the same reasons in a canonical order.
      const issues = errors(pair.after,item.oldCall).sort()
      const pattern = JSON.stringify(issues)
      reproduce(!errors(pair.before,item.oldCall).length && issues.length &&
        pattern === JSON.stringify([...item.reasons].sort()) && !patterns.has(pattern) &&
        !errors(pair.after,item.passingControl).length)
      patterns.add(pattern)
    }
    batches.push(...chunksFor(pair,i+1,pack.tests.slice(start,cursor)))
  }
  check(cursor === pack.caseCount)
  if (!cursor) throw new PackError('No cases to verify. Absence of a witness does not establish compatibility.',3)
  return {schemaDigest:digest, caseCount:cursor, toolCount:changes.length, unconfirmedPairs, batches}
}

// Preserve the original single-file importer for consumers of small packs.
// Fail closed if merging tools would change the meaning of a rename.
export function importMigrationPack(source, result) {
  const {batches,caseCount} = verifyMigrationPack(source, result)
  const {changes} = changeSet(source)
  const before = {tools:changes.map(x=>x.before)}, after = {tools:changes.map(x=>x.after)}
  const calls = batches.flatMap(x=>x.calls)
  const controls = batches.flatMap(x=>x.controls)
  if (caseCount > 50 || bytes({before,after,calls}) > maximum ||
      bytes({before:after,after,calls:controls}) > maximum)
    throw new PackError('Use verify-pack.mjs --out for this pack. One replay file is limited to 50 calls and 256 KiB.')
  reusable(before,after,calls,controls)
  return {before,after,calls}
}
