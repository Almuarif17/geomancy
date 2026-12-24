# tellus/ — answers from the books, for the phone app

This folder turns the corpus into one file that the app Tellus Atelier carries inside it, and holds the code that
answers a question from it. The answer needs no internet and no AI. The overview works without them too; an AI only
writes it as a flowing text.

| File | What it is | Who changes it |
|---|---|---|
| `cards.json` | 18 kinds of question. Each says which house stands for whom, which houses decide, and which rules of the book apply, with the record of each rule. Also the words that mark a passage as for or against. | by hand |
| `works.json` | The books used. Books that copy each other share a `voice` and count once. | by hand |
| `labels.json` | Corrections: passages where the words alone gave the wrong side. | by hand |
| `label-review.csv` | Every passage and its side, for a person to read. | made by the builder |
| `pack.json` | The file the app carries. | made by the builder |
| `techniques.json` | Small tables from `kb/` for the other techniques. | made by `tools/build_techniques.py` |
| `techniques.js` | Witnesses, Judge and Reconciler, bonds, passed figures, way of the points, hidden factor, Part of Fortune, timing, the thing described. Gives the same results as `engine/deep_read.py`. | by hand |
| `overview.js` | Joins the answer, the techniques and the books into numbered facts, writes the plain overview, makes the request for an AI, and checks every sentence that comes back. | by hand |
| `app-data.json` | Version, fingerprints and the list of free AI models. The app reads this file first. | made by `tools/make_app_data.py` |
| `app-update.json` | The newest app version and the page to get it from. The app only tells the user; it never installs anything. | by hand, for each new app |
| `judge.js` | Finds the card, reads the houses, counts the books, gives the reasons. Used in the app without change. | by hand |
| `worker/` | Receives results that users agree to share. | by hand |
| `tools/results_report.py` | Compares what the books said with what happened. | by hand |

## How new data reaches the phones

1. You put a new `records-vNNN-NNNN.jsonl` into the corpus folder on Drive. The folder must stay shared with everyone
   who has the link.
2. Once a day the workflow `Tellus book data` looks there. It builds the data, tests it and opens a pull request.
3. You look at the changed lines in `label-review.csv` and merge.
4. Every phone looks at `app-data.json` every three days. When the version is higher, it loads `pack.json` and
   `techniques.json`, checks the fingerprints, tries one chart and then uses them. Without internet it keeps the old data.

Only data goes this way, never program code. A change in `judge.js`, `techniques.js` or `overview.js` needs a new app.

## The overview by an AI

The app sends the numbered facts to a free model of Kilo, without a key, after the user agrees. `app-data.json` names the
models in the order of trial. Free models come and go: run `python3 tellus/tools/make_app_data.py --models`, or edit
`MODELS` in that file; the phones follow. The app checks each sentence of the reply: a figure in the wrong house, a source
that does not exist, and talk of death on a health question are taken out. The check of houses knows English names only.

## When the corpus grows, by hand

```bash
cd tellus
python3 tools/build_pack.py --records /path/to/records-NEWEST.jsonl   # Drive folder of the corpus
python3 tools/make_app_data.py --models
node tests/test_judge.cjs
node tests/test_overview.cjs
```

The builder stops if `labels.json` or `cards.json` names something that is no longer in the corpus. The records
file itself stays out of this repository.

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

## When there is a new app

1. In GitHub, open Releases and make a new release for the app alone. Its tag is `app-` and the version, for example `app-0.6.1`. Do not begin the tag with `v`: that starts the build of the old test app. Untick "Set as the latest release", and attach the signed APK.
2. In `app-update.json`, raise `code` to the `versionCode` of the new app. Change `name` and `note`. Put the address of the new release in `page`, not the list of all releases: the releases of the library contain another, older app. `page` must start with `https://github.com/Almuarif17/` or `https://drive.google.com/`; the app refuses any other address.
3. Merge it. Phones look once in three days, and at once when the user presses "Look for a new version".
