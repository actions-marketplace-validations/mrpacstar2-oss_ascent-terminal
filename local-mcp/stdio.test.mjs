import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { replaySavedCalls } from './replay-calls.mjs'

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

test('negotiates a version, ignores notifications and advertises both local checks', () => {
  const replies = run([
    init('future'), rpc('early', 'tools/list'), ready, rpc(undefined, 'notifications/cancelled'),
    rpc('alive', 'ping'), rpc(1, 'tools/list'), rpc(2, 'prompts/list'),
    rpc(3, 'tools/call', { name: 'prepare_migration_pack', arguments: {} })
  ])
  assert.deepEqual(replies.map(x => x.id), [0, 'early', 'alive', 1, 2, 3])
  assert.equal(replies[0].result.protocolVersion, '2025-11-25')
  assert.deepEqual(replies[0].result.capabilities, { tools: {} })
  assert.equal(replies[1].error.code, -32002)
  assert.deepEqual(replies[2].result, {})
  const { tools } = replies[3].result
  assert.deepEqual(tools.map(t => t.name), ['replay_saved_calls','check_call_coverage'])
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
  fields(inputSchema)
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
