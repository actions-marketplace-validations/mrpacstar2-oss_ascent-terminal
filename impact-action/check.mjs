import { spawnSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const { ASCENT_BEFORE: before, ASCENT_AFTER: after, ASCENT_CALLS: calls, GITHUB_OUTPUT: outputs } = process.env
const fields = ['compared', 'added', 'removed', 'passing', 'regressions', 'uncovered', 'covered', 'review']

function summarize() {
  if (!before || !after || !outputs || !process.versions.node.startsWith('24.')) throw Error()
  const cli = fileURLToPath(new URL('../impact.mjs', import.meta.url))
  const args = [cli, before, after, '--summary']
  if (calls) args.push('--calls', calls)
  const result = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 90000, maxBuffer: 16384 })
  if (result.status !== 0 || result.error) throw Error()

  // Never print raw CLI output or copy declaration names into a workflow command.
  const s = JSON.parse(result.stdout)
  if (fields.some(k => !Number.isSafeInteger(s[k]) || s[k] < 0)) throw Error()
  const expected = s.removed || s.regressions ? 'block'
    : s.review ? 'review' : s.uncovered || s.covered ? 'risk' : 'clear'
  if (s.status !== expected) throw Error()
  const lines = ['status=' + expected, ...fields.map(k => k + '=' + s[k])]
  appendFileSync(outputs, lines.join('\n') + '\n')
  console.log('Ascent release impact · ' + lines.join(' · '))
  if (expected === 'block') {
    console.log('::error::Removed declaration or saved call regression. Review the change locally.')
    process.exitCode = 1
  } else if (expected === 'risk' || expected === 'review') {
    console.log('::warning::Advisory only. Inspect changed input rules or unresolved declarations locally.')
  } else {
    console.log('No break detected within the supported request checks. Runtime behavior was not tested.')
  }
}

try {
  summarize()
} catch {
  if (outputs) {
    try { appendFileSync(outputs, 'status=error\n') } catch {}
  }
  console.log('::error::No usable comparison. Check Node.js 24, both JSON snapshots and optional calls.')
  process.exitCode = 2
}
