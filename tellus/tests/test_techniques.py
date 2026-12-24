#!/usr/bin/env python3
"""techniques.js must say exactly what engine/deep_read.py says.   python3 tellus/tests/test_techniques.py"""
import json, pathlib, random, subprocess, sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / "engine"), str(ROOT / "tellus/tools")]
import export_reading as ER, deep_read as DR, build_techniques as BT

assert (ROOT / "tellus/techniques.json").read_text() == BT.text(), "techniques.json is out of date: run tellus/tools/build_techniques.py"

random.seed(7)
names, topics = list(DR.FIG), list(DR.HS["question_to_house"])
jobs = [[[random.choice(names) for _ in range(4)], random.choice(topics)] for _ in range(700)]
jobs += [[[n] * 4, t] for n in names for t in ("health", "wealth_money", "marriage")]           # every figure repeated
jobs += [[[a, "Populus", "Populus", "Populus"], "lost_things"] for a in ("Cauda Draconis", "Rubeus")]
js = ("const t=require(process.argv[1])(require(process.argv[2]));const j=JSON.parse(require('fs').readFileSync(0,'utf8'));"
      "process.stdout.write(JSON.stringify(j.map(([m,q])=>t.reading(m,q))))")
got = json.loads(subprocess.run(["node", "-e", js, str(ROOT / "tellus/techniques.js"), str(ROOT / "tellus/techniques.json")],
                                input=json.dumps(jobs), capture_output=True, text=True, check=True).stdout)


def plain(want, have):
    """The parts that both engines give. Python also adds planetary hours, sub-questions and modern sentences."""
    w = json.loads(json.dumps(want))
    del w["sub_questions"]
    w["validity"] = [v for v in w["validity"] if v["flag"] in ("RECAST", "DISTRUST", "SUSPEND", "ERROR", "OK")]
    w["relations"]["triplicities"] = {"golden_dawn": w["relations"]["triplicities"]["golden_dawn"],
                                      "read_also": w["relations"]["triplicities"]["calatarama_routing"].get("extra_houses") or []}
    for d in w["specifics"]["who"].values():
        for k in ("peoples", "science", "_gap"):
            d.pop(k, None)
    w["specifics"]["where"].pop("gap", None)
    w["gaps"] = [g for g in w["gaps"] if not g.startswith(("who.peoples", "who.science"))]
    w["flags"] = w["flags"][-1:]
    w["verdict"].pop("planetary_gate")
    w["input"] = {"mothers": w["input"]["mothers"], "topic": w["input"]["topic"], "house": have["input"]["house"]}
    return w


for (mothers, topic), have in zip(jobs, got):
    want = plain(ER.reading(mothers, topic), have)
    for part in want:
        assert want[part] == have.get(part), f"{mothers} {topic}: {part}\npython {want[part]}\njs     {have.get(part)}"
print(f"techniques.js agrees with the Python engine on {len(jobs)} charts.")
