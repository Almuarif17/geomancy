#!/usr/bin/env python3
"""Build pack.json: what the books say, figure by figure and house by house, ready for the phone.

    python3 tellus/tools/build_pack.py --records records-v116-5727.jsonl

Standard library only. The same input always gives the same bytes. Two files are written:
  tellus/pack.json           the evidence, the cards and the book list, read by judge.js
  tellus/label-review.csv    every passage that counts for or against, for a person to check

To correct a label, put it in tellus/labels.json as {"RECORD-ID|subject|start of passage": 1, 0 or -1}.
"""
import argparse, collections, csv, json, re
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent
FIGURES = ["Via", "Populus", "Albus", "Conjunctio", "Carcer", "Fortuna Major", "Fortuna Minor", "Acquisitio",
           "Amissio", "Laetitia", "Tristitia", "Puer", "Puella", "Rubeus", "Caput Draconis", "Cauda Draconis"]
NAMES = {f.lower().replace(" ", "-"): f for f in FIGURES}
NAMES |= {"fortuna-maior": "Fortuna Major", "coniunctio": "Conjunctio", "caput": "Caput Draconis",
          "cauda": "Cauda Draconis"}
CELL = re.compile(r"(?:figure|fig-in-house|fig-in-house-terse|hartmann|frgeome):([a-z-]+):"
                  r"(?:house-|shield-)?(\d+)(?::series\d)?$")
# Filed under the wrong figure: the text belongs to another chapter of the Fasciculus.
MISFILED = {f"C-FASCICULUS-1704-{n}" for n in
            [*range(544, 559), 1590, 1591, *range(1624, 1637), 936]}


def tidy(text):
    text = re.sub(r"\\u([0-9a-fA-F]{4})", lambda m: chr(int(m[1], 16)), text or "").replace("ſ", "s")
    text = re.sub(r"\s+", " ", re.sub(r"[*>#`★⚠]+", " ", text))
    return re.sub(r"\s+([;,.:])", r"\1", text).strip()


def words(text):
    return re.findall(r"[a-z]{3,}", text.lower())


def cells(row):
    """Yield (figure, house, text). Heydon has one record for each figure, with all twelve houses in it."""
    text = tidy(row.get("quote_english") or row["claim"])
    m = CELL.match((row["topic_key"] or "").replace("_", "-"))
    if m and m[1] in NAMES and 1 <= int(m[2]) <= 12:
        yield NAMES[m[1]], int(m[2]), text
    head = re.match(r"(" + "|".join(FIGURES) + r"|Coniunctio|Caput|Cauda)\b[^:]*\(h1.{1,3}h12\):", text)
    if head and row["work_id"] == "heydon-theomagia":
        name = {"Coniunctio": "Conjunctio", "Caput": "Caput Draconis", "Cauda": "Cauda Draconis"}.get(head[1], head[1])
        for part in re.split(r"(?<![\w])(?=h\d{1,2} )", text[head.end():]):
            h = re.match(r"h(\d{1,2}) (.+)", part.strip())
            if h and 1 <= int(h[1]) <= 12:
                yield name, int(h[1]), h[2].rstrip("; ")


# Remarks of the note-taker that stand among the quotations. They are not the book's words.
REMARK = re.compile(r"houses? (?:now )?read\b|in one cell|series\b|verdicts|^compare |set beside|contrast |caution|^note |"
                    r"gutter|page edge|this cell|the corpus|internal contra|provided the r|'s (?:third|seventh|twelfth) ", re.I)


def passages(text):
    text = re.sub(r"\[[^\]]*(?:lost|gutter|cut|continues)[^\]]*\]", " ", text)
    text = re.sub(r"\((?:against|contrast|compare|where)\b[^)]*\)?", " ", text, flags=re.I)
    text = re.sub(r"\s—\s(?=(?:Compare|Note|Set beside|Comp|CAUTION|This cell|Via's|Badly|Gutter)\b).*", "", text)
    out = []
    for part in re.split(r"(?<=[.;:])\s+(?=[A-Za-z\[(])", text):
        part = part.strip(" ;:.—-")
        if len(part) >= 4 and not REMARK.search(part):
            out.append(part[:260])
    return out


def label(text, sign):
    """1 for, -1 against, 0 mentions it without deciding. Denials are read first and then taken out."""
    against = plus = 0
    rest = re.sub(r"\bnot without\b", "with", text, flags=re.I)
    for rx in sign["against"]:
        rest, n = re.subn(rx, " ~ ", rest, flags=re.I)
        against += n
    for rx in sign["for"]:
        plus += len(re.findall(rx, rest, flags=re.I))
    return (plus > 0) - (against > 0)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--records", required=True, help="the newest records-*.jsonl of the corpus")
    ap.add_argument("--out", default=str(HERE / "pack.json"))
    a = ap.parse_args()
    cards = json.loads((HERE / "cards.json").read_text("utf-8"))
    books = json.loads((HERE / "works.json").read_text("utf-8"))["works"]
    fixed = HERE / "labels.json"
    fixed = json.loads(fixed.read_text("utf-8")) if fixed.exists() else {}
    rows = [json.loads(line) for line in open(a.records, encoding="utf-8")]
    rows = [r for r in rows if r["status"] != "rejected" and r["id"] not in MISFILED and r["work_id"] in books
            and books[r["work_id"]]["year"] < 1930 and "HARTMANN-ANSWERS" not in r["id"]]
    seen = collections.Counter(w for r in rows for w in set(words(tidy(r.get("quote_english") or r["claim"]))))

    want = {(role["asks"], h) for c in cards["cards"] for role in c["roles"] if "asks" in role for h in role["houses"]}
    entries, review, used = [], [], set()
    for r in rows:
        for figure, house, text in cells(r):
            found = words(text)
            if len(found) < 2 or sum(seen[w] >= 8 for w in found) / len(found) < 0.7:
                continue  # mostly scanning noise
            says = []
            for part in passages(text):
                marks = {}
                for subject, h in sorted(want):
                    sign = cards["asks"][subject]
                    if h == house and re.search(sign["about"], part, re.I):
                        auto = label(part, sign)
                        key = f"{r['id']}|{subject}|{part[:40]}"
                        marks[subject] = fixed.get(key, auto)
                        used.add(key)
                        review.append([subject, house, figure, books[r["work_id"]]["short"], r["id"], part,
                                       {1: "for", 0: "no side", -1: "against"}[marks[subject]],
                                       "checked" if key in fixed else ""])
                says.append([part, marks] if marks else [part])
            if says:
                entries.append({"id": r["id"], "b": r["work_id"], "f": figure, "h": house, "s": says})
    unknown = set(fixed) - used
    if unknown:
        raise SystemExit("labels.json names passages that are not in the corpus: " + "; ".join(sorted(unknown)[:5]))
    entries.sort(key=lambda e: (e["h"], e["f"], e["id"]))
    review.sort(key=lambda x: (x[0], x[1], x[2], x[4], x[5]))
    ids = {r["id"] for r in rows}
    missing = {s for c in cards["cards"] for s in c["sources"] + [t["source"] for t in c["tests"]]} - ids
    if missing:
        raise SystemExit("cards.json cites records that are not in the corpus: " + ", ".join(sorted(missing)))
    quotes = {r["id"]: tidy(r.get("quote_english") or r["claim"])[:700] for r in rows
              if any(r["id"] in c["sources"] or any(t["source"] == r["id"] for t in c["tests"]) for c in cards["cards"])}
    used_books = {e["b"] for e in entries} | {r["work_id"] for r in rows if r["id"] in quotes}
    pack = {"format": "tellus.pack/1", "corpus": Path(a.records).stem,
            "licence": "CC BY-NC 4.0 (see LICENSE-DATA). Books printed before 1930.",
            "books": {k: v for k, v in books.items() if k in used_books},
            "cards": [{**c, "words": c["words"].split()} for c in cards["cards"]],
            "topics": cards["topics"], "motion": cards["motion"],
            "rules": dict(sorted(quotes.items())), "entries": entries}
    Path(a.out).write_text(json.dumps(pack, ensure_ascii=False, separators=(",", ":"), sort_keys=False) + "\n", "utf-8")
    with open(HERE / "label-review.csv", "w", encoding="utf-8", newline="") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(["subject", "house", "figure", "book", "record", "passage", "label", "checked"])
        w.writerows(review)
    sides = collections.Counter(x[6] for x in review)
    print(f"{len(entries)} entries, {len({(e['f'], e['h']) for e in entries})} of 192 cells, "
          f"{len(review)} labelled passages {dict(sides)}, {Path(a.out).stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()
