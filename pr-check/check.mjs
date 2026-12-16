#!/usr/bin/env node
// Local Ascent pull request checker. Node.js 20+. No dependencies, HTTP or tool execution.
import { createHash } from 'node:crypto'
import { constants, lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { isDeepStrictEqual } from 'node:util'

const home = dirname(fileURLToPath(import.meta.url))
const runner = join(home, 'ascent.mjs')
const expected = '4ce66d7b916459f8c81ba2fe4bfb22f906946b2584c7becf992c4bf24a9f5166'
const maxBytes = 256 * 1024
const usage = [
  'Ascent PR check · Node.js 20+',
  'node check.mjs --example passing|breaking [--json report.json] [--junit report.xml]',
  'node check.mjs --after proposed.json [--before tools.json] [--calls calls.json]',
  '               [--json report.json] [--junit report.xml]',
  'Defaults are tools.json and calls.json next to check.mjs. Explicit paths use the current directory.',
  'Use new filenames. Exit 0 pass, 1 regression, 2 invalid input or output, 3 manual review.'
].join('\n')

class InputError extends Error {}
function stop(reason) { throw new InputError(reason) }

function parse(args) {
  const opts = Object.create(null)
  for (let i=0; i<args.length; i+=2) {
    const key=args[i], value=args[i+1]
    if (!['--before','--after','--calls','--example','--json','--junit'].includes(key) ||
        key in opts || !value?.trim() || value.startsWith('--')) stop('Invalid or repeated option. See --help.')
    opts[key] = value
  }
  const example=opts['--example']
  if (example) {
    if (!['passing','breaking'].includes(example) || opts['--after'] || opts['--calls'] || opts['--before'])
      stop('Choose either a built-in example or your own files. See --help.')
  } else if (!opts['--after']) stop('Supply --after or --example. See --help.')
  return {
    example,
    before: opts['--before'] || join(home,'tools.json'),
    after: example ? join(home,'examples',example+'.json') : opts['--after'],
    calls: opts['--calls'] || join(home,'calls.json'),
    json: opts['--json'], junit: opts['--junit']
  }
}

const key = path => process.platform === 'win32' ? path.toLowerCase() : path
function read(path, kind) {
  try {
    const full = resolve(path)
    const stat = lstatSync(full)
    if (!stat.isFile() || !stat.size || stat.size > maxBytes || key(realpathSync(full)) !== key(full)) throw Error()
    const bytes = readFileSync(full,{flag:constants.O_RDONLY | (constants.O_NOFOLLOW || 0)})
    if (bytes.length !== stat.size) throw Error()
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes),(_key,value)=>{
      if (typeof value==='number' && !Number.isFinite(value)) throw Error()
      return value
    })
  } catch { stop('Check '+kind+'. Use a regular UTF-8 JSON file up to 256 KiB without symbolic links.') }
}

function outputs({json,junit}) {
  const seen=new Set()
  for (const path of [json,junit].filter(Boolean)) {
    const full = resolve(path)
    const target = key(join(realpathSync(dirname(full)),basename(full)))
    if (seen.has(target) || lstatSync(full,{throwIfNoEntry:false})) stop('Use separate new report paths. Existing files are never overwritten.')
    seen.add(target)
  }
}

// Only print known rule labels and call positions. Detailed local JSON can contain aliases and field paths.
const rules = new Set(['type','enum','const','required','maximum','minimum','maxLength','minLength',
  'maxItems','minItems','additionalProperties','tool_missing','unsupported_schema','invalid_schema',
  'review_limit','number_precision'])
function reason(result) {
  const source=result.status==='baseline_invalid' || result.before.status==='unknown' ? result.before : result.after
  const codes=[...new Set(source.issues.map(issue=>issue.code).filter(code=>rules.has(code)))]
  const action = {
    block: 'Restore support for this saved call or plan an explicit migration',
    baseline_invalid: 'Repair the example against the original tools first',
    review: 'Review unsupported constraints with your adapter'
  }[result.status]
  return action + (codes.length ? ' (' + codes.join(', ') + ')' : '')
}

function junit(report) {
  const s=report.summary
  const tests = report.results.map((row,i) => {
    const tag=row.status==='block' ? 'failure' : 'error'
    const detail=row.status==='pass' ? '' : '<'+tag+' message="'+reason(row)+'"/>'
    return '  <testcase classname="ascent.saved_calls" name="call '+(i+1)+'">'+detail+'</testcase>'
  })
  return ['<?xml version="1.0" encoding="UTF-8"?>',
    '<testsuite name="Ascent PR check" tests="'+s.total+'" failures="'+s.regressions+
    '" errors="'+(s.review+s.baselineInvalid)+'" skipped="0">',...tests,'</testsuite>',''].join('\n')
}

function check(config) {
  outputs(config)
  if (createHash('sha256').update(readFileSync(runner)).digest('hex') !== expected)
    stop('Unexpected ascent.mjs checksum. Review a fresh copy of the starter.')
  const before=read(config.before,'the baseline'), after=read(config.after,'the proposal'), calls=read(config.calls,'the calls')
  const input=JSON.stringify({before,after,calls})
  if (Buffer.byteLength(input)>maxBytes) stop('The combined replay input exceeds 256 KiB.')
  const temp=mkdtempSync(join(tmpdir(),'ascent-check-'))
  try {
    const save=(path,body)=>writeFileSync(path,body,{flag:'wx',mode:0o600})
    save(join(temp,'input.json'),input)
    const child=spawnSync(process.execPath,[runner,'replay','input.json','--json','result.json'],{
      cwd:temp, shell:false, timeout:20000, windowsHide:true, stdio:'ignore',
      env:process.platform==='win32' ? {SystemRoot:process.env.SystemRoot} : {}
    })
    if (![0,1,3].includes(child.status)) stop('Replay could not run. Check the tool lists, unique IDs and argument objects. See README.md.')
    const raw=readFileSync(join(temp,'result.json'))
    const report=JSON.parse(raw)
    if ({pass:0,block:1,review:3}[report.status] !== child.status || report.executed!==false || report.billable!==false)
      stop('Unexpected replay result.')
    if (config.json) save(config.json,raw)
    if (config.junit) save(config.junit,junit(report))
    const s=report.summary
    console.log('Ascent '+report.status+' · '+s.total+' calls, '+s.passing+' passing, '+s.regressions+
      ' regressions, '+s.baselineInvalid+' invalid at baseline, '+s.review+' needing review.')
    report.results.forEach((row,i)=>{
      if (row.status!=='pass') console.log('Call '+(i+1)+' · '+reason(row)+'.')
    })
    if (config.example==='breaking') console.log('Example only. Try --example passing to check the repair.')
    // A free draft can help with supported schema changes. No handoff on a demo,
    // a missing tool, a manual review, a bad baseline or a passing run.
    if (!config.example && s.regressions && report.results.some(row=>row.status==='block' &&
        row.after.issues.some(issue=>['required','minimum','maximum','enum','type'].includes(issue.code))) &&
        !isDeepStrictEqual(calls, [{"id":"page_75","name":"search_catalogue","arguments":{"query":"tea","pageSize":75}},{"id":"quick_search","name":"search_catalogue","arguments":{"query":"coffee"}}])) {
      console.log('Need more examples for a confirmed regression? Optional public-only migration pack draft at https://ascentterminal.com/workflows/pr-check')
      console.log('Use invented public definitions only. Never share saved calls or reports. Review price and get approval before any paid run.')
    }
    return child.status
  } finally { rmSync(temp,{recursive:true,force:true}) }
}

try {
  if (Number(process.versions.node.split('.')[0]) < 20) stop('Node.js 20 or newer is required.')
  const args=process.argv.slice(2)
  if (args.length===1 && ['--help','-h'].includes(args[0])) console.log(usage)
  else process.exitCode=check(parse(args))
} catch (error) {
  console.error('Ascent check error. '+(error instanceof InputError ? error.message : 'Check files and fresh report paths.'))
  process.exitCode=2
}
