# tellus/ — answers from the books, for the phone app

This folder turns the corpus into one file that the app Tellus Atelier carries inside it, and holds the code that
answers a question from it. Nothing here needs internet or an AI.

| File | What it is | Who changes it |
|---|---|---|
| `cards.json` | 18 kinds of question. Each says which house stands for whom, which houses decide, and which rules of the book apply, with the record of each rule. Also the words that mark a passage as for or against. | by hand |
| `works.json` | The books used. Books that copy each other share a `voice` and count once. | by hand |
| `labels.json` | Corrections: passages where the words alone gave the wrong side. | by hand |
| `label-review.csv` | Every passage and its side, for a person to read. | made by the builder |
| `pack.json` | The file the app carries. | made by the builder |
| `judge.js` | Finds the card, reads the houses, counts the books, gives the reasons. Used in the app without change. | by hand |
| `worker/` | Receives results that users agree to share. | by hand |
| `tools/results_report.py` | Compares what the books said with what happened. | by hand |

## When the corpus grows

```bash
cd tellus
python3 tools/build_pack.py --records /path/to/records-NEWEST.jsonl   # Drive folder of the corpus
node tests/test_judge.cjs
```

The builder stops if `labels.json` or `cards.json` names something that is no longer in the corpus. Then give
`judge.js` and `pack.json` to the app side: they go into `web/upgrade/` of the app project. The records file itself
stays out of this repository.

## When a passage has the wrong side

Find it in `label-review.csv`. Add a line to `labels.json`:
`"RECORD-ID|subject|first 40 characters of the passage": 1` for, `-1` against, `0` no side. Build again.

## How an answer is counted

1. The card names the houses that decide the question.
2. In each house, the passages of one book are added up to one side.
3. A rule of the Fasciculus that the chart meets counts for that book.
4. Each book has one voice. More voices for than against: it leans yes. The reverse: it leans no. Equal: divided.

Counting books is our rule for the summary line. It is not a rule of the tradition. Questions about illness and
pregnancy show the evidence and never a verdict.

## Collecting results

The Worker keeps the type of question, the chart code, what the books said, what happened, the number of days, and
whether the answer was stored on the day of the cast. It never receives a question, name, date or account.

```bash
cd tellus/worker
npx wrangler login
npx wrangler kv namespace create RESULTS      # put the id into wrangler.toml
npx wrangler secret put OWNER_KEY             # a long password that only the owner knows
npx wrangler deploy
```

Open `https://tellus-results.NAME.workers.dev/health`. It must say `"ok":true,"key_set":true`. Give the address
ending in `/v1/results` to the app side. Read the results with `tools/results_report.py`; its first lines say how.
Never commit the downloaded results.

## Known limits

- The figures that "enter" and "go out" come from the Calatarama (`kb/figures.yaml`). The debt rules of the
  Fasciculus use them, and that book gives no list of its own in our records.
- 11 of the 26 records behind the cards are still marked `raw`: 345, 705, 736, 812, 855, 870, 888, 889, 891, 896 and
  902 (all `C-FASCICULUS-1704-`). Three rules on stolen goods are only in the Latin of 1594 and 1613, not in their
  translation. Check these against the page images.
- The Hausa words in the cards need a native reader.
