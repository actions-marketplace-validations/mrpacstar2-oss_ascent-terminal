// Local release check. No requests are made and no referenced operation is run.
import {readOpenAPI} from './openapi.mjs'
import {readProvider} from './providers.mjs'
import {assessCoverage} from './coverage.mjs'
import {replaySavedCalls} from './replay-calls.mjs'

const own=(o,k)=>Object.hasOwn(o,k)
const enc=new TextEncoder()
function invalid(){throw new TypeError('Provide two complete supported JSON documents and up to 50 valid synthetic calls.')}
function bounded(x,maximum){
  const stack=[[x,0]]
  let nodes=0
  while(stack.length){
    const [v,depth]=stack.pop()
    if(++nodes>110000||depth>40)invalid()
    if(v!==null&&typeof v==='object'){
      for(const child of Object.values(v))stack.push([child,depth+1])
    }else if(v!==null&&!['string','boolean'].includes(typeof v)&&!Number.isFinite(v))invalid()
  }
  if(enc.encode(JSON.stringify(x)).length>maximum)invalid()
}
function read(x){
  bounded(x,2097152)
  const out=x && own(x,'openapi')?readOpenAPI(x):readProvider(x)
  if(!out || out.tools.length>512 || new Set(out.tools.map(t=>t.name)).size!==out.tools.length)invalid()
  return out
}
function pairLists(pair){return {before:{tools:[pair.before]},after:{tools:[pair.after]}}}
function choices(d){
  if(d.enum)return d.enum
  if(d.type==='boolean')return [false,true]
  if(d.type==='string'){
    const lo=d.minLength??0,hi=d.maxLength??128
    return ['demo','a','',...new Set([lo,hi].map(n=>'x'.repeat(n)))]
  }
  return [1,0,d.minimum??-1,d.maximum??100,0.5]
}
function accepts(d,x){
  if(d.type==='integer'?!Number.isSafeInteger(x):typeof x!==d.type)return false
  if(d.enum&&!d.enum.includes(x))return false
  if(typeof x==='number')return !(x<d.minimum||x>d.maximum)
  if(typeof x==='string')return !([...x].length<d.minLength||[...x].length>d.maxLength)
  return true
}
function baseline(s){
  return Object.fromEntries(s.required.map(k=>[k,choices(s.properties[k]).find(v=>accepts(s.properties[k],v))]))
}
function proof(pair,g){
  const left=pair.before.inputSchema,right=pair.after.inputSchema
  const k=g.field, args=baseline(left)
  if(g.reason==='extra'){
    let prop='other'
    while(own(left.properties,prop)||own(right.properties,prop))prop+='_'
    args[prop]=true
  }else if(g.reason==='unexpected'){
    const rule=left.properties[k]
    args[k]=choices(rule).find(x=>accepts(rule,x))
  }else if(g.reason==='value'){
    const d=left.properties[k],n=right.properties[k]
    let xs=d?choices(d):[false,0,'demo']
    if(d&&!d.enum&&d.type==='string'){
      const lo=d.minLength??0
      for(const size of new Set([lo,d.maxLength??Math.max(lo+1,(n?.maxLength??0)+1)]))
        for(const letter of 'abcdefghi')xs.push(letter.repeat(size))
    }
    if(d&&!d.enum&&['integer','number'].includes(d.type)){
      const lo=d.minimum??Math.min(-1000001,d.maximum??0),hi=d.maximum??Math.max(1000001,lo)
      xs.push(hi,lo,lo+0.5)
      for(let i=1;i<=8;i++)xs.push(lo+i)
    }
    const v=xs.find(x=>(!d||accepts(d,x))&&n&&!accepts(n,x))
    if(v===undefined)return null
    args[k]=v
  }
  const call={id:'boundary_example',name:pair.before.name,arguments:args}
  const control={id:'updated_example',name:pair.after.name,arguments:baseline(right)}
  const a=replaySavedCalls({...pairLists(pair),calls:[call]})
  const b=replaySavedCalls({before:{tools:[pair.after]},after:{tools:[pair.after]},calls:[control]})
  if(a.status!=='block'||b.status!=='pass')return null
  return {call,control,issues:a.results[0].after.issues}
}
function ruleLabel(g,pair){
  if(g.reason==='required')return 'Now required'
  if(g.reason==='unexpected')return 'Field no longer accepted'
  if(g.reason==='extra')return 'Unlisted fields now rejected'
  const x=pair.before.inputSchema.properties[g.field],y=pair.after.inputSchema.properties[g.field]
  if(!x)return 'New restriction'
  if(x.type!==y.type)return x.type+' → '+y.type
  if(y.enum)return 'Allowed values changed'
  for(const k of ['maximum','minimum','maxLength','minLength'])if(own(y,k)&&(x[k]==null||(k.startsWith('max')?y[k]<x[k]:y[k]>x[k])))
    return k+' '+(x[k]??'unbounded')+' → '+y[k]
  return 'Value rejected'
}

/** @param {{before: unknown,after: unknown,calls?: any[]}} input */
export function analyseImpact({before,after,calls=[]}, observeReplay){
  const a=read(before),b=read(after)
  // Don't interpret a different provider's missing/empty catalogue as MCP retirement.
  if((a.explicitEmpty&&b.source!=='mcp')||(b.explicitEmpty&&a.source!=='mcp'))invalid()
  if(!Array.isArray(calls)||calls.length>50)invalid()
  bounded(calls,131072)
  const review=[...a.review.map(x=>({...x,side:'before'})),...b.review.map(x=>({...x,side:'after'}))]
  const existing=new Map(a.tools.map(t=>[t.name,t]))
  const proposed=new Map(b.tools.map(t=>[t.name,t]))
  const seen=new Set(),byName=new Map()
  for(const [i,c] of calls.entries()){
    if(!c||typeof c.id!=='string'||typeof c.name!=='string'||seen.has(c.id))invalid()
    seen.add(c.id)
    if(!existing.has(c.name)){review.push({index:i+1,side:'calls',reason:'unmatched_call'});continue}
    if(!byName.has(c.name))byName.set(c.name,[])
    byName.get(c.name).push(c)
  }
  let compared=0,regressions=0,passing=0,covered=0,uncovered=0,example=null
  const issues=[],candidates=[],pairs=[],removed=[],added=b.tools.filter(t=>!existing.has(t.name)).map(t=>t.name)
  for(const [i,t] of a.tools.entries()){
    const name=t.name,other=proposed.get(name)
    if(!other){
      if(b.review.length)review.push({index:i+1,side:'pair',reason:'match_unresolved'})
      else removed.push(name)
      continue
    }
    if(a.identities[name]!==b.identities[name]){
      review.push({index:i+1,side:'pair',reason:'operation_identity_changed'});continue
    }
    const pair={before:t,after:other},current=byName.get(name)??[]
    const payload={...pairLists(pair),calls:current}
    let impact,replay
    try{
      impact=assessCoverage(payload)
      if(current.length)replay=replaySavedCalls(payload)
    }catch{review.push({index:i+1,side:'pair',reason:'input_or_limit'});continue}
    // Deliver each known outcome before one uncertain example sends a pair to review.
    // No call IDs or argument values are added to the public impact report.
    if (replay && observeReplay) for (const {id,status} of replay.results) observeReplay(id,status)
    regressions+=replay?.summary.regressions??0
    passing+=replay?.summary.passing??0
    if(impact.status==='review'||replay?.summary.review){
      review.push({index:i+1,side:'pair',reason:impact.summary.invalidBaseline?'invalid_baseline':'unsupported_input'})
      continue
    }
    compared++
    pairs.push(pair)
    covered+=impact.covered.length
    uncovered+=impact.gaps.length
    if(impact.gaps.length)candidates.push(pair)
    for(const g of [...impact.gaps,...impact.covered]){
      const tested=impact.covered.includes(g)
      issues.push({...g,covered:tested,change:ruleLabel(g,pair)})
      if(!example&&!tested){
        try{
          const confirmed=proof(pair,g)
          if(confirmed)example={...confirmed,...pairLists(pair)}
        }catch{/* An incomplete illustration never becomes a confirmed example. */}
      }
    }
  }
  if(!compared&&!removed.length&&!review.length)review.push({index:0,side:'pair',reason:'no_comparable_operations'})
  const status=regressions||removed.length?'block':review.length?'review':uncovered||covered?'risk':'clear'
  const report={format:'ascent-impact/1',status,source:{before:a.source,after:b.source},
    summary:{compared,added:added.length,removed:removed.length,passing,regressions,uncovered,covered,review:review.length},
    issues,added,removed,review,executed:false,billable:false,
    scope:'Supported flat request declarations and synthetic calls only. No network or runtime validation.'}
  return {report,example,pairs,candidates,...(a.localOnly||b.localOnly?{localOnly:true}:{})}
}

export function approvedBatch(result,names){
  if(result.localOnly||result.report.summary.review||result.report.summary.removed||!Array.isArray(names)||
     names.length<1||names.length>10||new Set(names).size!==names.length)invalid()
  const chosen=result.candidates.filter(p=>names.includes(p.before.name))
  if(chosen.length!==names.length)invalid()
  return {before:{tools:chosen.map(p=>p.before)},after:{tools:chosen.map(p=>p.after)}}
}
