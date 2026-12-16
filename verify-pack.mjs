#!/usr/bin/env node
// Node.js 20+. Reads local data only. No network, package install or Actor execution.
import { PackError, verifyMigrationPack } from './local-mcp/pack-import.mjs'
import { readPair, writeBatches } from './local-mcp/pack-files.mjs'

const help = [
  'node verify-pack.mjs changes.json result.json [--out new-directory]',
  'Use the exact Actor input or an Ascent draft, and one ascent-migration/1 result.',
  'Limits are 1 MiB for the changes, 16 MiB for the result, and 24 cases for each of 10 tool pairs.',
  'Exit 0 verified, 1 did not reproduce, 2 input or output error, 3 no witnesses.',
  'Verification checks the supplied cases. It cannot prove completeness or provenance.'
].join('\n')

try {
  const args = process.argv.slice(2)
  if (args.length === 1 && ['--help','-h'].includes(args[0])) console.log(help)
  else {
    const [source, result, flag, out] = args
    if (args.length !== 2 && !(args.length === 4 && flag === '--out' && out.trim())) throw new PackError(help)
    const verified = verifyMigrationPack(...readPair(source,result))
    if (out) writeBatches(out,verified)
    console.log('Verified ' + verified.caseCount + ' reproduced regressions and ' +
      verified.caseCount + ' passing controls across ' + verified.toolCount + ' tool pairs.')
    if (verified.unconfirmedPairs.length) console.log('No witness in sample for pair numbers ' + verified.unconfirmedPairs.join(', ') + '. Review separately.')
    if (out) console.log('Wrote ' + verified.batches.length + ' local fixture batches. Review manifest.json before use.')
  }
} catch (error) {
  console.error(error instanceof PackError ? error.message : 'Check both files and supported flat input fields. See VERIFY-PACK.md.')
  process.exitCode = error instanceof PackError ? error.code : 2
}
