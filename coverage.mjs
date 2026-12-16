#!/usr/bin/env node
// Offline only. Never runs tools, contacts a service or authorises spending.
import {closeSync,constants,fstatSync,lstatSync,openSync,readFileSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {assessCoverage,prepareCoverageDraft} from './local-mcp/coverage.mjs'

const help=[
  'Ascent coverage · Node.js 20+ · Offline',
  'node coverage.mjs --before before.json --after after.json --calls calls.json [--json report.json]',
  '                  [--allow approved.json --draft draft.json [--existing result-or-draft.json]]',
  'Supply two complete tools lists and 0–50 synthetic calls. Use [] for a new baseline.',
  'For an optional local draft, independently approve only explicitly public, synthetic declarations',
  'including all field names and values. Example approval file {"publicSchemas":true,"publicAliases":["lookup"]}.',
  'The allowlist authorises preparation only. No calls, logs or credentials belong in a draft.',
  'Use fresh output paths. Reports can contain tool and field names. Keep them private.',
  'Exit 0 completed, 2 invalid input or output, 3 manual review. Use the replay checker to gate merges.'
].join('\n')
function fail(){throw Error('Invalid input or output.')}
function options(args){
  const opts=Object.create(null)
  for(let i=0;i<args.length;i+=2){
    const flag=args[i],path=args[i+1]
    if(!['--before','--after','--calls','--allow','--draft','--existing','--json'].includes(flag)||
       !path?.trim()||path.startsWith('--')||Object.hasOwn(opts,flag.slice(2)))fail()
    opts[flag.slice(2)]=path
  }
  if(!opts.before||!opts.after||!opts.calls||!!opts.draft!==!!opts.allow||opts.existing&&!opts.draft)fail()
  const paths=[opts.json,opts.draft].filter(Boolean)
  if(new Set(paths.map(p=>resolve(p).toLowerCase())).size!==paths.length)fail()
  for(const p of paths){
    try{lstatSync(p);fail()}catch(e){if(e.code!=='ENOENT')throw e}
  }
  return opts
}
function read(path,max=262144){
  let fd
  try{
    if(!lstatSync(path).isFile())fail()
    fd=openSync(path,constants.O_RDONLY|(constants.O_NOFOLLOW||0)|(constants.O_NONBLOCK||0))
    const stat=fstatSync(fd)
    if(!stat.isFile()||stat.size<1||stat.size>max)fail()
    const bytes=readFileSync(fd)
    if(bytes.length!==stat.size)fail()
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))
  }finally{if(fd!==undefined)closeSync(fd)}
}
function save(path,data){
  writeFileSync(path,JSON.stringify(data,null,2)+'\n',{flag:'wx',mode:0o600})
}
async function run(args){
  if(Number(process.versions.node.split('.')[0])<20)fail()
  if(args.length===1&&['--help','-h'].includes(args[0])){console.log(help);return 0}
  const opts=options(args)
  const data={before:read(opts.before),after:read(opts.after),calls:read(opts.calls)}
  const {report,draft}=opts.draft?await prepareCoverageDraft({
    ...data,allow:read(opts.allow,8192),existing:opts.existing?read(opts.existing,16*1024*1024):undefined
  }):{report:assessCoverage(data),draft:null}
  if(opts.json)save(opts.json,report)
  if(draft)save(opts.draft,draft)
  const s=report.summary
  console.log('Ascent coverage · '+s.compared+' flat tool pairs · '+s.calls+' saved calls · '+
    s.covered+' covered rejection patterns · '+s.uncovered+' uncovered · '+s.review+' needing review.')
  if(report.status==='review')console.log('Check unsupported or missing tools and invalid baseline examples before continuing.')
  else if(report.draftStatus==='reuse_existing')console.log('Matching prior draft or result. Review it locally before requesting more coverage.')
  else if(draft)console.log('Local draft saved. One batch capped at $0.49. Check current terms, input, price and prior runs. Separate spending approval is required.')
  else if(report.draftStatus==='size_limit')console.log('The batch exceeds 96,000 bytes. Review the allowlist before preparing a smaller batch.')
  else if(report.draftStatus==='no_approved_aliases_with_gaps')console.log('No uncovered patterns for the allowed aliases.')
  else if(s.uncovered)console.log('Add a synthetic boundary call locally and recheck. Use --help for optional draft instructions.')
  console.log('No tools invoked. No data sent. No charge.')
  return report.status==='review'||report.draftStatus==='size_limit'?3:0
}
try{process.exitCode=await run(process.argv.slice(2))}
catch{
  console.error('Check JSON inputs, allowlist, prior pack and fresh output paths. Run node coverage.mjs --help.')
  process.exitCode=2
}
