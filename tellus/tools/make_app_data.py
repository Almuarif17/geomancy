#!/usr/bin/env python3
"""Write app-data.json, the small file that the phone app reads first.

    python3 tellus/tools/make_app_data.py            write it, with a new version when something changed
    python3 tellus/tools/make_app_data.py --check    fail when it does not match the files (used by the tests)
    python3 tellus/tools/make_app_data.py --models   also ask Kilo which free models exist now, and update the list

The app compares "version" with its own. When it is higher, the app loads pack.json and techniques.json, checks the
fingerprints and uses them. "models" is the order in which the app asks the free AI models. Edit MODELS to change it.
Standard library only.
"""
import argparse, hashlib, json, sys, urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent
OUT = HERE / "app-data.json"
CATALOGUE = "https://ai-gateway.kilo.ai/api/v1/models"
# Tested on 24 December 2026 with full overviews. The first one that answers well is used.
MODELS = [{"id": "upstage/solar-mini-4-5-free"},
          {"id": "nvidia/nemotron-3.5-super-vl:free", "reasoning": {"enabled": False}}]
SPARE = {"id": "openrouter/free"}  # a rotating free model, only when none of the others exists any more


def fingerprint(name):
    data = (HERE / name).read_bytes()
    return {"sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data)}


def living(models):
    with urllib.request.urlopen(CATALOGUE, timeout=60) as r:
        body = json.load(r)
    ids = {m["id"] for m in body.get("data", body)}
    return [m for m in models if m["id"] in ids] or [SPARE]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--models", action="store_true")
    args = ap.parse_args()
    old = json.loads(OUT.read_text()) if OUT.exists() else {}
    new = {"format": "tellus.data/1", "corpus": json.loads((HERE / "pack.json").read_text())["corpus"],
           "files": {n: fingerprint(n) for n in ("pack.json", "techniques.json")},
           "models": living(MODELS) if args.models else old.get("models", MODELS)}
    same = {k: old.get(k) for k in new} == new
    if args.check:
        sys.exit(0 if same else "app-data.json is old. Run: python3 tellus/tools/make_app_data.py")
    if not same:
        new = {"format": new["format"], "version": old.get("version", 0) + 1, **{k: v for k, v in new.items() if k != "format"}}
        OUT.write_text(json.dumps(new, indent=1) + "\n")
    print("version", new.get("version", old.get("version")), "changed" if not same else "unchanged")


if __name__ == "__main__":
    main()
