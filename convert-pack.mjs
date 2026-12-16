import { importMigrationPack, PackError } from './local-mcp/pack-import.mjs'
import { readPair, writeJson } from './local-mcp/pack-files.mjs'

try {
  const [input,result,output] = process.argv.slice(2)
  if (process.argv.length !== 5) throw Error()
  const verified = importMigrationPack(...readPair(input,result))
  writeJson(output,verified.calls)
  console.log('Verified',verified.calls.length,'regressions and passing controls. Review the new calls file before merging.')
} catch (error) {
  if (error instanceof PackError) console.error(error.message)
  console.error('Use node convert-pack.mjs changes.json result.json fresh-calls.json for a small, matching ascent-migration/1 pack. For separate controls or larger packs, use node verify-pack.mjs changes.json result.json --out fresh-directory.')
  process.exitCode = 2
}
