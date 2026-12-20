"""Check the exact release bytes and run all seven MCP tools over stdio with Node 24."""

import argparse
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from urllib.parse import quote
import zipfile

from build import FILES, build, checksum


def check(value, message):
    if not value:
        raise ValueError(message)


def sample(maximum):
    return {"tools": [{"name": "page", "inputSchema": {
        "type": "object", "required": ["size"],
        "properties": {"size": {"type": "integer", "minimum": 1, "maximum": maximum}},
    }}]}


def exercise(root, manifest, checkout):
    request = {"before": sample(100), "after": sample(40)}
    call = {"id": "large", "name": "page", "arguments": {"size": 75, "note": "omit-example"}}
    replay = {**request, "calls": [call]}
    path = "shop/pages.json"
    batch = {
        "files": [{"path": path, **request}],
        "allow": {"publicSchemas": True, "selections": [{"path": path, "name": "page"}]},
    }
    def fixture(name):
        return json.loads((checkout / "examples" / name).read_text(encoding="utf-8"))
    verification = {"input": fixture("migration-input.json"), "result": fixture("migration-sample.json")}
    cases = [
        ("replay_saved_calls", replay),
        ("check_call_coverage", {**request, "calls": []}),
        ("review_release_impact", replay),
        ("review_project_changes", {"files": [{"path": path, **replay}]}),
        ("prepare_project_batch", batch),
        ("verify_migration_result", verification),
        ("review_consumer_impact", {**replay, "owners":{"large":{"consumer":"export","owner":"data"}}}),
        ("prepare_project_batch", {**batch, "execute": True}),
        ("verify_migration_result", {**verification, "result": {}}),
    ]
    messages = [
        {"id": 0, "method": "initialize", "params": {
            "protocolVersion": "2025-11-25", "capabilities": {},
            "clientInfo": {"name": "bundle-test", "version": "1"},
        }},
        {"method": "notifications/initialized"},
        {"id": 1, "method": "tools/list"},
    ]
    for i, (tool, args) in enumerate(cases, 2):
        messages.append({"id": i, "method": "tools/call", "params": {"name": tool, "arguments": args}})
    wire = "".join(json.dumps({"jsonrpc": "2.0", **m}) + "\n" for m in messages).encode()
    config = manifest["server"]["mcp_config"]
    check(config == {"command": "node", "args": ["${__dirname}/server.mjs"]}, "Unexpected launch options")
    entry = config["args"][0].replace("${__dirname}", str(root))
    # No host account, API keys or client config. Block outbound fetch/socket attempts.
    env = {k: v for k, v in os.environ.items() if k.upper() in {"PATH", "SYSTEMROOT", "WINDIR"}}
    guard = "import {Socket} from 'node:net';globalThis.fetch=Socket.prototype.connect=()=>process.exit(79)"
    node = shutil.which("node")
    check(node, "Run the package test with Node.js 24")
    process = subprocess.run([
        node, "--permission", "--allow-fs-read=" + str(root), "--import",
        "data:text/javascript," + quote(guard), entry,
    ], cwd=root.parent, input=wire, capture_output=True, env=env, timeout=30)
    check(process.returncode == 0 and not process.stderr, "Unexpected server exit or diagnostics")
    check(b"omit-example" not in process.stdout, "Example data leaked into the result")
    answers = [json.loads(line) for line in process.stdout.splitlines()]
    check([a["id"] for a in answers] == list(range(len(cases) + 2)), "Missing or misordered replies")
    results = [a["result"] for a in answers]
    check(results[0]["serverInfo"]["version"] == manifest["version"], "Incorrect package version")
    names = {name for name, _ in cases}
    for catalog in (results[1], manifest):
        check(len(catalog["tools"]) == 7 and {t["name"] for t in catalog["tools"]} == names,
              "Unexpected tool list")
    check(all(r.get("isError") is True for r in results[-2:]), "Unsafe or invalid input accepted")
    reports = [r["structuredContent"] for r in results[2:-2]]
    for row, report in zip(results[2:-2], reports):
        check(json.loads(row["content"][0]["text"]) == report, "Text and structured results differ")
    check([r["status"] for r in reports[:5]] == ["block", "gaps", "block", "block", "ready"],
          "Expected synthetic regression and coverage outcomes")
    check(reports[3]["regressions"] == 1 and path not in json.dumps(reports[3]), "Project summary mismatch")
    draft = reports[4]["draft"]
    check(draft["status"] == "draft" and draft["requires_spending_permission"] is True and
          all(draft[k] is False for k in ("executed", "approved", "billable")), "Expected an unsubmitted draft")
    check(reports[6]["summary"]["affectedConsumers"] == 1 and reports[6]["suggestion"]["evidence"]["control"] == 40, "Missing repair evidence")
    check(reports[5]["caseCount"] == verification["result"]["caseCount"], "Verification count mismatch")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("checkout", type=Path)
    parser.add_argument("package", type=Path)
    args = parser.parse_args()
    payload = args.package.read_bytes()
    check(payload == build(args.checkout), "Bundle differs from a fresh reproducible build")
    digest = checksum(payload, args.package.name)
    check(args.package.with_suffix(".mcpb.sha256").read_bytes() == digest.encode(), "SHA-256 mismatch")
    with tempfile.TemporaryDirectory(prefix="ascent bundle ", dir=args.package.resolve().parent) as tmp:
        root = Path(tmp) / "unpacked"
        with zipfile.ZipFile(io.BytesIO(payload)) as archive:
            check(tuple(archive.namelist()) == FILES and archive.testzip() is None, "Invalid inventory or CRC")
            manifest = json.loads(archive.read("manifest.json"))
            archive.extractall(root)
        exercise(root, manifest, args.checkout)
    print("PASS: reproducibility, SHA-256, file inventory, initialization, seven tools and two rejected requests")


if __name__ == "__main__":
    main()
