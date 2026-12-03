#!/usr/bin/env python3
"""Tests for the unified-overview pipeline. Offline: no network, no keys, no model.

Covers, in the repo's prove-it culture (cf. web/engine.js vs engine/oracle.py):
  1. mock pipeline is deterministic and self-bannered (CI can exercise the full path)
  2. cast_id is stable for one cast and changes when the question changes
  3. prompt sync: worker/overview.js embeds the same prompt as kb/overview_prompt.md
     (identical modulo surrounding whitespace)
  4. chunk coverage: all 16 cross_read houses land in exactly one chunk each
  5. cast-id parity: node (when available) reproduces the Python id byte-for-byte,
     proving the Worker's canonicalisation matches engine/overview.py

Run: python3 tools/test_overview.py   (also wired into `make test`)
"""

import copy
import importlib.util
import json
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FIXTURE = ROOT / "data" / "fixtures" / "reading.golden.json"

spec = importlib.util.spec_from_file_location("overview", ROOT / "engine" / "overview.py")
OV = importlib.util.module_from_spec(spec)
spec.loader.exec_module(OV)

FAILURES = []


def check(name, ok, detail=""):
    print(("PASS  " if ok else "FAIL  ") + name + ("" if ok else "  <- " + str(detail)))
    if not ok:
        FAILURES.append(name)


def main():
    pack = OV.load_pack(FIXTURE)

    # 1. mock determinism + banner
    m1 = OV.mock_overview(pack)
    m2 = OV.mock_overview(pack)
    check("mock output is deterministic", m1 == m2)
    check("mock output carries the not-a-reading banner",
          "MOCK OUTPUT" in m1 and "not a reading" in m1)

    # 2. cast id behaviour
    cid = OV.cast_id(pack)
    check("cast_id is stable across loads",
          cid == OV.cast_id(OV.load_pack(FIXTURE)), cid)
    other = copy.deepcopy(pack)
    other["input"]["topic"] = "travel_journey"
    check("cast_id changes when the topic changes", OV.cast_id(other) != cid)
    other2 = copy.deepcopy(pack)
    other2["court"]["sentence"] = "some reworded sentence"
    check("cast_id ignores derived prose (sentence rewording)", OV.cast_id(other2) == cid)

    # 3. prompt sync between the reference and the Worker mirror
    kb = (ROOT / "kb" / "overview_prompt.md").read_text(encoding="utf-8")
    wk_path = ROOT / "worker" / "overview.js"
    if not wk_path.exists():
        check("worker mirror exists", False, "worker/overview.js missing")
    else:
        wk = wk_path.read_text(encoding="utf-8")

        def kb_block(name):
            m = re.search(r"<!-- BEGIN " + name + r" -->(.*?)<!-- END " + name + r" -->", kb, re.S)
            return m.group(1).strip() if m else None

        def wk_block(var):
            m = re.search(r"const " + var + r" = `([\s\S]*?)`;", wk)
            return m.group(1).strip() if m else None

        check("worker embeds SYSTEM_PROMPT", wk_block("SYSTEM_PROMPT") is not None)
        check("prompt sync: SYSTEM PROMPT identical to kb/overview_prompt.md",
              kb_block("SYSTEM PROMPT") == wk_block("SYSTEM_PROMPT"),
              "worker copy drifted - fix worker/overview.js")
        check("prompt sync: MAP INSTRUCTION identical to kb/overview_prompt.md",
              kb_block("MAP INSTRUCTION") == wk_block("MAP_INSTRUCTION"),
              "worker copy drifted - fix worker/overview.js")

    # 4. chunk coverage: every house 1..16 in exactly one houses chunk
    chunks = dict(OV.chunks_for(pack))
    covered = {}
    for name in ("houses_1_to_8", "houses_9_to_16"):
        for m in re.finditer(r'"house (\d+)"', chunks.get(name, "")):
            covered.setdefault(int(m.group(1)), []).append(name)
    missing = sorted(set(range(1, 17)) - set(covered))
    dupes = {k: v for k, v in covered.items() if len(v) > 1}
    check("all 16 houses are chunked", not missing, "missing houses: %s" % missing)
    check("no house appears in two chunks", not dupes, str(dupes))

    # 5. cast-id parity with the Worker's JS canonicalisation (if node is present)
    if shutil.which("node"):
        js = r"""
const fs = require("fs");
const crypto = require("crypto");
function canon(v) {
  if (v === undefined || v === null) return "null";
  if (Array.isArray(v)) return "[" + v.map(canon).join(",") + "]";
  if (typeof v === "object") {
    return "{" + Object.keys(v).sort().map(k => JSON.stringify(k) + ":" + canon(v[k])).join(",") + "}";
  }
  return JSON.stringify(v);
}
const pack = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const court = pack.court || {};
const core = {
  input: pack.input || {},
  chart: pack.chart || [],
  court: {
    right_witness: court.right_witness ?? null,
    left_witness: court.left_witness ?? null,
    judge: court.judge ?? null,
    judge_points: court.judge_points ?? null,
  },
};
console.log(crypto.createHash("sha256").update(canon(core), "utf8").digest("hex").slice(0, 16));
"""
        with tempfile.NamedTemporaryFile("w", suffix=".js", delete=False) as fh:
            fh.write(js)
            jsfile = fh.name
        try:
            proc = subprocess.run(["node", jsfile, str(FIXTURE)],
                                  capture_output=True, text=True, timeout=30)
            check("cast-id parity: node (Worker mirror) == python (reference)",
                  proc.stdout.strip() == cid,
                  "node=%r python=%r stderr=%s" % (proc.stdout.strip(), cid, proc.stderr[:200]))
        finally:
            Path(jsfile).unlink(missing_ok=True)
    else:
        print("SKIP  node not found - cast-id parity not checked in this environment")

    print()
    if FAILURES:
        print("%d FAILURE(S): %s" % (len(FAILURES), ", ".join(FAILURES)))
        return 1
    print("all overview tests passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
