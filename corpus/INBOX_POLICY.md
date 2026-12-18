# Corpus intake quarantine policy

This policy deliberately lives outside `corpus/inbox/`: the current `library/tools/triage.py` scans Markdown files inside that folder and appends a proposed registry line. Do not place documentation in the scanned inbox.

Files placed in `corpus/inbox/` are unreviewed research inputs, not released library evidence. Do not check in the full Tellus v92 archive or complete OCR/book text until access rights, repository policy, and source provenance have been reviewed.

## Before adding an intake file

1. Record origin (Drive file ID or stable source URI), acquisition date, byte size, and SHA-256 in a review manifest.
2. Confirm exact work/edition, access terms, and the repository's `registry/works.jsonl` entry. Unknown sources stay out of public history.
3. Determine the repository licence bucket (`A`, `B`, or `C`) and permitted disposition (`full`, `summarize`, `cite`, or `drop`) from `LICENSE_POLICY.md` and the work registry. A candidate status such as `verified` does not grant rights.
4. Separate raw OCR, corrected transcription, translation, editorial claims, and derived notes. Preserve source IDs, locators, confidence, rejection reasons, and supersession/derivation links.
5. Run the read-only candidate auditor and resolve every blocker before preparing a normalized `kb/` change.

Keep old snapshots as versioned audit/diff material, never concatenate them with a current snapshot as additive evidence. The current dataset is built by `library/tools/build_dataset.py` from curated project inputs; inbox files are not consumed by the release build.
