import { assessCoverage } from './coverage.mjs'
import { analyseImpact } from './impact.mjs'
import { analyseProject } from './project.mjs'
import { tool, replay } from './tool.mjs'

const versions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
const serverInfo = { name: 'ascent-terminal-replay', version: '1.3.0' }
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
const tools = [tool, coverageTool, impactTool, projectTool]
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

function check(name, args) {
  if (name === projectTool.name) return projectCounts(args)
  if (name === tool.name) return replay(args)
  if (!record(args) || Object.keys(args).some(k => !['before', 'after', 'calls'].includes(k))) throw new TypeError()
  return name === impactTool.name ? impactReport(args) : assessCoverage(args)
}

export function createSession() {
  let version
  let ready = false
  return message => {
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
      const report = check(params.name, params.arguments)
      const result = { content: [{ type: 'text', text: JSON.stringify(report) }] }
      if (version >= '2025-06-18') result.structuredContent = report
      return success(id, result)
    } catch (error) {
      if (!(error instanceof TypeError)) return failure(id, -32603, 'Local check failed.')
      let text = 'Provide complete before and after tools/list objects and 1 to 50 synthetic calls with unique short IDs, tool names and argument objects. Keep input within 256 KiB, 24 levels and 16,000 values.'
      if (params.name === coverageTool.name) text = 'Use before and after tools lists and 0 to 50 synthetic calls.'
      if (params.name === impactTool.name) text = 'Provide complete before and after OpenAPI JSON or tool declarations. Optionally include up to 50 synthetic calls with unique short IDs, tool names and argument objects.'
      if (params.name === projectTool.name) text = 'Supply 1 to 25 distinct relative .json paths in files. Include before, after or both as inline declarations. Use up to 50 synthetic calls per baseline.'
      return success(id, { isError: true, content: [{ type: 'text', text }] })
    }
  }
}
