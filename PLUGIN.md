# Review a release with an agent

Choose one installation method. The three skills use Node.js 20 or later and run their checks locally.

| Review question | Claude Code command | Skill folder |
| --- | --- | --- |
| Does a staged declaration reject a previously valid call? | `/ascent:ascent-gate` | [ascent-gate](skills/ascent-gate/SKILL.md) |
| Could a new request schema break an existing client? | `/ascent:ascent-release-impact` | [ascent-release-impact](skills/ascent-release-impact/SKILL.md) |
| Do saved requests still work, and what did they miss? | `/ascent:ascent-pr-review` | [ascent-pr-review](skills/ascent-pr-review/SKILL.md) |

## Multi-file reviews

Use [project review](PROJECT.md) to compare folders of API or agent definitions. The bundled release skill can review up to 25 JSON files with synthetic calls. For another editor, use the [Gemini CLI and VS Code guide](EDITOR-SETUP.md).

## Claude Code

Review the [plugin manifest](.claude-plugin/plugin.json), [catalogue](.claude-plugin/marketplace.json) and skill scripts first. This is Ascent Terminal's own GitHub marketplace. From the project you want to review, run the following command in a terminal.

~~~sh
claude plugin install ascent --marketplace "mrpacstar2-oss/ascent-terminal#v1.6.0" --scope local
claude plugin details ascent@ascent-terminal
~~~

The marketplace is registered in your user settings. Local scope enables the plugin only in this checkout. Expect three skills, zero hooks and zero MCP servers. Start a fresh Claude Code session in the project. The [installation reference](https://code.claude.com/docs/en/plugins/install) covers scopes and marketplace sources.

If your CLI lacks the one-command option, register the same marketplace and install the plugin separately.

~~~sh
claude plugin marketplace add "mrpacstar2-oss/ascent-terminal#v1.6.0"
claude plugin install ascent@ascent-terminal --scope local
~~~

## Codex and other skill clients

Use the [Skills CLI](https://github.com/vercel-labs/skills) to inspect the repository and choose skills. This alternative tracks the repository's current version. For a fixed revision, copy each complete skill folder from the [reviewed release](https://github.com/mrpacstar2-oss/ascent-terminal/releases/tag/v1.6.0) into the project's skill directory instead. Keep the bundled scripts beside each skill.

~~~sh
npx skills add mrpacstar2-oss/ascent-terminal --list
npx skills add mrpacstar2-oss/ascent-terminal --skill ascent-gate --skill ascent-release-impact --skill ascent-pr-review -a codex
~~~

## Use the same check on the next change

Try this task with synthetic snapshots in a trusted checkout. Replace the paths with your own files.

> Use ascent-release-impact to compare the request definitions in before.json and after.json. Tell me which inputs might fail and which declarations need manual review. Use ascent-pr-review to replay approved synthetic calls if available. Propose one missing boundary test. Keep everything local, leave files unchanged and skip purchases.

For a recurring check, add the review task to your project's review checklist. For OpenAPI JSON, review the [request impact template](pr-check/ascent-impact.yml). For compatible MCP input snapshots, the [pull request template](pr-check/ascent-coverage.yml) can run the checks in CI. Review your runner costs and repository permissions before enabling it.

The plugin does not schedule work, launch an MCP server or authorise spending. Your agent client can use a paid model and can transmit prompt or tool output to its provider. Use invented examples and avoid giving the model private inputs. The [offline CLI](COVERAGE.md) also works without a model. Any optional paid generation requires a separate decision after checking existing fixtures and the current price.
