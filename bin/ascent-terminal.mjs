#!/usr/bin/env node
import { readFileSync } from 'node:fs'

const help = [
  'ascent-terminal [serve]                    Local MCP server over stdio (default)',
  'ascent-terminal impact BEFORE.json AFTER.json [--calls CALLS.json] [--summary]',
  'ascent-terminal project --before DIR --after DIR [--calls DIR] [--summary]',
  'ascent-terminal --version',
  'Use --summary for status and counts. Check status even on exit 0.',
  'Review options and limits at https://github.com/mrpacstar2-oss/ascent-terminal/blob/main/NPX.md'
].join('\n')

const [action, ...args] = process.argv.slice(2)
if (Number(process.versions.node.split('.')[0]) < 20) {
  console.error('Ascent Terminal requires Node.js 20 or newer.')
  process.exitCode = 2
} else if (action === 'impact' || action === 'project') {
  process.argv.splice(2, 1)
  if (action === 'impact') await import('../impact.mjs')
  else await import('../project.mjs')
} else if (action === undefined || (action === 'serve' && !args.length)) {
  await import('../server.mjs')
} else if ((action === '--help' || action === '-h') && !args.length) {
  console.log(help)
} else if (action === '--version' && !args.length) {
  console.log(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version)
} else {
  console.error(help)
  process.exitCode = 2
}
