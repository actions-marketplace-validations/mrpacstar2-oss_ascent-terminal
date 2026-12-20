# Review request changes in Gemini CLI or VS Code

Install once in your preferred client. The [release check](skills/ascent-release-impact/SKILL.md) compares request rules. The [replay check](skills/ascent-pr-review/SKILL.md) tests saved calls against MCP tool definitions. The [gate](skills/ascent-gate/SKILL.md) compares a staged change against its Git baseline. All three use Node.js 20 or newer. Review the scripts first.

## Gemini CLI

The [extension manifest](gemini-extension.json) bundles all three skills without starting a server. Review the permissions shown by Gemini before confirming installation.

~~~sh
gemini extensions install https://github.com/mrpacstar2-oss/ascent-terminal --ref v1.6.0
gemini skills list --all
~~~

Look for `ascent-gate`, `ascent-release-impact` and `ascent-pr-review`. The [Gemini CLI reference](https://geminicli.com/docs/extensions/reference/) covers updates and removal.

## VS Code with Copilot Agent Host

[Open the installation prompt in VS Code](https://vscode.dev/redirect?url=vscode%3A%2F%2Fchat-plugin%2Finstall%3Fsource%3Dmrpacstar2-oss%252Fascent-terminal%26plugin%3Dascent)

This opens the [Ascent marketplace](.claude-plugin/marketplace.json) and requests permission to install the [ascent plugin](.claude-plugin/plugin.json) from the current GitHub branch. Review the source and confirm only if you trust it. The link requires Copilot Agent Host and `chat.plugins.enabled`. Organization policy can limit plugin installation.

If the link does not open, use **Agent Customizations → Plugins → Add Marketplace**, add `mrpacstar2-oss/ascent-terminal` and select `ascent`. See the [VS Code plugin guide](https://code.visualstudio.com/docs/agent-customization/agent-plugins).

## Try a review

Open the [repository](https://github.com/mrpacstar2-oss/ascent-terminal) in a trusted local checkout. Use this task on the included synthetic example.

> Use ascent-release-impact on examples/impact/before.json and examples/impact/after.json with examples/impact/calls.json. Run the local check without writing files or calling any remote service. Which saved request still passes? Give me a boundary request that would fail and a passing control.

The saved request for 10 items still fits. A request for 100 no longer fits the new limit of 40. Keep that edge case for the next review. The [pull request template](pr-check/ascent-impact.yml) provides an optional check for later changes to openapi.json.

Your agent client may send prompts and output to its model provider and charge for model use. Use synthetic inputs. For a review without a model, follow the [offline CLI example](IMPACT.md). This setup does not schedule jobs or order paid tests.
