# Which requests will break on the next release?

[Run the comparison in your browser](https://ascentterminal.com/workflows/impact) · [Browse 19 examples](examples/impact/scenarios.json) · [Agent installation](PLUGIN.md) · [MCP reference](LOCAL-MCP.md)

Use a trusted copy of this repository or the unzipped release and Node.js 20 or newer. Keep your snapshots, synthetic calls and reports outside a public repository. The CLI reads local JSON and never fetches references, contacts the declared tools or starts paid work.

## Reproduce, repair and repeat

Run each command separately from the root. The first returns 4 because an old input no longer works even though your saved call still passes. The second returns 1 because the newly saved request now proves the break. The third returns 0 for the control using the new baseline.

~~~sh
node impact.mjs examples/impact/before.json examples/impact/after.json --calls examples/impact/calls.json --out review-1
node impact.mjs review-1/before.json review-1/after.json --calls review-1/calls.json
node impact.mjs review-1/after.json review-1/after.json --calls review-1/controls.json
~~~

The page limit dropped from 100 to 40. Ten rows pass both definitions. The generated request for 100 passes the old definition and fails the new one. Restore the limit and replay the 100-row request to check backward compatibility. If the smaller limit is deliberate, migrate callers and retain the passing control. Never overwrite the previous baseline while deciding on a repair.

Use complete before and after definitions in JSON. Optional saved calls are an array such as the following.

~~~json
[{"id":"small","name":"search_catalogue","arguments":{"limit":10}}]
~~~

Supply invented inputs. Use unique IDs. Output directories must be new. The report includes declaration names, field names and bounds. Fixtures may include allowed values. Report counts of rules can differ from counts of failing requests.

| Exit | Result | Next step |
| --- | --- | --- |
| 0 | Clear within scope | Verify actual runtime behaviour separately. |
| 1 | Known break | Resolve a removed definition or replay a rejected saved call. |
| 2 | Input or file error | Check JSON, file sizes and paths. |
| 3 | Manual review | Resolve unsupported declarations, ambiguous matches or invalid examples. |
| 4 | Risk | Inspect tightened rules and add a missing test. |

A known failure takes priority over manual review. Inspect both counts. When the checker can verify a synthetic rejection and a passing control it writes one pair of fixtures in addition to the report. The normalized fixtures cover the affected function only. The CLI option `--summary` prints machine-readable counts and status without names. It returns 0 for any completed analysis, so check the status if you need a gate.

## Use it in pull requests

1. Review the [template](pr-check/ascent-impact.yml) and [action source](impact-action/check.mjs). Confirm permissions and runner costs. Commit the approved root `openapi.json` first. Change all three filename references and both input paths if you use a different snapshot.
2. Copy the template into your own `.github/workflows/` directory. The template reads the base and proposed JSON revisions with read-only permissions. The action requires Node.js 24. It reports counts, flags risk and review, and fails on a removed operation, confirmed regression or unusable comparison. It never executes the submitted API.
3. For saved-call protection, add a reviewed file named `synthetic.json` to your base branch. Replace the first checkout’s sparse path with the following two paths. Add `calls: baseline/synthetic.json` alongside the action's before and after inputs. Do not load calls or executable code from the proposed revision.

~~~yaml
sparse-checkout: |
  /openapi.json
  /synthetic.json
~~~

The same action can compare supported tool snapshots. The [MCP replay workflow](pr-check/ascent-coverage.yml) also checks saved examples. Nothing runs on a timer.

## Optional public batch

The free local check may be sufficient. For more test cases, use up to ten changed, publicly shareable definitions at once. Confirm every alias, field and allowed value. Start from the [synthetic allowlist](examples/impact/public-aliases.json) and check for prior results and pending jobs first.

~~~sh
node impact.mjs examples/impact/before.json examples/impact/after.json --allow examples/impact/public-aliases.json --out draft-1
node impact.mjs examples/impact/before.json examples/impact/after.json --allow examples/impact/public-aliases.json --existing draft-1/draft.json --out draft-2
~~~

The first command writes an unsubmitted draft. The second recognizes matching definitions and skips generation. No purchase occurs. The optional [migration generator](https://ascentterminal.com/go/migration) lists $0.49 per reproduced result pack for the batch. Check current Apify terms, account, price and spending cap before approving any run separately. Submit only the reviewed `proposed_arguments.input` if authorized. Never submit the whole draft, raw API documents or saved calls. The [verification guide](COVERAGE.md) covers importing an existing result for reuse.

## Supported inputs

- OpenAPI 3.0 or 3.1 JSON with stable operation IDs and matching HTTP operations. Use a required JSON object body for POST, PUT or PATCH, or supported simple query and path arguments. Do not combine both. Selected local component references are resolved. Unknown or ambiguous cases require review.
- Complete MCP tools/list results, OpenAI function tools, Anthropic tool declarations, or Gemini function declarations. Use complete resolved definitions when a provider normalizes schemas. Matching across providers uses function names and declared inputs.
- Up to 2 MiB per document, 512 OpenAPI operations or 64 tool declarations, and 50 synthetic calls within 128 KiB. The [local MCP server](LOCAL-MCP.md) has a smaller message size limit.
- The checker covers supported flat scalar requests. It cannot prove response compatibility, serialization, authorization, model behaviour or live service outcomes. Nested definitions and unsupported constraints require separate tests.
