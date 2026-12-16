// A local comparison of flat tool contracts. No I/O and no tool invocation.
// Use only synthetic declarations approved for disclosure when preparing a draft.
import {validate} from './check-flat.mjs'
import {replaySavedCalls} from './replay-calls.mjs'

const actor='ascentterminal/ai-tool-migration-test-generator'
const price=0.49
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)
const own=(x,k)=>Object.hasOwn(x,k)
const bad=()=>{throw new TypeError('Check tools, calls, allowlist or existing result.')}
const enc=new TextEncoder()
const compare=(a,b)=>a<b?-1:a>b?1:0
function stable(x){
  if(Array.isArray(x))return x.map(stable)
  if(!obj(x))return x
  return Object.fromEntries(Object.keys(x).sort().map(k=>[k,stable(x[k])]))
}
const canonical=x=>JSON.stringify(stable(x))
async function digest(x){
  const hash=await globalThis.crypto.subtle.digest('SHA-256',enc.encode(canonical(x)))
  return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('')
}
// Only these annotations can be dropped without affecting validation.
function strip(o){
  if(!obj(o))bad()
  const annotations=['title','description','examples','default','$comment','deprecated']
  return Object.fromEntries(Object.entries(o).filter(([k])=>!annotations.includes(k)))
}
function declaration(t){
  const s={required:[],additionalProperties:true,...strip(t.inputSchema)}
  if(!obj(s.properties))bad()
  s.properties=Object.fromEntries(Object.entries(s.properties).map(([k,v])=>[k,strip(v)]))
  const item={name:t.name,inputSchema:s}
  validate(item)
  return item
}
function normal(t){
  const {name,inputSchema:s}=declaration(t)
  // A name allowlist is not proof that every nested value is suitable
  // for sharing. Reject common sensitive fields and token-like strings.
  const privateField=/^(?:authorization|proxy-authorization|cookie|set-cookie|x-api-key|api[-_]?key|(?:access|refresh|id)[-_]?token|token|secret|client[-_]?secret|private[-_]?key|password)$/i
  const tokenLike=/^(?:sk-[a-z0-9_-]{16,}|gh[pousr]_[a-z0-9]{20,}|apify_api_[a-z0-9_-]{8,}|[0-9]{12,})$/i
  if(tokenLike.test(name))bad()
  for(const [key,p] of Object.entries(s.properties)){
    if(privateField.test(key)||tokenLike.test(key)||p.enum?.some(v=>tokenLike.test(String(v))))bad()
  }
  s.required=[...s.required].sort()
  for(const p of Object.values(s.properties))if(p.enum)p.enum=[...p.enum].sort((a,b)=>compare(JSON.stringify(a),JSON.stringify(b)))
  return stable({name,inputSchema:s})
}

// Boundaries are tested against the *old* allowed domain first. A narrower
// bound cannot produce a gap when e.g. an unchanged enum already excludes it.
function accepts(s,x){
  if(s.type==='integer'?!Number.isSafeInteger(x):typeof x!==s.type)return false
  if(s.enum&&!s.enum.includes(x))return false
  if(typeof x==='number')return !(x<s.minimum||x>s.maximum)
  if(typeof x==='string')return !([...x].length<s.minLength||[...x].length>s.maxLength)
  return true
}
function losesValue(old,next){
  if(old.enum)return old.enum.some(x=>!accepts(next,x))
  if(old.type==='boolean')return !accepts(next,false)||!accepts(next,true)
  if(old.type==='string'){
    const lo=old.minLength??0
    const hi=old.maxLength??Math.max(lo+1,(next.maxLength??0)+1)
    // At most 8 enum entries are allowed. Nine distinct alternatives
    // suffice at any positive length. At length zero there is only ''.
    for(const n of [lo,hi])for(const c of 'abcdefghi')
      if(!accepts(next,c.repeat(n)))return true
    return false
  }
  const lo=old.minimum??Math.min(-1000001,old.maximum??0)
  const hi=old.maximum??Math.max(1000001,lo)
  if(!accepts(next,lo)||!accepts(next,hi))return true
  if(old.type==='number'&&lo<hi&&!accepts(next,lo+0.5))return true
  // Covers a new finite enum, even if it still includes both bounds.
  for(let i=1;i<=8 && lo+i<hi;i++)if(!accepts(next,lo+i))return true
  return false
}

function patterns(a,b){
  const changes=[]
  const add=(field,reason)=>changes.push({field,reason})
  for(const key of b.required)if(!a.required.includes(key))add(key,'required')
  for(const [key,old] of Object.entries(a.properties)){
    if(!own(b.properties,key)){
      if(!b.additionalProperties)add(key,'unexpected')
    }else if(losesValue(old,b.properties[key]))add(key,'value')
  }
  if(a.additionalProperties){
    if(!b.additionalProperties)add(null,'extra')
    for(const key of Object.keys(b.properties))if(!own(a.properties,key))add(key,'value')
  }
  return changes
}
function hits(change,fields,a,b){
  const k=change.field
  if(change.reason==='required')return !own(fields,k)
  if(change.reason==='unexpected')return own(fields,k)
  if(change.reason==='extra')return Object.keys(fields).some(f=>!own(a.properties,f)&&!own(b.properties,f))
  return own(fields,k)&&!accepts(b.properties[k],fields[k])
}
function analyse({before,after,calls}){
  if(!obj(before)||!obj(after)||!Array.isArray(calls))bad()
  // Reuse the existing file, shape and resource guards for empty fixture
  // sets too. Never include the structural probe in the reported coverage.
  const validation=replaySavedCalls({before,after,calls:calls.length?calls:[{id:'shape',name:'shape',arguments:{}}]})
  const index=new Map(after.tools.map(t=>[t.name,t]))
  const gaps=[],covered=[],review=[],changes=[]
  let invalidBaseline=0,compared=0
  const examples=new Map()
  for(const [i,c] of calls.entries()){
    const row=validation.results[i]
    if(row.before.status!=='valid'){
      invalidBaseline++
      review.push({call:i+1,reason:'baseline_'+row.before.status})
      continue
    }
    if(!examples.has(c.name))examples.set(c.name,[])
    examples.get(c.name).push(c.arguments)
  }
  for(const source of before.tools){
    const tool=source.name,target=index.get(tool)
    if(!target){review.push({tool,reason:'removed_or_renamed'});continue}
    let a,b
    try{a=declaration(source);b=declaration(target)}
    catch{
      // The analyser makes no claim about unsupported contracts, even
      // when every existing example happens to pass.
      review.push({tool,reason:'unsupported_contract'})
      continue
    }
    compared++
    const missing=gaps.length
    for(const item of patterns(a.inputSchema,b.inputSchema)){
      const seen=examples.get(tool)?.some(fields=>hits(item,fields,a.inputSchema,b.inputSchema))
      const bucket=seen?covered:gaps
      bucket.push({tool,...item})
    }
    if(gaps.length>missing)changes.push({before:a,after:b})
  }
  const report={
    status:review.length?'review':gaps.length?'gaps':'clear',
    summary:{compared,calls:calls.length,invalidBaseline,covered:covered.length,uncovered:gaps.length,review:review.length},
    gaps,covered,review,approved:false,executed:false,billable:false,
    scope:'Flat input declarations only. Counts refer to rejection patterns, not calls. A clear result does not establish full compatibility.'
  }
  return {report,changes}
}
export function assessCoverage(input){return analyse(input).report}

// Do not treat a previous draft as proof of purchase. A matching result still
// needs local replay before it can be relied on.
async function priorHash(existing){
  if(Array.isArray(existing)&&existing.length===1)existing=existing[0]
  if(!obj(existing)||typeof existing.schemaDigest!=='string'||!/^[a-f0-9]{64}$/.test(existing.schemaDigest))bad()
  if(existing.status==='draft'){
    const args=existing.proposed_arguments
    if(args?.actor!==actor||!Array.isArray(args.input?.changes)||await digest(args.input)!==existing.schemaDigest)bad()
  }else if(existing.format!=='ascent-migration/1'||!Array.isArray(existing.tests)||!existing.tests.length||existing.caseCount!==existing.tests.length)bad()
  return existing.schemaDigest
}
export async function prepareCoverageDraft({before,after,calls,allow,existing}){
  const {report,changes}=analyse({before,after,calls})
  const aliases=allow?.publicAliases
  if(!obj(allow)||allow.publicSchemas!==true||!Array.isArray(aliases)||!aliases.length||aliases.length>10||
    new Set(aliases).size!==aliases.length||Object.keys(allow).some(k=>!['publicAliases','publicSchemas'].includes(k))||
    aliases.some(n=>!before.tools.some(t=>t.name===n)||!after.tools.some(t=>t.name===n)))bad()
  const previous=existing===undefined?null:await priorHash(existing)
  const stop=reason=>({report:{...report,draftStatus:reason},draft:null})
  if(report.status==='review')return stop('manual_review')
  if(!changes.length)return stop('no_uncovered_patterns')
  const selected=changes.filter(p=>aliases.includes(p.before.name))
  if(!selected.length)return stop('no_approved_aliases_with_gaps')
  const input=stable({changes:selected.map(p=>({before:normal(p.before),after:normal(p.after)}))
    .sort((a,b)=>compare(a.before.name,b.before.name))})
  if(enc.encode(JSON.stringify(input)).length>96000)return stop('size_limit')
  const schemaDigest=await digest(input)
  // The existing result might pre-date normalisation of set-like arrays.
  if(previous&&(previous===schemaDigest||previous===await digest({changes:selected})))return stop('reuse_existing')
  const draft={
    status:'draft',billable:false,executed:false,approved:false,requires_spending_permission:true,
    schemaDigest,price_usd:price,unit:'One reproduced result covering the whole batch.',
    listing:'https://apify.com/'+actor,
    guidance:'Review every field and synthetic value. Check earlier results and pending jobs. Verify the current price, terms, account and per-run cap before requesting explicit approval. Never resubmit an unresolved run.',
    server:'https://mcp.apify.com?tools=actors',tool:'call-actor',
    proposed_arguments:{actor,input,callOptions:{maxTotalChargeUsd:price}}
  }
  return {report:{...report,draftStatus:'ready',selected:input.changes.length,schemaDigest},draft}
}
