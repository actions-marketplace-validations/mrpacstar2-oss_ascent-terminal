# Review a change with the people it affects

From the extracted package, try the two built-in offline examples.

~~~sh
node bin/ascent-terminal.mjs gate --demo
node bin/ascent-terminal.mjs check --demo --out ../ascent-example
~~~

Open `../ascent-example/report.html`. The search panel still gets 20 results. The nightly export used to request 80. A limit of 40 now rejects that request. Both demos exit 0 when their assertions hold, including the expected failure. No API or model is called. Use a new output folder each time.

## Check your repository

Follow [SETUP.md](SETUP.md) to prepare and commit the trusted configuration. Keep synthetic examples separate from production logs. The checker compares the selected schema with the approved Git snapshot. A bare invocation of the CLI still starts the local MCP server.

~~~sh
ascent-terminal doctor
ascent-terminal check --staged --out ../ascent-review
ascent-terminal watch --staged
~~~

Watch runs in the foreground. Stage an edit to trigger a recheck. It prints a JSON line for the first result and subsequent changes to the finding. Press Ctrl+C to stop. No hook or background service is installed. Use a single check in CI.

A normal check returns counts and status on stdout. A private output folder contains report.json, report.html and, when available, proof.json with synthetic inputs. Never put private reports in public build logs or artifacts. Saved requests that passed the old contract and fail the candidate are regressions. A generated witness alone indicates risk. A passing declaration does not establish runtime behaviour.

| Exit | Strict default | Confirmed policy | Advisory policy |
| --- | --- | --- | --- |
| 0 | Clear | Clear | Clear |
| 1 | Block for regression or removal | Block | Warn |
| 2 | Input or execution error | Fail | Fail |
| 3 | Review unsupported rules or changed setup | Warn | Warn |
| 4 | Untested narrowing | Warn | Warn |

Choose `--policy advisory`, `--policy confirmed` or `--policy strict`. Warnings retain the finding in JSON and exit 0. Missing approved setup requires review in every mode. Broken setup proposals and invalid saved baselines never get a clean exit. If you opt into [Remit](REMIT.md) with `--remit`, a policy denial, unresolved increase in permissions or an incomplete check always stops that job. The schema verdict remains visible separately. Without the flag, policy shows `not_evaluated`.

## Review a possible repair locally

~~~sh
ascent-terminal fix --plan --out ../review-one
ascent-terminal fix --verify ../review-one/plan.json --out ../review-two
~~~

The first command uses the staged declaration. Where one explicit integer maximum was lowered on an otherwise matching, supported MCP tool, it can produce a guarded JSON Patch and a plan bound to the original, candidate and saved requests. The proposed edit is independently replayed in memory. Check the reported neighbouring values, previous maximum and the value above that maximum. Multiple constraints, ambiguous inputs and unsupported changes require manual review.

The second command reconstructs the repair from the current staged data, refuses stale or modified plans and writes a separate candidate.json for inspection. File formatting may change in this preview. The result records `verified: true` when the candidate passed. Both commands preserve the original gate exit until the actual staged change passes. They never edit the working declaration, stage a change or relax the trusted policy.

If the service can still honour the old maximum, review the patch and apply the intended edit yourself. Stage that edit and rerun the original check against the trusted baseline. If a lower limit was deliberate, migrate downstream callers with their owners and verify the outputs. Keep the original contract finding until the previous behaviour is restored or its retirement has been reviewed.

## Share a summary

~~~sh
ascent-terminal check --staged --share-preview --out ../safe-preview
~~~

This creates only preview.html. Omitting `--out` writes the HTML to stdout. It contains status, counts and general guidance. It leaves out all paths, names, aliases, sample values, patch contents and private policy details. Review the counts before distributing. Nothing is uploaded.

## Work with an agent

Use the local, read-only `review_consumer_impact` MCP tool with inline public or synthetic data. For private changes, prefer the offline CLI. A client may send tool inputs and outputs to its model provider.

A useful instruction for your repository is shown below.

> Check staged declarations with Ascent. State which evidence comes from approved consumer examples and which comes from generated boundaries. Suggest a repair and show the review command. Leave files, trusted tests, permissions and approval rules unchanged. Recheck only after I review the edit.

All commands use Node 20+ without additional packages. Only optional Remit checks require the pinned Python environment.
