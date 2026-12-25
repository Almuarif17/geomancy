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
- Session branch: `arena/00a1946c-geomancy` (this index committed there
  as 4e41fa9a5a169c8ec3caf177973c96ecde6f2b83).

## Google Drive — owner's folders

- "3 - Version 1.0 engines for desktop" (engines + records)
  https://drive.google.com/drive/folders/1AA81D_26WH5hAftOtICm0V6bf5_Kdtfv
  Contains: the five .onnx engines, MANIFEST-sha256.txt,
  README-GitHub-release.txt, NEXT-STEPS-GitHub-upload.txt, this index,
  the desktop proof kit (PROOF-KIT-v2-for-Windows-Mac-PC.zip), the
  desktop starter pack v2 zip, and the "READ FIRST" documents.
- "2 - App side" (current app files)
  https://drive.google.com/drive/folders/1E7ytR8OfxJFs-cDSruew3U6UaQrd2Y7C
  Contains: Tellus-Atelier-1.0.4.apk, Tellus-Trial-1.0.4.apk,
  Tellus-Atelier-source-1.0.4.zip, READ FIRST - App side.docx.
  Superseded versions are kept in "Old - version …" folders beside it.

## Inside the app (offline, no download)

- Question categories (12 groups / 53 subjects): built into the app.
- Book texts and figure/house guides: built into the app; some book
  texts can be translated online if the owner switches that on.
- App languages (English, Hausa, Yoruba, Igbo, Arabic, French):
  built-in word lists — switching language downloads nothing.
- Offline voices are the only downloads, and they are optional: only
  loaded when the owner taps "Load offline voice" (about 38 MB each),
  from the GitHub release above, with the model store as fallback.

## Privacy boundary

Reviewed 2026-12-25 for app 1.0.3: the pre-cast chat receives only the
question the owner types there, after agreeing. The per-cast chat
("Chat about this cast") sends, only after the owner agrees, that
cast's question, category, chart figures and evidence lines already
shown in the reading (plus any other cast the owner explicitly
attaches by code, words or picker). Notes are never sent. Neither chat
can browse Drive, this index, or other readings on its own. Nothing
about the owner's casts is sent to GitHub or to the maker.

## Open evidence items (handoff note 2026-12-25)

- Drive PACK is records-v116; current GitHub main PACK is v117 (adds
  passage C-FASCICULUS-1704-2307; cards/rules unchanged). Check the
  newest upstream before any later data integration.
- 11 records behind the cards are still marked raw, several rule
  strings are truncated, and stolen-goods rules in records 1594/1613
  are Latin-only pending page checks. "Present in PACK" is not
  page-verified.
- Routing conflicts are unresolved and must not be merged: lost
  property (app catalogue VII vs PACK card XI+IV), absent person
  (PACK VIII, fugitive VII, other aliases). No sourced after-No
  assistance sequence, Judge/Reconciler finality protocol, or
  renovation/opening/closing technique was found. Details:
  TELLUS-APP-HANDOFF-UPDATE.md in this folder.
- docs/LIBRARY-INDEX.md is committed on GitHub branch
  `arena/00a1946c-geomancy` (4e41fa9a5a169c8ec3caf177973c96ecde6f2b83);
  this Drive text is the corrected source for the follow-up commit.
- TELLUS-TECHNIQUES-INVENTORY.md is now in this Drive folder
  (ID 1Fvl2DUhmm6dkw95Ka0CW0hWS6k1_65FQ, 40,466 bytes). It is kept
  on Drive only, not committed to the repository.
