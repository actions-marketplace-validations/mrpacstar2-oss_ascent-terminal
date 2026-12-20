# Set up a repository

Run at the root of a trusted Git checkout with Node 20+ and Git supporting
`--no-lazy-fetch`. Start from an existing declaration committed in `HEAD`.
The commands read local Git objects and make no service calls.

```sh
ascent-terminal init --dry-run api/tools.json
ascent-terminal init api/tools.json
```

Omit the path to look for one supported declaration. Discovery considers up to
12 regular JSON files with names such as `tools.json`, `mcp.json` and
`openapi.json` in a Git listing of up to 2 MiB. Give an explicit path for a
larger repository, another filename or multiple matches. Use the exact case,
a lowercase `.json` extension, at most eight path segments and 200 characters.
Each segment starts with an ASCII letter or digit and allows letters, digits,
underscore, dash and dot up to 64 characters. Windows separators and a leading
`./` work on the command line. Use forward slashes in the manifest.

`init` writes new files only. It never stages files, installs dependencies,
enables workflows or adds hooks. Inspect the files before committing them.

| File | Purpose |
| --- | --- |
| `ascent.json` | Selects one declaration and its synthetic calls. |
| `contracts-calls/ascent.json` | Starts as `[]`. Until you add calls, the checker has no evidence about individual consumers. |
| `contracts-calls/starter.example.json` | Optional untrusted sample using fixed synthetic values. A sample is only written when the declaration accepts it. |
| `ascent-check.yml.example` | Inactive advisory CI template for separate review. |

If the schema change is already staged, preview it before adopting setup.

```sh
ascent-terminal gate --staged api/tools.json
```

`gate` compares `HEAD` with the index. Keep your proposed schema changes out of
the setup commit. Inspect the staged paths before committing. The setup below
uses Git's explicit path selection to leave unrelated staged changes alone.

```sh
git add -- ascent.json contracts-calls/ascent.json
ascent-terminal doctor
git diff --cached -- ascent.json contracts-calls/ascent.json
git commit --only -m "Adopt reviewed Ascent setup" -- ascent.json contracts-calls/ascent.json
ascent-terminal doctor
ascent-terminal check --staged
```

The first `doctor` returns review (exit 3) until setup is committed. Before
adoption it validates a staged proposal against the existing declaration but
does not trust it. After adoption, `doctor` checks the committed baseline and
flags staged setup edits. `ready` describes configuration only. Run `check`
to test the schema change. `stagedChange: false` means the selected declaration
matches `HEAD`. Unstaged changes stay outside the comparison.

## Add consumer evidence

Choose a synthetic request that matters to a real caller. For a hypothetical
`search` tool accepting a `limit` up to 100, save the following array in
`contracts-calls/ascent.json`.

```json
[
  {"id":"ui20","name":"search","arguments":{"limit":20}},
  {"id":"export80","name":"search","arguments":{"limit":80}}
]
```

Set aliases in `ascent.json` for the calls whose consumers you know.

```json
{
  "format": "ascent-project/1",
  "schema": "api/tools.json",
  "calls": "contracts-calls/ascent.json",
  "owners": {
    "ui20": {"consumer":"search-panel","owner":"product"},
    "export80": {"consumer":"nightly-export","owner":"data"}
  }
}
```

Use up to 50 calls and 128 KiB per calls file or manifest. The calls file
must be under `contracts-calls/` and separate from the sample. The declaration
limit is 2 MiB. IDs must be unique. Each alias, ID and tool name starts with
an ASCII letter, digit or underscore and contains up to 64 letters, digits,
underscores, dots or dashes. Use fictitious values and aliases. Keep real
arguments, logs, customer names and secrets out of the repository. The optional
starter includes names of local tools and fields. It never becomes a trusted
fixture automatically.

`check --staged` trusts the manifest, calls and owners in `HEAD`.
`check --base FULL_SHA --head FULL_SHA` trusts them in the base commit. Both
compare the approved schema path against its proposed version. Modified setup
requires review. A deleted call cannot hide a regression, and a removed
declaration blocks. A path change requires separate manual adoption.

## Enable advisory CI separately

On the trusted base, create an isolated `ascent-tools/package.json` with an
exact, reviewed `ascent-terminal` dependency supporting `check`. Generate and
review its lockfile using `npm install --ignore-scripts` inside `ascent-tools`.
Commit the two package manifests and reviewed setup to the base before
activating the workflow. Exclude `node_modules` from Git.

Review `ascent-check.yml.example` and the pinned action revisions, then copy
the example to `.github/workflows/ascent-check.yml` in a separate change.
CI checks out the trusted base and candidate merge into separate directories.
The runner installs the locked CLI from the base and reads the candidate as
Git data. CI setup requires network access. The comparison itself stays
offline. Protect the workflow and configuration with repository review rules.
Start with advisory feedback and review findings before enabling enforcement.

`init` and `doctor` emit one JSON object on stdout and suggestions on stderr.
Exit 0 means success, 2 means bad input or unavailable Git data, and 3 asks
for selection or setup review.
