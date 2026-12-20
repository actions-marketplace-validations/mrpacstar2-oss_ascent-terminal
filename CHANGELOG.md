# Ascent Terminal 1.5.2

- The demo now explains how 20, 41 and 40 behave in an interactive terminal. Add `--explain` to keep that explanation when redirecting output. JSON stdout and exit codes stay compatible.
- Staged checks report `stagedChange`. If the selected file matches HEAD, check for unstaged edits before relying on a clear result.
- Git declaration and saved-call paths accept Windows separators and a leading `./`. Unsafe paths remain invalid. Missing files, arguments and Git baselines get specific advice without printing private paths or contents.
- The [quick start](README.md) uses the same pinned npx command for the demo and the first staged check.

## Ascent Terminal 1.5.1

- Start with `ascent-terminal gate --demo` on Node.js 20+. The local example demonstrates how a saved request for 20 can miss a newly rejected request for 41.
- Run Gate from the CLI, standalone file or agent skill. The updated [installation guide](NPX.md) covers a verified local tarball and version-pinned registry commands.
- The free package includes the [licence](LICENSE) for internal development, evaluation and testing, including private commercial CI, and the synthetic examples used in the CLI guides.
- Local MCP clients see the package version and six tools. The separate hosted endpoint offers 17 tools.

The paid CI Pro Kit is a separate download. This release does not include it, start monitoring or run paid tests.
