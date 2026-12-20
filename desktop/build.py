"""Create a reproducible, unsigned MCP bundle from a reviewed checkout."""

import argparse
import hashlib
import io
import json
from pathlib import Path
import stat
import zipfile


MODULES = (
    "check-flat", "coverage", "impact", "openapi", "pack-import", "project",
    "protocol", "providers", "replay-calls", "tool",
)
FILES = ("manifest.json", "LICENSE", "server.mjs", "workflow/assessment.mjs", *("local-mcp/" + name + ".mjs" for name in MODULES))


def read_source(root, relative):
    src = root
    for part in Path(relative).parts:
        src = src / part
        info = src.lstat()
        if stat.S_ISLNK(info.st_mode) or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
            raise ValueError("Linked source files are not supported")
    if not stat.S_ISREG(info.st_mode) or not 0 < info.st_size <= 1024 * 1024:
        raise ValueError("Expected a small regular source file")
    return src.read_text(encoding="utf-8").encode("utf-8")


def build(checkout):
    root = Path(checkout).resolve(strict=True)
    files = {
        name: read_source(root, "desktop/manifest.json" if name == "manifest.json" else name)
        for name in FILES
    }
    manifest = json.loads(files["manifest.json"])
    api = (files["local-mcp/protocol.mjs"] + files["local-mcp/tool.mjs"]).decode("utf-8")
    if manifest["version"] not in api or any(t["name"] not in api for t in manifest["tools"]):
        raise ValueError("Check the server version and advertised tools before packaging")
    data = io.BytesIO()
    # Store without compression. The byte stream stays independent of zlib and OS.
    with zipfile.ZipFile(data, "w", compression=zipfile.ZIP_STORED) as archive:
        for name, source in files.items():
            item = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
            item.create_system = 3
            item.external_attr = (stat.S_IFREG | 0o644) << 16
            archive.writestr(item, source)
    return data.getvalue()


def checksum(payload, filename):
    return hashlib.sha256(payload).hexdigest() + "  " + filename + "\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("checkout", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    if args.output.name != "ascent-terminal.mcpb":
        parser.error("Choose an output path ending in ascent-terminal.mcpb")
    sidecar = args.output.with_suffix(".mcpb.sha256")
    if args.output.exists() or sidecar.exists():
        parser.error("Choose a fresh output location for the bundle and SHA-256")
    payload = build(args.checkout)
    line = checksum(payload, args.output.name)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open("xb") as out:
        out.write(payload)
    with sidecar.open("xb") as out:
        out.write(line.encode("ascii"))
    print(line, end="")


if __name__ == "__main__":
    main()
