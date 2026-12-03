# Unified AI Overview — handoff for whoever manages this repo

Everything below ships as one patch (`0001-*.patch`). It adds the **unified overview**
feature: a single 3–5 page synthesis of everything the engines say about one cast,
written for a human to read in one sitting — no engine names, no attribution, one fused
meaning, declared gaps kept honest. It is **optional in the app, off by default**, and
costs **$0** on free tiers.

Design contract (mirrors `docs/APP_ARCHITECTURE.md`):

- Python `engine/overview.py` is the **reference**; `worker/overview.js` is the
  **runtime mirror**; `tools/test_overview.py` fails CI unless the prompt and the
  cast-id canonicalisation match byte-for-byte (same rule that allows `web/engine.js`).
- The model **never decides a rule**: it receives a grounding pack (`reading.json`)
  only, and the prompt forbids anything outside it.
- **Nothing is sent unless the user taps Generate.** The in-app toggle gates all
  network calls and ships OFF.
- No key ever lives in the app: auth is a Worker secret/binding or a repo secret.

## Files in the patch

| file | what it is |
|---|---|
| `engine/overview.py` | reference generator (stdlib only): pack → map-reduce → `library/overviews/<cast-id>.md` + `.json` + `index.json`; providers groq/gemini/cf/ollama from env; `--provider mock` runs offline, deterministically |
| `kb/overview_prompt.md` | single source of truth for the synthesis prompt |
| `worker/overview.js`, `worker/wrangler.toml`, `worker/README.md` | Cloudflare Workers free-tier service the app talks to: Workers AI binding, Groq fallback, KV cache, quotas `MAX_PER_CAST=2`, `MAX_PER_WEEK=7` |
| `app/overview-client.js` | the app-side toggle + panel (reader and `/m`); localStorage persistence; offline cache; file/paste fallback; no dependencies |
| `app/index.html`, `app/mobile.html` | two script tags each: load + `GeomancyOverview.init(...)` |
| `app/server.py` | STATIC whitelist: serves `/overview-client.js` — and also `/engine.js` + `/perfection.js`, which `mobile.html` already referenced by relative URL but the whitelist never served (pre-existing latent 404; additive fix — flag it if the Android shell supplied them another way) |
| `.github/workflows/overview.yml` | CI: offline smoke on push/PR (no secrets); manual **Run workflow** mode generates a real overview and commits it to `library/overviews/` |
| `tools/test_overview.py` | prompt sync, chunk coverage (all 16 houses, no dupes), cast-id stability, python↔node cast-id parity; wired into `make test` |
| `Makefile` | `make overview` offline smoke target; test hook |

## Apply and verify

```bash
git checkout main && git pull
git am 0001-*.patch          # or: git apply 0001-*.patch
make test                    # full suite incl. the new overview tests (needs node)
make overview                # prints a MOCK overview from the golden fixture — no network, no keys
```

Verification checklist:

- [ ] `make test` green (watch for the three overview tests: prompt sync ×2, cast-id parity)
- [ ] `make overview` prints output **with the MOCK banner** (mocks are never indexed or shipped)
- [ ] No secrets anywhere in the repo; the smoke workflow needs none

## Path A — generate overviews into the repo (served by your existing jsDelivr CDN)

1. Add **one** provider secret: Settings → Secrets and variables → Actions →
   `GROQ_API_KEY` (free tier: console.groq.com) **or** `GEMINI_API_KEY` (free tier:
   aistudio.google.com) **or** `CFAI_ACCOUNT_ID` + `CFAI_API_TOKEN` (Workers AI).
2. Actions → **AI Overviews** → **Run workflow** → fill `mothers`
   (e.g. `Carcer,Amissio,Caput Draconis,Populus`) and `topic`.
3. The run builds the dataset (same gates as `validate.yml`), synthesises, and commits
   `library/overviews/<cast-id>.md|.json` + updates `index.json`.
4. The app reads them like any other shard:
   `https://cdn.jsdelivr.net/gh/Almuarif17/geomancy@latest/library/overviews/index.json`

Pushes/PRs touching overview files run the **smoke** job only — no commits, no secrets.

## Path B — live on-demand service (Cloudflare Workers, free, no card)

```bash
cd worker
npx wrangler login
npx wrangler kv namespace create OVERVIEW_KV    # paste the printed id into wrangler.toml
npx wrangler deploy
npx wrangler secret put GROQ_API_KEY            # optional fallback provider
curl https://geomancy-overview.<your-subdomain>.workers.dev/health
```

- Before production, tighten `ALLOWED_ORIGIN` in `wrangler.toml` to the app's origin.
- Quotas live in `[vars]`: `MAX_PER_CAST = "2"` (a cast can be generated at most twice,
  then it is served from cache forever), `MAX_PER_WEEK = "7"` (global, resets Monday
  00:00 UTC). Cache reads and `/index` never touch quota.
- Workers AI free tier: 10,000 neurons/day and **inputs are not used for training** —
  the privacy-safe default; Groq is the fallback when it is exhausted.
- Routes: `GET /health`, `GET /index`, `GET /overview?cast=<hex>` (free),
  `POST /generate {pack, force?}` (quota-limited; 429 carries a friendly message).

## The in-app toggle (app/overview-client.js)

- A pill bottom-right of the reader (`/`) and the phone app (`/m`) reads
  **"AI overview · off"** until the user opens the panel and flips the toggle.
  State and the Worker URL persist per device (localStorage).
- While OFF the client is inert: **zero** network calls.
- While ON: a cached overview renders instantly (works offline); otherwise the user
  taps **Generate** — the model call happens only on that tap, matching the repo's
  standing rule that nothing is sent unless the user clicks.
- Feeding the client the current cast (any one works; without any, the panel offers a
  file picker / paste box for a `reading.json` pack):

  ```js
  GeomancyOverview.setPack(() => currentReadingJson); // after a cast/reading
  // or: window.__geomancyPack = pack;
  // or: dispatchEvent(new CustomEvent("geomancy:pack", { detail: pack }));
  ```

- 429/502 responses render as friendly messages; the last cached overview always
  stays readable.

## Editing the prompt (carefully)

1. Edit the blocks between the markers in `kb/overview_prompt.md` — that file is the
   single source of truth.
2. Mirror the change into `worker/overview.js` (the two `const` template literals).
   `make test` fails loudly if they drift.
3. Bump `PROMPT_VERSION` in `engine/overview.py` **and** `worker/overview.js` so
   regenerated overviews stay traceable.

Policy encoded in the prompt (change deliberately, not casually): no engine/source
attribution, all inputs treated as accurate, disagreements fused into one coherent
meaning, declared gaps stated once in "What Remains Uncertain" and never filled in.

## Cost reality

$0 at your casting volume: free-tier providers + KV cache + repo-committed artefacts.
If both providers are ever exhausted, `/generate` returns 502 and the app keeps
showing the cached overview — degraded, never broken, never billed.
