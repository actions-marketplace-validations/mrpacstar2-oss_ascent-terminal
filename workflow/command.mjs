import {readFileSync,lstatSync,statSync} from 'node:fs'
import {setTimeout as pause} from 'node:timers/promises'
import {createHash} from 'node:crypto'
import {assess, demo, verifyPlan} from './assessment.mjs'
import {decode, git, oid, commit, root} from './git.mjs'
import {htmlReport,save} from './reports.mjs'

const help = [
  'ascent-terminal init [--dry-run] [api/tools.json]',
  'ascent-terminal doctor',
  'ascent-terminal check --demo [--out NEW_FOLDER] [--share-preview]',
  'ascent-terminal check --staged [--out NEW_FOLDER] [--share-preview] [--remit]',
  'ascent-terminal check --base FULL_SHA --head FULL_SHA [--policy advisory|confirmed|strict] [--remit]',
  'ascent-terminal check --remit --demo              Optional pinned Python Remit fixture',
  'ascent-terminal fix --plan [--out NEW_FOLDER]    Review a staged repair without modifying files',
  'ascent-terminal fix --verify PLAN.json --out NEW_FOLDER',
  'ascent-terminal watch --staged [--remit]         Foreground only, Ctrl+C stops it',
  'Run at the trusted Git root. Strict by default. Explicit --remit requires valid, approved policy evidence.',
  'Unless --out is supplied, --share-preview writes aggregate HTML to stdout. No uploads.'
].join('\n')

const codes = {clear:0,block:1,error:2,review:3,risk:4}
const valid = ok => { if (!ok) throw Object.assign(new Error(),{code:'USAGE'}) }
function parse(action,args) {
  const opt = Object.create(null)
  const common = ['staged','remit']
  const flags = action === 'fix' ? ['plan','verify','out','staged']
    : action === 'watch' ? common : [...common,'base','head','policy','out','share-preview','demo']
  for (let i=0;i<args.length;i++) {
    const key = args[i].slice(2)
    valid(args[i].startsWith('--') && flags.includes(key) && !Object.hasOwn(opt,key))
    if (['base','head','out','policy','verify'].includes(key)) {
      const value = args[++i]
      valid(value && !value.startsWith('-'))
      opt[key] = value
    } else opt[key] = true
  }
  if (action === 'fix') {
    valid(!!opt.plan !== !!opt.verify && (!opt.verify || opt.out))
    opt.staged = true
  }
  if (opt.demo) valid(!opt.base && !opt.head && !opt.staged && !opt.policy && (!opt.remit || (!opt.out && !opt['share-preview'])))
  else if (opt.staged) valid(!opt.base && !opt.head)
  else valid(oid(opt.base) && oid(opt.head))
  valid(!opt.policy || ['advisory','confirmed','strict'].includes(opt.policy))
  return opt
}

export function decision(summary,remit,policy = 'strict') {
  // Explicit policy enforcement is independent of the schema onboarding setting.
  const status = remit === 'error' ? 'error' : [summary.status,remit].includes('block') ? 'block'
    : [summary.status,remit].includes('review') ? 'review' : summary.status
  const code = codes[status]
  if (remit === 'error' || remit === 'block' || remit === 'review' || !summary.setupValid || summary.invalidBaselines)
    return {status,exit:code||2}
  const warn = policy === 'advisory' || policy === 'confirmed' && code > 2
  return {status,exit:warn ? 0 : code}
}

async function evaluate(opt) {
  const {loadInputs} = await import('./setup.mjs')
  const input = opt.demo ? demo() : loadInputs({staged:!!opt.staged,base:opt.base??null,head:opt.head??null})
  const result = assess(input)
  const policy = opt.remit ? await (await import('./remit.mjs')).checkRemit(input) : {status:'not_evaluated'}
  const {status,exit} = decision(result.summary,policy.status,opt.policy)
  const summary = {...result.summary,status,remit:policy.status,exit:opt.demo?0:exit,
    ...(opt.demo?{synthetic:true}:{}),...(opt.remit?{policy}:{}),
    ...(opt.policy?{enforcement:opt.policy}:{})}
  if (opt.demo && !(status === 'block' && result.repair && summary.affectedConsumers === 1 &&
    summary.passing === 1 && result.repair.plan.evidence.rejected === 41)) throw new Error()
  return {...result,summary}
}

function readPlan(path) {
  const st = lstatSync(path)
  if (!st.isFile() || st.size>16384) throw new TypeError()
  return decode(readFileSync(path),16384)
}

function writeOutputs(result,opt) {
  const {summary,consumers,issues,repair,example} = result
  const share = opt['share-preview']
  if (share && !opt.out) {
    process.stdout.write(htmlReport(result,true))
    return
  }
  if (opt.verify) {
    try {
      const candidate = verifyPlan(result,readPlan(opt.verify))
      result.verifiedCandidate = candidate
      summary.verified = true
    } catch { throw Object.assign(new Error(),{code:'STALE'}) }
  }
  if (opt.plan || opt.verify) {
    summary.repair = repair ? 'restore_integer_maximum' : 'manual_review'
    console.error(repair ?
      'Review capacity and policy before restoring the old maximum. For intentional limits, migrate the affected callers. The staged change is untouched.' :
      'No automatic repair qualifies. Review the contract and migrate each affected caller explicitly.')
  }
  if (opt.out) {
    const entries = share ? {'preview.html':htmlReport(result,true)} : {
      'report.json':{summary,consumers,issues},'report.html':htmlReport(result),
      ...(repair ? {'proof.json':repair.proof} : example ? {'proof.json':[example.call,example.control]} : {}),
      ...(opt.plan && repair ? {'plan.json':repair.plan,'repair.patch.json':repair.plan.patch} : {}),
      ...(opt.verify ? {'candidate.json':result.verifiedCandidate} : {})
    }
    try { save(opt.out,entries) } catch { throw Object.assign(new Error(),{code:'OUTPUT'}) }
  }
  console.log(JSON.stringify(summary))
}

function failed(error) {
  const setup = error.code === 'SETUP_REQUIRED'
  if (error.code === 'USAGE') console.error(help)
  else if (setup) console.error('No approved setup. Run ascent-terminal init and commit the reviewed setup separately.')
  else if (error.code === 'OUTPUT') console.error('Use a fresh output folder inside a writable parent directory.')
  else if (error.code === 'STALE') console.error('Stale or invalid repair plan. Recheck the index and regenerate the plan.')
  else console.error('Check the trusted Git root, declarations and approved fixtures with ascent-terminal doctor.')
  if (setup) console.log(JSON.stringify({format:'ascent-check/1',status:'review',setupRequired:true,exit:3}))
  return setup ? 3 : 2
}

async function watch(opt) {
  root()
  const index = git(['rev-parse','--git-path','index']).toString().trim()
  let last, signature, done = false
  const stop = () => { done = true }
  process.once('SIGINT',stop)
  process.once('SIGTERM',stop)
  try {
    while (!done) {
      try {
        const st = statSync(index,{bigint:true})
        const current = [commit('HEAD'),st.mtimeNs,st.size,st.ino].join(':')
        if (current !== signature) {
          const result = await evaluate(opt)
          const fingerprint = createHash('sha256').update(JSON.stringify(result)).digest('hex')
          if (fingerprint !== last) console.log(JSON.stringify(result.summary))
          last = fingerprint
          signature = current
        }
      } catch (error) {
        if (last !== 'error') failed(error)
        last = 'error'
        signature = null
      }
      await pause(1200)
    }
  } finally {
    process.off('SIGINT',stop)
    process.off('SIGTERM',stop)
  }
  return 0
}

export async function workflow(action,args) {
  try {
    if (args.length===1 && ['-h','--help'].includes(args[0])) { console.log(help); return 0 }
    if (action==='init' || action==='doctor') return (await import('./setup.mjs'))[action](args)
    const opt = parse(action,args)
    if (action === 'watch') return await watch(opt)
    if (opt.remit && opt.demo) {
      const report = await (await import('./remit.mjs')).remitDemo()
      console.log(JSON.stringify(report))
      if (report.status !== 'clear') console.error('The trusted Remit demo could not be verified. See REMIT.md.')
      return report.status === 'clear' ? 0 : 2
    }
    const result = await evaluate(opt)
    const s = result.summary
    if (s.synthetic) console.error('Demo: the search panel passes at 20. The nightly export fails at 80. 41 fails and 40 passes. The repair restores 100.')
    if (s.stagedChange === false) console.error('The selected declaration matches HEAD. Unstaged edits are excluded.')
    if (s.setupChanged) console.error('Setup differs from the approved baseline. Review those edits independently.')
    if (s.remit === 'error') console.error('Required Remit check incomplete. Verify the approved files and pinned runtime.')
    writeOutputs(result,opt)
    return s.exit
  } catch (error) { return failed(error) }
}
