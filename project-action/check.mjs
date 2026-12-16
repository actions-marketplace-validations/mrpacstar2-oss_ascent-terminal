import { spawnSync } from 'node:child_process'
import { appendFileSync, lstatSync, mkdtempSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const {
  ASCENT_BEFORE: before, ASCENT_AFTER: after, ASCENT_CALLS: calls,
  GITHUB_WORKSPACE: workspace, GITHUB_OUTPUT: outputs
} = process.env
const fields = ['files', 'addedFiles', 'removedFiles', 'compared', 'added', 'removed',
  'passing', 'regressions', 'uncovered', 'covered', 'review', 'candidates']

// Keep the action outside both checkouts. Only an absent final directory in a
// present checkout means an empty snapshot. A failed checkout is an error.
function checkout(input) {
  const name = /^([a-zA-Z0-9][a-zA-Z0-9_.-]{0,63})\/contracts$/.exec(input)?.[1]
  if (!name || name.endsWith('.') || !lstatSync(join(workspace, name)).isDirectory()) throw Error()
  return name
}

function directory(input) {
  const path = join(workspace, input)
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat) return null
  if (!stat.isDirectory()) throw Error()
  return path
}

function summary() {
  if (!outputs || !workspace || !process.versions.node.startsWith('24.')) throw Error()
  const base = checkout(before)
  if (base.toLowerCase() === checkout(after).toLowerCase()) throw Error()
  if (calls && calls !== base + '/contracts-calls') throw Error()
  const oldDir = directory(before)
  const newDir = directory(after)
  if (!oldDir && !newDir) throw Error()
  const examples = calls && directory(calls)
  const cli = fileURLToPath(new URL('../project.mjs', import.meta.url))
  const empty = oldDir && newDir ? null : mkdtempSync(join(tmpdir(), 'ascent-project-'))
  try {
    const args = [cli, '--before', oldDir ?? empty, '--after', newDir ?? empty]
    if (examples) args.push('--calls', examples)
    args.push('--summary')
    const result = spawnSync(process.execPath, args, {
      encoding: 'utf8', timeout: 180000, maxBuffer: 16384, windowsHide: true
    })
    if (result.status !== 0 || result.error) throw Error()
    return JSON.parse(result.stdout)
  } finally {
    if (empty) rmdirSync(empty)
  }
}

try {
  // Never forward raw CLI messages, filenames, declarations or examples.
  const s = summary()
  if (fields.some(k => !Number.isSafeInteger(s[k]) || s[k] < 0)) throw Error()
  if (s.files < 1 || s.files > 25 || s.addedFiles + s.removedFiles > s.files) throw Error()
  const expected = s.removedFiles || s.removed || s.regressions ? 'block'
    : s.review ? 'review' : s.uncovered || s.covered ? 'risk' : 'clear'
  if (s.status !== expected) throw Error()
  const lines = ['status=' + expected, ...fields.map(k => k + '=' + s[k])]
  appendFileSync(outputs, lines.join('\n') + '\n')
  console.log('Ascent project · ' + lines.join(' · '))
  if (s.uncovered) console.log('Review missing tests locally using the project guide at https://ascentterminal.com/workflows/project')
  if (expected === 'block') {
    console.log('::error::Removed file, removed declaration or saved call regression. Inspect the comparison locally.')
    process.exitCode = 1
  } else if (s.addedFiles || expected !== 'clear') {
    console.log('::warning::Advisory only. Inspect new files, changed input rules or unresolved comparisons locally.')
  } else {
    console.log('No break detected within the supported request checks. Runtime behavior was not tested.')
  }
} catch {
  if (outputs) {
    try { appendFileSync(outputs, 'status=error\n') } catch {}
  }
  console.log('::error::No usable comparison. Check Node.js 24, both checkouts, JSON limits and optional base calls.')
  process.exitCode = 2
}
