# Catch a missing boundary test on each tool change

The sample client always requests ten rows. A release cuts the maximum from 100 to 40. All the client's saved requests still pass. A request for 75 would now fail.

## Reproduce the gap

Use Node.js 20 or later. Run from the repository root or the downloaded review kit.

~~~sh
node pr-check/check.mjs --before pr-check/tools.json --after examples/reduced-limit.json --calls examples/small.json
node coverage.mjs --before pr-check/tools.json --after examples/reduced-limit.json --calls examples/small.json
node coverage.mjs --before pr-check/tools.json --after examples/reduced-limit.json --calls pr-check/calls.json
~~~

The first check passes. The second reports one missing rejection pattern. The third checks a richer set with a 75-row example and reports zero uncovered patterns. A covered regression still needs a decision. Run the original replay to confirm whether it breaks clients.

## Add the check to a review

For an existing GitHub Actions workflow, use the [composite action](action.yml) with the base revision's tool list and synthetic calls. Supply only the proposed tool list from the merge revision. Use a reviewed, fixed commit of the checker. The action prints counts and exposes `coverage` and `uncovered`. No input or generated report is uploaded by the action. Coverage is advisory. The existing replay gate can still fail.

For an agent working locally, use [the skill](skills/ascent-pr-review/SKILL.md) or call `check_call_coverage` over [stdio](LOCAL-MCP.md) with the same three inputs as `replay_saved_calls`. Use an empty calls array to review a baseline before the first test is written. Local reports can contain tool and field names. Do not publish them.

The comparison covers flat scalar fields, required keys, allowed extra keys, supported numeric and length limits and enums. It recognises missing optional schema keywords as their JSON Schema defaults. Unsupported contracts, invalid baselines and renamed tools require manual review. A clear report covers only the supported rejection patterns.

## When more cases would help

Add one synthetic call by hand for each missing pattern, then check again. If the project needs generated failures and passing controls across multiple tools, first check for saved results or a pending job. Do not pay twice for the same input.

For a free local draft, create an allowlist like `examples/approved.json`. Review **every** name, field, rule and enum value for disclosure. Use invented public schemas, never private data. This example writes a new file and does not contact Apify.

~~~sh
node coverage.mjs --before pr-check/tools.json --after examples/reduced-limit.json --calls examples/small.json --allow examples/approved.json --draft draft.json
~~~

Only explicitly allowed pairs with gaps enter a draft. The public fields inside a selected pair are included. The saved calls stay local. One draft covers up to ten tool pairs, subject to input limits. Use `--existing draft.json` or `--existing result.json` with a fresh output filename to suppress a matching request. A match is a reason to inspect the old job, never proof of payment or test quality.

## Optional paid handoff

[Ascent's migration generator](https://apify.com/ascentterminal/ai-tool-migration-test-generator) is sold through Apify. The listed rate at publication was $0.49 per reproduced pack. A draft never spends money. A user with a funded Apify account must check current terms, price and permissions, and approve the exact public input and maximum price separately. Plan and funding costs may apply.

If the customer has authorised a single execution, use [Apify's official MCP server](https://github.com/apify/apify-mcp-server) with `call-actor` on the customer side. Inspect the current tool schema and the Actor details first. Use the reviewed draft's `proposed_arguments` only if the Actor ID, exact input and `callOptions.maxTotalChargeUsd` of 0.49 match. Never put an account token in a prompt, repository or PR job. Stop if the tool cannot enforce the cap. Record the run ID and check that same run for completion. Never retry an uncertain purchase.

Use the original draft or Actor input and the single returned dataset item. Keep a copy of both under the schema digest.

~~~sh
node verify-pack.mjs draft.json result.json --out review
~~~

[Reproduce the failures and controls](VERIFY-PACK.md) before adding them to the approved set. Reuse those tests on subsequent changes at no charge from Ascent. Generate a new draft only when an actual change leaves a new gap.
