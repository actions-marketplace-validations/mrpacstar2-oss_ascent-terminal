import {mkdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'

const escape = value => String(value).replace(/[&<>"']/g, ch =>
  ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]))
const palette = {clear:'#10644c',block:'#a63420',review:'#874c08',risk:'#874c08',error:'#a63420'}
const titles = {clear:'Checked contracts passed',block:'Changes need attention',
  review:'Manual review needed',risk:'A request may break',error:'Check incomplete'}
const note = s => s.remit === 'error' ? 'Required Remit evidence is missing or invalid. Resolve it before merging.'
  : s.fileRemoved ? 'The declaration file was removed. Confirm each dependent application can migrate.'
  : s.affectedContracts || s.regressions ? 'Replay the original requests after reviewing the change with the affected teams.'
  : s.remit === 'block' ? 'The proposed workflow exceeds its approved policy. Review the operations and limits.'
  : s.remit === 'review' ? 'Review the proposed changes to workflow permissions.'
  : s.invalidBaselines ? 'Correct invalid saved requests against the approved baseline before relying on this check.'
  : s.setupChanged ? 'Review setup changes separately. This comparison used the trusted baseline.'
  : s.status === 'risk' ? 'Keep a boundary test for the narrowed rule before relying on saved calls alone.'
  : s.status === 'review' ? 'Resolve unsupported rules or missing baselines before relying on the result.'
  : s.status === 'block' ? 'Review removed operations and compare previous client requests.'
  : 'Recheck when the declaration changes. A clear result covers only the inputs and rules tested.'

// Render a fresh document for sharing from a fixed set of counts, never by masking a private report.
export function htmlReport(result, shared = false, date = new Date()) {
  const {summary:s} = result
  const tone = palette[s.status]
  const box = (n,text) => '<div><strong>'+n+'</strong>'+text+'</div>'
  const metrics = box(s.compared,'Tools compared') + box(s.contracts,'Saved requests') +
    box(s.affectedConsumers,'Mapped consumers affected') + box(s.uncovered,'Untested changes')
  const visibility = shared ? 'Share preview' : 'Private report'
  const badge = value => '<span class="badge '+escape(value)+'">'+escape(value.replaceAll('_',' '))+'</span>'
  const rows = shared ? '' : result.consumers.map(x => '<tr><td>'+escape(x.consumer ?? 'Unassigned')+
    '<small>'+escape(x.id)+'</small></td><td>'+escape(x.owner ?? '—')+'</td><td><code>'+escape(x.tool)+
    '</code></td><td>'+badge(x.status==='baseline_invalid'?'invalid':x.status)+'</td></tr>').join('')
  const changes = shared ? '' : result.issues.map(x=>'<li><code>'+escape(x.tool)+
    (x.field?'.'+escape(x.field):'')+'</code> '+escape(x.change)+'<small>'+
    (x.covered?'Covered by a saved request':'No saved request covers this change')+'</small></li>').join('')
  const evidence = !shared && result.repair?.plan.evidence
  const demo = s.synthetic ? 'Synthetic demo' : 'Repository check'
  const attempted = s.remit !== 'not_evaluated'
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>Ascent Terminal · ${visibility}</title><style>
*{box-sizing:border-box}body{margin:0;background:#f3f5f3;color:#132c32;font:16px/1.55 system-ui,sans-serif}
main{max-width:910px;margin:36px auto;padding:0 20px}header,footer,.line{display:flex;align-items:center;gap:12px;flex-wrap:wrap;justify-content:space-between}
header{padding:0 0 22px;font-weight:700;letter-spacing:-.4px}header b{color:#007359;font-size:22px;margin-right:6px}
.meta,footer,small{color:#50676c;font-weight:450;font-size:13px;letter-spacing:0}small{display:block;margin-top:2px}
article{background:white;box-shadow:0 6px 30px #09332f08;border:1px solid #d6dfdc;border-radius:18px;overflow:hidden}
section{padding:26px 34px;border-bottom:1px solid #e2e8e5}section:last-child{border:0}
.hero{background:#102b31;color:#f4faf7;padding:34px}.eyebrow,.badge,code{font:600 13px/1.45 ui-monospace,Consolas,monospace}
.eyebrow{letter-spacing:1.4px;text-transform:uppercase;color:#9bd7c4}
h1{font-size:clamp(28px,5vw,42px);line-height:1.12;letter-spacing:-1.45px;margin:22px 0 10px}
p{max-width:65ch;margin:8px 0;color:#435d62}.hero p{color:#d4e4e1}
h2{font-size:19px;margin:0 0 12px;letter-spacing:-.4px}.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:18px;color:#50676c;font-size:14px}
strong{display:block;color:#132c32;font-size:29px;letter-spacing:-1px}
.badge{display:inline-block;background:#fff1d1;color:#774508;border-radius:7px;padding:4px 9px;text-transform:uppercase;font-size:11px;letter-spacing:.55px}
.pass,.clear{background:#d8f6e8;color:#105840}.block,.removed,.error{background:#ffe5d9;color:#902611}.not_evaluated{background:#edf1f0;color:#52656a}
table{border-collapse:collapse;width:100%;text-align:left;table-layout:fixed;font-size:14px}td,th{padding:12px 4px;vertical-align:top;overflow-wrap:anywhere;border-bottom:1px solid #e2e8e5}
th{font-weight:500;color:#50676c}th:first-child{width:34%}td:last-child,th:last-child{text-align:right}ul{padding:0;list-style:none}
li{margin:12px 0;overflow-wrap:anywhere}code{background:#eef3f1;padding:3px 5px;border-radius:4px;color:#16564b}
footer{margin-top:16px}.accent{border-left:3px solid ${tone};padding-left:14px}
@media(max-width:600px){main{margin:16px auto;padding:0 12px}.grid{grid-template-columns:1fr 1fr}section,.hero{padding:19px 16px}thead{display:none}tr{display:grid;grid-template-columns:1fr 1fr;border-top:1px solid #e2e8e5;padding:10px 0}td{border:0;padding:4px}td:nth-child(2){text-align:right}td:nth-child(2):before{content:"Owner · ";color:#50676c}}
@media print{main{margin:0}section{break-inside:avoid}.hero,.hero p,.eyebrow{color:#132c32}}
</style></head><body><main><header><span><b>∧</b> Ascent Terminal</span><span class="meta">${visibility} · ${date.toISOString().slice(0,10)} UTC</span></header>
<article><section class="hero"><div class="line"><span class="eyebrow">${demo}</span>${badge(s.status)}</div>
<h1>${titles[s.status]}</h1><p>${note(s)}</p></section>
<section class="grid">${metrics}</section>
${rows ? '<section><h2>Consumer impact</h2><table><thead><tr><th>Consumer / test</th><th>Owner</th><th>Tool</th><th>Result</th></tr></thead><tbody>'+rows+'</tbody></table></section>' : ''}
${changes ? '<section><h2>What changed</h2><ul>'+changes+'</ul></section>':''}
${evidence ? '<section><h2>Verified repair candidate</h2><div class="accent"><p>'+evidence.rejected+' now fails. '+evidence.control+' still works. Restoring the previous maximum of '+evidence.restored+' clears the declaration tests. '+evidence.stillRejected+' stays outside the limit.</p><p>Review capacity before accepting. If the new limit is intentional, migrate the affected callers instead.</p></div></section>':''}
<section><div class="line"><b>Declaration</b>${badge(s.schema)}</div><p>${s.passing} saved request${s.passing === 1 ? '' : 's'} passed · ${s.regressions} regressed · ${s.removed} operations removed · ${s.review} items for review</p>
${s.unmappedAffected ? '<p>Affected requests without a consumer alias · '+s.unmappedAffected+'</p>':''}
${s.invalidBaselines ? '<p>Invalid saved requests · '+s.invalidBaselines+'</p>':''}
<div class="line"><b>Remit policy</b>${badge(s.remit)}</div><p>${attempted?'Static checks cover the selected Remit workflow and its declared policy only.':'No workflow policy was evaluated.'}</p>
${s.setupChanged?'<p>Configuration or fixtures changed. Review the proposal independently.</p>':''}
${s.stagedChange===false?'<p>The staged declaration is unchanged. Working directory edits were excluded.</p>':''}</section></article>
<footer><span>Ascent Terminal · Offline compatibility check</span><span>No production tools called</span></footer>
<p class="meta">${shared?'Only aggregate results appear in this preview. Check the counts before sharing.':'Keep this file private. It contains local identifiers.'} Results cover supported request declarations and synthetic examples. Runtime behaviour is untested.</p></main></body></html>`
}

export function save(dir, entries) {
  if (typeof dir !== 'string' || !dir.length) throw new TypeError()
  mkdirSync(dir, {mode:0o700})
  for (const [name,value] of Object.entries(entries)) {
    const body = typeof value === 'string' ? value : JSON.stringify(value,null,2)+'\n'
    writeFileSync(join(dir,name),body,{flag:'wx',mode:0o600})
  }
}
