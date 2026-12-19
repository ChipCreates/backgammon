#!/usr/bin/env python3
"""Asset integrity + budget check (Task B, step 8).

Verifies assets/MANIFEST.tsv against the files on disk:
  - build/ files: sha256 + byte size must match the manifest (CI-checkable:
    build/ is committed, within budget)
  - src/ files: verified when present (gitignored — local only)
  - raw/ files: verified when present (gitignored — local only; CI cannot
    check raw/ because it is not committed)
  - assets/build/ total must be under 3 MB

Exit 0 on pass, 1 on any mismatch. Used by `just assets-check` and CI.
"""

from __future__ import annotations

import hashlib
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
ASSETS = ROOT / "assets"
BUDGET_BYTES = 3 * 1024 * 1024


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def main() -> int:
    manifest = ASSETS / "MANIFEST.tsv"
    if not manifest.exists():
        print("ERROR: assets/MANIFEST.tsv missing", file=sys.stderr)
        return 1

    lines = manifest.read_text(encoding="utf-8").splitlines()
    header = lines[0].split("\t")
    col = {name: i for i, name in enumerate(header)}
    errors: list[str] = []
    total = 0

    for line in lines[1:]:
        if not line.strip():
            continue
        parts = line.split("\t")
        source = parts[col["source"]]
        out_name = parts[col["out_name"]]
        out_bytes = int(parts[col["out_bytes"]])
        total += out_bytes

        checks = [
            ("build", ASSETS / "build" / out_name, parts[col["build_sha256"]]),
            ("src", ASSETS / "src" / source, parts[col["src_sha256"]]),
            ("raw", ASSETS / "raw" / source, parts[col["raw_sha256"]]),
        ]
        for label, path, expected in checks:
            if not path.exists():
                if label == "build":
                    errors.append(f"{source}: build file {out_name} missing")
                # src/ and raw/ are gitignored: absent in CI is expected.
                continue
            actual = sha256(path)
            if actual != expected:
                errors.append(f"{source}: {label}/ hash mismatch (manifest {expected}, disk {actual})")
            if label == "build":
                actual_bytes = path.stat().st_size
                if actual_bytes != out_bytes:
                    errors.append(f"{source}: build size mismatch (manifest {out_bytes}, disk {actual_bytes})")

    build_dir = ASSETS / "build"
    if build_dir.exists():
        disk_total = sum(p.stat().st_size for p in build_dir.rglob("*") if p.is_file())
        if disk_total != total:
            errors.append(f"build/ dir total {disk_total} != manifest sum {total}")

    print(f"build total: {total} bytes (budget {BUDGET_BYTES})")
    if total >= BUDGET_BYTES:
        errors.append(f"assets/build/ total {total} bytes exceeds 3 MB budget")

    if errors:
        for err in errors:
            print(f"ERROR: {err}", file=sys.stderr)
        return 1
    print("PASS: manifest hashes and budget OK")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
