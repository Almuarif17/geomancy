# Candidate research archive intake: v92 and later snapshots

**Status: intake/audit guidance only. No candidate record is approved for the runtime dataset.**
**Target repository:** `https://github.com/Almuarif17/geomancy`
**Repository baseline reviewed:** `main` at `425f4a5` (17 Dec 2026; shallow read-only clone).

## Why this needs a staged intake

The existing repository is a source-cited library, not a drop-folder for every extracted row. Its current `library/dataset/shards/passages.jsonl` records use the normalized fields `work`, `kind`, `figure`, `house`, `locator`, `text`, and `confidence`; `library/tools/build_dataset.py` currently constructs the release dataset from curated `kb/` inputs and registry/rights rules. A new Drive export is a different schema and cannot be concatenated into the release shards or used as a replacement dataset.

The repository's rights model is layered: MIT code, CC0 arithmetic-only `core_facts.json`, and CC BY-NC curated material (with separate commercial licensing). The underlying-source policy in `LICENSE_POLICY.md` is a further gate. The candidate file has no repository `licence_bucket` or `disposition` fields. In the reviewed `registry/works.jsonl`, none of the 20 candidate `work_id` strings matched an existing registry `id` or alias exactly. Do not infer equivalence from a similar title; use the crosswalk template and verify edition/stable identifier first.

## What is in the candidate snapshot

The v92 snapshot is an external review input, not a repository release artifact:

- 5,573 JSONL rows / 5,573 distinct IDs; 5,389 rows are not marked `rejected`.
- Statuses: `raw` 3,120; `translated` 1,071; `derived` 983; `rejected` 184; `verified` 113; `flagged` 102.
- Categories: `figure` 3,084; `connection` 1,280; `house` 1,120; `planet` 89.
- A read-only audit found 98 `derived` records without `derived_from`; one rejected record lacks `claim`; no duplicate IDs were found. This is not an approval count.
- v93–v97 are later-numbered Drive files that were found but not content-inspected or adopted. Preserve v80–v91 as history/diff inputs, not as extra evidence to add to v92.

The extraction plan and diagnostics are workflow/analysis artifacts, not source quotations. Do not copy diagnostic synthesis or proposed hard-coded rules into the factual passage table.

## Current repository locations and responsibilities

| Repository path | Existing purpose | Required intake action |
|---|---|---|
| `registry/works.jsonl` | source registry, stable IDs, access host, licence bucket, disposition, source confidence | Complete a human-reviewed crosswalk for every candidate `work_id`; map to an existing ID only after edition/stable-ID verification; otherwise register a new source row with its host, stable identifier, bucket A/B/C, disposition, and `why_trusted`. |
| `corpus/inbox/` | triage/intake area expected by `library/tools/triage.py` | Keep the unreviewed candidate outside shippable runtime paths. Commit only a rights-cleared, access-permitted intake item; otherwise keep it in the owner's private archive and record metadata/hashes only. |
| `corpus/raw/` and `corpus/ocr/` | source text/OCR evidence and OCR page provenance | Only ingest material permitted by access terms and the source registry. Keep raw OCR separate from corrected transcription; retain edition, page image/folio mapping, OCR confidence, acquisition hash, and review history. |
| `kb/` | curated normalized source tables consumed by `library/tools/build_dataset.py` | After review, map approved evidence into the existing extractors/tables. One claim per anchor; retain disagreement and supersession links. Do not ingest `rejected` rows, diagnostics, or unverified AI prose. |
| `library/schema/passage.json` | current release passage contract | Before any data merge, decide how stable source-record IDs and claim/quotation boundaries survive the normalized output. Add a schema field only with fixtures, generated type/API review, and tests; do not silently discard provenance. |
| `library/tools/build_dataset.py` | builds SQLite/shards from curated `kb/` files and internal licence ledger | Extend only after source map and rights dispositions are approved. Never use the candidate CSV as a release dataset. |
| `engine/retrieve.py`, `library/tools/finalize_dataset.py` | derived indexes/manifests | Regenerate after accepted source data; never hand-edit generated indexes, manifest, bundles, or SQLite. |
| `LICENSING.md`, `library/tools/check_licence_scope.py` | file-level outbound licence scope gate | The proposed files under `library/tools/` and `docs/` are already covered by current globs. Re-run the gate. If new folders/paths are added outside a declared glob, amend the scope block in the same change. |
| `README.md`, `CHANGELOG.md`, `docs/RESEARCH_LEDGER.md`, `corpus/MANIFEST.md` | public claims, version notes, research workflow, acquisition manifest | Update only after measurable gates pass. Keep the public passage/rule counts unchanged until the actual release build recalculates them. |

## Field mapping rules (not an automatic converter)

- `work_id` → registry ID: **manual crosswalk required**, not string normalization.
- `locator` (object) → human-citable locator: verify the exact printed folio/page/line against the source edition and image; preserve its original structure in the archive.
- `quote_raw` → release `text` only if the source and exact text are permitted for full-text redistribution. For `cite`/`summarize` dispositions, do not include prohibited text or an unauthorized paraphrase.
- `claim` → editorial claim, not a quotation. Keep it separate from exact quoted wording and do not use it to fill unsupported app meanings.
- `quote_clean` and `quote_english` → editorial transcription/translation layers; identify author/editor/translator and rights independently.
- `status`, `transcription_confidence`, `reject_reason`, `notes` → QA metadata; do not map status to `confidence` by a guess. `verified` is not a rights decision.
- `derived_from`, `superseded_by` → explicit lineage. Keep historical/superseded rows for audit; do not count them additively.
- `techniques`, `technique_family`, `question_kinds`, `tags`, and `topic_key` → candidate routing metadata. Validate against the repo's existing `kb/techniques.yaml`, source scope, and tested interpretation rules before wiring into the engine.

## Repository-safe deliverables

This change adds four repository files:

1. `library/tools/audit_candidate_archive.py`: standard-library, read-only intake auditor; emits a report, category CSVs, and a crosswalk with one row per candidate `work_id` without copying source quotations into the report. It does not edit the repo or promote records. Missing/invalid IDs and malformed lineage pointers block promotion. CSV filenames include a full SHA-256 of the exact category value to avoid slug collisions, and formula-like headers and data cells are prefixed with an apostrophe. The canonical JSONL is not modified; the CSV is a sanitized review view.
2. `library/tools/test_audit_candidate_archive.py`: regression tests for JSONL parsing, exact/alias matching, blocker handling, collision-safe filenames, formula-safe headers and values, and input non-mutation.
3. `corpus/INBOX_POLICY.md`: quarantine rules (kept outside `corpus/inbox/` so the current `library/tools/triage.py` does not mistake the policy note for source material).
4. `docs/CANDIDATE-ARCHIVE-INGESTION.md`: this intake and acceptance guide.

The [corrected v2 review dossier](https://drive.google.com/drive/folders/1MCfBuy__Noo6aOKt_FYg8yzhgMAMsKMZ) separately contains `03-review-data/tellus-v92-work-crosswalk-template.csv` and `01-apply-guide/APPLY-PLAN.md` inside its ZIP. Those review artifacts are not part of this commit. The template is deliberately unfilled and has 20 rows for the reviewed v92 snapshot; the auditor instead generates one row per candidate `work_id` in whatever archive it audits. The apply plan records the original merge order and gates, while the acceptance criteria below govern later corpus promotion.

## Acceptance before corpus promotion

- Every candidate source maps to a unique registry ID and verified edition/stable identifier.
- Bucket/disposition and outbound rights are decided for every source and translation/editorial layer; underlying third-party terms are recorded.
- Every `derived` record has a verified, resolvable `derived_from` list; every `superseded_by` link resolves or is explicitly documented as external/history.
- Required source fields and exact locators are present; rejected rows remain excluded. OCR/transcription/translation checks have human-reviewed samples and correction provenance.
- Disagreements, unknowns and gaps remain explicit. No diagnostic synthesis becomes source evidence.
- The source-record ID and quote/claim distinction survive the repository's normalized schema and generated output.
- `python3 library/tools/audit_candidate_archive.py ...` exits 0, followed by existing repository gates (`make test`, `make check`, app tests/render, Android source check, licence gate, docs consistency, release verification).
- Only then should counts, changelog, release manifest and app-facing update be discussed. A code/data merge is not a public release or an Android APK update.
