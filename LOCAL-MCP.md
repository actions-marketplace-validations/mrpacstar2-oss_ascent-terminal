# Review tool releases and replay saved calls locally

Run `review_release_impact` when a pull request changes an API or a tool declaration.
Use `replay_saved_calls` to identify rejected MCP calls and `check_call_coverage`
to find gaps in the saved examples.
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

## Review a release

Give `review_release_impact` two complete JSON documents as `before` and `after`.
Include up to 50 synthetic `calls` if available. Each call has an `id`, a `name`
and an `arguments` object. For example, ask the client to compare these
OpenAI and Anthropic declarations before switching providers.

```json
{
  "before": {
    "tools": [{
      "type": "function", "name": "page",
      "parameters": {
        "type": "object", "required": ["size"],
        "properties": { "size": { "type": "integer", "maximum": 100 } }
      }
    }]
  },
  "after": {
    "tools": [{
      "name": "page",
      "input_schema": {
        "type": "object", "required": ["size"],
        "properties": { "size": { "type": "integer", "maximum": 40 } }
      }
    }]
  },
  "calls": [{ "id": "large", "name": "page", "arguments": { "size": 75 } }]
}
```

Expect `block` with one regression. Omit `calls` and run again to see `risk`
with one uncovered rule. Add a synthetic example for each untested change,
resolve any `review` entries, then repeat against the updated proposal.

| Status | What to inspect |
| --- | --- |
| `block` | Check `removed` and `summary.regressions` before releasing. |
| `review` | Resolve ambiguous matches, unsupported rules or invalid examples. |
| `risk` | Inspect changed rules in `issues` and their `covered` flags. |
| `clear` | No issue found in the supported input rules. Test behaviour separately. |

Use MCP, OpenAI, Anthropic or Gemini declarations with up to 64 tools per document.
For OpenAPI 3.0 or 3.1 JSON, keep `operationId` stable across versions.
The checker covers flat required JSON bodies and simple query or path parameters
on bodyless operations. A changed route or request scope needs review. External
references are never fetched. The check excludes responses and runtime behaviour.

The result contains names, changed rules, counts and review reasons. It omits
raw calls, documents and API routes. Keep calls within 128 KiB and the entire
JSON-RPC line within 512 KiB. Send synthetic data only, since your MCP client
may share input with a model provider.

## Try an MCP regression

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

## Replay scope and server limits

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
  three read-only tools. Results include JSON text and, from `2025-06-18`, structured content.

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
