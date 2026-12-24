#!/usr/bin/env python3
"""Makes techniques.json: the small tables that techniques.js needs, taken from kb/.

    python3 tellus/tools/build_techniques.py

kb/ stays the one source. Never edit techniques.json by hand; tests/test_techniques.py fails when it is out of date.
The house by house sentences of kb/calatarama_grid.json are left out on purpose: they are a modern translation (2023).
"""
import json, pathlib
import yaml

ROOT = pathlib.Path(__file__).resolve().parents[2]
KEEP = ("place", "direction", "colour", "metal", "numbers", "age_of_man", "bodies", "meaning")


def tables():
    kb = yaml.safe_load((ROOT / "kb/figures.yaml").read_text())["figures"]
    houses = yaml.safe_load((ROOT / "kb/houses.yaml").read_text())
    priors = json.loads((ROOT / "kb/perfection_priors.json").read_text())["priors"]
    cattan = json.loads((ROOT / "kb/cattan_motus_bank.json").read_text())["records"]
    figures = {}
    for name, f in kb.items():
        det = f.get("cal_details") or {}
        figures[name] = {
            "pattern": f["pattern"], "element": f.get("element"), "planet": f.get("planet"), "quality": f.get("quality"),
            "motion": f.get("motion"), "nature": f.get("nature"), "time_unit": f.get("time_unit"),
            "arabic": (f.get("arabic") or {}).get("name"), "gloss": (f.get("arabic") or {}).get("gloss"), "ifa_odu": f.get("ifa_odu"),
            "details": {k: str(det[k]) for k in KEEP if det.get(k) is not None},
        }
    return {
        "format": "tellus.techniques/1",
        "licence": "CC BY-NC 4.0 (see LICENSE-DATA)",
        "figures": figures,
        "houses": {str(k): {"latin": v["latin"], "english": v["english"], "triplicities": v.get("triplicities") or [],
                            "extra_houses": v.get("extra_houses") or []} for k, v in houses["houses"].items() if k <= 12},
        "topics": houses["question_to_house"],
        "priors": {k: {m: v["pct"] for m, v in d.items()} for k, d in priors.items()},
        "cattan_houses": sorted({f"{r['figure']}|{r['to_house']}" for r in cattan}),
    }


def text():
    return json.dumps(tables(), ensure_ascii=False, separators=(",", ":")) + "\n"


if __name__ == "__main__":
    out = ROOT / "tellus/techniques.json"
    out.write_text(text())
    print("wrote", out.relative_to(ROOT), out.stat().st_size, "bytes")
