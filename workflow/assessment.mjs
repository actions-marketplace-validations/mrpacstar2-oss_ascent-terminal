import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { analyseImpact } from '../local-mcp/impact.mjs'
import { replaySavedCalls } from '../local-mcp/replay-calls.mjs'

const label = x => typeof x === 'string' && /^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,63}$/.test(x)
const record = x => x !== null && typeof x === 'object' && !Array.isArray(x)
function requireValid(x) { if (!x) throw new TypeError('Invalid consumer contract.') }
const digest = x => createHash('sha256').update(JSON.stringify(x)).digest('hex')
const list = t => ({ tools: [t] })
const unique = rows => new Set(rows.filter(x => x.consumer).map(x => x.consumer)).size

// Never pass through arbitrary document fields or the argument values in a saved call.
export function contracts(calls, owners) {
  requireValid(Array.isArray(calls) && calls.length <= 50 && record(owners))
  const ids = new Set()
  for (const c of calls) {
    requireValid(record(c) && Object.keys(c).length === 3 && label(c.id) &&
      !ids.has(c.id) && label(c.name) && record(c.arguments))
    ids.add(c.id)
  }
  for (const [id, row] of Object.entries(owners)) {
    requireValid(ids.has(id) && record(row) && label(row.consumer) && label(row.owner) &&
      Object.keys(row).length === 2)
  }
}

function assessCalls(calls, owners, impact, fileRemoved, results) {
  return calls.map(({id, name}) => {
    const status = fileRemoved || impact.report.removed.includes(name) ? 'removed' : results.get(id) ?? 'review'
    const alias = Object.hasOwn(owners, id) ? owners[id] : {}
    return {id, tool:name, ...alias, status}
  })
}

// Only a single, explicit, demonstrably narrowed integer ceiling is repairable.
// Check the generated pair independently, including when a saved call already failed.
function limitRepair(input, impact) {
  const {before, after, calls} = input
  const {report, pairs} = impact
  if (report.issues.length !== 1 || report.summary.review || report.summary.removed ||
      report.source.before !== 'mcp' || report.source.after !== 'mcp' ||
      !Array.isArray(before?.tools) || !Array.isArray(after?.tools)) return null
  const {tool,field,reason} = report.issues[0]
  const pair = pairs.find(p => p.before.name === tool)
  if (!pair || reason !== 'value' || !label(field)) return null
  const old = pair.before.inputSchema.properties[field]
  const now = pair.after.inputSchema.properties[field]
  if (old?.type !== 'integer' || now?.type !== 'integer' || old.enum || now.enum ||
      !Number.isSafeInteger(old.maximum) || !Number.isSafeInteger(now.maximum) ||
      old.maximum <= now.maximum) return null
  const adjusted = structuredClone(pair.after)
  adjusted.inputSchema.properties[field].maximum = old.maximum
  if (!isDeepStrictEqual(adjusted, pair.before)) return null
  const index = after.tools.findIndex(x => x.name === tool)
  if (index < 0) return null
  const a = list(pair.before), b = list(pair.after)
  const { example } = analyseImpact({before:a, after:b})
  if (!example) return null
  const boundary = (id, value) => ({id, name:tool, arguments:{...example.call.arguments, [field]:value}})
  const checks = [boundary('rejected',now.maximum + 1), boundary('control',now.maximum),
    boundary('previous_maximum',old.maximum), boundary('outside',old.maximum+1)]
  const statuses = (left,right) => replaySavedCalls({before:left, after:right, calls:checks}).results.map(x=>x.status)
  if (!isDeepStrictEqual(statuses(a,b),['block','pass','block','baseline_invalid'])) return null
  const target = '/tools/' + index
  const path = target + '/inputSchema/properties/' + field + '/maximum'
  const candidate = structuredClone(after)
  candidate.tools[index].inputSchema.properties[field].maximum = old.maximum
  const prior = before.tools.find(x=>x.name === tool)
  if (!isDeepStrictEqual(candidate.tools[index], prior)) return null
  const verified = analyseImpact({before, after:candidate, calls}).report
  const restored = list(candidate.tools[index])
  if (verified.status !== 'clear' ||
      !isDeepStrictEqual(statuses(a,restored),['pass','pass','pass','baseline_invalid']) ||
      replaySavedCalls({before:restored,after:restored,calls:[checks[3]]}).results[0].after.status !== 'invalid') return null
  const plan = {format:'ascent-repair/1', baselineDigest:digest(before), candidateDigest:digest(after),
    contractDigest:digest([calls,input.owners ?? {}]), repairedDigest:digest(candidate),
    patch:[{op:'test',path:target+'/name',value:tool},{op:'test',path,value:now.maximum},
      {op:'replace',path,value:old.maximum}],
    evidence:{rejected:now.maximum+1,control:now.maximum,restored:old.maximum,stillRejected:old.maximum+1},
    scope:'Declaration only. Review capacity and policy before accepting a higher limit. If intentional, migrate callers.'}
  return {plan, candidate, proof:checks.slice(0,2)}
}

export function assess(input) {
  const {before, after, calls = [], owners = {}, setupChanged = false, setupValid = true} = input
  requireValid(before != null && after !== undefined)
  contracts(calls, owners)
  const removed = after === null
  const results = new Map()
  const impact = analyseImpact({before, after:removed ? before : after, calls}, (id,status)=>results.set(id,status))
  const consumers = assessCalls(calls, owners, impact, removed, results)
  const {report} = impact
  const schema = removed ? 'block' : report.status
  const needsReview = setupChanged || !setupValid || consumers.some(c => ['review','baseline_invalid'].includes(c.status))
  const status = schema === 'block' ? 'block' : needsReview ? 'review' : schema
  const affected = consumers.filter(c => ['block','removed'].includes(c.status))
  const invalidBaselines = [...results.values()].filter(status=>status==='baseline_invalid').length +
    report.review.filter(row=>row.reason==='unmatched_call').length
  const counts = removed
    ? {compared:0, added:0, removed:0, passing:0, regressions:0, uncovered:0, covered:0, review:0}
    : report.summary
  const repair = removed || needsReview ? null : limitRepair({before,after,calls,owners},impact)
  const summary = {format:'ascent-check/1', status, schema, ...counts, fileRemoved:removed,
    setupChanged, setupValid, contracts:calls.length, consumers:unique(consumers),
    affectedConsumers:unique(affected), affectedContracts:affected.length,
    unmappedAffected:affected.filter(row=>!row.consumer).length, invalidBaselines, repairAvailable:!!repair,
    ...(typeof input.stagedChange==='boolean'?{stagedChange:input.stagedChange}:{}),
    executed:false,billable:false}
  return {summary, consumers, issues:removed?[]:report.issues, repair,
    example:removed?null:impact.example}
}

export function verifyPlan(assessment, plan) {
  // Recreate an eligible patch from the index. Never interpret a patch as executable instructions.
  if (!assessment.repair || !isDeepStrictEqual(assessment.repair.plan,plan))
    throw new Error('Stale or invalid repair.')
  return assessment.repair.candidate
}

export function reviewForAgent(args) {
  requireValid(record(args) && Object.keys(args).every(k => ['before','after','calls','owners'].includes(k)) &&
    Array.isArray(args.calls) && args.after != null)
  const {summary,consumers,repair} = assess(args)
  return {summary, consumers, suggestion:repair?.plan ?? null}
}

export function demo() {
  const schema = maximum => ({tools:[{name:'search',inputSchema:{type:'object',
    properties:{limit:{type:'integer',minimum:1,maximum}},required:['limit'],additionalProperties:false}}]})
  return {before:schema(100),after:schema(40),
    calls:[{id:'ui20',name:'search',arguments:{limit:20}},{id:'export80',name:'search',arguments:{limit:80}}],
    owners:{ui20:{consumer:'search-panel',owner:'product'},export80:{consumer:'nightly-export',owner:'data'}}}
}
