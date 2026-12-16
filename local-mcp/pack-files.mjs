import { constants, closeSync, fstatSync, lstatSync, openSync, readSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PackError } from './pack-import.mjs'

function readJson(file, label, maxBytes) {
  let fd
  try {
    if (!lstatSync(file).isFile()) throw Error()
    fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0))
    const info = fstatSync(fd)
    if (!info.isFile() || info.size < 1 || info.size > maxBytes) throw Error()
    const buffer = Buffer.alloc(info.size + 1)
    let position = 0
    while (position < buffer.length) {
      const n = readSync(fd, buffer, position, buffer.length-position, null)
      if (!n) break
      position += n
    }
    if (position !== info.size) throw Error()
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buffer.subarray(0,position)))
  } catch {
    throw new PackError('Check ' + label + '. Expected a regular UTF-8 JSON file up to ' + (maxBytes / 1048576) + ' MiB.')
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

export function readPair(input, result) {
  return [readJson(input, 'the public draft or changes', 1048576), readJson(result, 'the report', 16*1048576)]
}

export function writeJson(file, data) {
  try {
    writeFileSync(file, JSON.stringify(data) + '\n', {flag:'wx',mode:0o600})
  } catch {
    throw new PackError('Could not create the output. Choose a new path in a writable directory.')
  }
}

export function writeBatches(out, verified) {
  const make = path => {
    try { mkdirSync(path,{mode:0o700}) }
    catch { throw new PackError('Use a new output directory with an existing, writable parent. Existing files are never replaced.') }
  }
  make(out)
  const {schemaDigest, toolCount, caseCount, unconfirmedPairs} = verified
  const batches = []
  for (const {folder, before, after, calls, controls} of verified.batches) {
    // Folder names are generated from counters, never from an input value.
    const path = join(out,folder)
    make(path)
    for (const [key, data] of Object.entries({before,after,calls,controls})) writeJson(join(path,key + '.json'),data)
    batches.push({folder,caseCount:calls.length})
  }
  // Last file marks a complete export. Never accept a partial directory for CI.
  writeJson(join(out,'manifest.json'),{
    format:'ascent-verified-fixtures/1',schemaDigest,toolCount,caseCount,unconfirmedPairs,batches
  })
}
