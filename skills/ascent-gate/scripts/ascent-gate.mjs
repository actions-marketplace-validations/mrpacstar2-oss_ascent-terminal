#!/usr/bin/env node
// Ascent Terminal: offline contract gate. Built with build-gate.mjs.
import { spawnSync } from 'node:child_process'
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'

// local-mcp/check-flat.mjs
const { validate } = (() => {
const obj=o=>o!==null&&typeof o==='object'&&!Array.isArray(o)&&[Object.prototype,null].includes(Object.getPrototypeOf(o))
const exact=(o,fields)=>obj(o)&&Object.keys(o).every(k=>fields.includes(k))
const fail=()=>{throw Error('Use only the documented public aliases, flat input fields, type, enum and supported bounds. See the sample input.')}
const name=k=>typeof k==='string'&&/^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/.test(k)&&!['constructor','prototype','__proto__'].includes(k)
const bounded=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max
function fits(d,x){
 if(d.type==='integer'&&!Number.isSafeInteger(x))return false
 if(d.type!=='integer'&&typeof x!==d.type)return false
 if(d.enum&&!d.enum.includes(x))return false
 if(typeof x==='string')return x.length>=(d.minLength??0)&&x.length<=(d.maxLength??Infinity)
 if(typeof x==='number')return x>=(d.minimum??-Infinity)&&x<=(d.maximum??Infinity)
 return true
}
function probe(d){
 if(d.enum)return d.enum
 if(d.type==='boolean')return [false,true]
 if(d.type==='string'){
  const a=d.minLength??0,b=d.maxLength??Math.max(8,a)
  return ['demo',...new Set([a,b,Math.min(a+1,b)].map(n=>'x'.repeat(n)))]
 }
 const a=d.minimum??Math.min(0,d.maximum??0),b=d.maximum??Math.max(100,a)
 return [1,0,a,b,a+1,b-1,...(d.type==='number'?[a+0.5]:[])]
}
function validate(t){
 if(!exact(t,['name','inputSchema'])||!name(t.name))fail()
 const s=t.inputSchema
 if(!exact(s,['type','properties','required','additionalProperties'])||s.type!=='object'||!obj(s.properties)||Object.keys(s.properties).length>18||
  !Array.isArray(s.required)||s.required.length>18||new Set(s.required).size!==s.required.length||s.required.some(k=>!name(k)||!Object.hasOwn(s.properties,k))||typeof s.additionalProperties!=='boolean')fail()
 for(const [key,d] of Object.entries(s.properties)){
  if(!name(key)||!obj(d)||!['string','boolean','number','integer'].includes(d.type))fail()
  const str=d.type==='string',bool=d.type==='boolean'
  const lo=str?'minLength':'minimum',hi=str?'maxLength':'maximum'
  if(!exact(d,['type','enum',...(bool?[]:[lo,hi])])||(!bool&&[lo,hi].some(k=>Object.hasOwn(d,k)&&!bounded(d[k],str?0:-1000000,str?128:1000000)))||d[lo]>d[hi])fail()
  if(Object.hasOwn(d,'enum')&&(!Array.isArray(d.enum)||d.enum.length<1||d.enum.length>8||d.enum.some(v=>!fits(d,v)||(typeof v==='string'&&!/^[A-Za-z0-9_-]{1,40}$/.test(v))||(typeof v==='number'&&!Number.isSafeInteger(v)))||new Set(d.enum).size!==d.enum.length))fail()
  if(!probe(d).some(x=>fits(d,x)))fail()
 }
}

return { validate }
})()

// local-mcp/replay-calls.mjs
const { replaySavedCalls } = (() => {
// Compare examples against declarations only. No described operation is invoked.
function replaySavedCalls(input){
 const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)
 const own=(o,k)=>Object.hasOwn(o,k)
 const shape=(o,keys)=>obj(o)&&Object.keys(o).every(k=>keys.includes(k))
 const alias=x=>typeof x==='string'&&/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,63}$/.test(x)
 const fail=()=>{throw new TypeError('Use before and after tools lists and 1–50 calls with unique short IDs, tool names and argument objects. Limit local JSON to 256 KiB and 24 levels.')}
 if(!shape(input,['before','after','calls'])||!Array.isArray(input.calls)||!input.calls.length||input.calls.length>50)fail()
 let size=0
 function walk(x,depth){
  if(depth>24||++size>16000)fail()
  if(!x||typeof x!=='object'){if(x!==null&&!['string','boolean'].includes(typeof x)&&!Number.isFinite(x))fail();return}
  for(const k of Object.keys(x))walk(x[k],depth+1)
 }
 walk(input,0)
 if(new TextEncoder().encode(JSON.stringify(input)).byteLength>262144)fail()
 function tools(doc){
  const list=Array.isArray(doc)?doc:doc?.tools
  if(!Array.isArray(list)||list.length>64||(!Array.isArray(doc)&&doc.nextCursor!=null))fail()
  const map=new Map()
  for(const t of list){
   if(!obj(t)||!alias(t.name)||!obj(t.inputSchema)||map.has(t.name))fail()
   map.set(t.name,t.inputSchema)
  }
  return map
 }
 const a=tools(input.before),b=tools(input.after),seen=new Set()
 const types=['object','array','integer','number','boolean','string','null']
 const keywords=new Set(['type','properties','required','additionalProperties','items','enum','const','minimum','maximum','minLength','maxLength','minItems','maxItems','title','description','examples','default','$comment','deprecated'])
 const primitive=v=>v===null||['string','number','boolean'].includes(typeof v)
 const kind=x=>Array.isArray(x)?'array':x===null?'null':typeof x
 const bound=(s,k)=>!own(s,k)||(Number.isFinite(s[k])&&Math.abs(s[k])<=Number.MAX_SAFE_INTEGER)
 const natural=(s,k)=>!own(s,k)||Number.isSafeInteger(s[k])&&s[k]>=0
 const pathFor=(path,k)=>path+'/'+(alias(k)?k:'[field]')
 let budget=60000
 function check(map,call){
  const issues=[]
  let unknown=false,bad=false
  function issue(path,code,uncertain=false){
   if(uncertain)unknown=true;else bad=true
   if(issues.length<12)issues.push({path:path||'/',code})
  }
  function test(s,v,path){
   if(--budget<0)return issue(path,'review_limit',true)
   if(!obj(s)||!types.includes(s.type)||Object.keys(s).some(k=>!keywords.has(k)))return issue(path,'unsupported_schema',true)
   if(!bound(s,'minimum')||!bound(s,'maximum')||s.minimum>s.maximum||
    !['minLength','maxLength','minItems','maxItems'].every(k=>natural(s,k))||s.minLength>s.maxLength||s.minItems>s.maxItems||
    (own(s,'enum')&&(!Array.isArray(s.enum)||!s.enum.length||s.enum.length>100||!s.enum.every(primitive)))||
    (own(s,'const')&&!primitive(s.const)))return issue(path,'invalid_schema',true)
   if(s.type==='object'&&((own(s,'properties')&&!obj(s.properties))||
     (own(s,'additionalProperties')&&typeof s.additionalProperties!=='boolean')||
     (own(s,'required')&&(!Array.isArray(s.required)||s.required.some(x=>typeof x!=='string')||new Set(s.required).size!==s.required.length))))return issue(path,'unsupported_schema',true)
   if(typeof v==='number'&&Math.abs(v)>Number.MAX_SAFE_INTEGER)return issue(path,'number_precision',true)
   if(s.type==='integer'?!Number.isInteger(v):kind(v)!==s.type)return issue(path,'type')
   if(own(s,'enum')&&!s.enum.includes(v))issue(path,'enum')
   if(own(s,'const')&&s.const!==v)issue(path,'const')
   if(typeof v==='number'){
    if(v<s.minimum)issue(path,'minimum')
    if(v>s.maximum)issue(path,'maximum')
   }
   if(typeof v==='string'){
    const length=Array.from(v).length
    if(length<s.minLength)issue(path,'minLength')
    if(length>s.maxLength)issue(path,'maxLength')
   }
   if(Array.isArray(v)){
    if(v.length<s.minItems)issue(path,'minItems')
    if(v.length>s.maxItems)issue(path,'maxItems')
    if(own(s,'items'))for(let i=0;i<v.length;i++)test(s.items,v[i],path+'/'+i)
   }
   if(obj(v)){
    const fields=s.properties??{}
    for(const k of s.required??[])if(!own(v,k))issue(pathFor(path,k),'required')
    for(const k of Object.keys(v)){
     if(own(fields,k))test(fields[k],v[k],pathFor(path,k))
     else if(s.additionalProperties===false)issue(pathFor(path,k),'additionalProperties')
    }
   }
  }
  if(!map.has(call.name))issue('','tool_missing')
  else test(map.get(call.name),call.arguments,'')
  return {status:bad?'invalid':unknown?'unknown':'valid',issues}
 }
 const results=input.calls.map(c=>{
  if(!shape(c,['id','name','arguments'])||!alias(c.id)||seen.has(c.id)||!alias(c.name)||!obj(c.arguments))fail()
  seen.add(c.id)
  const before=check(a,c),after=check(b,c)
  const status=before.status==='invalid'?'baseline_invalid':before.status==='unknown'||after.status==='unknown'?'review':after.status==='invalid'?'block':'pass'
  return {id:c.id,status,before,after}
 })
 const count=k=>results.filter(r=>r.status===k).length
 const summary={total:results.length,regressions:count('block'),baselineInvalid:count('baseline_invalid'),review:count('review'),passing:count('pass')}
 const status=summary.regressions?'block':summary.baselineInvalid||summary.review?'review':'pass'
 return {status,summary,results,billable:false,executed:false,scope:'Supplied calls and supported input rules only. No tool calls, network access or outcome simulation.'}
}

return { replaySavedCalls }
})()

// local-mcp/coverage.mjs
const { assessCoverage, prepareCoverageDraft } = (() => {
// A local comparison of flat tool contracts. No I/O and no tool invocation.
// Use only synthetic declarations approved for disclosure when preparing a draft.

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
function assessCoverage(input){return analyse(input).report}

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
async function prepareCoverageDraft({before,after,calls,allow,existing}){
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

return { assessCoverage, prepareCoverageDraft }
})()

// local-mcp/providers.mjs
const { readMcpReplaySnapshot, readProvider } = (() => {
// Read declaration-only JSON locally. Compare argument schemas, never runtime behaviour.

const record=x=>x!==null && typeof x==='object' && !Array.isArray(x) &&
  [Object.prototype,null].includes(Object.getPrototypeOf(x))
const has=(x,key)=>Object.hasOwn(x,key)
const shape=(x,keys)=>record(x)&&Object.keys(x).every(k=>keys.includes(k))
const dialects=new Set([
  'https://json-schema.org/draft/2020-12/schema','https://json-schema.org/draft/2019-09/schema',
  'http://json-schema.org/draft-07/schema#','https://json-schema.org/draft-07/schema#'
])
const annotations=['description','title','default','examples','deprecated','$comment']
const empty=()=>({type:'object',properties:{},required:[],additionalProperties:false})
function invalid(){throw new TypeError('Use one complete, unambiguous tool list with no messages, history or pagination.')}

// Bound ignored metadata as well as the part we compare. Never stringify source examples
// or retain documentation, response schemas, IDs or arbitrary metadata in a review.
function guard(doc){
  let nodes=0,length=0
  function walk(v,depth){
    if(++nodes>32000||depth>24)invalid()
    if(v===null||typeof v==='boolean'||Number.isFinite(v))return
    if(typeof v==='string'){length+=v.length;if(length>1048576)invalid();return}
    if(!record(v)&&!Array.isArray(v))invalid()
    const keys=Object.keys(v)
    if(keys.length>32000||Array.isArray(v)&&keys.length!==v.length)invalid()
    for(const key of keys){
      length+=key.length
      const prop=Object.getOwnPropertyDescriptor(v,key)
      if(length>1048576||!has(prop,'value'))invalid()
      walk(prop.value,depth+1)
    }
  }
  walk(doc,0)
}

// A typed MCP reply may explicitly declare that no tools are available. An empty
// bare array or generic tools wrapper does not identify a provider or a retirement.
function envelope(doc){
  if(Array.isArray(doc))return {list:doc,explicitMcp:false,mcp:false,localOnly:false}
  if(!record(doc))invalid()
  const rpc=has(doc,'result')
  if(rpc){
    if(!shape(doc,['jsonrpc','id','result'])||doc.jsonrpc!=='2.0'||
       !(typeof doc.id==='string'||Number.isSafeInteger(doc.id))||!record(doc.result)||
       !Array.isArray(doc.result.tools))invalid()
    doc=doc.result
  }
  if(!rpc&&(has(doc,'functionDeclarations')||has(doc,'function_declarations')))
    return {list:[doc],explicitMcp:false,mcp:false,localOnly:false}
  const hints=['resultType','ttlMs','cacheScope']
  const modern=hints.some(k=>has(doc,k))
  if(!shape(doc,['tools','nextCursor','_meta',...hints])||!Array.isArray(doc.tools)||doc.nextCursor!=null)invalid()
  if(modern&&(doc.resultType!=='complete'||!Number.isSafeInteger(doc.ttlMs)||doc.ttlMs<0||
    !['public','private'].includes(doc.cacheScope)||has(doc,'nextCursor')||
    (has(doc,'_meta')&&!record(doc._meta))))invalid()
  return {list:doc.tools,explicitMcp:rpc||modern,mcp:rpc||modern||has(doc,'nextCursor')||has(doc,'_meta'),
    localOnly:modern&&doc.cacheScope==='private'}
}
function kind(x){
  if(!record(x))return null
  const matches=[]
  if(has(x,'inputSchema'))matches.push('mcp')
  if(has(x,'input_schema'))matches.push('anthropic')
  if(has(x,'functionDeclarations')||has(x,'function_declarations'))matches.push('gemini')
  if(x.type==='function'||has(x,'function'))matches.push('openai')
  if(matches.length>1)invalid()
  return matches[0]??null
}


// The browser replay can also validate ordinary non-flat calls. Unwrap the
// list without changing any input rules or copying result IDs/cache metadata.
function readMcpReplaySnapshot(doc){
  guard(doc)
  const snap=envelope(doc)
  if(snap.list.length>64||(!snap.list.length&&!snap.explicitMcp)||
     snap.list.some(t=>kind(t)!=='mcp'))invalid()
  return {tools:snap.list,localOnly:snap.localOnly}
}

// Only Google's native Schema form uses upper-case types and decimal strings for
// lengths. The parametersJsonSchema alternative uses ordinary JSON Schema.
function schema(raw,gemini,native,root=true){
  if(!record(raw))invalid()
  const out={}
  for(const [k,v] of Object.entries(raw)){
    if(annotations.includes(k))continue
    if(k==='$schema'&&root&&dialects.has(v))continue
    if(native&&(k==='example'||k==='nullable'&&v===false))continue
    if(native&&k==='format'&&v==='enum'&&Array.isArray(raw.enum)&&['STRING','string'].includes(raw.type))continue
    if(gemini&&root&&['propertyOrdering','property_ordering'].includes(k)){
      if(!Array.isArray(v)||new Set(v).size!==v.length||!record(raw.properties)||
         !v.every(x=>typeof x==='string'&&has(raw.properties,x)))invalid()
      continue
    }
    if(root&&k==='properties'){
      if(!record(v)||Object.keys(v).length>18)invalid()
      out.properties=Object.fromEntries(Object.entries(v).map(([key,s])=>[key,schema(s,gemini,native,false)]))
    }else if(k==='type'){
      out.type=native&&['OBJECT','INTEGER','NUMBER','STRING','BOOLEAN'].includes(v)?v.toLowerCase():v
    }else if(root&&k==='additionalProperties')out.additionalProperties=v
    else if(root&&k==='required'||!root&&k==='enum'){
      if(!Array.isArray(v))invalid()
      out[k]=v.slice()
    }else if(!root&&['minimum','maximum','minLength','maxLength'].includes(k)){
      out[k]=native&&k.endsWith('Length')&&typeof v==='string'&&/^(0|[1-9]\d{0,2})$/.test(v)?Number(v):v
    }else invalid()
  }
  return root?{properties:{},required:[],additionalProperties:true,...out}:out
}

function declaration(x,source){
  if(!record(x))invalid()
  let raw,native=false
  switch(source){
    case 'mcp':
      if(!shape(x,['name','title','description','inputSchema','outputSchema','annotations','icons','execution','_meta']))invalid()
      raw=x.inputSchema
      break
    case 'anthropic':
      if(!shape(x,['name','description','type','input_schema','input_examples','strict','cache_control','defer_loading','allowed_callers'])||
        has(x,'type')&&x.type!=='custom')invalid()
      raw=x.input_schema
      break
    case 'openai': {
      if(x.type!=='function')invalid()
      const chat=has(x,'function')
      const fields=['name','description','parameters','strict']
      if(chat){
        if(!shape(x,['type','function'])||!shape(x.function,fields))invalid()
        x=x.function
      }else if(!shape(x,[...fields,'type','defer_loading','allowed_callers','async']))invalid()
      raw=chat&&!has(x,'parameters')?empty():x.parameters
      break
    }
    case 'gemini': {
      const forms=['parameters','parametersJsonSchema','parameters_json_schema'].filter(k=>has(x,k))
      if(forms.length>1||!shape(x,['name','description','behavior','response','responseJsonSchema','response_json_schema',...forms]))invalid()
      native=forms[0]==='parameters'
      raw=forms.length?x[forms[0]]:empty()
      break
    }
  }
  const inputSchema=schema(raw,source==='gemini',native)
  const tool={name:x.name,inputSchema}
  validate(tool)
  if(has(x,'strict')&&x.strict!==null&&typeof x.strict!=='boolean')invalid()
  if(x.strict===true&&(inputSchema.additionalProperties||
    source==='openai'&&inputSchema.required.length!==Object.keys(inputSchema.properties).length))invalid()
  return tool
}

// Indices refer to the flattened 1-based declaration positions. A malformed
// document cannot be compared. Unsupported declarations require manual review.
// Scope is the supplied JSON only. In particular, Responses can normalise a
// schema when strict is omitted. We do not guess effective required fields
// or close the object automatically. Supply resolved declarations to compare
// effective schemas, or set strict explicitly when preparing an example.
function readProvider(doc){
  guard(doc)
  const {list,explicitMcp,mcp,localOnly}=envelope(doc)
  if(list.length>64)invalid()
  const sources=new Set(list.map(kind).filter(Boolean))
  const explicitEmpty=list.length===0&&explicitMcp
  if(explicitEmpty)sources.add('mcp')
  if(sources.size!==1)invalid()
  const [source]=sources
  if(mcp&&source!=='mcp')invalid()
  let entries=list
  if(source==='gemini'){
    entries=[]
    for(const group of list){
      const field=record(group)&&has(group,'functionDeclarations')?'functionDeclarations':'function_declarations'
      if(!shape(group,[field])||!Array.isArray(group[field])||!group[field].length)invalid()
      if(entries.length+group[field].length>64)invalid()
      entries.push(...group[field])
    }
  }
  const names=entries.map(x=>source==='openai'&&record(x?.function)?x.function.name:x?.name)
  const counts=new Map()
  for(const n of names)if(typeof n==='string')counts.set(n,(counts.get(n)||0)+1)
  const tools=[],review=[]
  for(const [i,item] of entries.entries()){
    const index=i+1
    if(counts.get(names[i])>1){review.push({index,reason:'duplicate_name'});continue}
    try{tools.push(declaration(item,source))}
    catch{review.push({index,reason:'unsupported_declaration'})}
  }
  return {tools,review,source,identities:Object.fromEntries(tools.map(t=>[t.name,'function'])),
    ...(explicitEmpty?{explicitEmpty:true}:{}),...(localOnly?{localOnly:true}:{})}
}

return { readMcpReplaySnapshot, readProvider }
})()

// local-mcp/openapi.mjs
const { readOpenAPI } = (() => {
// Offline projection of OpenAPI 3.0 and 3.1 JSON into the flat input checker.
// Scope: declared arguments only. No transport, server, authorisation, response,
// serialisation or runtime checks. Keep identities private. They contain paths.

const methods = new Set(['get','post','put','patch','delete','options','head','trace'])
const docs = ['description','summary','example','examples','deprecated']
const annotations = new Set([...docs,'title','default','$comment','externalDocs'])
const alias = x => typeof x === 'string' && /^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/.test(x) &&
  !['constructor','prototype','__proto__'].includes(x)
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x) &&
  [Object.prototype,null].includes(Object.getPrototypeOf(x))
const own = (o,k) => Object.hasOwn(o,k)
const keysOnly = (o,allowed) => object(o) && Object.keys(o).every(k=>allowed.includes(k))
class Review extends Error {}
function requireRule(condition, reason = 'unsupported_schema') {
  if (!condition) throw new Review(reason)
}

// Only dereference named components in the matching collection. JSON Pointer
// lookup never reads inherited keys or resolves URLs, files, examples or defaults.
function resolve(doc, node, group) {
  const seen = new Set()
  while (object(node) && own(node,'$ref')) {
    requireRule(keysOnly(node,['$ref','description','summary']), 'mixed_reference')
    const ref = node.$ref
    requireRule(typeof ref === 'string' && ref.startsWith('#/') && ref.length <= 2048, 'unsupported_reference')
    requireRule(!seen.has(ref) && seen.size < 12, 'reference_cycle_or_limit')
    seen.add(ref)
    let pointer
    try { pointer = decodeURIComponent(ref.slice(2)) }
    catch { throw new Review('invalid_reference') }
    const tokens = pointer.split('/').map(s=>{
      requireRule(!/~(?![01])/.test(s),'invalid_reference')
      return s.replaceAll('~1','/').replaceAll('~0','~')
    })
    const [root,collection,name,...rest] = tokens
    requireRule(root === 'components' && collection === group && !!name && /^[a-zA-Z0-9._-]+$/.test(name),'unsupported_reference')
    requireRule(!rest.length || (group === 'schemas' && rest.length%2 === 0 &&
      rest.every((key,i)=>i%2 ? alias(key) : key === 'properties')), 'unsupported_reference')
    node = doc
    for (const key of tokens) {
      requireRule(object(node) && own(node,key), 'missing_reference')
      node = node[key]
    }
  }
  requireRule(object(node), 'invalid_component')
  return node
}

function schema(doc,value) {
  const raw = resolve(doc,value,'schemas')
  const entries = Object.entries(raw).filter(([key,v])=>{
    if (annotations.has(key)) return false
    if (['nullable','readOnly','writeOnly'].includes(key) && v === false) return false
    return true
  })
  return Object.fromEntries(entries)
}
function scalar(doc,raw) {
  const field = schema(doc,raw)
  requireRule(['string','number','boolean','integer'].includes(field.type))
  if (own(field,'enum')) {
    requireRule(Array.isArray(field.enum) && field.enum.length <= 8)
    field.enum = [...field.enum]
  }
  return field
}
function bodySchema(doc,op,verb) {
  requireRule(['post','put','patch'].includes(verb),'ambiguous_request_body')
  const body = resolve(doc,op.requestBody,'requestBodies')
  requireRule(keysOnly(body,['required','description','content']) && body.required === true, 'unsupported_request_body')
  const type = 'application/json'
  requireRule(keysOnly(body.content,[type]) && own(body.content,type), 'unsupported_media_type')
  const media = body.content[type]
  requireRule(keysOnly(media,['schema','example','examples']) && own(media,'schema'), 'unsupported_media_type')
  const value = schema(doc,media.schema)
  requireRule(keysOnly(value,['type','properties','required','additionalProperties']) && value.type === 'object')
  const s = {properties:{},required:[],additionalProperties:true,...value}
  requireRule(object(s.properties) && Object.keys(s.properties).length <= 18 && Array.isArray(s.required) && s.required.length <= 18)
  s.required = [...s.required].sort()
  s.properties = Object.fromEntries(Object.keys(s.properties).sort().map(k=>[k,scalar(doc,s.properties[k])]))
  return s
}

function parameters(doc,scope) {
  const result = new Map()
  if (!own(scope,'parameters')) return result
  requireRule(Array.isArray(scope.parameters) && scope.parameters.length <= 18,'unsupported_parameters')
  for (const node of scope.parameters) {
    const p = resolve(doc,node,'parameters')
    requireRule(alias(p.name) && (p.in === 'path' || p.in === 'query'), 'unsupported_parameter')
    requireRule(!result.has(p.name), 'duplicate_parameter')
    result.set(p.name,p)
  }
  return result
}

function parameterSchema(doc,params,variables) {
  const required = [], entries = []
  for (const key of [...params.keys()].sort()) {
    const p = params.get(key)
    const path = p.in === 'path'
    requireRule(keysOnly(p,['in','name','schema','required','style','explode','allowReserved','allowEmptyValue',...docs]) &&
      own(p,'schema') && (!own(p,'style') || p.style === (path ? 'simple' : 'form')) &&
      (!own(p,'explode') || typeof p.explode === 'boolean') &&
      (!own(p,'allowEmptyValue') || p.allowEmptyValue === false) &&
      (!own(p,'allowReserved') || p.allowReserved === false) &&
      (!own(p,'required') || typeof p.required === 'boolean'), 'unsupported_parameter')
    requireRule(path === variables.includes(key) && (!path || p.required === true), 'path_parameter_mismatch')
    if (p.required) required.push(key)
    entries.push([key,scalar(doc,p.schema)])
  }
  requireRule(variables.every(key=>params.has(key)), 'path_parameter_mismatch')
  // A closed argument list models the declared client interface only. A server
  // might independently tolerate a removed or undeclared query parameter.
  return {type:'object',properties:Object.fromEntries(entries),required,additionalProperties:false}
}

function extract(doc,{op,verb,path,item}) {
  requireRule(Object.keys(op).every(k=>k.startsWith('x-') ||
    [...docs,'tags','operationId','externalDocs','parameters','requestBody','responses','servers','security'].includes(k)),
    'unsupported_operation')
  const params = parameters(doc,item)
  for (const [name,p] of parameters(doc,op)) {
    // The operation's definition overrides the path's by (name, location).
    requireRule(!params.has(name) || params.get(name).in === p.in, 'ambiguous_parameter')
    params.set(name,p)
  }
  const variables = [...path.matchAll(/\{([^{}]+)\}/g)].map(m=>m[1]).sort()
  requireRule(!/[{}]/.test(path.replace(/\{[^{}]+\}/g,'')) && variables.every(alias) &&
    new Set(variables).size === variables.length, 'invalid_path_template')
  const body = own(op,'requestBody')
  requireRule(!body || (!params.size && !variables.length), 'mixed_body_and_parameters')
  const inputSchema = body ? bodySchema(doc,op,verb) : parameterSchema(doc,params,variables)
  const tool = {name:op.operationId,inputSchema}
  try { validate(tool) } catch { throw new Review('unsupported_schema') }
  // Query fields can be added or removed. Path variables and the operation
  // must still identify the same input before and after the release.
  return {tool,identity:JSON.stringify([verb,path,body?'json':'parameters',variables])}
}

function project(doc) {
  const tools = [], review = [], pairs = [], work = []
  const counts = new Map(), templates = new Map()
  const note = (index,reason)=>review.push({index,reason})
  requireRule(object(doc) && typeof doc.openapi === 'string' && /^3\.(0|1)\.(0|[1-9]\d*)$/.test(doc.openapi),
    'unsupported_openapi_version')
  requireRule(object(doc.paths), 'missing_paths')
  requireRule(!own(doc,'jsonSchemaDialect') || doc.jsonSchemaDialect === 'https://spec.openapis.org/oas/3.1/dialect/base',
    'unsupported_dialect')
  if (own(doc,'webhooks')) note(0,'unsupported_webhooks')
  const paths = Object.keys(doc.paths).filter(k=>!k.startsWith('x-'))
  requireRule(paths.length <= 512, 'operation_limit')
  for (const path of paths) {
    const template = path.replace(/\{[^{}]+\}/g,'{}')
    templates.set(template,(templates.get(template)??0)+1)
    try {
      requireRule(path.length <= 2048 && /^\/[^\s?#]*$/.test(path), 'invalid_path')
      const raw = doc.paths[path]
      if (object(raw) && own(raw,'$ref')) requireRule(doc.openapi.startsWith('3.1.'),'unsupported_reference')
      const item = resolve(doc,raw,'pathItems')
      const verbs = Object.keys(item).filter(k=>methods.has(k))
      requireRule(verbs.length > 0 && Object.keys(item).every(k=>methods.has(k) || k.startsWith('x-') ||
        ['parameters','summary','description','servers'].includes(k)), 'unsupported_path_item')
      for (const verb of verbs) {
        const op = item[verb]
        if (object(op) && alias(op.operationId)) counts.set(op.operationId,(counts.get(op.operationId)??0)+1)
        work.push({op,verb,path,item,template})
      }
    } catch (e) {
      if (!(e instanceof Review)) throw e
      work.push({error:e.message})
    }
    requireRule(work.length<=512,'operation_limit')
  }
  if (!work.length) note(0,'no_operations')
  for (const [i,candidate] of work.entries()) {
    try {
      if (candidate.error) throw new Review(candidate.error)
      const {op,template} = candidate
      requireRule(templates.get(template)===1,'ambiguous_path')
      requireRule(object(op) && own(op,'operationId') && alias(op.operationId),'invalid_operation_id')
      requireRule(counts.get(op.operationId)===1,'duplicate_operation_id')
      const {tool,identity} = extract(doc,candidate)
      tools.push(tool)
      pairs.push([tool.name,identity])
    } catch (e) {
      if (!(e instanceof Review)) throw e
      note(i+1,e.message)
    }
  }
  return {source:'openapi',tools,review,identities:Object.fromEntries(pairs)}
}

// The caller supplies parsed JSON and handles comparisons between documents.
// Index zero identifies a document-level issue. Operation indexes start at one.
function readOpenAPI(doc) {
  try { return project(doc) }
  catch (e) {
    return {source:'openapi',tools:[],review:[{index:0,reason:e instanceof Review?e.message:'invalid_document'}],identities:{}}
  }
}

return { readOpenAPI }
})()

// local-mcp/impact.mjs
const { analyseImpact, approvedBatch } = (() => {
// Local release check. No requests are made and no referenced operation is run.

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
function analyseImpact({before,after,calls=[]}, observeReplay){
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

function approvedBatch(result,names){
  if(result.localOnly||result.report.summary.review||result.report.summary.removed||!Array.isArray(names)||
     names.length<1||names.length>10||new Set(names).size!==names.length)invalid()
  const chosen=result.candidates.filter(p=>names.includes(p.before.name))
  if(chosen.length!==names.length)invalid()
  return {before:{tools:chosen.map(p=>p.before)},after:{tools:chosen.map(p=>p.after)}}
}

return { analyseImpact, approvedBatch }
})()

// gate.mjs
// Private by default: compare data only. No service calls, checkout, network, billing or hooks.

const STANDALONE = true
const instructions = [
  'Ascent gate | compare JSON request declarations locally; no operation is called.',
  'Use ascent-terminal gate or node ascent-gate.mjs, followed by one of:',
  '  --demo [--explain] [--out NEW_FOLDER]                   try 20, 41 and 40 locally',
  '  --replay REPLAY.json [--candidate REPAIRED.json]        local browser export, no Git needed',
  '  --staged api/tools.json [--calls tests/calls.json]     HEAD versus index, not working files',
  '  --base FULL_SHA --head FULL_SHA api/tools.json [--calls tests/calls.json]',
  '  --kit NEW_FOLDER api/tools.json [--calls tests/calls.json]    inert, review before adoption',
  'Run Git comparisons at the trusted repository root. --calls is read from the base commit only.',
  'Use a relative JSON path. An initial ./ and Windows separators are accepted.',
  'In staged mode, stagedChange=false means this file matches HEAD. Unstaged edits are ignored.',
  'The demo explains its result in a terminal. --explain also sends this to stderr in a pipe.',
  'Optional: --out NEW_FOLDER to save private evidence; --proof PATH to replay reviewed synthetic cases.',
  'Add --retain --out NEW_FOLDER to --proof or --candidate to export passing calls after repair.',
  'Optional local draft only: --out NEW_FOLDER --allow PUBLIC.json [--existing PREVIOUS.json].',
  'Exit: 0 clear or successful demo/kit; 1 regression/removal; 2 input; 3 review; 4 risk.',
  'JSON counts on stdout, never identifiers in comparison mode. Node 20+, Git with --no-lazy-fetch.'
].join('\n')
const sha = b => createHash('sha256').update(b).digest('hex')
const oid = x => typeof x === 'string' && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(x)
// Never forward exception text, filenames, arguments or Git stderr to a CI log.
class GateInputError extends Error {}
const invalid = message => { throw new GateInputError(message) }
const requireOK = (x, message) => { if (!x) invalid(message) }
const gitPathHint = 'Use a repository-relative JSON path like api/tools.json. Avoid absolute paths, spaces and parent directories.'
const gitHint = 'Git could not read the local checkout. Run from a trusted repository root with Git supporting --no-lazy-fetch.'
const fileLimit = 2097152
const callsLimit = 131072
const fitsName = name => typeof name === 'string' && name.length <= 200 && name.endsWith('.json') &&
  name.split('/').length <= 8 && name.split('/').every(p =>
    /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(p) && !p.endsWith('.') &&
    !/^(?:aux|con|prn|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p))

function gitPath(raw) {
  // Only normalize separator spelling. Never resolve traversal segments or drives.
  const name = raw.replaceAll('\\', '/').replace(/^\.\//, '')
  requireOK(fitsName(name), gitPathHint)
  return name
}

// JSON.parse would silently use the last duplicate key. Validate first, then inspect
// the validated token stream for repeated decoded keys in the same object.
function decode(bytes, max) {
  requireOK(bytes.length >= 2 && bytes.length <= max)
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  const doc = JSON.parse(text)
  const stack = []
  for (const [token] of text.matchAll(/"(?:\\.|[^"\\])*"\s*:?|[{}[\]]/g)) {
    if (token === '{' || token === '[') {
      requireOK(stack.length < 41)
      stack.push(token === '{' ? new Set() : null)
    } else if (token === '}' || token === ']') stack.pop()
    else if (token.endsWith(':')) {
      const keys = stack.at(-1), name = JSON.parse(token.slice(0, -1))
      requireOK(keys && !keys.has(name))
      keys.add(name)
    }
  }
  return doc
}
function localJSON(path, max, option) {
  let fd
  try {
    requireOK(lstatSync(path).isFile())
    fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0))
    const st = fstatSync(fd)
    requireOK(st.isFile() && st.size <= max)
    const data = readFileSync(fd)
    requireOK(st.size === data.length)
    try { return decode(data, max) }
    catch { invalid('Check ' + option + ' for valid UTF-8 JSON and duplicate keys.') }
  } catch (error) {
    if (error instanceof GateInputError && error.message) throw error
    invalid('Could not read ' + option + '. Check the file path, permissions and size limit.')
  } finally { if (fd !== undefined) closeSync(fd) }
}
function save(dir, entries) {
  requireOK(typeof dir === 'string' && dir.length > 0)
  const contents = Object.entries(entries).map(([name, data]) => [
    name, typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n'
  ])
  try {
    mkdirSync(dir, { mode: 0o700 })
    for (const [name, data] of contents)
      writeFileSync(join(dir, name), data, { flag: 'wx', mode: 0o600 })
  } catch { invalid('Could not save the report. Choose a new output folder inside a writable parent directory.') }
}

// Only object data for explicitly named files. No external diff, checkout, filters,
// remote fetch, automatic fix, repository code, model or request execution.
function git(args, maxBuffer = 4096, hint = gitHint) {
  const r = spawnSync('git', [
    '--no-pager', '--no-optional-locks', '--no-replace-objects', '--no-lazy-fetch',
    '--literal-pathspecs', '-c', 'core.fsmonitor=false', '-c', 'protocol.allow=never', ...args
  ], {
    shell: false, windowsHide: true, maxBuffer, timeout: 10000,
    stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env,
      GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '' }
  })
  requireOK(!r.error && r.status === 0 && r.stdout.length <= maxBuffer, hint)
  return r.stdout
}
function commit(ref) {
  requireOK(ref === 'HEAD' || oid(ref))
  const value = git(['rev-parse', '--verify', ref + '^{commit}'], 4096, ref === 'HEAD' ?
    'Staged comparison needs an existing commit. Check that HEAD is available locally.' :
    'Check that both full commit IDs exist locally.').toString().trim()
  requireOK(oid(value) && (ref === 'HEAD' || value === ref))
  return value
}
function lookup(tree, path) {
  requireOK(fitsName(path))
  const staged = tree === 'index'
  const rows = git(staged ? ['ls-files', '--stage', '-z', '--', path] :
    ['ls-tree', '-z', tree, '--', path]).toString('utf8').split('\0')
  if (rows.length === 1 && !rows[0]) return null
  requireOK(rows.length === 2 && rows[1] === '')
  const [metadata, actual] = rows[0].split('\t')
  requireOK(path === actual)
  const fields = metadata.split(' ')
  requireOK(fields.length === 3 && ['100644', '100755'].includes(fields[0]))
  requireOK(staged ? fields[2] === '0' : fields[1] === 'blob')
  const hash = fields[staged ? 1 : 2]
  requireOK(oid(hash))
  return hash
}
function blob(hash, max) {
  requireOK(oid(hash))
  const size = Number(git(['cat-file', '-s', hash]).toString().trim())
  requireOK(Number.isSafeInteger(size) && size > 1 && size <= max)
  const bytes = git(['cat-file', 'blob', hash], max)
  requireOK(size === bytes.length)
  return decode(bytes, max)
}
// A browser export is plain JSON for review, not an executable instruction, signed
// record or approval. Recompute the original failure before comparing any repair.
function readReplay(opts) {
  const input = localJSON(opts.replay, 262144, '--replay')
  requireOK(input && Object.keys(input).length === 3 && input.before && input.after &&
    Array.isArray(input.calls) && input.calls.length > 0 && input.calls.length <= 50,
    'A replay needs before, after and 1 to 50 synthetic calls. Use a complete browser export.')
  const { before, after, calls } = input
  const prior = review({ before, after, calls })
  if (!opts.candidate) return { before, after, calls, provenance: { mode: 'replay' }, prior }
  requireOK(prior.report.status === 'block' && prior.report.summary.regressions > 0 &&
    !prior.report.summary.review && !prior.report.summary.removed,
    'Use --candidate with a replay that reproduces a rejected call, with no removals or unresolved checks.')
  const proposed = localJSON(opts.candidate, fileLimit, '--candidate')
  requireOK(proposed)
  return { before, after: proposed, calls,
    provenance: { mode: 'candidate', previouslyRejected: prior.report.summary.regressions } }
}
function readRevision(opts) {
  requireOK(git(['rev-parse', '--show-prefix']).toString().trim() === '', 'Run from the repository root and use the path relative to it.')
  const base = commit(opts.staged ? 'HEAD' : opts.base)
  const head = opts.staged ? 'index' : commit(opts.head)
  const beforeId = lookup(base, opts.path), afterId = lookup(head, opts.path)
  requireOK(beforeId || afterId, opts.staged ?
    'The file is absent from both HEAD and the index. Check its spelling and review git diff --cached --name-only.' :
    'The file is absent from both commits. Check its repository-relative path and spelling.')
  const before = beforeId ? blob(beforeId, fileLimit) : null
  const after = afterId ? blob(afterId, fileLimit) : null
  requireOK((!beforeId || before) && (!afterId || after))
  const callId = opts.calls && lookup(base, opts.calls)
  requireOK(!opts.calls || callId, 'The --calls file must exist in the base commit. Check its path or omit --calls.')
  const calls = opts.calls ? blob(callId, callsLimit) : []
  requireOK(Array.isArray(calls), 'Use a JSON array of synthetic requests for --calls.')
  if (opts.proof) {
    const extra = localJSON(opts.proof, callsLimit, '--proof')
    requireOK(Array.isArray(extra) && extra.length > 0 && extra.length <= 50)
    calls.push(...extra)
  }
  requireOK(calls.length <= 50)
  return { before, after, calls, provenance: { base, head, beforeId, afterId } }
}

// Prefer a neighboring witness/control pair over arbitrary extremes. Keep the
// original proof if a second rule or enum defeats either side of the pair.
function nearest(example, calls) {
  if (!example) return null
  const { before, after } = example
  const previous = before.tools[0].inputSchema.properties
  const current = after.tools[0].inputSchema.properties
  const ids = new Set(calls.map(c => c.id))
  const fresh = label => {
    let id = label, i = 1
    while (ids.has(id)) id = label + '_' + i++
    ids.add(id)
    return id
  }
  const call = { ...example.call, id: fresh('ascent_boundary') }
  const control = { ...example.control, id: fresh('ascent_control') }
  const compare = (a, b) => replaySavedCalls({ before, after, calls: [a, b] }).results
  for (const issue of example.issues) {
    const key = issue.path.slice(1)
    const old = previous[key], rule = current[key]
    if (!old || !rule || old.type !== rule.type) continue
    const length = rule.type === 'string'
    if (!length && rule.type !== 'integer') continue
    const max = length ? 'maxLength' : 'maximum', min = length ? 'minLength' : 'minimum'
    for (const [limit, delta] of [[max, 1], [min, -1]]) {
      if (issue.code !== limit || !Number.isSafeInteger(rule[limit])) continue
      const x = rule[limit], val = n => length ? 'x'.repeat(n) : n
      if (length && (x + delta < 0 || x + delta > 129)) continue
      const a = { ...call, arguments: { ...call.arguments, [key]: val(x + delta) } }
      const b = { ...control, arguments: { ...call.arguments, [key]: val(x) } }
      const [fail, pass] = compare(a, b)
      if (fail.status === 'block' && pass.status === 'pass' && fail.after.issues.length === 1 &&
          fail.after.issues[0].code === limit && fail.after.issues[0].path === issue.path)
        return { ...example, call: a, control: b, issues: fail.after.issues, adjacent: true }
    }
  }
  return { ...example, call, control, adjacent: false }
}
const exitCode = { clear: 0, block: 1, review: 3, risk: 4 }
function review(input) {
  const { before, after, calls } = input
  if (!before || !after) {
    // A missing baseline is not a pass. Treat a deleted declaration file as a removal.
    const check = analyseImpact({ before: before || after, after: before || after, calls })
    const status = before ? 'block' : 'review'
    const summary = { compared: 0, added: 0, removed: 0, passing: 0, regressions: 0,
      uncovered: 0, covered: 0, review: check.report.summary.review + Number(!before) }
    return { report: { status, summary, file: before ? 'removed' : 'new', executed: false, billable: false },
      proof: null, remaining: null, candidates: [] }
  }
  const value = analyseImpact({ before, after, calls })
  const proof = nearest(value.example, calls)
  if (!proof || value.report.summary.review || value.report.summary.removed || calls.length >= 50)
    return { ...value, proof: null, remaining: null }
  // Replay the exact new fixture on the real supplied declaration formats.
  // Only surface a proof when it demonstrates one more regression and closes a missing rule.
  let withProof
  try { withProof = analyseImpact({ before, after, calls: [...calls, proof.call] }) }
  catch { return { ...value, proof: null, remaining: null } }
  const s = withProof.report.summary
  if (s.review || s.regressions !== value.report.summary.regressions + 1 || s.uncovered >= value.report.summary.uncovered)
    return { ...value, proof: null, remaining: null }
  const accepted = replaySavedCalls({ before: proof.after, after: proof.after, calls: [proof.control] })
  requireOK(accepted.status === 'pass')
  return { ...value, proof, remaining: withProof }
}
async function optionalDraft(input, result, opts) {
  if (!opts.allow) return { status: 'not_requested', draft: null }
  if (result.localOnly) return { status: 'private_snapshot', draft: null }
  if (result.report.status !== 'risk' || !result.remaining) return { status: 'skipped', draft: null }
  if (!result.remaining.report.summary.uncovered) return { status: 'free_case_sufficient', draft: null }
  const allow = localJSON(opts.allow, 8192, '--allow')
  const batch = approvedBatch(result.remaining, allow?.publicAliases)
  const existing = opts.existing ? localJSON(opts.existing, 16777216, '--existing') : undefined
  const calls = [...input.calls, result.proof.call].filter(c => allow.publicAliases.includes(c.name))
  const prepared = await prepareCoverageDraft({ ...batch, calls, allow, existing })
  return { status: prepared.report.draftStatus, draft: prepared.draft }
}
function output(result, stage, extra = {}) {
  const { report, proof, remaining } = result
  const next = report.status === 'clear' ? 'checked_rules_only' :
    report.status === 'block' ? 'restore_or_migrate' :
    report.status === 'review' ? 'manual_review' :
    proof ? 'replay_boundary' : 'inspect_change'
  return { format: 'ascent-gate/1', mode: stage, status: report.status,
    exit: exitCode[report.status], file: report.file || 'matched', ...report.summary,
    witness: Boolean(proof), adjacent: Boolean(proof?.adjacent),
    gapsAfterWitness: remaining?.report.summary.uncovered ?? null,
    extraTestTools: report.status === 'risk' ? remaining?.candidates.length ?? 0 : 0,
    next, ...extra, executed: false, billable: false }
}
function evidence(result, source, draft) {
  const entries = { 'report.json': { ...result.report, provenance: source, draftStatus: draft.status,
    gapsAfterWitness: result.remaining?.report.summary.uncovered ?? null } }
  if (result.proof) {
    entries['proof.json'] = [result.proof.call]
    entries['control.json'] = [result.proof.control]
  }
  if (!result.localOnly && result.report.status === 'risk' && result.remaining?.candidates.length) {
    const gapCount = result.remaining.report.summary.uncovered
    entries['next.md'] = [
      '# After the free example',
      '',
      'Untested rule patterns still open after adding proof.json: ' + gapCount + '.',
      'First inspect the report locally. Restore compatibility or deliberately migrate.',
      'If restoring compatibility clears the gaps, stop. Writing synthetic tests by hand is free.',
      '',
      'Optional: a generated pack can cover selected public tool changes. No purchase is required.',
      'Listing: https://apify.com/ascentterminal/ai-tool-migration-test-generator',
      'One reproduced pack is listed at $0.49 for up to ten supported pairs. Account costs can apply.',
      'Review earlier results, pending jobs, current price and terms before even considering a new run.',
      'To draft offline only, approve exact public aliases locally and rerun with --allow in a fresh output folder.',
      'A draft needs explicit spending approval for the exact input. Never submit private declarations or calls.',
      'Verify any returned dataset row locally: ascent-terminal verify-pack draft.json result.json --out reviewed',
      'Use --proof with a reviewed synthetic calls array to recheck future releases. Never auto-run paid tools.',
      ''
    ].join('\n')
  }
  if (draft.draft) entries['draft.json'] = draft.draft
  return entries
}
const interactive = Boolean(process.stdout.isTTY && process.stderr.isTTY)
function demo(opts) {
  const doc = maximum => ({ tools: [{ name: 'list_items', inputSchema: { type: 'object',
    properties: { limit: { type: 'integer', minimum: 1, maximum } },
    additionalProperties: false, required: ['limit'] } }] })
  const calls = [{ id: 'small', name: 'list_items', arguments: { limit: 20 } }]
  const before = doc(100), after = doc(40)
  const result = review({ before, after, calls })
  const { proof, remaining } = result
  requireOK(result.report.status === 'risk' && proof?.adjacent && proof.call.arguments.limit === 41 &&
    proof.control.arguments.limit === 40 && remaining.report.status === 'block')
  const repaired = review({ before, after: before, calls: [...calls, proof.call] })
  requireOK(repaired.report.status === 'clear' && repaired.report.summary.passing === 2)
  if (opts.out) save(opts.out, { 'before.json': before, 'after.json': after, 'calls.json': calls,
    ...evidence(result, { mode: 'synthetic_demo' }, { status: 'not_requested' }) })
  console.log(JSON.stringify({ format: 'ascent-gate-demo/1', synthetic: true, savedRequest: 20,
    oldLimit: 100, newLimit: 40, passingControl: proof.control.arguments.limit,
    rejected: proof.call.arguments.limit, firstReview: result.report.status,
    afterKeepingTest: remaining.report.status, afterRestoringLimit: repaired.report.status,
    testsPassingAfterFix: repaired.report.summary.passing, executed: false, billable: false }))
  if (interactive || opts.explain) {
    console.error('A request for 20 still passes after the limit drops from 100 to 40.')
    console.error('41 now fails and 40 still passes. Restoring the old limit clears both tests.')
    console.error('To check your own change, stage the intended JSON file in a trusted repository.')
    console.error('From the repository root, replace --demo with --staged api/tools.json using your file path.')
  }
}

// Written only to a fresh review folder, never to .github. No installs. In CI,
// the command and fixture baseline come from the target branch, never the PR.
function template(opts) {
  const command = 'node ../approved/.ascent/gate.mjs --base "$BASE" --head "$MERGED" ' +
    opts.path + (opts.calls ? ' --calls ' + opts.calls : '')
  return [
    '# Review runner costs, pins, paths and branch protections before enabling.',
    '# Only Ascent output is counts-only. Runner checkout itself can log repository metadata.',
    'name: Ascent contract gate',
    '"on":',
    '  pull_request:',
    '    paths:',
    "      - '" + opts.path + "'",
    ...(opts.calls ? ["      - '" + opts.calls + "'"] : []),
    "      - '.ascent/gate.mjs'",
    "      - '.github/workflows/ascent-gate.yml'",
    'permissions:',
    '  contents: read',
    'jobs:',
    '  compare:',
    '    runs-on: ubuntu-latest',
    '    timeout-minutes: 6',
    '    steps:',
    '      - name: Read the approved, committed checker',
    '        uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1',
    '        with:',
    '          ref: ' + '$' + '{{ github.event.pull_request.base.sha }}',
    '          path: approved',
    '          persist-credentials: false',
    '          sparse-checkout-cone-mode: false',
    '          sparse-checkout: /.ascent/gate.mjs',
    '      - name: Read the proposed merge revision with its base commit',
    '        uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1',
    '        with:',
    '          ref: ' + '$' + '{{ github.sha }}',
    '          path: candidate',
    '          fetch-depth: 0',
    '          persist-credentials: false',
    '      - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0',
    '        with:',
    "          node-version: '24'",
    '          package-manager-cache: false',
    '      - name: Compare synthetic inputs, do not call a service',
    '        working-directory: candidate',
    '        env:',
    '          BASE: ' + '$' + '{{ github.event.pull_request.base.sha }}',
    '          MERGED: ' + '$' + '{{ github.sha }}',
    '        run: ' + command,
    ''
  ].join('\n')
}
function kit(opts) {
  const content = readFileSync(STANDALONE ? new URL(import.meta.url) :
    new URL('./standalone/ascent-gate.mjs', import.meta.url), 'utf8')
  requireOK(content.includes('const STANDALONE = true'))
  const digest = sha(content)
  const usage = 'node gate.mjs --staged ' + opts.path + (opts.calls ? ' --calls ' + opts.calls : '')
  const notes = [
    '# Review first. Nothing has been installed.',
    '',
    '1. Inspect gate.mjs and verify its SHA-256 against a trusted release. This copy: ' + digest + '.',
    '2. In this folder: node gate.mjs --demo. It proves that 20 passes, 41 fails and 40 still works.',
    '3. In a trusted repo, review your staged declaration change from the root. Adjust the script path:',
    '',
    '    ' + usage + ' --out ../private-check-1',
    '',
    '4. If proof.json is present, inspect this synthetic fixture locally. Run:',
    '',
    '    ' + usage + ' --proof ../private-check-1/proof.json',
    '',
    '5. Restore compatibility, stage the intended repair and run step 4 again. Keep useful fixtures.',
    '   Add --retain --out ../private-check-2 only to export all passing synthetic calls after repair.',
    '   Inspect cases-for-review.json before manually promoting it to the next approved baseline.',
    '   Calls come from HEAD, not the proposed index. A selected file must be committed first.',
    '   Deliberate migrations need review. Clear means only the supported declarations passed.',
    '   The runner returns 1 for breaks, 2 for errors, 3 for manual review and 4 for risks.',
    '',
    'Optional CI: approve runner costs and inspect both pinned actions and the workflow before copying.',
    'Commit the reviewed gate.mjs to .ascent/gate.mjs on your base branch first. Check Git permissions.',
    'Only then consider copying ascent-gate.yml.example to .github/workflows/ascent-gate.yml.',
    'The example checks paths on matching pull requests. It never starts a purchase or sends a report.',
    'All non-zero statuses fail the job. Do not require a path-filtered job across unrelated changes.',
    'Review any changes to the workflow, runner and synthetic fixtures separately before merging.',
    'To remove, retire branch requirements, then remove the workflow and checker. Synthetic tests are yours.',
    'More details: https://ascentterminal.com/workflows/coverage',
    ''
  ].join('\n')
  save(opts.kit, { 'gate.mjs': content, 'gate.mjs.sha256': digest + '  gate.mjs\n',
    'ascent-gate.yml.example': template(opts), 'READ-FIRST.md': notes })
  console.log(JSON.stringify({ format: 'ascent-kit/1', checksum: digest,
    installed: false, scheduled: false, executed: false, billable: false }))
}
function parse(args) {
  requireOK(args.length, 'Start with --demo for a local example or --staged api/tools.json for a staged change.')
  const opts = Object.create(null)
  for (let i = 0; i < args.length; ++i) {
    const arg = args[i]
    if (!arg.startsWith('--')) {
      requireOK(!opts.path, 'Choose one JSON declaration path.')
      opts.path = gitPath(arg)
      continue
    }
    const key = arg.slice(2)
    requireOK(!Object.hasOwn(opts, key), 'Supply each option only once.')
    if (key === 'demo' || key === 'staged' || key === 'retain' || key === 'explain') opts[key] = true
    else {
      requireOK(['base','head','kit','calls','out','allow','existing','proof','replay','candidate'].includes(key), 'Unknown option. Run --help to see the available commands.')
      const value = args[++i]
      requireOK(value && !value.startsWith('-') && value.length <= 1024, 'Supply a value for --' + key + '.')
      opts[key] = key === 'calls' ? gitPath(value) : value
    }
  }
  requireOK(!opts.explain || opts.demo, 'Use --explain with --demo.')
  if (opts.demo) requireOK(Object.keys(opts).every(k => ['demo','out','explain'].includes(k)), 'Use --demo alone or with --out and --explain.')
  else if (opts.replay) {
    requireOK(Object.keys(opts).every(k => ['replay','candidate','out','retain'].includes(k)))
    requireOK(!opts.retain || (opts.out && opts.candidate))
  } else {
    requireOK(!opts.candidate)
    requireOK(opts.path, opts.staged ? 'Supply a staged declaration path, for example --staged api/tools.json.' : gitPathHint)
    requireOK(!opts.calls || opts.calls.toLowerCase() !== opts.path.toLowerCase(), 'Choose different files for the declaration and --calls.')
    if (opts.kit) requireOK(Object.keys(opts).every(k => ['kit','path','calls'].includes(k)))
    else {
      requireOK(opts.staged ? !opts.base && !opts.head : oid(opts.base) && oid(opts.head))
      requireOK(!opts.retain || (opts.proof && opts.out && !opts.allow))
      requireOK((!opts.allow || opts.out) && (!opts.existing || opts.allow))
    }
  }
  return opts
}
async function main(args) {
  if (args.length === 1 && ['--help','-h'].includes(args[0])) { console.log(instructions); return 0 }
  requireOK(Number(process.versions.node.split('.')[0]) >= 20, 'Install Node.js 20 or newer.')
  const opts = parse(args)
  if (opts.demo) { demo(opts); return 0 }
  if (opts.kit) { kit(opts); return 0 }
  const input = opts.replay ? readReplay(opts) : readRevision(opts)
  const result = input.prior || review(input)
  const draft = await optionalDraft(input, result, opts)
  const retain = Boolean(opts.retain && result.report.status === 'clear' &&
    result.report.summary.passing === input.calls.length)
  if (opts.out) {
    const entries = evidence(result, input.provenance, draft)
    // Export the full, reviewed synthetic suite only on explicit request and after
    // repair. Keep a portable, bounded JSON array. Never edit the project or index.
    if (retain) {
      const suite = JSON.stringify(input.calls)
      requireOK(Buffer.byteLength(suite) <= callsLimit)
      entries['cases-for-review.json'] = suite
    }
    save(opts.out, entries)
  }
  const mode = opts.replay ? input.provenance.mode : opts.staged ? 'staged' : 'committed'
  const verdict = output(result, mode,
    { privateFiles: Boolean(opts.out), retained: retain, draft: draft.status })
  if (opts.staged) {
    verdict.stagedChange = input.provenance.beforeId !== input.provenance.afterId
    if (!verdict.stagedChange && interactive)
      console.error('This file matches HEAD. Unstaged edits were ignored. Review git diff --cached --name-only.')
  }
  console.log(JSON.stringify(verdict))
  return verdict.exit
}
try { process.exitCode = await main(process.argv.slice(2)) }
catch (error) {
  const hint = error instanceof GateInputError && error.message
  console.error('Ascent gate: ' + (hint || 'Check JSON inputs, supported declarations, size limits and option combinations. Run --help.'))
  process.exitCode = 2
}
