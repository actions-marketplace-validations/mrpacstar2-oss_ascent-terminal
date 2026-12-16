#!/usr/bin/env node
// Offline project review. The only outputs are counts or explicitly requested local JSON.
import {closeSync,constants,fstatSync,lstatSync,mkdirSync,opendirSync,openSync,readSync,writeFileSync} from 'node:fs'
import {dirname,join,parse,relative,resolve,sep} from 'node:path'
import {analyseProject,prepareProjectDraft} from './local-mcp/project.mjs'

const help=[
  'node project.mjs --before BASEDIR --after AFTERDIR [--calls CALLSDIR]',
  '                 [--summary | --out NEWDIR [--allow PUBLIC.json [--existing PREVIOUS.json]]]',
  'Supply existing directories of public or synthetic declarations. Calls match baseline relative paths.',
  'Up to 25 distinct lowercase .json paths, 10 MiB in total. No symlinks. Other regular files are ignored.',
  'Exit 0 clear, 1 blocked, 2 invalid input/output, 3 manual review, 4 potential regression.',
  '--summary prints counts only and exits 0 for any valid review. It writes no files.',
  '--out needs a fresh folder outside all inputs. Keep the report and any selected schemas private.',
  '--allow selects public schemas for an unsubmitted local draft. No calls or purchases are made.'
].join('\n')

function invalid(){throw Error()}
const codes={clear:0,block:1,review:3,risk:4}
const device=/^(?:con|prn|aux|nul|(?:com|lpt)[0-9¹²³])(?:\.|$)/i
const localName=s=>s&&s!=='..'&&!/[. ]$|[<>:"|?*\x00-\x1f\x7f]/.test(s)&&!device.test(s)

function options(args){
  const flags=new Map()
  for(let i=0;i<args.length;i++){
    const key=args[i]
    if(!['--before','--after','--calls','--summary','--out','--allow','--existing'].includes(key)||flags.has(key))invalid()
    const value=key==='--summary'?true:args[++i]
    if(!value||typeof value==='string'&&value.startsWith('--'))invalid()
    flags.set(key,value)
  }
  const read=k=>flags.get('--'+k)
  if(!read('before')||!read('after')||read('summary')&&read('out')||
     read('allow')&&!read('out')||read('existing')&&!read('allow'))invalid()
  return read
}

// Reject ambiguous drive-relative paths, UNC paths, traversal and hidden links
// in explicit parent paths. A leading ./ and a final separator are harmless.
function localPath(arg){
  if(/^[\\/]{2}|^[a-z]:(?![\\/])/i.test(arg)||sep==='/'&&arg.includes('\\'))invalid()
  const root=parse(arg).root
  const parts=arg.slice(root.length).split(/[\\/]/)
  if(parts.at(-1)==='')parts.pop()
  if(!root&&parts[0]==='.')parts.shift()
  if(parts.some(s=>!localName(s)))invalid()
  const absolute=resolve(arg)
  let parent=dirname(absolute)
  while(true){
    if(!lstatSync(parent).isDirectory())invalid()
    const next=dirname(parent)
    if(next===parent)break
    parent=next
  }
  return absolute
}

// Read at most the expected byte count plus one. Reject replacements, short
// reads and growth while loading, even when a platform lacks O_NOFOLLOW.
function load(path,max){
  const original=lstatSync(path)
  if(!original.isFile()||original.size<2||original.size>max)invalid()
  const fd=openSync(path,constants.O_RDONLY|(constants.O_NOFOLLOW||0)|(constants.O_NONBLOCK||0))
  try{
    const info=fstatSync(fd)
    if(!info.isFile()||info.dev!==original.dev||info.ino!==original.ino||info.size!==original.size)invalid()
    const buf=Buffer.alloc(info.size+1)
    let total=0
    while(total<buf.length){
      const n=readSync(fd,buf,total,buf.length-total,null)
      if(!n)break
      total+=n
    }
    if(total!==info.size)invalid()
    const json=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buf.subarray(0,total)))
    return {json,total}
  }finally{closeSync(fd)}
}

function collect(roots){
  const files=new Map(),spellings=new Map()
  let remaining=10*1024*1024,entries=0
  function visit(dir,side,prefix='',depth=1){
    if(!lstatSync(dir).isDirectory())invalid()
    const handle=opendirSync(dir)
    try{
      let item
      while((item=handle.readSync())){
        if(++entries>4096)invalid()
        const name=item.name,path=prefix+name,full=join(dir,name)
        const info=lstatSync(full)
        if(!info.isDirectory()&&!info.isFile())invalid()
        if(info.isFile()&&!/\.json$/i.test(name))continue
        if(!localName(name)||!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(name)||path.length>200)invalid()
        const key=path.toLowerCase()
        if(spellings.has(key)&&spellings.get(key)!==path)invalid()
        spellings.set(key,path)
        if(info.isDirectory()){
          if(depth>=8)invalid()
          visit(full,side,path+'/',depth+1)
          continue
        }
        if(!name.endsWith('.json'))invalid()
        const record=files.get(path)??{path}
        if(Object.hasOwn(record,side)||side==='calls'&&!Object.hasOwn(record,'before'))invalid()
        if(!files.has(path)&&files.size>=25)invalid()
        const {json,total}=load(full,Math.min(remaining,side==='calls'?131072:2097152))
        if(side==='calls'?!Array.isArray(json):json===null||typeof json!=='object')invalid()
        remaining-=total
        record[side]=json
        files.set(path,record)
      }
    }finally{handle.closeSync()}
  }
  for(const [side,dir] of roots)visit(dir,side)
  if(!files.size)invalid()
  return [...files.keys()].sort().map(path=>files.get(path))
}

function save(dir,roots,report,draft){
  for(const [,input] of roots){
    const path=relative(input,dir)
    if(path!=='..'&&!path.startsWith('..'+sep)&&parse(path).root==='')invalid()
  }
  mkdirSync(dir,{mode:0o700})
  const write=(name,data)=>writeFileSync(join(dir,name+'.json'),JSON.stringify(data,null,2)+'\n',{flag:'wx',mode:0o600})
  if(draft){
    write('input',draft.proposed_arguments.input)
    write('draft',draft)
  }
  write('report',report)
}

async function main(args){
  if(args.length===1&&args[0]==='--help'){console.log(help);return 0}
  if(Number(process.versions.node.split('.')[0])<20)invalid()
  const read=options(args)
  const roots=['before','after','calls'].filter(read).map(k=>[k,localPath(read(k))])
  const result=analyseProject({files:collect(roots)})
  const {report}=result
  const {status,summary:s}=report
  if(!Object.hasOwn(codes,status))invalid()
  if(read('summary')){
    const counts={status}
    for(const k of ['files','addedFiles','removedFiles','compared','added','removed','passing','regressions','uncovered','covered','review','candidates']){
      if(!Number.isSafeInteger(s[k])||s[k]<0)invalid()
      counts[k]=s[k]
    }
    console.log(JSON.stringify(counts))
    return 0
  }
  let draft=null
  if(read('allow')){
    const allow=load(localPath(read('allow')),8192).json
    const prior=read('existing')?load(localPath(read('existing')),16777216).json:undefined
    const prepared=await prepareProjectDraft(result,allow,prior)
    report.draftStatus=prepared.status
    draft=prepared.draft
  }
  if(read('out'))save(localPath(read('out')),roots,report,draft)
  console.log('Ascent '+status+' · '+s.files+' files · '+s.removedFiles+' files removed · '+s.compared+
    ' compared · '+s.removed+' tools removed · '+s.regressions+' saved failures · '+s.uncovered+' missing tests · '+s.review+' for review')
  if(draft)console.log('Unsubmitted public batch draft saved. Check prior results, price and spending permission before any paid use.')
  else if(report.draftStatus==='reuse_existing')console.log('Matching input already seen. Review the previous result before generating more tests.')
  else if(read('allow'))console.log('No draft prepared. Check the local report.')
  console.log('No operations called, data sent or charges started.')
  return codes[status]
}
try{process.exitCode=await main(process.argv.slice(2))}
catch{console.error('Check input paths, file limits, JSON, public selections and a fresh output folder. Run node project.mjs --help.');process.exitCode=2}
