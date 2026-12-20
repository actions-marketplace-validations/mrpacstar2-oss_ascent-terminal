// Read raw, bounded Git objects. Never check out, apply filters or fetch missing objects.
import {spawnSync} from 'node:child_process'
import {dirname} from 'node:path'

export const FILE_LIMIT = 2 * 1024 * 1024
export const CALLS_LIMIT = 128 * 1024
export const oid = value => typeof value === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value)
function requireInput(ok, code = 'GIT_INPUT') {
  if (!ok) throw Object.assign(new Error('Invalid or unavailable local object.'), {code})
}

// Match gate.mjs, including its Windows spelling and device restrictions.
function fitsName(name) {
  return name.length <= 200 && name.endsWith('.json') && name.split('/').length <= 8 &&
    name.split('/').every(part => /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(part) &&
      !part.endsWith('.') && !/^(?:aux|con|prn|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))
}
export function gitPath(raw) {
  requireInput(typeof raw === 'string', 'PATH')
  const name = raw.replaceAll('\\', '/').replace(/^\.\//, '')
  requireInput(fitsName(name), 'PATH')
  return name
}

// Decode strictly before trusting keys. JSON.parse alone silently shadows duplicates.
export function decode(bytes, max = FILE_LIMIT) {
  requireInput(bytes.length >= 2 && bytes.length <= max, 'JSON')
  try {
    const text = new TextDecoder('utf-8', {fatal: true}).decode(bytes)
    const doc = JSON.parse(text, (_, value) => {
      requireInput(typeof value !== 'number' || Number.isFinite(value))
      return value
    })
    const stack = []
    for (const [token] of text.matchAll(/"(?:\\.|[^"\\])*"\s*:?|[{}[\]]/g)) {
      if (token === '{' || token === '[') {
        requireInput(stack.length < 41)
        stack.push(token === '{' ? new Set() : null)
      } else if (token === '}' || token === ']') stack.pop()
      else if (token.endsWith(':')) {
        const keys = stack.at(-1), name = JSON.parse(token.slice(0,-1))
        requireInput(keys && !keys.has(name))
        keys.add(name)
      }
    }
    return doc
  } catch { requireInput(false, 'JSON') }
}

export function git(args, maxBuffer = 4096) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)))
  Object.assign(env, {
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CEILING_DIRECTORIES: dirname(process.cwd()),
    GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: ''
  })
  const r = spawnSync('git', [
    '--no-pager','--no-optional-locks','--no-replace-objects','--no-lazy-fetch','--literal-pathspecs',
    '-c','core.fsmonitor=false','-c','protocol.allow=never',...args
  ], {env, shell:false, windowsHide:true, timeout:10000, maxBuffer, stdio:['ignore','pipe','pipe']})
  requireInput(!r.error && r.status === 0 && r.stdout.length <= maxBuffer, 'GIT')
  return r.stdout
}

export function root() {
  const here = git(['rev-parse','--is-inside-work-tree','--show-prefix']).toString()
  requireInput(/^true\r?\n\r?\n$/.test(here), 'GIT')
}
export function commit(ref) {
  requireInput(ref === 'HEAD' || oid(ref))
  const hash = git(['rev-parse','--verify',ref+'^{commit}']).toString().trim()
  requireInput(oid(hash) && (ref === 'HEAD' || ref === hash))
  return hash
}
export function lookup(tree, path) {
  requireInput(typeof path === 'string' && fitsName(path))
  const staged = tree === 'index'
  requireInput(staged || oid(tree))
  const rows = git(staged ? ['ls-files','--stage','-z','--',path] :
    ['ls-tree','-z',tree,'--',path]).toString('utf8').split('\0')
  if (rows.length === 1 && rows[0] === '') return null
  requireInput(rows.length === 2 && rows[1] === '')
  const [meta, actual, ...rest] = rows[0].split('\t')
  requireInput(!rest.length && actual === path)
  const fields = meta.split(' ')
  requireInput(fields.length === 3 && ['100644','100755'].includes(fields[0]))
  requireInput(staged ? fields[2] === '0' : fields[1] === 'blob')
  const hash = fields[staged ? 1 : 2]
  requireInput(oid(hash))
  return hash
}
export function blob(hash, max = FILE_LIMIT) {
  requireInput(oid(hash))
  const size = Number(git(['cat-file','-s',hash]).toString())
  requireInput(Number.isSafeInteger(size) && size > 1 && size <= max, 'SIZE')
  const data = git(['cat-file','blob',hash], max)
  requireInput(data.length === size)
  return decode(data, max)
}

// Discovery only visits regular HEAD blobs with declaration-like names.
// Fail on an incomplete listing rather than picking an arbitrary first match.
export function tracked(tree) {
  requireInput(oid(tree))
  const list = git(['ls-tree','-r','-z',tree], 2 * 1024 * 1024).toString('utf8')
  const selected = []
  for (const row of list.split('\0')) {
    const [meta, path, ...rest] = row.split('\t')
    if (!path || rest.length || !fitsName(path)) continue
    if (/(^|\/)(?:node_modules|coverage|dist|vendor|examples?|fixtures?|tests?|contracts-calls)\//i.test(path)) continue
    if (!/(^|\/)(?:tools?|tools[-_.]?list|mcp|openapi|functions?|schemas?|declarations?|definitions?)(?:[_.-][\w.-]+)?\.json$/i.test(path)) continue
    const [mode,type,hash] = meta.split(' ')
    if (!['100644','100755'].includes(mode) || type !== 'blob' || !oid(hash)) continue
    requireInput(selected.length < 12, 'DISCOVERY')
    selected.push({path,hash})
  }
  return selected
}
