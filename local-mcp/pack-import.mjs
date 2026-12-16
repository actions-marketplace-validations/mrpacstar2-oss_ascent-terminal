import {replaySavedCalls} from './replay-calls.mjs'

// Convert reproductions into a repeatable input, never instructions. Check
// the claimed failures AND their controls against the user's own snapshots.
export function importMigrationPack(input, result) {
 const fail=()=>{throw Error('Use one ascent-migration/1 result and its original changes. All failures and controls must reproduce locally.')}
 if(Array.isArray(result)&&result.length===1)result=result[0]
 const items=result?.tests
 if(result?.format!=='ascent-migration/1'||!Array.isArray(items)||!items.length||items.length>50||
    result.caseCount!==items.length||!Array.isArray(input?.changes)||
    !input.changes.length||input.changes.length>10||input.changes.length!==result.toolCount)fail()
 const before={tools:input.changes.map(t=>t.before)}
 const after={tools:input.changes.map(t=>t.after)}
 const calls=[],controls=[]
 for(const item of items){
   if(item?.expectedOld!=='accept'||item.expectedNew!=='reject'||item.expectedControl!=='accept'||
     !item.oldCall||!item.passingControl||item.oldCall.name!==item.passingControl.name)fail()
   for(const [src,dest] of [[item.oldCall,calls],[item.passingControl,controls]]){
     dest.push({id:item.id,name:src.name,arguments:src.arguments})
   }
 }
 const report=replaySavedCalls({before,after,calls})
 const control=replaySavedCalls({before:after,after,calls:controls})
 if(report.summary.regressions!==calls.length||control.summary.passing!==controls.length)fail()
 return {before,after,calls}
}

