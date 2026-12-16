import { replaySavedCalls } from './replay-calls.mjs'

const object = properties => ({
  type: 'object', properties, required: Object.keys(properties), additionalProperties: false
})

const toolList = description => ({
  type: 'object',
  description,
  required: ['tools'],
  properties: {
    tools: {
      type: 'array',
      maxItems: 64,
      description: 'Include all tools in this version, with unique names and no pending page.',
      items: {
        type: 'object',
        required: ['name', 'inputSchema'],
        properties: {
          name: { type: 'string', description: 'Exact tool name used to match examples in this version.' },
          inputSchema: { type: 'object', description: 'JSON Schema for the tool arguments. Unsupported rules may require manual review.' }
        }
      }
    }
  }
})
const label = { type: 'string', pattern: '^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,63}$' }

export const tool = {
  name: 'replay_saved_calls',
  description: 'Find which example calls would break after an MCP input schema change. Compare two complete tools/list results and up to 50 synthetic calls locally. Flags regressions, invalid baselines and rules needing review. No execution, network access or charge.',
  annotations: {
    readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false
  },
  inputSchema: object({
    before: toolList('Complete public MCP tools/list result before the change.'),
    after: toolList('Complete proposed MCP tools/list result. Include additions and omit removed tools.'),
    calls: {
      type: 'array',
      minItems: 1,
      maxItems: 50,
      description: 'Synthetic calls to validate against both versions without executing them.',
      items: object({
        id: { ...label, description: 'Unique short label for this example in the report.' },
        name: { ...label, description: 'Exact tool name the caller used before the change.' },
        arguments: { type: 'object', description: 'Synthetic argument values only. Omit logs, personal data and credentials.' }
      })
    }
  })
}

export function replay(input) {
  // The shared engine also supports bare arrays in the CLI. MCP requires tools/list objects.
  if (!Array.isArray(input?.before?.tools) || !Array.isArray(input?.after?.tools)) {
    throw new TypeError('Expected two complete tools/list results.')
  }
  return replaySavedCalls(input)
}
