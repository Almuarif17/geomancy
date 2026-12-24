#!/usr/bin/env python3
"""Do the books know? Compares what they said with what happened.

    curl -H "Authorization: Bearer YOUR-KEY" https://tellus-results.NAME.workers.dev/v1/results.csv > results.csv
    python3 tools/results_report.py results.csv

How to read it: people mostly ask about things that already look likely, so "it happened 70% of the time" proves
nothing by itself. The fair question is whether things happen MORE OFTEN when the books lean yes than when they lean
no. The last column says how often a gap this large appears by luck alone. Below 5% is interesting, below 1% is
strong. With 18 cards, one card below 5% is to be expected by luck, so look at the whole table first.

Only results whose answer was stored on the day of the cast are counted. "Partly" is counted as half.
Keep results.csv out of this repository.
"""
import collections
import csv
import random
import sys


def luck(yes, no, rounds=20000, seed=7):
    """Permutation test: how often does shuffling the results give a gap at least this large in the same direction?"""
    gap = sum(yes) / len(yes) - sum(no) / len(no)
    pool, n, rng, hits = yes + no, len(yes), random.Random(seed), 0
    for _ in range(rounds):
        rng.shuffle(pool)
        hits += sum(pool[:n]) / n - sum(pool[n:]) / (len(pool) - n) >= gap - 1e-12
    return (hits + 1) / (rounds + 1)


def main(path):
    score = {"yes": 1.0, "partly": 0.5, "no": 0.0}
    groups, skipped = collections.defaultdict(lambda: {"for": [], "against": []}), 0
    for r in csv.DictReader(open(path, encoding="utf-8")):
        if r["early"] != "true":
            skipped += 1
        elif r["side"] in ("for", "against"):
            for name in ("ALL", r["card"]):
                groups[name][r["side"]].append(score[r["result"]])
    print(f"{'question':20}{'leaned yes':>22}{'leaned no':>22}{'gap':>8}{'by luck':>10}")
    for name, g in sorted(groups.items(), key=lambda x: (x[0] != "ALL", x[0])):
        yes, no = g["for"], g["against"]
        cell = lambda v: f"{sum(v) / len(v):.0%} of {len(v)} happened" if v else "none"
        if len(yes) < 10 or len(no) < 10:
            print(f"{name:20}{cell(yes):>22}{cell(no):>22}{'too few yet':>18}")
        else:
            gap = sum(yes) / len(yes) - sum(no) / len(no)
            print(f"{name:20}{cell(yes):>22}{cell(no):>22}{gap:>+8.0%}{luck(yes, no):>10.1%}")
    if skipped:
        print(f"\n{skipped} left out: the answer was not stored on the day of the cast.")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
