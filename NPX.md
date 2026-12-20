# Install and run Ascent Terminal 1.6.0

Use Node.js 20+ with npm. The package has no runtime dependencies. Gate checks declarations locally. npm may download a package or cache it before execution.

## Start with a verified archive

Download the archive and checksum from [GitHub release v1.6.0](https://github.com/mrpacstar2-oss/ascent-terminal/releases/tag/v1.6.0). Check that your source, archive and digest all refer to version 1.6.0. In the directory containing `ascent-terminal-1.6.0.tgz`, compare its SHA-256 with the digest from a trusted release.

On Windows, use `Get-FileHash .\ascent-terminal-1.6.0.tgz -Algorithm SHA256`. On macOS or Linux, use `shasum -a 256 ascent-terminal-1.6.0.tgz` or `sha256sum ascent-terminal-1.6.0.tgz`.

~~~sh
npm exec --offline --yes --ignore-scripts --package=./ascent-terminal-1.6.0.tgz -- ascent-terminal gate --demo
~~~

The demo shows a saved limit of 20 still passing, 41 rejected and 40 passing. It exits 0 when its assertions succeed. The `--ignore-scripts` flag skips installation scripts. The selected CLI still runs.

To install the archive in your project, use a trusted release file in a path your team can also access. Run from the project root. The first command updates the project's development dependencies.

~~~sh
npm install --save-dev --save-exact --ignore-scripts ./ascent-terminal-1.6.0.tgz
npm exec --offline -- ascent-terminal --version
npm exec --offline -- ascent-terminal gate --staged api/tools.json
~~~

Replace `api/tools.json` with a staged declaration path. Read the [Gate guide](GATE.md) for supported declarations, strict exit codes and optional CI templates.

## Use the npm registry

Run [ascent-terminal 1.6.0 from npm](https://www.npmjs.com/package/ascent-terminal/v/1.6.0) without cloning the repository. Check the package name and version when npm asks to install it.

~~~sh
npx ascent-terminal@1.6.0 gate --demo
~~~

To check a change, stage the intended edit to a tracked JSON declaration in a trusted repository. From its root, replace the example path with the one shown by Git. You can use the same pinned command without installing anything globally.

~~~sh
git diff --cached --name-only
npx ascent-terminal@1.6.0 gate --staged api/tools.json
~~~

If `stagedChange` is false, the selected file matches HEAD. The checker ignores unstaged edits. A newly added file with no baseline returns `review`.

For repeat or CI use, pin the package in your development dependencies and commit the reviewed lockfile. Once installed, use `npm exec --offline -- ascent-terminal` followed by the command and its arguments.

~~~sh
npm install --save-dev --save-exact --ignore-scripts ascent-terminal@1.6.0
npm exec --offline -- ascent-terminal --help
~~~

## Connect an MCP client

The same CLI serves seven local tools with `ascent-terminal serve` or no arguments. It waits for JSON-RPC on standard input. Point your client at the installed entry point, replacing the absolute path with your own.

~~~json
{
  "mcpServers": {
    "ascent-terminal": {
      "command": "node",
      "args": ["/absolute/project/path/node_modules/ascent-terminal/bin/ascent-terminal.mjs", "serve"]
    }
  }
}
~~~

The [local MCP server](LOCAL-MCP.md) has no listening port. Agent clients may send input and output to a model provider. Use synthetic test calls. Keep private schemas in the direct offline CLI.

## Repeat local checks

Run from a project with the package installed. Substitute your own declaration files or folders.

~~~sh
npm exec --offline -- ascent-terminal impact before.json after.json --summary
npm exec --offline -- ascent-terminal project --before baseline --after proposal --calls calls --summary
~~~

For [single-file impact](IMPACT.md), add `--calls calls.json` to test saved examples. For [project review](PROJECT.md), match each saved-calls file to its baseline relative path. Omit `--calls calls` if no calls are available.

A completed `impact` or `project` run with `--summary` exits 0 even when the JSON status is `block`. Parse that status in automation. Without `--summary`, exit 0 means clear, 1 a removal or saved regression, 2 an input or output error, 3 manual review and 4 a possible break. A successful check covers only the supported rules and supplied inputs.
