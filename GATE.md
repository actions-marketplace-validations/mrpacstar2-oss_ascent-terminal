# Keep a small request working when an API changes

A saved request asks for 20 items. Someone cuts the maximum from 100 to 40. That saved request still passes. What about 41?

Ascent Gate can produce the missed example, prove it fails against the revised declaration, and give you a passing control. Take the test with you. Run the check again on the next change.

## Try without an account

Review the downloaded code and compare its SHA-256 to a trusted release first. The standalone file needs Node.js 20+ and no npm dependencies. No API key, model call, checkout, network, telemetry, payment or background task is built into the local check.

~~~sh
node standalone/ascent-gate.mjs --demo
~~~

You should see **20** still passing, **41** rejected, **40** passing, then **risk → block → clear** as the new test is kept and the maximum restored. The demonstration uses synthetic local data and returns 0 if its assertions hold. Add `--out demo-review` to inspect its inputs and proof in a new folder.

Use `node /trusted/path/ascent-gate.mjs` wherever the examples below say `ascent-terminal gate`. With a verified 1.5.2 package archive in the current directory, you can also run the demo through npm offline.

~~~sh
npm exec --offline --yes --ignore-scripts --package=./ascent-terminal-1.5.2.tgz -- ascent-terminal gate --demo
~~~

See [installation options](NPX.md) for the registry and local CLI. If you used npx, replace `ascent-terminal gate` in the examples below with `npx ascent-terminal@1.5.2 gate`. The interactive demo prints a short explanation to stderr. Add `--explain` to the demo to see it even in a pipe. Stdout remains one JSON record.

## Keep a browser example, without Git

The included example contains three passing calls and one failing request from the Ascent coverage example. No API is called. Run these commands separately from the extracted folder. The first intentionally exits **1** with one rejected call. The second compares a repaired tool list against the original baseline, exits **0** and writes four passing synthetic tests for review to a **new** directory.

~~~sh
node standalone/ascent-gate.mjs --replay examples/gate/ascent-replay.json
node standalone/ascent-gate.mjs --replay examples/gate/ascent-replay.json --candidate examples/gate/repaired.json --retain --out ../accepted-examples
~~~

Replace the replay with a reviewed browser export containing just `before`, `after` and `calls`. Replace the sample repair with your complete revised declaration. Keep the original failing call in the replay. The first check accepts 1-50 synthetic cases including that call and at most 256 KiB of JSON, of which the calls array may take up to 128 KiB. For a repair comparison, the original replay must reproduce a regression without unresolved rules or removals. A replay cannot purchase, supply extra command options or change project files. Inspect saved inputs and outputs locally; shared values can be sensitive.

## Review your own change in place

Use a trusted working copy with local object data, modern Git supporting `--no-lazy-fetch` and a complete base commit. Choose one JSON declaration file already in your project. You don't need to change your folder structure or copy the old version by hand.

1. Stage the intended declaration change yourself. In a trusted terminal, review what is staged before running the check.
2. From the repository root, compare **HEAD against the index**. Unstaged changes are ignored. Supply the optional path to approved **synthetic** tests from HEAD. Never use logs or customer data.
3. Keep the first run private. Give `--out` a *new* directory outside source control. Omit the option altogether for counts only. Each command stands alone; a non-zero result has meaning.

~~~sh
ascent-terminal gate --staged api/tools.json --calls tests/tools.json --out ../ascent-review-01
~~~

If `proof.json` appears, review its synthetic call and the passing `control.json`. Both contain names or values from the declaration. Only the proof is intended to reproduce a regression against the old baseline. A control need only be valid under the new rules.

~~~sh
ascent-terminal gate --staged api/tools.json --calls tests/tools.json --proof ../ascent-review-01/proof.json
~~~

A demonstrated rejected call exits 1. To preserve compatibility, repair the declaration, stage that intended repair, and run the exact same command again. If the change was deliberate, plan a migration and review which tests should be retained. A change that now accepts 41 but not 42 still merits review if the old limit was 100.

**For the next release:** manually merge reviewed examples with distinct IDs into the approved test array, or export the combined array after repair:

~~~sh
ascent-terminal gate --staged api/tools.json --calls tests/tools.json --proof ../ascent-review-01/proof.json --retain --out ../ascent-review-02
~~~

This *explicitly copies every supplied synthetic test and its values* into a new private file, `cases-for-review.json`, only when the whole comparison is clear and all supplied calls pass. Check `retained` in the summary. Inspect and redact as needed; never include real traffic. Nothing is staged or installed. Make adoption a separate reviewed baseline change. The proposed version cannot quietly replace the baseline examples for the same comparison. `--proof` can also read a reviewed array from a locally verified result.

## Read a gate verdict

In `--staged` mode, `stagedChange` indicates whether the chosen declaration's Git contents differ from HEAD. When false, the comparison still runs, including any saved calls or proof. Review `git diff --cached --name-only` and check that you staged the intended file. Any unstaged edits are ignored.

| Exit | Status | What it means |
| --- | --- | --- |
| 0 | clear | No rejection found within supported declarations. Also used by a successful demo or kit export. |
| 1 | block | Saved regression, removed operation or removed declaration file. |
| 2 | input error | Invalid document, path, limit, flag, Git setup or output. No compatibility verdict. |
| 3 | review | Missing baseline, unsupported rules, uncertain mapping or invalid existing examples. |
| 4 | risk | A formerly allowed request may be rejected, but no saved failure yet. |

All comparison modes use these strict exits and emit one JSON summary, without paths, schemas, call arguments or identifiers. Earlier `impact --summary` and `project --summary` still use advisory exit semantics. Input errors emit a diagnostic instead of JSON. A known break can take priority over review; read all counts. A supported gap is not a claim that a real user is affected.

`witness` indicates a locally reproducible extra failure was found. `adjacent` means an adjacent integer or string length matched both sides of the boundary. Otherwise a different passing control may be used. `gapsAfterWitness` counts untested rule patterns after including the proof, not the number of affected people or lost requests. It is null when there is no usable proof. A full set of 50 calls leaves no room for an extra fixture.

## Optional CI, only after owner review

To inspect a proposed GitHub Actions setup, run:

~~~sh
ascent-terminal gate --kit ../ascent-kit-01 api/tools.json --calls tests/tools.json
~~~

This **does not install or activate anything**. The fresh folder contains a readable standalone checker, its digest, a setup note and a disabled `.yml.example`. Review action versions, runner cost, the source and your branch rules. Omit `--calls` if no trusted call array exists. When adopting, merge the reviewed `.ascent/gate.mjs` on the target branch first. Only after that, add the chosen workflow. The example checks out both the target and the merge revision, running only the checker from the target. It doesn't post comments or transmit test output to a service. GitHub itself fetches the repository and actions and logs standard job metadata. The local checker reads the specified documents as data. It neither imports nor invokes their described operations.

For other CI systems with the reviewed checker and full commit objects already present:

~~~sh
ascent-terminal gate --base "$BASE_SHA" --head "$MERGED_SHA" api/tools.json --calls tests/tools.json
~~~

Use exact, lowercase, full-length Git commit IDs, not remote names or untrusted branch text. Evaluate a merge result against the corresponding trusted base, not a stale head against an unrelated branch. Protect edits to workflows and fixture files separately. This example has path filters; do not configure it as an unconditional required status on unrelated changes. Remove the workflow and any required-status settings to opt out. The JSON tests can remain.

## When one test isn't enough

The first example and every saved replay are free. Inspect or write further synthetic tests by hand. If the repair closes all gaps, stop. In this mode `next.md` appears only when tested evidence leaves more patterns open, there is no known block or unresolved review, and a private report was explicitly requested.

For an optional batch, check existing and pending work first. Review all remaining tool names, fields, rules and possible values for disclosure. Never include private inputs. If you approve the exact **public or invented** declarations for a *local draft only*, prepare a file such as:

~~~json
{"publicSchemas":true,"publicAliases":["list_orders","query_stock"]}
~~~

Choose only remaining tools from the private evidence, not one already covered by the free example. Select up to ten names. Use a fresh output folder.

~~~sh
ascent-terminal gate --staged api/tools.json --calls tests/tools.json --out ../ascent-review-02 --allow public.json
~~~

An existing matching input can be checked with `--existing prior-draft-or-result.json`. A match suppresses a new draft. It does not establish that an order ran or that a result was valid. Never retry an unresolved job. The tool emits a draft, never an order. The [optional generator](https://apify.com/ascentterminal/ai-tool-migration-test-generator) lists $0.49 for a reproduced pack across up to ten supported pairs. Review exact input, current price, funding costs, terms, spending permission and the cap separately. Do not run it from a PR. Nothing here signs up, starts a paid run or requests credentials.

For an existing matching dataset row, the full CLI archive also includes the verifier:

~~~sh
ascent-terminal verify-pack ../ascent-review-02/draft.json result.json --out ../verified-01
~~~

Recheck each reviewed synthetic batch locally with `--proof`. No repeat purchase is needed. See [pack verification](VERIFY-PACK.md) for limits.

## Scope

Use complete lists from the same access context. Supported MCP inputs include legacy JSON-RPC tool list replies and current complete replies with valid cache hints. An explicit empty reply can show a tool is missing from the second snapshot. An empty bare array or tools object is ambiguous and rejected. A page cursor, incomplete reply or unknown comparison needs manual review. The checker never fetches a page, calls a tool, or certifies that a server retired it. Cache scope does not grant permission to disclose a schema. If a reply is marked private, keep it local: no optional pack is prepared, and a locally exported coverage replay remains marked private.


- Supported flat request declarations in OpenAPI 3.0/3.1 JSON, MCP, OpenAI, Anthropic or Gemini. Support varies by rule, format and operation identity. This is not a live runtime check, a performance test or a guarantee of compatibility.
- Only the named file and optional base test file are compared. A moved file is a removal at its old path. Use [project review](PROJECT.md) for a wider snapshot.
- Root-relative literal Git paths with forward slashes or Windows separators and one optional leading `./`. Use ASCII alphanumeric names with dots, underscores and hyphens, lowercase `.json`, up to 8 components and 200 characters. Absolute paths and parent traversal are rejected. Regular Git blobs up to 2 MiB per declaration, 128 KiB per calls array and 50 unique synthetic examples total. Duplicate JSON keys, invalid UTF-8, unsupported paths, unreadable blobs and unresolved file stages do not produce a pass.
- Run only from a trusted repository with a trusted installation of Git and Node. Keep `--out`, `--proof`, `--allow` and existing files in trusted locations. A third-party assistant can send context to its model provider. Use the CLI directly for private work.
- No background execution. Compare the SHA-256 of the standalone checker with `standalone/ascent-gate.mjs.sha256` from the trusted release.
