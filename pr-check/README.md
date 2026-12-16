# Check a tool change against saved calls

Would existing callers still work if you made a region mandatory or cut the largest page size? Replay a few synthetic requests against the old and proposed tool definitions. The checker reads JSON locally. It never calls a tool or submits data to Ascent.

## Try both outcomes

Use Node.js 20, 22 or 24. Compare the downloaded ZIP with its [SHA-256 checksum](https://ascentterminal.com/workflows/ascent-pr-check.zip.sha256). Extract to a fresh directory, review the code, then run these commands separately from that directory.

```sh
node check.mjs --example passing
node check.mjs --example breaking --json broken.json --junit broken.xml
```

The first exits 0. The second exits 1 with two regressions. The first call requests 75 results, above the proposed maximum of 40. Both calls now need a region. Open the local JSON report to see the field paths. Run the passing example again to confirm that restoring the maximum to 100 and making the region optional fixes both calls.

## Use your own definitions

1. Replace `tools.json` with your current complete tool list. Use the shape `{"tools":[{"name":"lookup","inputSchema":{"type":"object"}}]}`.
2. Put 1–50 invented examples in `calls.json`. Use a plain array such as `[{"id":"old_lookup","name":"lookup","arguments":{}}]`. Choose unique anonymous IDs. Leave out production traces, personal details and API keys.
3. Save the proposed tool list as `proposed.json` and run the check before merging.

```sh
node check.mjs --after proposed.json --junit check.xml
node check.mjs --before tools.json --after proposed.json --calls calls.json --json review.json
```

The default baseline and calls sit beside `check.mjs`. Explicit file paths use the current directory. Use regular UTF-8 JSON files without symlinks. Each input and the combined replay must fit within 256 KiB. Keep each list to 64 tools and use no more than 24 levels of nesting. Each tool needs a unique name and an object schema. Start with flat properties, types, required fields, enums and numeric bounds.

| Exit | What to do |
| --- | --- |
| 0 | Saved calls still match the supported rules. Test your real adapter separately. |
| 1 | A previously valid call breaks. Use the numbered call and rule to repair the proposal or plan a migration. |
| 2 | Check inputs, CLI checksum and report filenames. Use fresh report paths in existing directories. |
| 3 | Fix examples that were already invalid or inspect unsupported constraints by hand. |

Regressions take precedence over review. JUnit has one numbered test per call with rule names and repair guidance. Call 1 is the first item of `calls.json`. Keep detailed JSON private. It can contain aliases and field paths. Reports are never overwritten. Do not commit reports.

## Optional pull request check

The included YAML is inactive in this folder. A hosted runner uses GitHub services and may incur charges. Check repository permissions, runner costs and data-sharing rules first. Keep confidential files on a local machine.

1. Put the reviewed starter in `tests/ascent-pr/` on the base branch. Keep `ascent.mjs` byte-for-byte unchanged with LF line endings. Commit the reviewed current `tools.json` and synthetic `calls.json` before enabling the workflow.
2. If your project already keeps a public tool list elsewhere, replace both tool paths in the sparse checkout sections, the trigger path and the command paths. Pass `--before baseline/path/to/tools.json` explicitly when changing the baseline location.
3. Review `ascent-pr.yml` and, only when ready, copy it to `.github/workflows/ascent-pr.yml`. Protect workflow and checker changes through code review. The example uses one Node 24 runner. Change the Node version to 20 or 22 if your project requires it.
4. On a branch, change `tests/ascent-pr/tools.json` and open a pull request. The example runs only for pull requests touching that path. It uses the base branch checker, definitions and saved calls. From the proposed merge it reads only the changed tool list. New calls added in the same pull request enter the next baseline after merge.

This template uses read-only repository contents, no custom secrets, no package install, no report upload and no schedule. GitHub retrieves the pinned actions and Node runtime. Its runner log shows only counts, call positions, known rules and generic guidance from the checker. The JUnit file stays in the runner's temporary directory. For a local failure report, rerun with `--json`. A path-filtered workflow can be skipped on unrelated changes. Avoid making it a universal required check without adjusting the trigger.

## When a regression needs more coverage

Fix the failing examples locally first. If a supported change still needs extra boundary cases, [review the optional migration pack draft](https://ascentterminal.com/workflows/pr-check). Recreate the change using invented public tool and field names. Never paste saved calls, private schemas or reports. Check for an existing pack before requesting another. Review the current price and get explicit approval for any paid run. No checker command starts one.
