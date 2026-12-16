import { once } from 'node:events'
import { createSession, failure } from './local-mcp/protocol.mjs'

// One UTF-8 JSON-RPC message per line. Limit memory before parsing input.
const session = createSession()
const line = Buffer.alloc(512 * 1024)
const utf8 = new TextDecoder('utf-8', { fatal: true })
let used = 0
let oversized = false

function decode() {
  if (oversized) return failure(null, -32600, 'Message exceeds 512 KiB.')
  let message
  try {
    message = JSON.parse(utf8.decode(line.subarray(0, used)))
  } catch {
    return failure(null, -32700, 'Invalid JSON.')
  }
  return session(message)
}

async function flush() {
  const response = await decode()
  used = 0
  oversized = false
  if (response && !process.stdout.write(JSON.stringify(response) + '\n')) {
    await once(process.stdout, 'drain')
  }
}

// Closing the client closes the pipe. Do not print a stack trace into the protocol.
process.stdout.on('error', error => process.exit(error.code === 'EPIPE' ? 0 : 1))
for await (const chunk of process.stdin) {
  let start = 0
  while (start < chunk.length) {
    const newline = chunk.indexOf(10, start)
    const end = newline < 0 ? chunk.length : newline
    if (used + end - start > line.length) oversized = true
    if (!oversized) used += chunk.copy(line, used, start, end)
    if (newline < 0) break
    if (oversized || used) await flush()
    start = newline + 1
  }
}
if (oversized || used) await flush()
