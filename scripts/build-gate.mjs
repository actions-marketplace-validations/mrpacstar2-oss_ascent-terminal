// Build the two offline copies from the reviewed, dependency-free modules.
// Usage: node scripts/build-gate.mjs [--check]
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

const url = path => new URL('../' + path, import.meta.url)
const read = path => readFileSync(url(path), 'utf8').replaceAll('\r\n','\n')
const check = process.argv.includes('--check')
const gate = read('gate.mjs')
const imports = source => source.split('\n').filter(line => line.startsWith('import '))
const strip = source => source.split('\n').filter(line => !line.startsWith('import ')).join('\n')
const chunks = [
  '#!/usr/bin/env node',
  '// Ascent Terminal: offline contract gate. Built with build-gate.mjs.',
  ...imports(gate).filter(line => line.includes("'node:")),
  ''
]
for (const file of ['check-flat','replay-calls','coverage','providers','openapi','impact']) {
  const path = 'local-mcp/' + file + '.mjs'
  const code = strip(read(path))
  const names = [...code.matchAll(/^export (?:async )?function (\w+)/gm)].map(m => m[1]).join(', ')
  if (!names) throw new Error('Missing exports for ' + path)
  const bindings = '{ ' + names + ' }'
  chunks.push('// ' + path, 'const ' + bindings + ' = (() => {', code.replace(/^export /gm,''),
    'return ' + bindings, '})()', '')
}
chunks.push('// gate.mjs', strip(gate).replace(/^#!.*\n/, '').replace('const STANDALONE = false', 'const STANDALONE = true'))
const script = chunks.join('\n')
const digest = createHash('sha256').update(script).digest('hex') + '  ascent-gate.mjs\n'
for (const dir of ['standalone', 'skills/ascent-gate/scripts']) {
  for (const [suffix, content] of [['', script], ['.sha256', digest]]) {
    const path = dir + '/ascent-gate.mjs' + suffix
    if (!check) writeFileSync(url(path), content)
    else if (read(path) !== content) throw new Error('Regenerate ' + path + ' with node scripts/build-gate.mjs')
  }
}
