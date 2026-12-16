#!/usr/bin/env node
// Review files locally. No external requests, tool invocations, writes to the checkout or billing.
import {constants,readFileSync,openSync,closeSync,lstatSync,fstatSync,writeFileSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {analyseImpact,approvedBatch} from './local-mcp/impact.mjs'
import {prepareCoverageDraft} from './local-mcp/coverage.mjs'

const help=[
 'node impact.mjs BEFORE.json AFTER.json [--calls synthetic.json] [--out new-folder]',
 'Optional local draft: add --allow public-aliases.json [--existing prior-draft-or-result.json] with --out.',
 'Inputs: OpenAPI 3.0/3.1 JSON, MCP tools/list, OpenAI, Anthropic or Gemini tool declarations.',
 'Exit 0 clear, 1 blocked, 2 input/output error, 3 review needed, 4 possible break without a saved failure.',
 'The report contains schema identifiers and a generated example can contain declared values. Keep it local.',
 'Use --summary for an advisory in an existing CI job. No files, identifiers, purchases or requests.',
].join('\n')
function invalid(){throw Error()}
function load(path,max=2097152){
  let fd
  try{
    if(!lstatSync(path).isFile())invalid()
    fd=openSync(path,constants.O_RDONLY|(constants.O_NOFOLLOW||0)|(constants.O_NONBLOCK||0))
    const s=fstatSync(fd)
    if(!s.isFile()||s.size<2||s.size>max)invalid()
    const b=readFileSync(fd)
    if(b.length!==s.size)invalid()
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(b))
  }finally{if(fd!==undefined)closeSync(fd)}
}
async function main(args){
  if(args.length===1&&args[0]==='--help'){console.log(help);return 0}
  if(args.length<2||Number(process.versions.node.split('.')[0])<20)invalid()
  const [oldPath,newPath,...rest]=args
  const flags=new Map()
  for(let i=0;i<rest.length;i++){
    const k=rest[i]
    if(!['--calls','--allow','--out','--existing','--summary'].includes(k)||flags.has(k))invalid()
    const v=k==='--summary'?true:rest[++i]
    if(!v||typeof v==='string'&&v.startsWith('--'))invalid()
    flags.set(k,v)
  }
  const read=k=>flags.get('--'+k)
  if(read('summary')&&read('out')||read('existing')&&!read('allow')||read('allow')&&!read('out'))invalid()
  const calls=read('calls')?load(read('calls'),131072):[]
  const result=analyseImpact({before:load(oldPath),after:load(newPath),calls})
  const {report,example}=result
  const s=report.summary
  const line='Ascent '+report.status+' · '+s.compared+' compared · '+s.removed+' removed · '+s.regressions+' saved failures · '+s.uncovered+' missing boundary tests · '+s.review+' for review'
  const rc={clear:0,block:1,review:3,risk:4}[report.status]
  if(read('summary')){
    console.log(JSON.stringify({status:report.status,...s}))
    return 0
  }
  let draft=null
  if(read('allow')){
    const allow=load(read('allow'),8192)
    if(!result.candidates.length||s.removed||s.review)report.draftStatus='skipped'
    else{
      const batch=approvedBatch(result,allow?.publicAliases)
      const prev=read('existing')?load(read('existing'),16777216):undefined
      const prepared=await prepareCoverageDraft({...batch,calls:calls.filter(c=>allow.publicAliases.includes(c.name)),allow,existing:prev})
      draft=prepared.draft
      report.draftStatus=prepared.report.draftStatus
    }
  }
  if(read('out')){
    const dir=read('out')
    mkdirSync(dir,{mode:0o700})
    const save=(name,v)=>writeFileSync(join(dir,name+'.json'),JSON.stringify(v,null,2)+'\n',{flag:'wx',mode:0o600})
    save('report',report)
    if(example){
      save('before',example.before);save('after',example.after)
      save('calls',[example.call]);save('controls',[example.control])
    }
    if(draft)save('draft',draft)
  }
  console.log(line)
  if(example)console.log('One synthetic rejection and a passing control verified. '+(read('out')?'Fixture files saved.':'Use --out with a new private folder to save the pair.'))
  if(draft)console.log('Unsubmitted draft for a single public batch, capped at $0.49. Review previous jobs, exact declarations, price and permissions before any paid use.')
  if(report.draftStatus==='reuse_existing')console.log('Matching input already seen. Check the previous result before generating more tests.')
  if(s.review)console.log('Check unsupported declarations or invalid baselines manually. A partial comparison cannot establish compatibility.')
  console.log('No operations called, data sent or charges started.')
  return rc
}
try{process.exitCode=await main(process.argv.slice(2))}
catch{console.error('Check input format, limits, declared aliases and a fresh output directory. Run node impact.mjs --help.');process.exitCode=2}
