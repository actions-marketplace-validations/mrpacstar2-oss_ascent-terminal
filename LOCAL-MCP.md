# Review tool releases and replay saved calls locally

Use `review_project_changes` for a summary across files. Run `review_release_impact`
for details on one API or tool declaration change.
Use `replay_saved_calls` to identify rejected MCP calls and `check_call_coverage`
to find gaps in the saved examples. Use `prepare_project_batch` for a local
public draft and `verify_migration_result` to check an existing export.
It runs on Node.js 20 or newer, with no packages to install, account to create or service to start separately.

## Find affected consumers

Call `review_consumer_impact` with `before`, `after`, an array of up to 50 synthetic `calls` and optionally an `owners` map. An entry such as `"export80": {"consumer":"nightly-export","owner":"data"}` must match a call ID. Use aliases. The result includes each contract status, a count of affected consumers and, where an integer maximum can be restored, a guarded patch with its boundary evidence. The tool accepts inline data only and cannot change any files. Verify final repository edits with [the CLI](WORKFLOW.md).

## Connect a client

Keep `server.mjs` beside the `local-mcp/` and `workflow/` directories. In an MCP client that supports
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

## Review changes across a project

Use `review_project_changes` on the local server to check up to 25 declaration
files together. Pass the documents inline. The server uses each `path` as a
label and never opens it. Use public declarations and synthetic calls since
the MCP client can share the input with a model provider.

For example, a release can narrow a search limit and introduce a second tool.

```json
{
  "files": [
    {
      "path": "catalogue/search.json",
      "before": {
        "tools": [{
          "name": "search",
          "inputSchema": {
            "type": "object",
            "properties": { "limit": { "type": "integer", "maximum": 100 } }
          }
        }]
      },
      "after": {
        "tools": [{
          "name": "search",
          "inputSchema": {
            "type": "object",
            "properties": { "limit": { "type": "integer", "maximum": 40 } }
          }
        }]
      },
      "calls": [{ "id": "wide", "name": "search", "arguments": { "limit": 75 } }]
    },
    {
      "path": "catalogue/count.json",
      "after": { "tools": [{ "name": "count", "inputSchema": { "type": "object" } }] }
    }
  ]
}
```

Expect `block` with `files` equal to 2, `addedFiles` equal to 1 and
`regressions` equal to 1. The project tool returns a status and numeric counts
only. It omits paths, names, schemas, arguments and generated examples. It
cannot prepare a draft, submit a job or spend money. For details on a single
change, pass its declarations and calls to `review_release_impact`.

- Include a unique relative `.json` path for each file. Match paths exactly,
  including case. Use up to eight slash-separated parts and 200 characters.
- Omit `before` for an addition or `after` for a removal. A rename counts as
  a removal and an addition. A removed file blocks the release check.
- Supply up to 50 synthetic calls per baseline file. Keep the complete
  JSON-RPC line within 512 KiB. For larger inputs use the local
  [project CLI](project.mjs) with `--summary`.

## Prepare a public batch without submitting it

Use `prepare_project_batch` only when you have permission to disclose every
selected schema, including its field names, limits and enum values. The
client will see those declarations in the draft. The server leaves out
paths, saved calls and unselected tools. Use `review_project_changes`
instead when you only need counts.

The previous example already tests the failure at 75. To illustrate a gap,
use a passing example at 20. Include the exact file and operation in
`allow.selections`. The file must have a comparable baseline and proposal.

```json
{
  "files": [{
    "path": "catalogue/search.json",
    "before": {
      "tools": [{
        "name": "search",
        "inputSchema": {
          "type": "object",
          "properties": { "limit": { "type": "integer", "maximum": 100 } }
        }
      }]
    },
    "after": {
      "tools": [{
        "name": "search",
        "inputSchema": {
          "type": "object",
          "properties": { "limit": { "type": "integer", "maximum": 40 } }
        }
      }]
    },
    "calls": [{ "id": "small", "name": "search", "arguments": { "limit": 20 } }]
  }],
  "allow": {
    "publicSchemas": true,
    "selections": [{ "path": "catalogue/search.json", "name": "search" }]
  }
}
```

Expect `status` to be `ready`, with a local `draft` and `approved`, `executed`
and `billable` all false. Select 1 to 10 distinct names with untested changes.
The draft proposes a maximum of $0.49 for the whole batch. This local tool
cannot submit or pay for a job. Public schema consent grants no spending
permission. A separate paid run requires explicit authorization after
reviewing the exact input, current price, spending cap and previous runs.

If you already have a draft or a matching dataset item, pass it as
`existing`. A matching digest returns `reuse_existing` and a null draft.
This only detects a repeated input. Check pending runs before ordering
anything and verify any earlier result locally. An interrupted request
could still have completed.

## Verify a result locally

Call `verify_migration_result` with two inline JSON values. For a free
example, use the contents of [migration-input.json](examples/migration-input.json)
as `input` and [migration-sample.json](examples/migration-sample.json) as
`result`. Keep the original array order. You should receive these counts.

```json
{ "toolCount": 2, "caseCount": 3, "unconfirmedPairCount": 0, "batchCount": 2 }
```

For your own check, use the exact original change set or the local `draft`
object as `input`. Supply one `ascent-migration/1` item or a single-row JSON
dataset as `result`. The verifier checks the digest, replays each rejection
and checks the passing controls. It reports counts only. A positive
`unconfirmedPairCount` means the sample did not demonstrate a rejection
for some pairs. Test those changes separately.

Keep each entire request within 512 KiB. For larger projects, run
`node project.mjs --help` locally. To verify larger results or export
fixtures, use the [offline verifier](VERIFY-PACK.md).

```sh
node verify-pack.mjs examples/migration-input.json examples/migration-sample.json --out verified
```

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
  seven read-only tools. Results include JSON text and, from `2025-06-18`, structured content.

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
