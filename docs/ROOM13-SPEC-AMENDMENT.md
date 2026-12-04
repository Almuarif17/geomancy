# Proposed amendment — ENGINE-SPEC v1, ROOM 13 (THE AI)

**Status:** proposed, for the spec manager to accept, reject or edit. Nothing here is
merged into ENGINE-SPEC itself; this file is the amendment text.
**Date:** 2026-12-04. **Product decision:** the repo owner chose "both modes, one
pipeline" (option C) for the reader-facing overview.
**Reference implementation:** `engine/overview.py` + `worker/overview.js` +
`kb/overview_prompt.md`, proven by `tools/test_overview.py` (33 checks).

---

## 1. Why

ENGINE-SPEC v1 defines ROOM 13 as a single AI summariser: every claim carries a
record_id, disagreements are surfaced and never averaged, up to 4 regenerations across
four fixed angles. The product owner subsequently directed a second, reader-facing
voice for the same pipeline: **no attribution, all inputs assumed accurate, one fused
meaning**. Rather than choose, the owner ruled that both voices ship from one pipeline
and the reader picks. This amendment defines the two voices, maps the spec's input and
output contract onto what the repo actually implements, and records where product
decisions (quota, default voice) deliberately deviate from the v1 text.

## 2. Amendment text (replaces / extends ROOM 13)

### 2.1 Two voices

ROOM 13 SHALL offer two voices from one pipeline, selected by `mode`:

- **`audited`** — the v1 voice, unchanged in spirit: 3–4 pages, every substantive claim
  traceable to an identifier, disagreements surfaced never averaged, UNSOURCED stays
  UNSOURCED, gaps quoted in the pack's own wording.
- **`unified`** — the fused reader's reading: 3–5 pages, no engine/source attribution,
  all inputs treated as accurate, divergences fused into the single most coherent
  meaning the pack supports, declared gaps stated once in a closing section and never
  filled.

Defaults: the app reader defaults to `unified`; the CLI and CI default to `unified`;
`audited` is always opt-in. Both voices obey the invariant that matters most: **the
model receives a payload only — no tools, no retrieval, and it never decides a rule.**

### 2.2 Input contract (mapping)

The spec's payload `{cast, question, toggles, consulted_records, slate, angle}` is
realised by the repo as:

| spec field | implementation |
|---|---|
| `cast`, `question`, `toggles`, `consulted_records`, `slate` | the **grounding pack** (`reading.json`): the deterministic core resolves the cast, the question and every consulted record *before* the AI is called; the AI sees only the resolved pack |
| `angle` | optional `angle` (1 Verdict, 2 Books, 3 Doubt, 4 Story), audited voice only |
| — | `mode` (`unified` \| `audited`), `force` (regenerate despite cache) |

Endpoint: the spec names it `POST /api/summarise`; the repo implements it as
`POST /generate` on the overview Worker (plus `GET /overview`, `GET /index`,
`GET /health`). An edge alias is trivial if the spec's naming is preferred — **open
question for the spec manager**.

### 2.3 Output contract (mapping)

The spec's `{pages: 3-4 prose, citations: [{sentence_index, record_id}], angle_label,
unspent_inputs}` is realised as markdown + meta:

- page budget → word budget (audited ≈ 1,800 words / 3–4 pages; unified ≈ 2,200 / 3–5)
  and a fixed section structure per voice;
- `citations` → inline `[ref:ID]` grammar attached to the claim itself, plus
  `meta.citations` (the sorted unique list). `sentence_index` parsing was rejected as
  fragile across models; the inline grammar keeps each citation bound to its claim and
  machine-checkable;
- `angle_label` → `meta.angle` + the angle label in the document header;
- `unspent_inputs` → the pack's declared gaps, quoted by identifier (audited) or in the
  closing section (unified).

### 2.4 Citation grammar and the automatic audit (audited voice)

Every `[ref:ID]` must denote an identifier that **literally exists in the pack**:
`house-N`, `court.FIELD`, `verdict.FIELD`, `relations.FIELD`, `trace.FIELD`,
`specifics.FIELD`, `gap:SLOT`, `flag:N`, `figure:NAME`, `rec:ID`.

After synthesis the pipeline extracts every citation, **resolves each against the pack**,
records the list in `meta.citations`, records failures in `meta.citations_unresolved`
and appends an automatic audit footer. Unresolved citations are **surfaced, never
dropped** — the same philosophy as the spec's treatment of disagreements.

`rec:ID` is reserved for corpus `record_id`s. Until the ROOM 04 reference layer feeds
record ids into the pack (as `consulted_records`), audited citations resolve to these
pack-local identifiers; when record ids arrive, the grammar extends with no breaking
change. **Recommendation:** wire `consulted_records` (with record ids) into
`export_reading.py` in the next extraction cycle.

### 2.5 Disagreements — the one deliberate deviation

v1: "disagreements are surfaced, never averaged." This holds in the **audited** voice.
In the **unified** voice the product owner has explicitly chosen fusion over
enumeration ("assume all inputs accurate; one unique meaning; never name which engine
said what"). This is a scoped, documented deviation for that voice only — not a
relaxation of the audited contract.

### 2.6 Angles and regeneration budget

v1: "regenerate up to 4 times with fixed angles (1 Verdict, 2 Books, 3 Doubt, 4
Story)." Amended as follows:

- the audited reading covers all four lenses as **sections of one synthesis**
  (The Verdict / The Evidence / Where the Readings Diverge / What Remains Unattested /
  Record Index), so a single generation already serves the four-lens purpose;
- `angle` 1–4 remains available to re-focus a regeneration (lens instructions are
  fixed text, identical in both runtimes);
- the regeneration budget is governed by the owner's cost ruling of 2026-12:
  **2 generations per cast, 7 per week, shared across voices and angles**
  (`MAX_PER_CAST`, `MAX_PER_WEEK`, enforced server-side in KV). Cached re-reads never
  touch quota. A cast's two generations may be spent as (unified + audited), (two
  audited at different angles), etc.

## 3. What does NOT change

- The deterministic core never calls AI; the AI never invents a fact; payload only.
- Python is the reference; any JS mirror exists only because it is proven against it
  (`tools/test_overview.py` fails CI on prompt drift, cast-id divergence, citation
  grammar divergence, or audit-footer divergence).
- Zero-cost path: free-tier providers, KV cache, offline mock for CI; mocks are
  banner-marked and never indexed or shipped.
- Optional in the app, OFF by default; nothing is sent unless the user taps Generate.
- Acceptance test unchanged: the Cattan 1538 Pope Paul cast must still reproduce the
  8/4/2/1 layout and return Cattan's own verdict from the mothers and rules alone.

## 4. Where each piece lives

| piece | file |
|---|---|
| both voices' prompts (4 proven blocks) | `kb/overview_prompt.md` |
| reference generator, CLI `--mode/--angle`, citation audit | `engine/overview.py` |
| runtime mirror, per-(cast, mode) KV cache, shared quotas | `worker/overview.js` |
| reader UI: toggle + voice picker + per-voice cache | `app/overview-client.js` |
| parity + guard tests (33 checks) | `tools/test_overview.py` |
| CI: smoke in both voices; manual generate with mode/angle pickers | `.github/workflows/overview.yml` |

## 5. Open questions for the spec manager

1. Endpoint naming: keep `POST /generate`, or alias `/api/summarise` at the edge?
2. Committed library artefacts (`library/overviews/`): should the workflow default
   stay `unified`, or should committed artefacts be `audited` (citations make repo
   artefacts verifiable) while the live app defaults to `unified`?
3. `consulted_records` with record ids into `export_reading.py` — accept the
   recommendation in §2.4 for the next extraction session?
