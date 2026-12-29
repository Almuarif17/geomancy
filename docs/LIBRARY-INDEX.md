# Tellus library index

One map of everything Tellus keeps, and where it lives. The app itself
works offline: its books, categories and language words are built in.
This index exists so a person (or an AI helper working outside the app)
can find any file quickly. Private user data is never in any of these
places except the owner's own Google Drive, which the app can write to
only through the owner's own sign-in or file choice.

## GitHub — Almuarif17/geomancy (public)

- Repository: https://github.com/Almuarif17/geomancy
- Voice engines release v1.0.0-engines (published, verified):
  https://github.com/Almuarif17/geomancy/releases/tag/v1.0.0-engines
  Assets: hau.onnx, yor.onnx, ig.onnx, ara.onnx, fra.onnx
  (Meta MMS voices, CC BY-NC 4.0). Exact sizes and SHA-256 are pinned in
  the app (Reader.java) and in MANIFEST-sha256.txt on Drive.
- Session branch: `arena/00a1946c-geomancy` (docs-only updates are
  committed there).

## Google Drive — owner's folders

- "3 - Version 1.0 engines for desktop" (engines + records)
  https://drive.google.com/drive/folders/1AA81D_26WH5hAftOtICm0V6bf5_Kdtfv
  Contains: the five .onnx engines, MANIFEST-sha256.txt,
  README-GitHub-release.txt, NEXT-STEPS-GitHub-upload.txt, this index,
  the desktop proof kit (PROOF-KIT-v2-for-Windows-Mac-PC.zip), the
  desktop starter pack v2 zip, and the "READ FIRST" documents.
- "2 - App side" (current app files)
  https://drive.google.com/drive/folders/1E7ytR8OfxJFs-cDSruew3U6UaQrd2Y7C
  Contains: Tellus-Atelier-1.0.9.apk, Tellus-Trial-1.0.9.apk,
  Tellus-Atelier-source-1.0.9.zip, READ FIRST - App side.docx.
  Superseded versions are kept in "Old - version …" folders beside it.

## Inside the app (offline, no download)

- Question categories (12 groups / 59 subcategories): built into the app;
  saved-cast `branch_<group>_<leaf>` positions remain append-only.
- Book texts and figure/house guides: built into the app; some book
  texts can be translated online if the owner switches that on.
- App languages (English, Hausa, Yoruba, Igbo, Arabic, French):
  built-in word lists — switching language downloads nothing.
- Offline voices are the only downloads, and they are optional: only
  loaded when the owner taps "Load offline voice" (about 38 MB each),
  from the GitHub release above, with the model store as fallback.

## Privacy boundary

Current-app handoff stamp: 2026-12-28 / shipped app 1.2.0 (versionCode 22).
1.2.1-preview (versionCode 23) remains local only and on owner hold; this
stamp is not a claim that 1.2.1 shipped or that a new privacy audit occurred.
The recorded boundary is: the pre-cast chat receives only the
question the owner types there, after agreeing. The per-cast chat
("Chat about this cast") sends, only after the owner agrees, that
cast's question, category, chart figures and evidence lines already
shown in the reading (plus any other cast the owner explicitly
attaches by code, words or picker). Notes are never sent. Neither chat
can browse Drive, this index, or other readings on its own. Nothing
about the owner's casts is sent to GitHub or to the maker.

## Reconciled status and open evidence items (handoff note 2026-12-28)

- Pack status: GitHub `main` uses records-v117-5727; `tellus-data` uses
  records-v158-6000. Both packs have 1,188 entries. The v117→v158 step
  changes only three improved rule texts (C-FASCICULUS-1704-1594, -1613
  and -812), and `label-review.csv` is byte-identical between them
  (251,100 bytes). The refreshed handoff's app-data v4 is the source
  manifest, not the release manifest: any merged sync must publish v5+
  and state the pack and remedies corpora separately.
- 11 records behind the cards are still marked raw, several rule
  strings are truncated, and stolen-goods rules in records 1594/1613
  are Latin-only pending page checks. "Present in PACK" is not
  page-verified.
- Routing conflicts are unresolved and must stay separate by source:
  lost property (app catalogue VII vs PACK card XI+IV), absent person
  (PACK VIII, fugitive VII, other aliases). The earlier review found no
  Judge/Reconciler finality protocol or renovation/opening/closing
  technique; the remedies layer does not resolve those open items.
- After-No: a remedies v190 layer and Remedies tab now exist in the
  app-side local 1.2.1-preview handoff; last shipped remains 1.2.0.
  The public remedies candidate is rights-filtered and pending. Both
  the exact app file and the filtered candidate remain local only while
  the rights gate is closed. Details: TELLUS-APP-HANDOFF-UPDATE.md in
  this folder.
- docs/LIBRARY-INDEX.md is maintained on GitHub branch
  `arena/00a1946c-geomancy`; this Drive text is the corrected source
  for the follow-up commit.
- TELLUS-TECHNIQUES-INVENTORY.md is now in this Drive folder
  (ID 1Fvl2DUhmm6dkw95Ka0CW0hWS6k1_65FQ, 40,466 bytes). It is kept
  on Drive only, not committed to the repository.
