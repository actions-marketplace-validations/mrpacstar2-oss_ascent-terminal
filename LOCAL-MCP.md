# Replay saved MCP calls locally

Use `replay_saved_calls` to find examples a proposed tool schema would reject.
The server compares the same arguments against two versions of a tool list.
It runs on Node.js 20 or newer, with no packages to install, account to create or service to start separately.

## Connect a client

Keep `server.mjs` beside the `local-mcp/` directory. In an MCP client that supports
stdio, choose `node` as the command and the absolute path to `server.mjs` as the
only argument. For clients that use an `mcpServers` object, replace the sample
path below with the path to your copy.

```json
{
  "mcpServers": {
    "ascent-replay": {
      "command": "node",
      "args": ["/absolute/path/to/server.mjs"]
    }
  }
}
```

The client starts the process and closes its input when finished. Running
`node server.mjs` directly waits for JSON-RPC messages on standard input.
There is no listening port, background job or installation step.

## Try a regression

Ask your client to call `replay_saved_calls` with these arguments. The original
tool accepts a page size of 75. The proposed version limits it to 40.

```json
{
  "before": {
    "tools": [{
      "name": "page",
      "inputSchema": {
        "type": "object",
        "required": ["size"],
        "properties": { "size": { "type": "integer", "maximum": 100 } }
      }
    }]
  },
  "after": {
    "tools": [{
      "name": "page",
      "inputSchema": {
        "type": "object",
        "required": ["size"],
        "properties": { "size": { "type": "integer", "maximum": 40 } }
      }
    }]
  },
  "calls": [
    { "id": "large", "name": "page", "arguments": { "size": 75 } },
    { "id": "small", "name": "page", "arguments": { "size": 20 } }
  ]
}
```

Expect `status` to be `block`, with one regression and one passing example.
The issue for `large` points to `/size` and the `maximum` rule. Set the new
maximum back to 100 and replay the examples. Both should pass.

| Per-call result | Meaning |
| --- | --- |
| `block` | The call passed before and now fails a supported rule or targets a removed tool. |
| `baseline_invalid` | The call was already invalid before the change. |
| `review` | A rule or limit prevented a reliable comparison. |
| `pass` | The example passed both versions for the rules checked. |

The overall result gives regressions priority. An invalid baseline or unresolved
case makes an otherwise passing report `review`. A pass covers the supplied
examples only. It does not predict runtime behaviour or validate tool outputs.

## Scope and limits

- Provide two complete `tools/list` results, each with up to 64 uniquely named
  tools. Combine any pages first. Supply 1 to 50 synthetic calls with distinct
  short IDs and argument objects.
- The checker handles common input rules such as types, required fields, array
  items, enumerations and size bounds. Unsupported rules such as references
  may need manual review.
- Keep the arguments within 256 KiB of compact UTF-8 JSON, 24 levels and
  16,000 values. Each complete JSON-RPC line must fit within 512 KiB.
- The server uses stdio only. It never invokes the described tools, accesses
  the network, writes submissions to disk or starts a paid job. Your MCP client
  may send data to its model provider. Use synthetic examples and omit
  credentials, personal data and private logs. Reports contain example IDs
  and field paths.
- Supported MCP revisions are `2025-11-25`, `2025-06-18`, `2025-03-26` and
  `2024-11-05`. The server supports initialization, ping, tool discovery and
  two read-only tools. Results include JSON text and, from `2025-06-18`, structured content.

## Check what the saved calls miss

Run `check_call_coverage` with the same three inputs as `replay_saved_calls`. A new page limit of 40 can pass every small request while rejecting 75. Try changing the example calls to an empty array to see the uncovered patterns. Inspect `summary.uncovered`, `gaps` and `review`. An unsupported rule needs human review.

This local tool never drafts or buys anything. Add a synthetic boundary test locally or [review the optional generation workflow](COVERAGE.md) for public examples.

## Run the offline tests

From the repository root, run the following command.

```sh
node --test local-mcp/stdio.test.mjs
```

The tests use synthetic inputs and launch a temporary local process over
stdio. See the [Ascent Terminal usage terms](https://ascentterminal.com/terms).
