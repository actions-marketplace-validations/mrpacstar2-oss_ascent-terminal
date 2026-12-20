import { reviewForAgent } from '../workflow/assessment.mjs'
import { assessCoverage } from './coverage.mjs'
import { analyseImpact } from './impact.mjs'
import { analyseProject, prepareProjectDraft } from './project.mjs'
import { verifyMigrationPack } from './pack-import.mjs'
import { tool, replay } from './tool.mjs'

const versions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
const serverInfo = { name: 'ascent-terminal-replay', version: '1.6.0' }
const record = x => x !== null && typeof x === 'object' && !Array.isArray(x)
const success = (id, result) => ({ jsonrpc: '2.0', id, result })
export const failure = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } })

const coverageTool = structuredClone(tool)
coverageTool.name = 'check_call_coverage'
coverageTool.description = 'Check flat tool changes for rejection patterns missed by saved synthetic calls. Returns the affected names and rules without argument values. No tool invocation, network or charge.'
coverageTool.inputSchema.properties.calls.minItems = 0
coverageTool.inputSchema.properties.calls.description = 'Up to 50 synthetic requests. Use an empty array to start an inventory of new boundaries.'

const declarations = description => ({
  description,
  anyOf: [{ type: 'object' }, { type: 'array', items: { type: 'object' }, maxItems: 64 }]
})
const impactTool = {
  name: 'review_release_impact',
  description: 'Compare flat request schemas before a release. Accepts OpenAPI 3.0/3.1 JSON, MCP, OpenAI, Anthropic and Gemini declarations. Report removed tools, regressions, untested changes and cases for review. Local only. No execution, network access or charge.',
  annotations: { ...tool.annotations },
  inputSchema: {
    type: 'object', required: ['before', 'after'], additionalProperties: false,
    properties: {
      before: declarations('Complete baseline OpenAPI document or tool declarations. Omit messages and credentials.'),
      after: declarations('Complete proposed OpenAPI document or tool declarations. Match by operationId or tool name.'),
      calls: structuredClone(coverageTool.inputSchema.properties.calls)
    }
  }
}
const projectTool = {
  name: 'review_project_changes',
  description: 'Compare up to 25 public or synthetic declaration files by relative path. Returns only status and counts. Supply documents inline. No file reads, network requests, draft creation, tool execution or charges.',
  annotations: { ...tool.annotations },
  inputSchema: {
    type: 'object', required: ['files'], additionalProperties: false,
    properties: {
      files: {
        type: 'array', minItems: 1, maxItems: 25,
        description: 'One entry per distinct JSON path. Keep the whole JSON-RPC line within 512 KiB.',
        items: {
          type: 'object', required: ['path'], additionalProperties: false,
          anyOf: [{ required: ['before'] }, { required: ['after'] }],
          properties: {
            path: {
              type: 'string', maxLength: 200,
              pattern: '^(?:[A-Za-z0-9][A-Za-z0-9_.-]{0,63}/){0,7}[A-Za-z0-9][A-Za-z0-9_.-]{0,58}\\.json$',
              description: 'Unique relative .json label, up to eight slash-separated parts. No device names or trailing dots.'
            },
            before: declarations('Complete baseline declaration. Omit only for a new file.'),
            after: declarations('Complete proposed declaration. Omit only for a removed file.'),
            calls: structuredClone(coverageTool.inputSchema.properties.calls)
          }
        }
      }
    }
  }
}
const fileSchema = projectTool.inputSchema.properties.files
const actor = 'ascentterminal/ai-tool-migration-test-generator'
const cap = 0.49
const closed = (properties, required = Object.keys(properties)) =>
  ({ type: 'object', properties, required, additionalProperties: false })
const singleRow = schema => ({ anyOf: [schema, { type: 'array', minItems: 1, maxItems: 1, items: schema }] })
const resultItem = {
  type: 'object', required: ['format', 'schemaDigest', 'toolCount', 'caseCount', 'tests', 'results'],
  properties: {
    format: { const: 'ascent-migration/1' },
    schemaDigest: { type: 'string', pattern: '^[0-9a-f]{64}$' },
    toolCount: { type: 'integer', minimum: 1, maximum: 10 },
    caseCount: { type: 'integer', minimum: 1, maximum: 240 },
    results: { type: 'array', minItems: 1, maxItems: 10, items: { type: 'object' } },
    tests: { type: 'array', minItems: 1, maxItems: 240, items: { type: 'object' } }
  }
}
const changes = closed({
  changes: { type: 'array', minItems: 1, maxItems: 10,
    items: closed({ before: { type: 'object' }, after: { type: 'object' } }) }
})
const draftSchema = {
  type: 'object', required: ['status', 'schemaDigest', 'proposed_arguments'], additionalProperties: false,
  properties: {
    status: { const: 'draft' }, schemaDigest: resultItem.properties.schemaDigest,
    approved: { const: false }, billable: { const: false }, executed: { const: false },
    requires_spending_permission: { const: true }, price_usd: { const: cap },
    server: { const: 'https://mcp.apify.com?tools=actors' }, tool: { const: 'call-actor' },
    listing: { const: 'https://apify.com/' + actor }, guidance: { type: 'string' }, unit: { type: 'string' },
    proposed_arguments: closed({ actor: { const: actor }, input: changes,
      callOptions: closed({ maxTotalChargeUsd: { const: cap } }) })
  }
}
const batchTool = {
  name: 'prepare_project_batch',
  description: 'Draft one unsubmitted public migration test batch for uncovered changes. Returns selected schemas. No submission, permission to spend or charge.',
  annotations: { ...tool.annotations },
  inputSchema: closed({
    files: structuredClone(fileSchema),
    allow: {
      description: 'Confirm that every selected declaration and value is public. This does not authorize spending.',
      ...closed({
        publicSchemas: { type: 'boolean', const: true, description: 'Only true permits a public draft.' },
        selections: {
          description: 'One to ten exact file and tool selections with distinct names and missing tests.',
          type: 'array', minItems: 1, maxItems: 10,
          items: closed({
            path: structuredClone(fileSchema.items.properties.path),
            name: { type: 'string', pattern: '^[A-Za-z][A-Za-z0-9_-]{0,47}$',
              description: 'Exact tool name or operationId from the selected file.' }
          })
        }
      })
    },
    existing: {
      description: 'Optional previous local draft or one migration dataset item. Used only to detect duplicate inputs.',
      anyOf: [draftSchema, singleRow(resultItem)]
    }
  }, ['files', 'allow'])
}
const verifyTool = {
  name: 'verify_migration_result',
  description: 'Replay one existing migration result against its trusted original input. Returns counts only. No drafts, submissions, file reads or charges.',
  annotations: { ...tool.annotations },
  inputSchema: closed({
    input: {
      description: 'Exact original changes or local draft, supplied inline. Keep the full JSON-RPC line within 512 KiB.',
      anyOf: [changes, draftSchema]
    },
    result: {
      description: 'One ascent-migration/1 item or a single-row JSON dataset. Use the offline CLI for larger exports.',
      ...singleRow(resultItem)
    }
  })
}
const consumerTool = {
  name:'review_consumer_impact',
  description:'Map synthetic requests to affected consumers. Returns aliases, statuses and a verified repair suggestion for a single narrowed integer maximum. Inline data only. No files, execution or policy checks.',
  annotations:{...tool.annotations},
  inputSchema:closed({
    ...structuredClone(impactTool.inputSchema.properties),
    owners: {
      type:'object', description:'Optional map from saved call IDs to consumer and team aliases. Never include contact details.',
      maxProperties:50,
      additionalProperties:closed({
        consumer:{type:'string',description:'Short consumer alias, up to 64 characters.'},
        owner:{type:'string',description:'Short team alias, up to 64 characters.'}
      })
    }
  },['before','after','calls'])
}
const tools = [tool, coverageTool, impactTool, projectTool, batchTool, verifyTool, consumerTool]
const label = new RegExp(tool.inputSchema.properties.calls.items.properties.id.pattern)

function impactReport(args) {
  // The engine can skip unmatched calls. Validate every call at the protocol boundary.
  if (args.calls !== undefined && (!Array.isArray(args.calls) || args.calls.length > 50 ||
      args.calls.some(c => !record(c) || Object.keys(c).length !== 3 ||
        typeof c.id !== 'string' || !label.test(c.id) || typeof c.name !== 'string' ||
        !label.test(c.name) || !record(c.arguments)))) throw new TypeError()
  // Keep examples, normalized schema pairs and candidate inputs out of the client's transcript.
  return analyseImpact(args).report
}

function projectCounts(args) {
  // Never forward per-file records, examples, public selections or future report metadata.
  const { status, summary } = analyseProject(args).report
  if (!['clear', 'risk', 'review', 'block'].includes(status)) throw new TypeError()
  const counts = { status }
  for (const key of ['files', 'addedFiles', 'removedFiles', 'compared', 'added', 'removed',
    'passing', 'regressions', 'uncovered', 'covered', 'review', 'candidates']) {
    if (!Number.isSafeInteger(summary[key]) || summary[key] < 0) throw new TypeError()
    counts[key] = summary[key]
  }
  return counts
}

function expectKeys(value, required, optional = []) {
  if (!record(value) || !required.every(k => Object.hasOwn(value, k)) ||
      Object.keys(value).some(k => !required.includes(k) && !optional.includes(k))) throw new TypeError()
}

function checkDraft(draft) {
  // Neither a supplied prior draft nor a future engine change can override the destination or cap.
  expectKeys(draft, draftSchema.required, Object.keys(draftSchema.properties))
  for (const [key, value] of Object.entries(draft)) {
    const field = draftSchema.properties[key]
    if (Object.hasOwn(field, 'const') && field.const !== value ||
        field.type === 'string' && typeof value !== 'string') throw new TypeError()
  }
  const args = draft.proposed_arguments
  expectKeys(args, ['actor', 'input', 'callOptions'])
  expectKeys(args.input, ['changes'])
  expectKeys(args.callOptions, ['maxTotalChargeUsd'])
  if (!/^[0-9a-f]{64}$/.test(draft.schemaDigest) ||
      args.actor !== actor || args.callOptions.maxTotalChargeUsd !== cap) throw new TypeError()
}

async function prepareBatch(args) {
  expectKeys(args, ['files', 'allow'], ['existing'])
  if (args.existing !== undefined) {
    if (args.existing?.status === 'draft') checkDraft(args.existing)
    else {
      const row = Array.isArray(args.existing) && args.existing.length === 1 ? args.existing[0] : args.existing
      if (row?.format !== 'ascent-migration/1' || !Array.isArray(row.results) ||
          !Number.isSafeInteger(row.toolCount) || row.toolCount < 1 || row.toolCount > 10 ||
          row.results.length !== row.toolCount || row.status === 'draft') throw new TypeError()
    }
  }
  const project = analyseProject({ files: args.files })
  const { status, draft } = await prepareProjectDraft(project, args.allow, args.existing)
  if (draft) {
    checkDraft(draft)
    if (status !== 'ready' || draft.approved !== false || draft.billable !== false || draft.executed !== false ||
        draft.requires_spending_permission !== true || draft.price_usd !== cap ||
        draft.tool !== 'call-actor' || draft.server !== 'https://mcp.apify.com?tools=actors') throw new TypeError()
  } else if (status === 'ready') throw new TypeError()
  // No project records, file paths, saved calls, prior content or examples in the response.
  return { status, draft, approved: false, billable: false, executed: false }
}

function verifyCounts(args) {
  expectKeys(args, ['input', 'result'])
  if (args.input?.status === 'draft') checkDraft(args.input)
  const { toolCount, caseCount, unconfirmedPairs, batches } = verifyMigrationPack(args.input, args.result)
  const counts = { toolCount, caseCount, unconfirmedPairCount: unconfirmedPairs.length, batchCount: batches.length }
  if (!Object.values(counts).every(n => Number.isSafeInteger(n) && n >= 0)) throw new TypeError()
  return counts
}

function check(name, args) {
  if (name === consumerTool.name) return reviewForAgent(args)
  if (name === batchTool.name) return prepareBatch(args)
  if (name === verifyTool.name) return verifyCounts(args)
  if (name === projectTool.name) return projectCounts(args)
  if (name === tool.name) return replay(args)
  if (!record(args) || Object.keys(args).some(k => !['before', 'after', 'calls'].includes(k))) throw new TypeError()
  return name === impactTool.name ? impactReport(args) : assessCoverage(args)
}

export function createSession() {
  let version
  let ready = false
  return async message => {
    if (!record(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string' ||
        Object.hasOwn(message, 'result') || Object.hasOwn(message, 'error')) {
      return failure(null, -32600, 'Invalid request.')
    }
    const { id, method, params = {} } = message
    if (!Object.hasOwn(message, 'id')) {
      if (method === 'notifications/initialized' && version && record(params)) ready = true
      return // Notifications never have a response.
    }
    if (typeof id !== 'string' && !Number.isSafeInteger(id)) {
      return failure(null, -32600, 'Invalid request ID.')
    }
    if (!record(params)) return failure(id, -32602, 'Expected object parameters.')
    if (method === 'ping') return success(id, {})
    if (method === 'initialize') {
      if (version) return failure(id, -32600, 'Session already initialized.')
      if (typeof params.protocolVersion !== 'string' || !record(params.capabilities) ||
          typeof params.clientInfo?.name !== 'string' || typeof params.clientInfo.version !== 'string') {
        return failure(id, -32602, 'Provide protocolVersion, capabilities and clientInfo.')
      }
      version = versions.includes(params.protocolVersion) ? params.protocolVersion : versions[0]
      return success(id, { protocolVersion: version, capabilities: { tools: {} }, serverInfo })
    }
    if (!ready) return failure(id, -32002, 'Initialize the session first.')
    if (method === 'tools/list') {
      if (params.cursor !== undefined) return failure(id, -32602, 'This listing has no further pages.')
      return success(id, { tools })
    }
    if (method !== 'tools/call') return failure(id, -32601, 'Method not found.')
    if (!tools.some(t => t.name === params.name)) return failure(id, -32602, 'Unknown tool.')
    try {
      const report = await check(params.name, params.arguments)
      const result = { content: [{ type: 'text', text: JSON.stringify(report) }] }
      if (version >= '2025-06-18') result.structuredContent = report
      return success(id, result)
    } catch (error) {
      if (params.name === batchTool.name || params.name === verifyTool.name) {
        const text = params.name === batchTool.name
          ? 'Check public schema consent, exact file and tool selections, uncovered changes and previous draft or result. No draft issued.'
          : 'Verification failed. Supply the trusted original changes and one matching migration result. For large packs use node verify-pack.mjs.'
        return success(id, { isError: true, content: [{ type: 'text', text }] })
      }
      if (!(error instanceof TypeError)) return failure(id, -32603, 'Local check failed.')
      let text = 'Provide complete before and after tools/list objects and 1 to 50 synthetic calls with unique short IDs, tool names and argument objects. Keep input within 256 KiB, 24 levels and 16,000 values.'
      if (params.name === coverageTool.name) text = 'Use before and after tools lists and 0 to 50 synthetic calls.'
      if (params.name === impactTool.name) text = 'Provide complete before and after OpenAPI JSON or tool declarations. Optionally include up to 50 synthetic calls with unique short IDs, tool names and argument objects.'
      if (params.name === consumerTool.name) text = 'Provide inline declarations, synthetic calls and optional owner aliases keyed by call ID.'
      if (params.name === projectTool.name) text = 'Supply 1 to 25 distinct relative .json paths in files. Include before, after or both as inline declarations. Use up to 50 synthetic calls per baseline.'
      return success(id, { isError: true, content: [{ type: 'text', text }] })
    }
  }
}
