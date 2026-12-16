// The advisory never changes the replay gate. Only fixed labels and counts enter the log.
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {appendFileSync,mkdtempSync,rmSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
const env=process.env
const path=fileURLToPath(new URL('../coverage.mjs',import.meta.url))
let dir, status='unavailable', uncovered=''
try{
  dir=mkdtempSync(join(tmpdir(),'ascent-coverage-'))
  const output=join(dir,'summary.json')
  const run=spawnSync(process.execPath,[path,'--before',env.ASCENT_BEFORE,'--after',env.ASCENT_AFTER,'--calls',env.ASCENT_CALLS,'--json',output],{stdio:'ignore',timeout:15000,windowsHide:true})
  if(run.status===0 || run.status===3){
    const report=JSON.parse(readFileSync(output,'utf8'))
    if(['clear','review','gaps'].includes(report.status)&&Number.isSafeInteger(report.summary.uncovered)&&report.summary.uncovered>=0){
      status=report.status
      uncovered=String(report.summary.uncovered)
    }
  }
} catch {} finally {if(dir)rmSync(dir,{recursive:true,force:true})}
const text={
  unavailable:'Could not check coverage. Inspect the replay inputs.',
  clear:'No uncovered patterns detected within the supported flat rules.',
  review:'Some changes need manual review. Check the full contract and saved examples locally.',
  gaps:uncovered+' uncovered rejection pattern(s). Add synthetic boundary calls or check existing migration tests. [Review the local workflow](https://ascentterminal.com/workflows/pr-check?via=github#coverage).'
}[status]
console.log('Ascent coverage · '+text)
if(env.GITHUB_OUTPUT)appendFileSync(env.GITHUB_OUTPUT,'coverage='+status+'\nuncovered='+uncovered+'\n')
if(env.GITHUB_STEP_SUMMARY)appendFileSync(env.GITHUB_STEP_SUMMARY,'### Ascent call coverage\n\n'+text+'\n')
