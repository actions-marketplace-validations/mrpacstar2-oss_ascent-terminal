# Can the replacement workflow stay within its limits?

An export used to fetch 80 rows in one request. The server now allows 40 at a time. Two requests fit the new schema, but the team approved one call costing at most one cent. The optional Remit check catches that difference.

Ordinary Ascent checks need no Python installation. They report `remit: "not_evaluated"` unless you explicitly add `--remit`. Remit only checks the workflow you supply. A passing request schema cannot establish what an agent will do.

## Try the offline example

Use Python 3.11 or newer in a trusted environment outside the checkout being assessed. Install the [Remit source](https://github.com/mrpacstar2-oss/remit) from a reviewed copy, using the normal installation process for your environment. The tested version is `remit-lang` 0.1.0. Point `ASCENT_REMIT_PYTHON` at that environment's **absolute Python executable path**. Ascent does not download software or search the repository for Python.

~~~powershell
$env:ASCENT_REMIT_PYTHON = 'C:\trusted\remit-env\Scripts\python.exe'
ascent-terminal check --remit --demo
~~~

~~~sh
export ASCENT_REMIT_PYTHON=/opt/trusted/remit-env/bin/python
ascent-terminal check --remit --demo
~~~

From the source tree, replace `ascent-terminal` with `node bin/ascent-terminal.mjs`. A successful demo exits 0 and reports `orderedRows: 80` and `liveCalls: 0`. Here, `clear` means the example reproduced all of these results.

1. The original request fails against the reduced maximum. Requests for 40 rows at offsets 0 and 40 both pass.
2. Under the original policy the proposed workflow exceeds its call and cost limits. Remit also reports that its maximum authority increased.
3. Only in this synthetic example, a second policy permits two calls for two cents. Offline fixtures supply the responses. Ascent checks the actual fixture call arguments against the schemas and verifies the resulting IDs equal 1 through 80, in order. Returning the first page twice fails even though the row count looks right.

See [the example files](examples/remit). Changes to those fixtures invalidate the bundled demo. The check never runs repository-supplied workflows, tests, adapters or fixtures.

## Check a repository

First review and commit the [standard Ascent setup](WORKFLOW.md). In a separately reviewed baseline, add these three files as normal, non-executable UTF-8 files, each at most 64 KiB.

| Path | Purpose |
| --- | --- |
| `.ascent/remit/workflow.rmt` | The one Remit program to compare. |
| `.ascent/remit/host.rmti` | Capabilities, costs and data rules approved by the operator. |
| `.ascent/remit/policy.toml` | Approved grants with integer `max_calls` and a finite, nonnegative `budget.max_usd`. |

The matching filenames under `examples/remit` show the baseline structure. Review your real workflow and permissions independently. Never generate grants from the candidate schema. Ascent cannot establish that a custom Remit program corresponds to your actual API clients.

~~~sh
ascent-terminal check --staged --remit
ascent-terminal check --base "$BASE_SHA" --head "$MERGE_SHA" --remit
~~~

Run from the Git root. The staged check compares HEAD with the index and excludes working edits. CI needs both full commit IDs locally. Use the protected base and proposed merge, and a trusted Ascent installation outside the candidate checkout. Keep the Python environment, CI command and approvals under operator control.

Both programs are checked against **the same base host and policy**. The comparison looks for additional permissions separately, even if the policy permits them. Proposed edits to either control file require review and cannot authorize the proposed workflow.

| Remit status | Meaning |
| --- | --- |
| `clear` | Both static checks passed with no widening or approval change detected. |
| `block` | A grant, call ceiling, cost limit or denied data flow prevents the change. |
| `review` | Authority widened, a control changed, or a workflow with approval sites was edited. |
| `error` | Evidence was unavailable or invalid. Check the baseline, syntax, runtime and pins. |

An explicit Remit failure stays nonzero even with advisory schema checks. The report contains a verdict and flags. Detailed diagnostics, resource names, request bodies, workflow text and traces stay out of this output. To investigate a rejected program, run Remit's static `check` locally against the separately reviewed host and policy. Keep its detailed output private.

## Reproducibility and limits

The source pin matches local Remit revision `ba35a05744aa79433c6a65c1bee55630a0b8ae87`. The checker verifies package metadata and the SHA-256 of the installed top-level `remit/*.py` files before importing the checker. In filename order, hash each filename, a zero byte, file bytes with CRLF converted to LF, then a zero byte. The expected digest is `f35ee878da4aa6cc53c1406d83d4d8f539f53ca34cbcb8235672bec5b75e689f`. This pin covers the Python source, not interpreter startup or its environment. Keep the environment trusted.

Ascent uses a private temporary directory, limits output to 512 KiB per process and allows ten seconds per invocation. Linux also applies CPU and address space limits. Use an isolated CI runner with network access disabled and no secrets. Remit is an early release and provides no process sandbox. Costs come from the declared rates. Static policy checks cover grants, call ceilings and declared cost. Runtime argument restrictions, executed approvals, real responses and actual billing need separate verification. A change anywhere in a program with approval sites conservatively requires review because the manifest omits full argument expressions.

To run the source integration suite with the configured runtime, use `node --test test/remit.test.mjs`. Without that variable, the independent tests run and the Python integration cases are marked skipped.
