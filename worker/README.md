# worker/ — the overview service (Cloudflare Workers, free tier)

Runtime mirror of `engine/overview.py` for the phone app. Same prompts (both voices,
`kb/overview_prompt.md`), same map-reduce chunking, same cast-id canonicalisation, same
citation grammar — and `tools/test_overview.py` (run by `make test` and CI) fails if any
of them drift from the Python reference. That proof requirement is why this file exists
at all, exactly like `web/engine.js`.

**Two voices, one pipeline** (decision recorded in `docs/ROOM13-SPEC-AMENDMENT.md`):

- `mode: "unified"` (default) — the fused reader's reading: no attribution, one coherent
  meaning, declared gaps kept honest. Cached at KV key `o:<cast-id>` (the v1 key — no
  migration needed).
- `mode: "audited"` — the ENGINE-SPEC ROOM 13 voice: every substantive claim cited
  `[ref:ID]` to an identifier that exists in the pack, disagreements surfaced never
  averaged. After synthesis the Worker extracts every citation, **resolves it against
  the pack**, reports unresolved ids in `meta.citations_unresolved` and appends an
  automatic audit footer. Cached at `o:<cast-id>:audited`.

Quotas (`MAX_PER_CAST=2`, `MAX_PER_WEEK=7`) are **shared across voices and angles**:
one cast gets two generations total, whatever the reader chooses to spend them on.
An optional `angle` (1 Verdict, 2 Books, 3 Doubt, 4 Story — the spec's regeneration
lenses) re-focuses an audited regeneration.

The app side is `app/overview-client.js` (toggle, default OFF, wired into
`app/index.html` and `app/mobile.html`); it talks only to this Worker and never
holds a key. See `docs/OVERVIEW-HANDOFF.md` for the whole picture.

## Why a Worker and not the app itself

- **No tokens for users.** The model key lives in Worker secrets/bindings; the app
  only ever calls `https://geomancy-overview.<your-subdomain>.workers.dev`.
- **Free.** Workers AI gives 10,000 neurons/day at no charge and does not train on
  inputs; the KV cache means a cast's overview is generated at most twice and then
  served for free forever. Groq's free tier (~1,000 req/day) is the wired-in fallback.
- **Quotas in one place.** `MAX_PER_CAST` (default 2) and `MAX_PER_WEEK` (default 7)
  are enforced server-side in KV, so a modified client cannot burn the budget.

## Deploy (one-time, no card)

```bash
cd worker
npx wrangler login
npx wrangler kv namespace create OVERVIEW_KV   # paste the id into wrangler.toml
npx wrangler deploy
# optional fallback provider:
npx wrangler secret put GROQ_API_KEY           # from console.groq.com (free tier)
```

Then tighten `ALLOWED_ORIGIN` in `wrangler.toml` to your app's origin and redeploy.

## API

| route | what it does |
|---|---|
| `GET /health` | binding + quota status + supported modes |
| `GET /index` | every cached overview (id, **mode**, topic, date, words) |
| `GET /overview?cast=<hex>&mode=unified\|audited` | cached overview for that voice, or `{found:false}` — free, no quota |
| `POST /generate` `{pack, mode?, angle?, force?}` | quota check → synthesize → (audited: citation audit + footer) → cache → return. `{pack}` is a `reading.json` grounding pack (the app already computes one locally). Absent/unknown `mode` = `unified` (v1 clients keep working). `angle` 1–4 applies to `audited` only. `{..., force:true}` regenerates even when cached (still quota-limited). |

`429` responses carry `{error:"limit_reached", reason:"weekly"|"per-cast"}` so the app
can show a friendly message instead of failing.

Audited responses carry `meta.citations` (every `[ref:ID]` found) and
`meta.citations_unresolved` (ids that do **not** exist in the pack — surfaced, never
hidden; a non-empty list means the model cited something invented and the footer says so).

## App integration sketch

```js
// in the overview page of the app (web/ or app/mobile.html)
async function getOverview(pack) {
  const cached = localStorage.getItem("ov:" + quickCastHint(pack)); // optional local pre-check
  const r = await fetch(WORKER_URL + "/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pack }),
  });
  const j = await r.json();
  if (j.found) { /* render j.markdown; store in IndexedDB next to the other cached shards */ }
  else if (j.error === "limit_reached") { /* show j.message */ }
  return j;
}
```

The pack never contains more than the computed chart data the app already holds; the
question/topic string is the only user-typed field, and it stays inside the free-tier
provider. Nothing is sent unless the user opens the overview.

## Honest limits of the free tier

- Workers AI free allocation is ~10,000 neurons/day; a 3-5 page synthesis with a few
  map passes costs a small fraction of that, and the KV cache makes repeats free.
- If both Workers AI and Groq are exhausted on a given day, `/generate` returns 502 —
  the app should keep showing the last cached overview and retry later.
- Weekly budget (7) is intentionally small: this is a garnish on the audited reading,
  not the reading. Raise `MAX_PER_WEEK` in `wrangler.toml` if usage justifies it.
