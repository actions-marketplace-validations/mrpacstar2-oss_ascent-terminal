import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { replaySavedCalls } from './replay-calls.mjs'
import { analyseImpact } from './impact.mjs'
import { analyseProject } from './project.mjs'

const server = fileURLToPath(new URL('../server.mjs', import.meta.url))
const rpc = (id, method, params) => ({ jsonrpc: '2.0', id, method, params })
const init = (protocolVersion = '2025-11-25') => rpc(0, 'initialize', {
  protocolVersion, capabilities: {}, clientInfo: { name: 'fixture', version: '1' }
})
const ready = rpc(undefined, 'notifications/initialized')
const call = (id, args) => rpc(id, 'tools/call', { name: 'replay_saved_calls', arguments: args })
const list = maximum => ({ tools: [{
  name: 'page',
  inputSchema: {
    type: 'object', required: ['size'],
    properties: { size: { type: 'integer', minimum: 1, maximum } }
  }
}] })
const sample = {
  before: list(100),
  after: list(40),
  calls: [{ id: 'large', name: 'page', arguments: { size: 75, fixture: 'synthetic-π' } }]
}

function run(messages, finalNewline = true) {
  const input = messages.map(row => typeof row === 'string' ? row : JSON.stringify(row)).join('\r\n')
  const child = spawnSync(process.execPath, [
    '--import', 'data:text/javascript,globalThis.fetch%3D()%3D%3Eprocess.exit(73)', server
  ], {
    input: input + (finalNewline ? '\n' : ''), encoding: 'utf8',
    timeout: 10000, maxBuffer: 4 * 1024 * 1024, windowsHide: true
  })
  assert.ifError(child.error)
  assert.equal(child.status, 0)
  assert.equal(child.stderr, '')
  assert.ok(child.stdout.endsWith('\n'))
  const messagesOut = child.stdout.trimEnd().split('\n').map(row => JSON.parse(row))
  for (const row of messagesOut) assert.equal(row.jsonrpc, '2.0')
  return messagesOut
}

test('negotiates a version, ignores notifications and advertises four local checks', () => {
  const replies = run([
    init('future'), rpc('early', 'tools/list'), ready, rpc(undefined, 'notifications/cancelled'),
    rpc('alive', 'ping'), rpc(1, 'tools/list'), rpc(2, 'prompts/list'),
    rpc(3, 'tools/call', { name: 'prepare_migration_pack', arguments: {} })
  ])
  assert.deepEqual(replies.map(x => x.id), [0, 'early', 'alive', 1, 2, 3])
  assert.equal(replies[0].result.protocolVersion, '2025-11-25')
  assert.deepEqual(replies[0].result.capabilities, { tools: {} })
  assert.equal(replies[0].result.serverInfo.version, '1.3.0')
  assert.equal(replies[1].error.code, -32002)
  assert.deepEqual(replies[2].result, {})
  const { tools } = replies[3].result
  assert.deepEqual(tools.map(t => t.name), ['replay_saved_calls','check_call_coverage','review_release_impact','review_project_changes'])
  const { annotations, inputSchema } = tools[0]
  assert.equal(annotations.readOnlyHint, true)
  assert.equal(annotations.openWorldHint, false)
  assert.deepEqual(inputSchema.required, ['before', 'after', 'calls'])
  assert.equal(inputSchema.properties.calls.maxItems, 50)
  assert.equal(inputSchema.properties.before.properties.tools.maxItems, 64)
  const fields = schema => {
    for (const field of Object.values(schema.properties ?? {})) {
      assert.ok(field.description?.length > 10)
      fields(field)
    }
    if (schema.items) fields(schema.items)
  }
  for (const item of tools) fields(item.inputSchema)
  const impact = tools[2]
  assert.deepEqual(impact.annotations, {
    readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false
  })
  assert.deepEqual(impact.inputSchema.required, ['before', 'after'])
  assert.equal(impact.inputSchema.additionalProperties, false)
  assert.equal(impact.inputSchema.properties.calls.minItems, 0)
  assert.equal(impact.inputSchema.properties.calls.maxItems, 50)
  const project = tools[3]
  assert.deepEqual(project.annotations, impact.annotations)
  assert.deepEqual(project.inputSchema.required, ['files'])
  assert.equal(project.inputSchema.additionalProperties, false)
  const { files } = project.inputSchema.properties
  assert.equal(files.minItems, 1)
  assert.equal(files.maxItems, 25)
  assert.deepEqual(files.items.required, ['path'])
  assert.equal(files.items.additionalProperties, false)
  assert.deepEqual(files.items.anyOf, [{ required: ['before'] }, { required: ['after'] }])
  assert.deepEqual(Object.keys(files.items.properties).sort(), ['after', 'before', 'calls', 'path'])
  const path = new RegExp(files.items.properties.path.pattern)
  assert.match('public/shop/catalogue.json', path)
  assert.doesNotMatch('../other.json', path)
  assert.doesNotMatch('a/catalogueXjson', path)
  assert.equal(files.items.properties.calls.maxItems, 50)
  assert.equal(replies[4].error.code, -32601)
  assert.equal(replies[5].error.code, -32602)
})

test('matches the shared checker on regressions, repairs, baseline errors and unsupported rules', () => {
  const unknown = list(100)
  unknown.tools[0].inputSchema.properties.size.multipleOf = 5
  const cases = [
    sample, { ...sample, after: sample.before }, { ...sample, before: sample.after },
    { ...sample, after: unknown }, { ...sample, after: { tools: [] } }
  ]
  const results = run([init(), ready, ...cases.map((x, n) => call(n + 1, x))]).slice(1)
  assert.deepEqual(results.map(x => x.result.structuredContent.results[0].status),
    ['block', 'pass', 'baseline_invalid', 'review', 'block'])
  results.forEach(({ result }, i) => {
    assert.deepEqual(result.structuredContent, replaySavedCalls(cases[i]))
    assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent)
    assert.equal(result.structuredContent.executed, false)
    assert.equal(result.structuredContent.billable, false)
    assert.ok(!JSON.stringify(result).includes('synthetic-π'))
  })
})

test('returns text JSON for older clients and accepts a final line at EOF', () => {
  for (const date of ['2024-11-05', '2025-03-26', '2025-06-18']) {
    const [hello, answer] = run([init(date), ready, call('test', sample)], false)
    assert.equal(hello.result.protocolVersion, date)
    assert.deepEqual(JSON.parse(answer.result.content[0].text), replaySavedCalls(sample))
    assert.equal('structuredContent' in answer.result, date >= '2025-06-18')
  }
})

test('rejects malformed calls, partial tools lists and excessive input without ending the session', () => {
  const invalid = [
    { ...sample, before: sample.before.tools },
    { ...sample, after: { ...sample.after, nextCursor: 'more' } },
    { ...sample, before: { tools: Array(65).fill(sample.before.tools[0]) } },
    { ...sample, calls: [] }, { ...sample, calls: Array(2).fill(sample.calls[0]) },
    { ...sample, calls: Array.from({ length: 51 }, (_, i) => ({ ...sample.calls[0], id: String(i) })) },
    { ...sample, calls: [{ ...sample.calls[0], arguments: { size: 1, note: 'a'.repeat(262144) } }] },
    { ...sample, calls: [{ ...sample.calls[0], arguments: { size: 1, note: Array(25).fill(0).reduce(x => [x], 0) } }] }
  ]
  const replies = run([init(), ready, ...invalid.map((x, i) => call(i + 1, x)), call('last', sample)])
  assert.equal(replies.length, invalid.length + 2)
  for (const reply of replies.slice(1, -1)) {
    assert.equal(reply.result.isError, true)
    assert.ok(!JSON.stringify(reply).includes('synthetic-π'))
  }
  assert.equal(replies.at(-1).result.structuredContent.summary.regressions, 1)
})

test('bounds incoming lines and recovers after invalid JSON, IDs, version parameters and oversized frames', () => {
  const replies = run([
    '{', '[]', rpc(null, 'ping'), rpc(1, 'initialize', {}), init(), ready,
    'x'.repeat(512 * 1024 + 1), rpc(99, 'ping')
  ])
  assert.deepEqual(replies.map(x => x.error?.code), [-32700, -32600, -32600, -32602, undefined, -32600, undefined])
  assert.deepEqual(replies.at(-1), { jsonrpc: '2.0', id: 99, result: {} })
})

test('coverage can explain a passing review without calling a tool',()=>{
  const a={before:list(100),after:list(40),calls:[{id:'small',name:'page',arguments:{size:20}}]}
  const gap=(id,args)=>rpc(id,'tools/call',{name:'check_call_coverage',arguments:args})
  const [hello,pass,report,empty,invalid]=run([init(),ready,call(1,a),gap(2,a),gap(3,{...a,calls:[]}),gap(4,{...a,charge:true})])
  assert.equal(pass.result.structuredContent.summary.passing,1)
  assert.equal(report.result.structuredContent.summary.uncovered,1)
  assert.equal(empty.result.structuredContent.status,'gaps')
  assert.equal(invalid.result.isError,true)
  assert.equal(JSON.stringify(report.result).includes('arguments'),false)
})

const impactCall = (id, args) => rpc(id, 'tools/call', { name: 'review_release_impact', arguments: args })
const api = (maximum, path = '/private-route') => ({
  openapi: '3.1.0', info: { title: 'private-info', version: '1' },
  paths: { [path]: { post: {
    operationId: 'page',
    requestBody: { required: true, content: {
      'application/json': { schema: list(maximum).tools[0].inputSchema, example: 'private-example' }
    } },
    responses: { 200: { description: 'private-output' } }
  } } }
})

test('release impact returns only the report for provider changes and OpenAPI requests', () => {
  const cases = [
    {
      before: [{ type: 'function', name: 'page', parameters: list(100).tools[0].inputSchema }],
      after: { tools: [{ name: 'page', input_schema: list(40).tools[0].inputSchema }] },
      calls: [{ id: 'private-id', name: 'page', arguments: { size: 75, fixture: 'private-value' } }]
    },
    { before: api(100), after: api(40) },
    { before: api(100), after: api(100, '/private-moved') },
    { before: list(100), after: list(100), calls: [] }
  ]
  const replies = run([init(), ready, ...cases.map((item, i) => impactCall(i + 1, item))]).slice(1)
  assert.deepEqual(replies.map(r => r.result.structuredContent.status), ['block', 'risk', 'review', 'clear'])
  assert.equal(replies[0].result.structuredContent.summary.regressions, 1)
  assert.equal(replies[1].result.structuredContent.summary.uncovered, 1)
  assert.equal(replies[2].result.structuredContent.review[0].reason, 'operation_identity_changed')
  for (const [i, { result }] of replies.entries()) {
    const { report } = analyseImpact(cases[i])
    assert.deepEqual(result.structuredContent, report)
    assert.deepEqual(JSON.parse(result.content[0].text), report)
    assert.equal(report.executed, false)
    assert.equal(report.billable, false)
    assert.doesNotMatch(JSON.stringify(result), /private-|inputSchema|arguments|candidates|proposed_arguments/)
  }
})

test('release impact refuses action flags, malformed calls and paginated inputs, then recovers', () => {
  const { before, after } = sample
  const bad = [
    { before }, { before, after: { ...after, nextCursor: 'private-page' } },
    { before, after, allow: {} }, { before, after, execute: true }, { before, after, draft: true },
    { before, after, calls: [{ name: 'missing', id: 'private-id', arguments: null }] },
    { before, after, calls: [{ ...sample.calls[0], execute: true }] },
    { before, after, calls: Array(2).fill(sample.calls[0]) },
    { before, after, calls: Array.from({ length: 51 }, (_, i) => ({ ...sample.calls[0], id: String(i) })) }
  ]
  const replies = run([init('2025-03-26'), ready, ...bad.map((args, i) => impactCall(i + 1, args)),
    impactCall('last', { before, after })])
  assert.equal(replies.length, bad.length + 2)
  for (const reply of replies.slice(1, -1)) {
    assert.equal(reply.result.isError, true)
    assert.doesNotMatch(JSON.stringify(reply), /private-|synthetic-/)
  }
  const last = replies.at(-1).result
  assert.equal('structuredContent' in last, false)
  assert.equal(JSON.parse(last.content[0].text).status, 'risk')
})

const projectCall = (id, args) => rpc(id, 'tools/call', { name: 'review_project_changes', arguments: args })
const pair = { path: 'private-folder/private-page.json', ...sample }
const projectKeys = ['status', 'files', 'addedFiles', 'removedFiles', 'compared', 'added', 'removed',
  'passing', 'regressions', 'uncovered', 'covered', 'review', 'candidates']

test('project review returns only status and numeric counts across files and protocol revisions', () => {
  const cases = [
    { files: [pair, { path: 'private-added.json', after: list(20) }, { path: 'private-gone.json', before: list(10) }] },
    { files: [{ ...pair, before: api(100), after: api(50), calls: [] }] },
    { files: [{ ...pair, before: api(100), after: api(100, '/private-other'), calls: [] }] },
    { files: [{ ...pair, after: pair.before }] }
  ]
  for (const version of ['2025-03-26', '2025-11-25']) {
    const replies = run([init(version), ready, ...cases.map((args, i) => projectCall(i + 1, args))]).slice(1)
    assert.equal(replies.length, cases.length)
    assert.deepEqual(replies.map(r => JSON.parse(r.result.content[0].text).status),
      ['block', 'risk', 'review', 'clear'])
    for (const [i, { result }] of replies.entries()) {
      const { status, summary } = analyseProject(cases[i]).report
      const counts = JSON.parse(result.content[0].text)
      assert.deepEqual(counts, { status, ...summary })
      assert.deepEqual(Object.keys(counts).sort(), [...projectKeys].sort())
      for (const key of projectKeys.slice(1)) assert.ok(Number.isSafeInteger(counts[key]) && counts[key] >= 0)
      const expected = { content: [{ type: 'text', text: JSON.stringify(counts) }] }
      if (version >= '2025-06-18') expected.structuredContent = counts
      assert.deepEqual(result, expected)
      assert.doesNotMatch(JSON.stringify(result), /private-|synthetic-|large|page|size|arguments|draft|schema/i)
    }
  }
})

test('project review refuses unsafe paths, malformed files and requests for drafts, then recovers', () => {
  const files = [pair]
  const invalid = [
    null, {}, { files: [] }, { files, allow: {} }, { files, draft: true }, { files, execute: true },
    { files, existing: {} }, { files: [{ ...pair, out: 'private-out' }] },
    { files: [pair, { ...pair, path: 'PRIVATE-folder/private-page.json' }] },
    { files: [{ path: 'private-empty.json' }] },
    { files: [{ ...pair, path: '../private-path.json' }] },
    { files: [{ ...pair, before: { ...sample.before, nextCursor: 'private-more' } }] },
    { files: [{ ...pair, calls: [sample.calls[0], sample.calls[0]] }] },
    { files: [{ ...pair, calls: [{ ...sample.calls[0], submit: true }] }] },
    { files: [{ path: pair.path, after: sample.after, calls: sample.calls }] },
    { files: Array.from({ length: 26 }, (_, i) => ({ ...pair, path: 'private-' + i + '.json' })) }
  ]
  const replies = run([init(), ready, ...invalid.map((args, i) => projectCall(i + 1, args)),
    projectCall('last', { files })])
  assert.equal(replies.length, invalid.length + 2)
  for (const { result } of replies.slice(1, -1)) {
    assert.equal(result.isError, true)
    assert.equal('structuredContent' in result, false)
    assert.doesNotMatch(JSON.stringify(result), /private-|synthetic-|large|page|size|arguments|draft/i)
  }
  assert.equal(replies.at(-1).result.structuredContent.regressions, 1)
})
