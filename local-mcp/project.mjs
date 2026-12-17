// Compare complete snapshots by relative filename. No I/O, network or invocation.
// Keep reports and samples local. Only explicitly approved schema pairs enter a draft.
import {analyseImpact} from './impact.mjs'
import {prepareCoverageDraft} from './coverage.mjs'

const own=(x,k)=>Object.hasOwn(x,k)
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)
const keys=(x,allowed)=>obj(x)&&Object.keys(x).every(k=>allowed.includes(k))
const invalid=()=>{throw new TypeError('Check project file paths, limits, declarations, calls and public selections.')}
const validPath=s=>typeof s==='string'&&s.length<=200&&s.endsWith('.json')&&s.split('/').length<=8&&
 s.split('/').every(c=>/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(c)&&!c.endsWith('.')&&!/^(?:aux|con|prn|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(c))
const flags=['compared','added','removed','passing','regressions','uncovered','covered','review']
const rank={block:0,review:1,risk:2,clear:3}
const encoder=new TextEncoder()
const cmp=(a,b)=>a<b?-1:a>b?1:0
const label=/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,63}$/
function callsOK(calls){
 return Array.isArray(calls)&&calls.length<=50&&calls.every(c=>keys(c,['id','name','arguments'])&&typeof c.id==='string'&&label.test(c.id)&&
   typeof c.name==='string'&&label.test(c.name)&&obj(c.arguments))
}
export function analyseProject(input){
 if(!keys(input,['files'])||!Array.isArray(input.files)||!input.files.length||input.files.length>25)invalid()
 const seen=new Set(),files=[],candidates=[],examples=[]
 let total=0
 const summary={files:input.files.length,addedFiles:0,removedFiles:0,compared:0,added:0,removed:0,
  passing:0,regressions:0,uncovered:0,covered:0,review:0,candidates:0}
 for(const f of input.files){
  if(!keys(f,['path','before','after','calls'])||!validPath(f.path)||seen.has(f.path.toLowerCase()))invalid()
  seen.add(f.path.toLowerCase())
  const old=own(f,'before'),next=own(f,'after')
  const calls=own(f,'calls')?f.calls:[]
  if(!old&&!next||!callsOK(calls)||!old&&calls.length)invalid()
  for(const k of ['before','after','calls']){
   if(!own(f,k))continue
   if(!f[k]||typeof f[k]!=='object')invalid()
   const size=encoder.encode(JSON.stringify(f[k])).length
   total+=size
   if(total>10485760||size>(k==='calls'?131072:2097152))invalid()
  }
  // A new document has no baseline. Validate its shape, without claiming any comparisons.
  // A missing file is always a block, including when its old definitions need manual review.
  const {report:r,candidates:open,example,localOnly}=analyseImpact({
    before:old?f.before:f.after,after:next?f.after:f.before,calls
  })
  if(!old||!next){
   const side=old?'before':'after'
   const review=r.review.filter(x=>!['before','after'].includes(x.side)||x.side===side)
   const stats={compared:0,added:0,removed:0,passing:0,regressions:0,uncovered:0,covered:0,review:review.length}
   if(!next)summary.removedFiles++
   else summary.addedFiles++
   summary.review+=stats.review
   files.push({path:f.path,kind:old?'removed':'added',status:old?'block':review.length?'review':'clear',
    source:{before:old?r.source.before:null,after:next?r.source.after:null},
    summary:stats,issues:[],removed:[],added:[],review})
   continue
  }
  const {status,source,summary:stats,issues,removed,added,review}=r
  files.push({path:f.path,kind:'compared',status,source,summary:stats,issues,removed,added,review})
  for(const k of flags)summary[k]+=stats[k]
  if(example)examples.push({path:f.path,example})
  // Private MCP snapshots remain local even with an explicit project allowlist.
  if(!localOnly&&!stats.review&&!stats.removed)for(const pair of open){
   const name=pair.before.name
   const fields=issues.filter(i=>!i.covered&&i.tool===name).length
   candidates.push({path:f.path,name,fields,pair})
  }
 }
 files.sort((a,b)=>rank[a.status]-rank[b.status]||cmp(a.path,b.path))
 candidates.sort((a,b)=>b.fields-a.fields||cmp(a.path,b.path)||cmp(a.name,b.name))
 examples.sort((a,b)=>cmp(a.path,b.path))
 summary.candidates=candidates.length
 const status=summary.removedFiles||summary.removed||summary.regressions?'block':
  summary.review?'review':summary.uncovered||summary.covered?'risk':'clear'
 const report={format:'ascent-project/1',status,summary,files,
  opportunities:candidates.map(({path,name,fields})=>({path,name,fields})),
  executed:false,billable:false,scope:'Supported flat input declarations and synthetic calls. No operations invoked.'}
 return {report,candidates,examples}
}

export async function prepareProjectDraft(result,allow,existing){
 if(!keys(allow,['publicSchemas','selections'])||allow.publicSchemas!==true||!Array.isArray(allow.selections)||
    !allow.selections.length||allow.selections.length>10)invalid()
 const names=new Set()
 const selected=allow.selections.map(x=>{
  if(!keys(x,['name','path'])||!validPath(x.path)||typeof x.name!=='string'||names.has(x.name))invalid()
  const row=result.candidates.find(c=>c.path===x.path&&c.name===x.name)
  if(!row)invalid()
  names.add(x.name)
  return row.pair
 })
 // Selection is limited to proven coverage gaps. Saved calls and project paths never leave this analysis.
 // The coverage checker revalidates each public schema and checks the canonical digest for reuse.
 const prepared=await prepareCoverageDraft({
  before:{tools:selected.map(p=>p.before)},after:{tools:selected.map(p=>p.after)},calls:[],
  allow:{publicSchemas:true,publicAliases:[...names]},existing
 })
 if(prepared.draft&&prepared.draft.proposed_arguments.input.changes.length!==selected.length)invalid()
 return {status:prepared.report.draftStatus,draft:prepared.draft}
}
