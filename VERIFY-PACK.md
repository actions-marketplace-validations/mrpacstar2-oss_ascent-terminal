# Verify a migration pack and keep its test cases

Use Node.js 20 or newer in the repository root. Both commands below are offline. They read JSON only and never run the Actor, contact a tool or submit data.

## Try the free sample

~~~sh
node verify-pack.mjs examples/migration-input.json examples/migration-sample.json --out review
~~~

This reproduces three breaking calls, checks three passing controls and writes two batches. Use a fresh directory. Leave off `--out review` to verify without writing anything.

Reproduce the two failures in the first batch. This command should block with exit code 1.

~~~sh
node pr-check/check.mjs --before review/pair-1-1/before.json --after review/pair-1-1/after.json --calls review/pair-1-1/calls.json
~~~

Check the passing controls against the revised schema. This command should pass with exit code 0.

~~~sh
node pr-check/check.mjs --before review/pair-1-1/after.json --after review/pair-1-1/after.json --calls review/pair-1-1/controls.json
~~~

## Reuse an existing result

Start with the exact public change set you submitted or the saved Ascent draft containing `proposed_arguments.input`. Export the single matching `ascent-migration/1` dataset item as JSON. The verifier accepts one object or a one-element array. An Actor run receipt or a CSV file will not work.

~~~sh
node verify-pack.mjs draft.json result.json --out verified
~~~

The verifier hashes the original changes with SHA-256 after sorting object keys recursively. Array order matters. It checks the report digest, any draft digest, case counts, distinct failure patterns, acceptance under the original schema, rejection under the proposed schema and acceptance of each control under the proposed schema. It also replays each batch through the local checker. A matching digest links the input to the report. It cannot prove who created the report or whether the cases are complete.

A finished export contains `manifest.json`. Follow its `batches` list to review each folder. Each folder holds one tool pair and fits the local replay limit. Treat an incomplete directory without a manifest as unusable. If the digest differs, check the saved draft and export before considering a new run. No further purchase is required to recheck saved results.

- To preserve backward compatibility, keep `before.json` and `calls.json` as the baseline and test proposed repairs against them. An intentional breaking change needs a migration decision.
- For future versions of the revised tool, keep `after.json` and `controls.json` as the baseline. Compare that baseline with the next tool declaration using the same checker. Review the generated examples before using them in CI.
- Each folder isolates one pair so a rename is checked against the intended replacement. Compare with a snapshot scoped to that tool. Check how the complete tool catalogue routes aliases separately.
- A pair listed in `unconfirmedPairs` produced no witness. Review it manually. Passing controls are synthetic examples. They provide no evidence about business logic or conversions of real data.

Keep original inputs, exports and unreviewed fixtures private. For a small result, `node convert-pack.mjs changes.json result.json fresh-calls.json` still produces the original calls-only file. Use the batch verifier to keep both sides or handle larger packs.

## Limits and exit codes

The verifier accepts up to ten public tool pairs, 24 distinct failure patterns per pair and 240 cases total. It supports flat primitive fields, required fields, additional properties, enums, string lengths and numeric bounds. The original input or draft can be up to 1 MiB and the dataset export up to 16 MiB. These are local file limits. The Actor may impose smaller input limits.

| Exit | Meaning |
| --- | --- |
| 0 | All reported cases and controls reproduced. Check the summary for pairs with no witness. |
| 1 | A failure, reason pattern or passing control did not reproduce. |
| 2 | Check the files, digest, schema support or output path. |
| 3 | There are no cases to replay. Compatibility remains unconfirmed. |

Run `node --test local-mcp/pack-import.test.mjs` to exercise the importer with synthetic datasets.
