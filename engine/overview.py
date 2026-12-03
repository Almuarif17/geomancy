#!/usr/bin/env python3
"""Unified AI overview synthesis for a geomancy cast.

Reads a grounding pack (the JSON produced by engine/export_reading.py — chart, court,
houses, relations, trace, particulars, declared gaps), merges everything the pack says
about ONE cast into a single 3-5 page overview, and writes it to
library/overviews/<cast-id>.md (+ .json meta + index.json).

Design rules, mirroring docs/APP_ARCHITECTURE.md:
  * Python is the reference. Stdlib only — no new dependencies.
  * The model never decides a rule. It receives a grounding pack only, and the prompt
    (kb/overview_prompt.md, single source of truth) forbids anything outside the pack,
    forbids naming the engines, and forbids filling declared gaps.
  * worker/overview.js is the runtime mirror for the phone app. It embeds a proven copy
    of the prompt; tools/test_overview.py fails if the two drift.
  * Zero-cost path first: --provider mock runs the whole pipeline offline and
    deterministically for CI. Mock output always carries a visible banner and is never
    written into library/overviews/index.json.

Providers are any OpenAI-compatible endpoint, resolved from the environment in this
order when --provider auto:
    groq    GROQ_API_KEY                              (free tier ~1,000 req/day;
                                                       default model openai/gpt-oss-120b)
    gemini  GEMINI_API_KEY                            (free tier; default model
                                                       gemini-3.5-flash-lite)
    cf      CFAI_ACCOUNT_ID + CFAI_API_TOKEN          (Cloudflare Workers AI,
                                                       OpenAI-compatible endpoint)
    ollama  GEOMANCY_AI_BASE_URL [+ GEOMANCY_AI_MODEL, GEOMANCY_AI_API_KEY]
                                                       (the repo's existing local-AI env)
Explicit override: --provider X --base-url URL --model M [--api-key K].

Usage:
    python3 engine/overview.py --reading data/fixtures/reading.golden.json --provider mock --print
    python3 engine/overview.py --mothers "Carcer,Amissio,Caput Draconis,Populus" \
            --topic travel_journey --day Wednesday --hour 4 --out library/overviews
"""

import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PROMPT_PATH = ROOT / "kb" / "overview_prompt.md"
DEFAULT_OUT_DIR = ROOT / "library" / "overviews"
PROMPT_VERSION = "overview-prompt-v1"

SCHEMA_OVERVIEW_META = "overview-meta-1"
SCHEMA_INDEX = "overview-index-1"

# Chunks are serialised JSON; budgets are characters (~4 chars per token).
CHUNK_BUDGET = 24_000        # per map-pass chunk
SINGLE_SHOT_BUDGET = 24_000  # total pack size below this -> one call, no map pass
DEFAULT_WORDS = 2_200        # ~3-5 pages


# --------------------------------------------------------------------------- prompt

def load_prompt():
    """Return (system_prompt, map_instruction) from the canonical kb file."""
    txt = PROMPT_PATH.read_text(encoding="utf-8")
    def block(name):
        m = re.search(r"<!-- BEGIN " + name + r" -->(.*?)<!-- END " + name + r" -->",
                      txt, re.S)
        if not m:
            raise RuntimeError(f"prompt block {name!r} missing from {PROMPT_PATH}")
        return m.group(1).strip()
    return block("SYSTEM PROMPT"), block("MAP INSTRUCTION")


# --------------------------------------------------------------------------- pack

def load_pack(path):
    with open(path, encoding="utf-8") as fh:
        pack = json.load(fh)
    if not isinstance(pack, dict) or "chart" not in pack:
        raise ValueError("grounding pack must be a reading.json object with a 'chart' key")
    return pack


def pack_from_cast(mothers, topic, day=None, hour=None, night=False):
    """Shortcut: run engine/export_reading.py and capture its stdout."""
    cmd = [sys.executable, str(ROOT / "engine" / "export_reading.py"),
           "--mothers", mothers, "--topic", topic, "--out", "-"]
    if day:
        cmd += ["--day", str(day)]
    if hour is not None:
        cmd += ["--hour", str(hour)]
    if night:
        cmd += ["--night"]
    proc = subprocess.run(cmd, capture_output=True, text=True, cwd=str(ROOT))
    if proc.returncode != 0:
        raise RuntimeError("export_reading.py failed:\n" + proc.stderr[-2000:])
    return json.loads(proc.stdout)


def cast_id(pack):
    """Stable per-cast identifier: chart + court + question inputs.

    Deliberately excludes derived prose (sentence text, rule ids) so a wording change
    in the engine does not orphan an existing overview. worker/overview.js mirrors this
    canonicalisation; tools/test_overview.py proves the two agree.
    """
    court = pack.get("court") or {}
    core = {
        "input": pack.get("input") or {},
        "chart": pack.get("chart") or [],
        "court": {k: court.get(k) for k in
                  ("right_witness", "left_witness", "judge", "judge_points")},
    }
    blob = json.dumps(core, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(blob.encode("utf-8")).hexdigest()[:16]


def pack_sha256(pack):
    blob = json.dumps(pack, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(blob.encode("utf-8")).hexdigest()


def _house_no(key):
    m = re.search(r"\d+", str(key))
    return int(m.group()) if m else 0


def _dump(obj, limit):
    s = json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return s if len(s) <= limit else s[:limit] + "...[truncated]"


def chunks_for(pack, budget=CHUNK_BUDGET):
    """Split the grounding pack into the sections the model must read.

    Returns [(name, text), ...]. Houses are split 1-8 / 9-16 so each chunk stays
    inside free-tier per-minute token budgets (Groq's free TPM is small).
    """
    cr = pack.get("cross_read") or {}
    houses_a = {k: v for k, v in cr.items() if 1 <= _house_no(k) <= 8}
    houses_b = {k: v for k, v in cr.items() if 9 <= _house_no(k) <= 16}
    trace = pack.get("trace") or {}
    defs = [
        ("chart_and_court", {"input": pack.get("input"), "chart": pack.get("chart"),
                             "court": pack.get("court"), "validity": pack.get("validity"),
                             "flags": pack.get("flags"), "verdict": pack.get("verdict")}),
        ("relations", pack.get("relations")),
        ("trace", {"via_puncti": trace.get("via_puncti"),
                   "projection_of_points": trace.get("projection_of_points"),
                   "part_of_fortune": trace.get("part_of_fortune"),
                   "sub_questions": pack.get("sub_questions")}),
        ("specifics", pack.get("specifics")),
        ("houses_1_to_8", houses_a or None),
        ("houses_9_to_16", houses_b or None),
        ("declared_gaps", pack.get("gaps")),
    ]
    out = []
    for name, obj in defs:
        if obj in (None, {}, []):
            continue
        out.append((name, _dump(obj, budget)))
    return out


# --------------------------------------------------------------------------- providers

PROVIDERS = {
    "groq": {
        "base": "https://api.groq.com/openai/v1",
        "key_env": "GROQ_API_KEY",
        "model_env": "GROQ_MODEL",
        "model": "openai/gpt-oss-120b",
    },
    "gemini": {
        "base": "https://generativelanguage.googleapis.com/v1beta/openai",
        "key_env": "GEMINI_API_KEY",
        "model_env": "GEMINI_MODEL",
        "model": "gemini-3.5-flash-lite",
    },
    "cf": {  # Cloudflare Workers AI, OpenAI-compatible
        "account_env": "CFAI_ACCOUNT_ID",
        "key_env": "CFAI_API_TOKEN",
        "model_env": "CF_MODEL",
        "model": "@cf/meta/llama-3.3-70b-instruct",
    },
    "ollama": {
        "base_env": "GEOMANCY_AI_BASE_URL",
        "key_env": "GEOMANCY_AI_API_KEY",
        "model_env": "GEOMANCY_AI_MODEL",
        "model": "qwen2.5:3b",
    },
}
AUTO_ORDER = ["groq", "gemini", "cf", "ollama"]


def resolve_provider(name="auto", base_url=None, model=None, api_key=None):
    """Return a provider dict, or None when nothing is configured."""
    if name == "mock":
        return {"name": "mock", "model": "mock-deterministic", "base": None, "key": None}
    if base_url:  # explicit endpoint wins over everything
        return {"name": name if name != "auto" else "custom",
                "base": base_url.rstrip("/"),
                "key": api_key or os.environ.get("GEOMANCY_AI_API_KEY", ""),
                "model": model or os.environ.get("GEOMANCY_AI_MODEL", "qwen2.5:3b")}
    candidates = AUTO_ORDER if name == "auto" else [name]
    for cand in candidates:
        cfg = PROVIDERS[cand]
        if cand == "cf":
            acct = os.environ.get(cfg["account_env"], "")
            tok = os.environ.get(cfg["key_env"], "")
            if acct and tok:
                return {"name": "cf",
                        "base": f"https://api.cloudflare.com/client/v4/accounts/{acct}/ai/v1",
                        "key": tok,
                        "model": model or os.environ.get(cfg["model_env"], "") or cfg["model"]}
            continue
        base = cfg.get("base") or os.environ.get(cfg.get("base_env", ""), "")
        key = os.environ.get(cfg["key_env"], "") or (api_key or "")
        mdl = model or os.environ.get(cfg.get("model_env", ""), "") or cfg["model"]
        if base and (key or cand == "ollama"):  # local ollama needs no key
            return {"name": cand, "base": base.rstrip("/"), "key": key, "model": mdl}
    return None


def chat(provider, system, user, temperature=0.35, timeout=120, max_bytes=400_000,
         retries=2, verbose=False):
    """One OpenAI-compatible /chat/completions call, with 429 backoff."""
    body = json.dumps({
        "model": provider["model"], "temperature": temperature, "stream": False,
        "messages": [{"role": "system", "content": system},
                     {"role": "user", "content": user}],
    }).encode("utf-8")
    headers = {"Content-Type": "application/json", "Accept": "application/json"}
    if provider.get("key"):
        headers["Authorization"] = "Bearer " + provider["key"]
    last_err = None
    for attempt in range(retries + 1):
        req = urllib.request.Request(provider["base"] + "/chat/completions",
                                     data=body, headers=headers, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                raw = resp.read(max_bytes + 1)
            if len(raw) > max_bytes:
                raise RuntimeError("provider response too large")
            data = json.loads(raw.decode("utf-8", errors="replace"))
            text = ((data.get("choices") or [{}])[0].get("message") or {}).get("content", "")
            if not isinstance(text, str) or not text.strip():
                raise RuntimeError("provider returned an empty completion")
            return text.strip()
        except urllib.error.HTTPError as exc:
            detail = exc.read(400).decode("utf-8", errors="replace")
            last_err = RuntimeError(f"provider HTTP {exc.code}: {detail}")
            if exc.code != 429 or attempt >= retries:
                raise last_err from None
            wait = 20 * (attempt + 1)  # free-tier limits reset per minute
            if verbose:
                print(f"  429 from {provider['name']}, retrying in {wait}s ...", file=sys.stderr)
            time.sleep(wait)
        except urllib.error.URLError as exc:
            raise RuntimeError(f"provider unreachable: {exc.reason}") from None
    raise last_err or RuntimeError("provider call failed")


# --------------------------------------------------------------------------- synthesis

def synthesize(pack, provider, words=DEFAULT_WORDS, verbose=False):
    """Return (markdown_text, model_name). Map-reduce when the pack is large."""
    if provider["name"] == "mock":
        return mock_overview(pack), provider["model"]

    system, map_instruction = load_prompt()
    topic = (pack.get("input") or {}).get("topic") or "unspecified"
    chunks = chunks_for(pack)
    total = sum(len(t) for _, t in chunks)

    if total <= SINGLE_SHOT_BUDGET:
        if verbose:
            print(f"  single-pass synthesis ({total} chars of pack)", file=sys.stderr)
        user = (f"Question/topic: {topic}\n"
                f"Write the unified overview now, about {words} words.\n\n"
                f"GROUNDING PACK:\n" +
                "\n\n".join(f"### {name}\n{text}" for name, text in chunks))
        text = chat(provider, system, user, timeout=180, verbose=verbose)
        return text, provider["model"]

    digests = []
    for name, text in chunks:
        if verbose:
            print(f"  digesting {name} ({len(text)} chars) ...", file=sys.stderr)
        d = chat(provider, system,
                 map_instruction + "\n\nSECTION " + name + ":\n" + text,
                 timeout=120, verbose=verbose)
        digests.append(f"### {name}\n{d}")
    if verbose:
        print("  final synthesis pass ...", file=sys.stderr)
    user = (f"Question/topic: {topic}\n"
            f"Write the unified overview now, about {words} words (3-5 pages).\n\n"
            f"SECTION DIGESTS (all from one grounding pack):\n" + "\n\n".join(digests))
    text = chat(provider, system, user, timeout=240, verbose=verbose)
    return text, provider["model"]


def mock_overview(pack):
    """Deterministic extractive stand-in so CI can prove the pipeline with no network.

    Not a reading. Always banners itself, and is never indexed by write_outputs().
    """
    court = pack.get("court") or {}
    cr = pack.get("cross_read") or {}
    topic = (pack.get("input") or {}).get("topic") or "unspecified"
    out = [
        "> **MOCK OUTPUT - pipeline smoke test, not a reading.**",
        "> Generated by `--provider mock`: no model was called. Never index or ship this.",
        "",
        f"# Unified overview (mock) - topic: {topic}",
        "",
        "## The Cast at a Glance",
        "",
        f"Sentence: {court.get('sentence', '?')}  ",
        f"Judge: {court.get('judge', '?')} ({court.get('judge_points', '?')} points); "
        f"right witness {court.get('right_witness', '?')}, left witness {court.get('left_witness', '?')}.",
        "",
        "## The Houses",
        "",
    ]
    for key in sorted(cr.keys(), key=_house_no):
        entry = json.dumps(cr[key], sort_keys=True, separators=(",", ":"), ensure_ascii=False)
        if len(entry) > 300:
            entry = entry[:300] + "..."
        out.append(f"- **{key}**: {entry}")
    rel = pack.get("relations") or {}
    out += ["", "## Forces and Movements", ""]
    out.append("- motus: " + _dump(rel.get("motus"), 400))
    perf = rel.get("perfection") or {}
    out.append("- perfection: " + _dump({k: perf.get(k) for k in ("status", "type") if k in perf}, 400)
               if perf else "- perfection: (none reported)")
    out += ["", "## The Particulars", ""]
    out.append("- specifics: " + _dump(pack.get("specifics"), 500))
    out += ["", "## What Remains Uncertain", ""]
    gaps = pack.get("gaps")
    if gaps:
        out.append("- " + _dump(gaps, 600))
    else:
        out.append("- The pack declares no gaps (mock note: a real run synthesises them).")
    return "\n".join(out)


# --------------------------------------------------------------------------- outputs

def write_outputs(out_dir, cid, markdown, meta, write_index=True):
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    md_path = out_dir / f"{cid}.md"
    json_path = out_dir / f"{cid}.json"
    md_path.write_text(markdown.rstrip() + "\n", encoding="utf-8")
    json_path.write_text(json.dumps(meta, indent=1, ensure_ascii=False, sort_keys=True) + "\n",
                         encoding="utf-8")
    idx_path = out_dir / "index.json"
    if write_index:
        idx = {"schema": SCHEMA_INDEX, "entries": {}}
        if idx_path.exists():
            try:
                idx = json.loads(idx_path.read_text(encoding="utf-8"))
                if idx.get("schema") != SCHEMA_INDEX:
                    idx = {"schema": SCHEMA_INDEX, "entries": {}}
            except Exception:
                idx = {"schema": SCHEMA_INDEX, "entries": {}}
        idx["entries"][cid] = {k: meta.get(k) for k in
                               ("generated_at", "provider", "model", "words",
                                "pack_sha256", "prompt_version", "topic")}
        idx_path.write_text(json.dumps(idx, indent=1, ensure_ascii=False, sort_keys=True) + "\n",
                            encoding="utf-8")
    return md_path, json_path


# --------------------------------------------------------------------------- CLI

def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    src = ap.add_argument_group("grounding pack (one of)")
    src.add_argument("--reading", help="path to a reading.json grounding pack")
    src.add_argument("--mothers", help="four Mothers, comma-separated (runs export_reading.py)")
    src.add_argument("--topic", default="general")
    src.add_argument("--day", default=None)
    src.add_argument("--hour", type=int, default=None)
    src.add_argument("--night", action="store_true")

    prov = ap.add_argument_group("provider")
    prov.add_argument("--provider", default="auto",
                      choices=["auto", "mock", "groq", "gemini", "cf", "ollama"])
    prov.add_argument("--base-url", default=None)
    prov.add_argument("--model", default=None)
    prov.add_argument("--api-key", default=None)

    ap.add_argument("--words", type=int, default=DEFAULT_WORDS,
                    help="target word count for the final overview (default %(default)s)")
    ap.add_argument("--out", default=None,
                    help="markdown file path, or a directory (default: library/overviews "
                         "for real providers; mock prints only unless --out is given)")
    ap.add_argument("--print", dest="do_print", action="store_true", help="also print to stdout")
    ap.add_argument("--no-index", action="store_true", help="do not touch index.json")
    ap.add_argument("--verbose", action="store_true")
    args = ap.parse_args(argv)

    if args.reading:
        pack = load_pack(args.reading)
    elif args.mothers:
        pack = pack_from_cast(args.mothers, args.topic, args.day, args.hour, args.night)
    else:
        ap.error("provide --reading <reading.json> or --mothers <Four,Figures>")

    provider = resolve_provider(args.provider, args.base_url, args.model, args.api_key)
    if provider is None:
        print("No AI provider configured. Options, all free:\n"
              "  GROQ_API_KEY=...            (groq.com console, free tier)\n"
              "  GEMINI_API_KEY=...          (aistudio.google.com, free tier)\n"
              "  CFAI_ACCOUNT_ID + CFAI_API_TOKEN  (Workers AI)\n"
              "  GEOMANCY_AI_BASE_URL=...    (local Ollama, as in app/server.py)\n"
              "or run the offline pipeline test:  --provider mock", file=sys.stderr)
        return 2

    cid = cast_id(pack)
    is_mock = provider["name"] == "mock"
    if args.verbose:
        print(f"cast_id={cid} provider={provider['name']} model={provider['model']}",
              file=sys.stderr)

    t0 = time.time()
    markdown, model = synthesize(pack, provider, words=args.words, verbose=args.verbose)
    elapsed = time.time() - t0

    meta = {
        "schema": SCHEMA_OVERVIEW_META,
        "cast_id": cid,
        "topic": (pack.get("input") or {}).get("topic"),
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "provider": provider["name"],
        "model": model,
        "prompt_version": PROMPT_VERSION,
        "words": len(markdown.split()),
        "pack_sha256": pack_sha256(pack),
        "elapsed_seconds": round(elapsed, 1),
        "mock": is_mock,
    }

    if args.do_print or (is_mock and not args.out):
        print(markdown)

    if args.out:
        out = Path(args.out)
        if out.suffix == ".md":
            md_path, json_path = write_outputs(out.parent, cid, markdown, meta,
                                               write_index=not args.no_index and not is_mock)
        else:
            md_path, json_path = write_outputs(out, cid, markdown, meta,
                                               write_index=not args.no_index and not is_mock)
        if args.verbose or is_mock:
            print(f"wrote {md_path}\nwrote {json_path}", file=sys.stderr)
        if is_mock:
            print("note: mock output was NOT added to index.json (never ship mocks)",
                  file=sys.stderr)

    if not args.do_print and not args.out:
        print(json.dumps({"cast_id": cid, "words": meta["words"],
                          "provider": provider["name"], "elapsed_seconds": meta["elapsed_seconds"]},
                         indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
