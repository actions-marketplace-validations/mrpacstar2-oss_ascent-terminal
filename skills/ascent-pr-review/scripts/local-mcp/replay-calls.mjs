// Compare examples against declarations only. No described operation is invoked.
export function replaySavedCalls(input){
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
