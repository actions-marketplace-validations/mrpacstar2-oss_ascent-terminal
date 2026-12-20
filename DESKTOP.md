# Check an API release on your desktop

The desktop bundle is separate from the [npm CLI](NPX.md). Use the matching source tag to reproduce any published bundle.

[Download the unsigned 1.6.0 desktop bundle](https://github.com/mrpacstar2-oss/ascent-terminal/releases/download/v1.6.0/ascent-terminal.mcpb)
 · [SHA-256](https://github.com/mrpacstar2-oss/ascent-terminal/releases/download/v1.6.0/ascent-terminal.mcpb.sha256)
 · [Review the source](https://github.com/mrpacstar2-oss/ascent-terminal/tree/v1.6.0)

The desktop bundle runs seven MCP tools locally. You supply the definitions
and synthetic calls in the request. The server uses no Ascent account,
API keys or network calls. Your client can share requests with its model
provider, so keep customer data, credentials and private logs out of examples.

## Install

1. Download the bundle and checksum. This is an unsigned release. Verify the
   SHA-256 against the release checksum and review the source before installing.
   On Windows, run `Get-FileHash .\ascent-terminal.mcpb -Algorithm SHA256` in PowerShell.
   On macOS, run `shasum -a 256 ascent-terminal.mcpb` in Terminal.
2. Use a client that accepts local MCP bundles with a Node.js 20 or newer
   runtime. In [Claude Desktop](https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop),
   open **Settings → Desktop app → Extensions → Manage → Advanced settings → Install Extension**
   if available. Choose the downloaded file and confirm the tools. Some versions
   put **Extensions** directly in **Settings**.
3. If your organization restricts local extensions, follow its policy.
   Clients with stdio support can also use the [manual setup](LOCAL-MCP.md).
   Install updates manually from [releases](https://github.com/mrpacstar2-oss/ascent-terminal/releases).

## Reproduce a broken call

Ask the client to run `review_release_impact` once with this synthetic input.

~~~json
{
  "before": {
    "tools": [{
      "name": "page",
      "inputSchema": {
        "type": "object",
        "properties": { "size": { "type": "integer", "maximum": 100 } }
      }
    }]
  },
  "after": {
    "tools": [{
      "name": "page",
      "inputSchema": {
        "type": "object",
        "properties": { "size": { "type": "integer", "maximum": 40 } }
      }
    }]
  },
  "calls": [{ "id": "large", "name": "page", "arguments": { "size": 75 } }]
}
~~~

Expect `block` and one regression. Change the proposed maximum back to 100
and run the same request. Expect `clear` and one passing call. Keep the
example for the next proposed change. This checks supported input rules only.

## Choose the next check

| When you want to… | Use |
| --- | --- |
| Identify the specific saved MCP calls that break | `replay_saved_calls` |
| Find restrictions the saved calls miss | `check_call_coverage` |
| Compare one API or tool list across releases | `review_release_impact` |
| Check up to 25 inline definitions and get counts only | `review_project_changes` |
| Draft a request for selected public changes | `prepare_project_batch` |
| Check an existing migration result against the original input | `verify_migration_result` |
| Review synthetic contracts by consumer and propose a repair | `review_consumer_impact` |

Each message must fit within 512 KiB. A draft contains the selected public
schemas and stays unsubmitted. Running an external service separately can
incur charges and requires explicit spending approval. None of the seven tools
submits the draft. For a repeated check, use the [pull request workflow](PROJECT.md).

## Rebuild and test

From a reviewed release checkout, use Python 3.10 or newer and Node.js 24.
Choose a fresh output directory. The builder writes the bundle and a SHA-256
sidecar. The test checks the exact bytes, unpacks a temporary copy and sends
JSON-RPC requests to all seven tools.

~~~sh
python -B desktop/build.py . dist/ascent-terminal.mcpb
python -B desktop/test.py . dist/ascent-terminal.mcpb
~~~

With the [official MCPB CLI](https://github.com/modelcontextprotocol/mcpb/blob/main/CLI.md)
available, validate the unpacked manifest independently.

~~~sh
mcpb unpack dist/ascent-terminal.mcpb dist/unpacked
mcpb validate dist/unpacked/manifest.json
~~~
