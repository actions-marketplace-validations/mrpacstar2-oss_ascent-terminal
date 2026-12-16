import {lstatSync,readFileSync} from 'node:fs'
import {replaySavedCalls} from './replay-calls.mjs'
function json(path) {
  const s=lstatSync(path)
  if(!s.isFile() || !s.size || s.size>262144)throw Error()
  return JSON.parse(readFileSync(path,'utf8'))
}
try {
  if(process.argv.length!==5)throw Error()
  const [before,after,calls]=process.argv.slice(2).map(json)
  const data={before,after,calls}
  if(Buffer.byteLength(JSON.stringify(data))>262144)throw Error()
  const r=replaySavedCalls(data)
  console.log(JSON.stringify({status:r.status,summary:r.summary,checks:r.results.map((r,i)=>({
    position:i+1,status:r.status,issues:[...r.before.issues,...r.after.issues].map(issue=>issue.code)
  }))}))
  process.exitCode={block:1,pass:0,review:3}[r.status]
} catch {
  console.error('Supply approved.json proposed.json calls.json. Use plain JSON files with up to 50 synthetic calls and 256 KiB combined.')
  process.exitCode=2
}
