# worker/ — the overview service (Cloudflare Workers, free tier)

Runtime mirror of `engine/overview.py` for the phone app. Same prompt
(`kb/overview_prompt.md`), same map-reduce chunking, same cast-id canonicalisation —
and `tools/test_overview.py` (run by `make test` and CI) fails if any of the three
drifts from the Python reference. That proof requirement is why this file exists at
all, exactly like `web/engine.js`.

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
| `GET /health` | binding + quota status |
| `GET /index` | every cached overview (id, topic, date, words) |
| `GET /overview?cast=<hex>` | cached overview, or `{found:false}` — free, no quota |
| `POST /generate` `{pack}` | quota check → synthesize → cache → return. `{pack}` is a `reading.json` grounding pack (the app already computes one locally). `{pack, force:true}` regenerates even when cached (still quota-limited). |

`429` responses carry `{error:"limit_reached", reason:"weekly"|"per-cast"}` so the app
can show a friendly message instead of failing.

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
