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
export function validate(t){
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
