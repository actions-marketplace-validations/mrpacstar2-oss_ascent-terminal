import {readFileSync, lstatSync, writeFileSync} from 'node:fs'
import {importMigrationPack} from './local-mcp/pack-import.mjs'

function read(p) {
  const s=lstatSync(p)
  if (!s.isFile() || s.size>262144) throw Error()
  return JSON.parse(readFileSync(p,'utf8'))
}
try {
  const [input,result,output]=process.argv.slice(2)
  if(process.argv.length!==5)throw Error()
  const verified=importMigrationPack(read(input),read(result))
  writeFileSync(output,JSON.stringify(verified.calls,null,2)+'\n',{flag:'wx',mode:0o600})
  console.log('Verified',verified.calls.length,'regressions and passing controls. Review the new calls file before merging.')
} catch {
  console.error('Use node convert-pack.mjs changes.json result.json fresh-calls.json with a matching ascent-migration/1 pack, 1–50 cases, inputs up to 256 KiB and a new output path.')
  process.exitCode=2
}
