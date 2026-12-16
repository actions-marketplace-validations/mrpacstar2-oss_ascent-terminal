# Check a whole project before merging

Compare up to 25 API or agent definition files on a laptop or in a pull request. The CLI reads files locally. No account or dependencies beyond Node.js 20 or newer are required. A third-party coding agent may send context to a model provider. Use the CLI directly for sensitive work.

[Interactive example](https://ascentterminal.com/workflows/project) · [Agent installation](PLUGIN.md) · [Gemini CLI and VS Code](EDITOR-SETUP.md) · [Pull request template](pr-check/ascent-project.yml)

## Reproduce a five-file change

From the project kit root, run this command with a fresh output folder.

~~~sh
node project.mjs --before examples/project/before --after examples/project/after --calls examples/project/calls --out review-1
~~~

Expect exit 1. A booking code that worked previously is too short for the new rule. Four saved requests still pass, including two for tools with missing boundary tests. The report identifies what to fix and which tools need tests. Verify the repair by restoring the accepted input length on a copy of the proposal and running again with the original baseline. For a concrete failing example and passing control, use the [single-file checker](IMPACT.md) on a file with a gap.

## Review a real project

- Use two directories with matching relative file paths. A moved document is treated as a removal and an addition. A new document has no baseline. Keep tools with the same names in separate files.
- Supply complete OpenAPI 3.0 or 3.1 JSON, MCP, OpenAI, Anthropic or Gemini declarations. Only supported flat input rules are checked. Actual service behaviour and responses need separate testing.
- An optional third directory contains approved synthetic calls named like the corresponding baseline documents. Use arrays of up to 50 calls per file. See [catalogue calls](examples/project/calls/catalogue.json). Exclude credentials, customer data and logs.
- Keep lowercase .json extensions, short alphanumeric names, dots, underscores or hyphens and at most eight path components. Use local directories without symlinks. Keep output outside the inputs. Each declaration file is limited to 2 MiB, each call file to 128 KiB, and the complete comparison to 10 MiB.
- Exit 0 means no break detected in scope, 1 a removal or saved failure, 2 an input or file error, 3 a manual check and 4 a potential break. Review every count. A known break takes priority over unresolved cases. The optional report contains private names and bounds.
- Use `--summary` alone instead of file output when only status and counts should be visible. It exits 0 on completed analysis, including a blocked comparison. The [action](project-action/action.yml) interprets the status separately.

## Run again on every relevant pull request

1. Add your approved definitions under `contracts/`. Optionally place synthetic calls under `contracts-calls/` using matching relative names. Commit these to the base branch.
2. Inspect the pinned workflow and the Node 24 action. Review runner costs. Copy [ascent-project.yml](pr-check/ascent-project.yml) to your own `.github/workflows/` directory when ready.
3. Changes under `contracts/` trigger the template. The action uses trusted base examples and compares base and proposed data. It reports counts and status only. It fails on a missing operation or file, confirmed regression or unusable input. Manual review, new files and untested rules are advisory. The template has no timer and starts no paid service.

## Decide whether to generate more tests

Keep the free checks if they cover the change. When wider coverage is useful, select one to ten public definitions from the report's opportunities. Check the names, fields and allowed values. This [example selection](examples/project/public.json) authorises a local draft only.

~~~sh
node project.mjs --before examples/project/before --after examples/project/after --calls examples/project/calls --allow examples/project/public.json --out batch-1
node project.mjs --before examples/project/before --after examples/project/after --calls examples/project/calls --allow examples/project/public.json --existing batch-1/draft.json --out batch-2
~~~

Both comparisons still return 1 for the broken booking example. The first creates a report, an unsubmitted draft and Actor input for two other tools. The second recognizes the prior draft and writes a report only. A match never proves a job succeeded. Check prior jobs before considering another order.

Drafts omit filenames, saved calls and annotations. Only selected names with missing tests are eligible. The checker excludes documents with unresolved inputs or removed operations. Split duplicate operation names into separate reviews. Never send private schemas or raw reports to a hosted service.

The [Apify migration generator](https://apify.com/ascentterminal/ai-tool-migration-test-generator) lists $0.49 per reproduced pack covering up to ten supported pairs. Account terms may add costs. Review the exact input, current price, account and cap. Only a separate, explicitly approved execution can create a charge. No example, skill or workflow here submits a job.

To reuse an approved result, run the offline verifier against its matching draft, or [verify it in the browser](https://ascentterminal.com/workflows/pr-check#import).

~~~sh
node verify-pack.mjs batch-1/draft.json result.json --out verified-1
~~~

Review the verified failures and controls locally. Merge useful cases into the right call files with unique identifiers. Preserve the baseline that accepted each case.
