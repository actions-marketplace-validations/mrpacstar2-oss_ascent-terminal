// Read declaration-only JSON locally. Compare argument schemas, never runtime behaviour.
import {validate} from './check-flat.mjs'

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

function envelope(doc){
  if(Array.isArray(doc))return doc
  if(!record(doc))invalid()
  if(has(doc,'result')){
    if(!shape(doc,['jsonrpc','id','result'])||doc.jsonrpc!=='2.0'||
       !(typeof doc.id==='string'||Number.isSafeInteger(doc.id))||!record(doc.result)||
       !Array.isArray(doc.result.tools))invalid()
    doc=doc.result
  }
  if(has(doc,'functionDeclarations')||has(doc,'function_declarations'))return [doc]
  if(!shape(doc,['tools','nextCursor','_meta'])||!Array.isArray(doc.tools)||doc.nextCursor!=null)invalid()
  return doc.tools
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
export function readProvider(doc){
  guard(doc)
  const list=envelope(doc)
  if(list.length>64)invalid()
  const sources=new Set(list.map(kind).filter(Boolean))
  if(sources.size!==1)invalid()
  const [source]=sources
  if(record(doc)&&(has(doc,'result')||has(doc,'nextCursor')||has(doc,'_meta'))&&source!=='mcp')invalid()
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
  return {tools,review,source,identities:Object.fromEntries(tools.map(t=>[t.name,'function']))}
}
