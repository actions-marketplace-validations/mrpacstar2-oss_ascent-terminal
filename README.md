# Ascent Terminal

[![Ascent MCP Compatibility](https://ascentterminal.com/badge/mcp/com.ascentterminal/ascent-terminal.svg)](https://ascentterminal.com/servers/com.ascentterminal/ascent-terminal)
[![Ascent Terminal MCP connector](https://glama.ai/mcp/connectors/com.ascentterminal/ascent-terminal/badges/score.svg)](https://glama.ai/mcp/connectors/com.ascentterminal/ascent-terminal)
[![GitHub Marketplace Action](https://img.shields.io/badge/GitHub%20Marketplace-Ascent%20Action%20v1.5.0-1f6feb?logo=githubactions&logoColor=white)](https://github.com/marketplace/actions/ascent-terminal-saved-calls)

Grade, monitor, and gate **Model Context Protocol (MCP)** servers, **OpenAPI 3.x** contracts, and multi-provider AI agent tool schemas (**OpenAI Strict**, **Claude**, **Gemini 3**) before breaking changes or 40k-token `tools/list` bloat hit production.

[Live MCP & OpenAPI URL Scanner](https://ascentterminal.com/scan?via=github) · [4,400+ Audited MCP Server Scorecards](https://ascentterminal.com/servers?via=github) · [2026 MCP Ecosystem Benchmark](https://ascentterminal.com/benchmarks?via=github) · [Connect 17 Hosted MCP Tools](https://ascentterminal.com/connect?via=github)

## Zero-install live MCP CI gate (3 lines)

Block deploys that spike context-window token tax, break legacy `2024-11-05` MCP clients, or fail provider JSON Schema rules:

~~~sh
curl -fsS https://ascentterminal.com/v1/ci-gate \
  -H 'Content-Type: application/json' \
  -d '{"url":"https://ascentterminal.com/v1/mcp","maxTokensPerTurn":6000,"requireLegacy2024":true,"failHttpStatus":true}'
~~~

For air-gapped private repositories (up to 100 operations, offline boundary witness generation + sticky GitHub PR Markdown & SARIF 2.1.0 annotations) or hourly live endpoint drift alerts (`$19/mo`), see [Ascent Drift Cloud & CI Pro Kit](https://ascentterminal.com/pro?via=github).

## The request that passed hid the one that broke

A saved request for **20** items still passes when the maximum falls from 100 to 40. Check **41**, keep the test, and catch it on the next change.

~~~sh
node standalone/ascent-gate.mjs --demo
~~~

[Review the checker](standalone/ascent-gate.mjs) and [checksum](standalone/ascent-gate.mjs.sha256) first. This source preview needs Node 20+, no account, and no dependencies. [Check a staged declaration](GATE.md) or [review the optional agent skill](skills/ascent-gate/SKILL.md). Neither installs a job or starts a paid run. Download the signed v1.5.0 tarball from [GitHub Releases](https://github.com/mrpacstar2-oss/ascent-terminal/releases/tag/v1.5.0).

## Install once and check every change

[Choose your agent or editor](https://ascentterminal.com/workflows/install?via=github) · [See both skills on AgentSkill](https://agentskill.sh/@mrpacstar2-oss) · [Local MCP registry entry](https://registry.modelcontextprotocol.io/v0.1/servers/com.ascentterminal%2Fproject-review/versions/latest)

[Download the unsigned desktop bundle](https://github.com/mrpacstar2-oss/ascent-terminal/releases/download/v1.4.0/ascent-terminal.mcpb) · [Verify and install](DESKTOP.md) · [Run with npm or npx](NPX.md) · [Connect an editor](EDITOR-SETUP.md)

Ask your agent to run `review_project_changes` on each change using public declarations and synthetic calls. Save a failing example as a regression test. Use the [pull request check](pr-check/ascent-project.yml) to catch the same problem next time.

For gaps you want to cover, `prepare_project_batch` drafts a single request for up to ten selected public changes. Check previous results first. Review the data and current price, and obtain explicit approval before using the [paid migration generator](https://apify.com/ascentterminal/ai-tool-migration-test-generator) with a $0.49 maximum. Use `verify_migration_result` on the returned test pack before keeping the cases. All six local tools work without an account and cannot start a purchase. Your client may send inputs to its model provider.

### Give your agent a recurring review task

Add this instruction to the project only if you want local checks on future API edits. Choose the [six-tool local setup](https://ascentterminal.com/workflows/install?via=github#desktop) first. Use public definitions and synthetic examples.

> When a tool declaration changes, run `review_project_changes` on the baseline, proposed declarations and saved synthetic calls. Explain each regression with `review_release_impact`. Show one failing request and a corrected version, or say which bounds remain untested. Suggest a case to save for the next pull request. Check for an existing pack before proposing new tests. Never send a schema or make a purchase.

If you need additional tests, [review the four optional Apify tools and current prices](https://ascentterminal.com/workflows/install?via=github#packs). The [migration workflow](https://ascentterminal.com/workflows/install?via=github#apify) explains how to verify a returned pack and reuse the cases across releases.

## Review a whole project

[Try five APIs together](https://ascentterminal.com/workflows/project) · [CLI and GitHub Action](PROJECT.md) · [Gemini CLI and VS Code](EDITOR-SETUP.md) · [Claude Code and Codex](PLUGIN.md)

Find which files broke existing requests and which changes need more tests. Compare up to 25 definitions per review.

~~~sh
node project.mjs --before examples/project/before --after examples/project/after --calls examples/project/calls --summary
~~~

The example reports one failed booking request and two tools needing tests. Summary mode prints counts and returns 0 for completed checks. Use the [pull request workflow](pr-check/ascent-project.yml) to block confirmed regressions. The [local MCP server](LOCAL-MCP.md) exposes review_project_changes for small comparisons. All checks work offline.

## Check a release across providers

[Try 19 examples or compare your files](https://ascentterminal.com/workflows/impact) · [Install both agent skills](PLUGIN.md) · [Review the GitHub workflow](pr-check/ascent-impact.yml)

Compare OpenAPI 3.0 or 3.1 JSON, MCP, OpenAI, Anthropic and Gemini request declarations. Save a concrete failing request and a passing control. Each check runs locally without making an API call.

~~~sh
node impact.mjs examples/impact/before.json examples/impact/after.json --calls examples/impact/calls.json --out review-1
~~~

The example returns 4. A request for 10 rows still passes, but 100 rows now fail. Read the [release guide](IMPACT.md) for interpreting results, adding saved examples and preparing an optional public batch. The [local MCP](LOCAL-MCP.md) exposes the summary via review_release_impact.

## Reproduce a regression

Use Node.js 20 or newer. No package installation or account is required. From this repository, run each command separately.

~~~sh
node pr-check/check.mjs --example breaking
node pr-check/check.mjs --example passing
~~~

The first exits 1. The tool now requires a region and caps page size at 40. Both saved searches break, including the one that never specified a page size. Restoring compatibility makes the second run pass with exit 0.

## Find a gap even when saved calls pass

Run a review with only a small page request. It still works after the maximum drops to 40. The second command flags the missing boundary test.

~~~sh
node pr-check/check.mjs --before pr-check/tools.json --after examples/reduced-limit.json --calls examples/small.json
node coverage.mjs --before pr-check/tools.json --after examples/reduced-limit.json --calls examples/small.json
~~~

[Cover the change](COVERAGE.md) with a synthetic request. Reuse existing results before considering a paid pack. [Verify and keep a pack](VERIFY-PACK.md) including its passing controls. None of these commands sends data.

## Choose how to run the checks

| Where | Entry point |
| --- | --- |
| Agent skill | Review [ascent-pr-review](skills/ascent-pr-review/SKILL.md) and its bundled offline runner. |
| Pull requests | [Setup guide](pr-check/README.md) and [inert workflow template](pr-check/ascent-pr.yml) for tool-list changes. |
| Local MCP | Run [server.mjs](LOCAL-MCP.md) over stdio for local replay and coverage checks. No listening port or service to configure. |
| Hosted MCP | Connect [mcp.json](mcp.json) to 17 read-only tools (including `audit_mcp_token_tax`, `check_provider_schema_compatibility` and `search_mcp_directory`). Remote inputs leave the device. |
| Existing CI | Call [the composite action](action.yml) from a reviewed workflow as shown below. |

~~~sh
npx skills add mrpacstar2-oss/ascent-terminal --skill ascent-pr-review
~~~

To adopt the [ready-to-review workflow](pr-check/ascent-coverage.yml), first commit your approved tools and calls as `tests/ascent-pr/tools.json` and `tests/ascent-pr/calls.json`. Review and copy the template to `.github/workflows/ascent-coverage.yml` in your own repository. Choose one workflow per repository. It only checks pull requests changing that tools snapshot. The template pins the action source by commit and requests read-only repository access.

For an existing GitHub Actions job, provision Node.js 20 or newer and supply two snapshots and an approved calls file. Pin a reviewed commit when adopting the action. This example assumes the files have already been checked out. Keep the checker and original fixtures on a trusted base and treat proposed JSON as data. Review your own runner costs before enabling automation.

~~~yaml
- uses: mrpacstar2-oss/ascent-terminal@6af8b2f7c2d9903ecc6e379cbbcb7c3b8af2678c
  with:
    before: baseline/tools.json
    after: proposal/tools.json
    calls: baseline/calls.json
~~~

The action reports `coverage` and `uncovered` in addition to the replay exit status. The advisory exposes only counts and fixed labels. A coverage gap never triggers a purchase or blocks a passing replay.

### For an agent already reviewing pull requests

Add the following paragraph to your reviewed project instructions only after installing the skill and choosing the snapshots. It works with the same fixtures as the workflow.

> When a proposed change affects the MCP tools list, use ascent-pr-review from the trusted base. Replay the saved synthetic calls and check coverage even if the replay passes. Explain one example that would expose a missing boundary. Review prior fixtures before generating any new tests. Keep local data private and never initiate paid work during a PR review.

## Keep the value of a generated pack

Fix a blocked call locally first. You may already have all the coverage you need. For a wider search across inputs, the optional [migration generator](https://ascentterminal.com/workflows/pr-check?via=github#coverage) costs $0.49 per reproduced pack on Apify at publication. A pack covers up to ten supported flat tool pairs. Verify the price and the input first. Use invented public aliases. Never share private code, transcripts, customer data or saved calls.

The hosted prepare_migration_pack tool prepares a free draft. It cannot buy or run a pack. Obtain explicit approval before any charge. Never resubmit an unresolved run. None of the checks here starts a paid service.

Try the free example. Convert one result into calls you can rerun locally. The converter checks each original failure and each passing control before writing a new file.

~~~sh
node convert-pack.mjs examples/migration-input.json examples/migration-sample.json output-calls.json
~~~

Keep the original definitions as the baseline for those calls. Review the examples and merge only relevant ones into your own tests. See the [local converter](https://ascentterminal.com/workflows/pr-check?via=github#import) for a browser alternative.

## Scope and permissions

This repository contains the local replay server source, agent skill, workflow integration and examples. The hosted service provides the broader online catalogue. Run the local protocol tests with the command below.

~~~sh
node --test local-mcp/stdio.test.mjs
~~~

Use the Ascent-authored resources for development, evaluation and internal testing, including commercial projects, under the [existing usage terms](https://ascentterminal.com/usage). Keep private inputs and reports out of public repositories. [Privacy](https://ascentterminal.com/privacy) · [Service terms](https://ascentterminal.com/terms)
