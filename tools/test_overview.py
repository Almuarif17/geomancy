#!/usr/bin/env python3
"""Tests for the dual-voice overview pipeline. Offline: no network, no keys, no model.

Covers, in the repo's prove-it culture (cf. web/engine.js vs engine/oracle.py):
  1. mock pipeline is deterministic and self-bannered (CI can exercise the full path)
  2. cast_id is stable for one cast and changes when the question changes
  3. prompt sync: worker/overview.js embeds the same prompts (BOTH voices) as
     kb/overview_prompt.md (identical modulo surrounding whitespace)
  4. chunk coverage: all 16 cross_read houses land in exactly one chunk each
  5. audited voice: ROOM 13 sections present, every mock citation resolves against
     the pack, citation grammar accepts real ids and rejects invented ones
  6. cast-id parity: node (when available) reproduces the Python id byte-for-byte
  7. citation + audit-footer parity: the functions EXTRACTED FROM the worker source
     produce the same results as the Python reference
  8. CLI smoke: both voices run offline end-to-end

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
        check("worker embeds AUDITED_SYSTEM_PROMPT",
              wk_block("AUDITED_SYSTEM_PROMPT") is not None)
        check("prompt sync: AUDITED SYSTEM PROMPT identical to kb/overview_prompt.md",
              kb_block("AUDITED SYSTEM PROMPT") == wk_block("AUDITED_SYSTEM_PROMPT"),
              "worker copy drifted - fix worker/overview.js")
        check("prompt sync: AUDITED MAP INSTRUCTION identical to kb/overview_prompt.md",
              kb_block("AUDITED MAP INSTRUCTION") == wk_block("AUDITED_MAP_INSTRUCTION"),
              "worker copy drifted - fix worker/overview.js")

        # voice guards: each prompt must keep the rule that defines its voice
        aud_sys = kb_block("AUDITED SYSTEM PROMPT") or ""
        uni_sys = kb_block("SYSTEM PROMPT") or ""
        check("audited prompt requires [ref: citations", "[ref:" in aud_sys)
        check("audited prompt forbids averaging disagreements", "Never average" in aud_sys)
        check("audited prompt keeps gaps unfillable", "never" in aud_sys.lower() and "unattested" in aud_sys)
        check("audited prompt has the ROOM 13 Record Index", "## Record Index" in aud_sys)
        check("unified prompt still forbids attribution", "Never name" in uni_sys)
        check("the two voices are genuinely different", aud_sys != uni_sys)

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

    # 5. audited voice: mock output, citation grammar, automatic resolution audit
    ma = OV.mock_overview_audited(pack)
    check("audited mock is deterministic", ma == OV.mock_overview_audited(pack))
    check("audited mock carries the not-a-reading banner",
          "MOCK OUTPUT" in ma and "not a reading" in ma)
    check("audited mock has the ROOM 13 sections",
          all(s in ma for s in ("## The Verdict", "## The Evidence",
                                "## Where the Readings Diverge",
                                "## What Remains Unattested", "## Record Index")))
    cites, unresolved = OV.audit_citations(pack, ma)
    check("audited mock cites real pack identifiers", len(cites) > 0, str(cites))
    check("audited mock: every citation resolves against the pack",
          not unresolved, str(unresolved))
    check("angle lens appears when requested",
          "angle: Doubt" in OV.mock_overview_audited(pack, angle=3))

    pos_refs = ["house-1", "court.judge", "verdict.headline", "relations.perfection",
                "trace.via_puncti", "gap:who.age", "flag:1", "figure:Carcer"]
    neg_refs = ["house-99", "court.nonexistent", "verdict.", "gap:nope", "flag:0",
                "flag:x", "figure:NoSuchFigure", "rec:671", "house-", "", "nonsense"]
    pos_bad = [r for r in pos_refs if not OV.citation_exists(pack, r)]
    neg_bad = [r for r in neg_refs if OV.citation_exists(pack, r)]
    check("citation grammar: real pack ids resolve", not pos_bad, str(pos_bad))
    check("citation grammar: invented ids are rejected", not neg_bad, str(neg_bad))

    # 6. cast-id parity with the Worker's JS canonicalisation (if node is present)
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

        # 7. citation + audit-footer parity, proven against the ACTUAL worker source:
        #    extract the four functions from worker/overview.js, run them in node,
        #    and compare with the Python reference on the same inputs.
        wk_src = wk_path.read_text(encoding="utf-8")
        with tempfile.NamedTemporaryFile("w", suffix=".md", delete=False, encoding="utf-8") as fh:
            fh.write(ma)
            mdfile = fh.name
        js2 = r"""
const fs = require("fs");
const src = fs.readFileSync(process.argv[2], "utf8");
function grab(re, name) {
  const m = src.match(re);
  if (!m) throw new Error("cannot extract " + name + " from worker source");
  return m[0];
}
const code = [
  grab(/const CITATION_RE = .*;/, "CITATION_RE"),
  grab(/function extractCitations[\s\S]*?\n}/, "extractCitations"),
  grab(/function resolveCitation[\s\S]*?\n}/, "resolveCitation"),
  grab(/function auditFooter[\s\S]*?\n}/, "auditFooter"),
  "(function () {" +
  "  const pack = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));" +
  "  const md = fs.readFileSync(process.argv[4], 'utf8');" +
  "  const citations = extractCitations(md);" +
  "  return {" +
  "    citations: citations," +
  "    resolved: citations.map(function (r) { return resolveCitation(pack, r); })," +
  "    footer: auditFooter(citations.length + 1, ['rec:671'])," +
  "  };" +
  "})()",
].join("\n");
console.log(JSON.stringify(eval(code)));
"""
        with tempfile.NamedTemporaryFile("w", suffix=".js", delete=False) as fh2:
            fh2.write(js2)
            jsfile2 = fh2.name
        try:
            n_unres = len(cites) + 1
            proc2 = subprocess.run(["node", jsfile2, str(wk_path), str(FIXTURE), mdfile],
                                   capture_output=True, text=True, timeout=30)
            if proc2.returncode != 0:
                check("worker citation/footer parity (node could not run extracted source)",
                      False, proc2.stderr[:300])
            else:
                data = json.loads(proc2.stdout)
                check("citation extraction parity: worker source == python reference",
                      data["citations"] == cites,
                      "node=%r python=%r" % (data["citations"], cites))
                check("citation resolution parity: worker source == python reference",
                      data["resolved"] == [OV.citation_exists(pack, r) for r in cites],
                      str(data["resolved"]))
                check("audit footer parity: worker source == python reference",
                      data["footer"] == OV.audit_footer(n_unres, ["rec:671"]),
                      "node=%r python=%r" % (data["footer"], OV.audit_footer(n_unres, ["rec:671"])))
        finally:
            Path(jsfile2).unlink(missing_ok=True)
            Path(mdfile).unlink(missing_ok=True)
    else:
        print("SKIP  node not found - cast-id and citation parity not checked here")

    # 8. CLI smoke: both voices run the full offline path end to end
    for mode, extra, expect in (
            ("unified", [], ("MOCK OUTPUT",)),
            ("audited", ["--mode", "audited", "--angle", "2"],
             ("MOCK OUTPUT", "Record Index", "Audit (automatic)", "angle: Books"))):
        proc = subprocess.run([sys.executable, str(ROOT / "engine" / "overview.py"),
                               "--reading", str(FIXTURE), "--provider", "mock",
                               "--mode", mode] + extra,
                              capture_output=True, text=True, timeout=120)
        ok = proc.returncode == 0 and all(e in proc.stdout for e in expect)
        check("CLI smoke: --mode %s runs offline end to end%s"
              % (mode, " --angle 2" if extra else ""), ok,
              "rc=%s stderr=%s" % (proc.returncode, proc.stderr[-300:]))

    print()
    if FAILURES:
        print("%d FAILURE(S): %s" % (len(FAILURES), ", ".join(FAILURES)))
        return 1
    print("all overview tests passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
