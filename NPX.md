# Run Ascent Terminal from a GitHub release

**Gate preview, separate from v1.4.0:** If you have the reviewed local 1.5.0-rc.2 archive, start with the [offline demo](GATE.md). It compares committed or staged changes, produces a synthetic failure and can export passing tests after repair. The older release commands below do not include Gate.

Use Node.js 20 or newer and npm. The [v1.4.0 archive](https://github.com/mrpacstar2-oss/ascent-terminal/releases/download/v1.4.0/ascent-terminal-1.4.0.tgz) is a dependency-free npm package hosted on GitHub Releases. Specify the complete URL. This guide does not rely on a public npm registry entry.

Review [the source](https://github.com/mrpacstar2-oss/ascent-terminal/tree/v1.4.0) before running a command. npm downloads and caches the archive. The `--ignore-scripts` flag skips installation scripts. The requested executable still runs, and `--yes` accepts npm's download prompt.

~~~sh
npm exec --yes --ignore-scripts --package=https://github.com/mrpacstar2-oss/ascent-terminal/releases/download/v1.4.0/ascent-terminal-1.4.0.tgz -- ascent-terminal --help
~~~

The equivalent npx command uses the same package.

~~~sh
npx --yes --ignore-scripts --package=https://github.com/mrpacstar2-oss/ascent-terminal/releases/download/v1.4.0/ascent-terminal-1.4.0.tgz -- ascent-terminal --version
~~~

## Connect an MCP client

Choose stdio transport. The process waits for JSON-RPC on standard input and exits when the client closes it. Example for a client that accepts `mcpServers` configuration:

~~~json
{
  "mcpServers": {
    "ascent-terminal": {
      "command": "npm",
      "args": [
        "exec",
        "--yes",
        "--ignore-scripts",
        "--package=https://github.com/mrpacstar2-oss/ascent-terminal/releases/download/v1.4.0/ascent-terminal-1.4.0.tgz",
        "--",
        "ascent-terminal"
      ]
    }
  }
}
~~~

If your client requires a Windows command wrapper, use its documented npm launcher or the [direct Node setup](LOCAL-MCP.md) with the extracted files. The server has no listening port. Try `review_project_changes`, `review_release_impact`, `replay_saved_calls` or `check_call_coverage`. Use synthetic inputs. An MCP client can send prompts and output to a model provider and incur model charges.

## Repeat local checks offline

Download the release archive once. Compare its SHA-256 with the digest on [GitHub Releases](https://github.com/mrpacstar2-oss/ascent-terminal/releases/tag/v1.4.0). From a trusted folder containing that archive and your JSON snapshots, run either command.

~~~sh
npm exec --offline --yes --ignore-scripts --package=./ascent-terminal-1.4.0.tgz -- ascent-terminal impact before.json after.json --summary
npm exec --offline --yes --ignore-scripts --package=./ascent-terminal-1.4.0.tgz -- ascent-terminal project --before baseline --after proposal --calls calls --summary
~~~

For [single-file impact](IMPACT.md), add `--calls calls.json` to test saved examples. For [project review](PROJECT.md), match each saved-calls file to its baseline relative path. Omit `--calls calls` if no calls are available.

Summary mode reports a status and counts. A completed comparison exits 0 even for `block`. Parse the status in automation. Without `--summary`, the CLI exits 0 for clear, 1 for a removal or saved regression, 2 for an input or output error, 3 for manual review and 4 for a possible break. The checks cover supported request rules only. They never invoke the described APIs, place orders or schedule further runs.
