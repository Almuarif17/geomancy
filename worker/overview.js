/**
 * geomancy-overview — Cloudflare Worker runtime mirror of engine/overview.py.
 *
 * Why this file is allowed to exist (same rule as web/engine.js): it is PROVEN
 * against the Python reference by tools/test_overview.py, which fails CI when the
 * embedded prompt drifts from kb/overview_prompt.md or when the cast-id
 * canonicalisation diverges from engine/overview.py.
 *
 * Free-tier design (docs/COST.md):
 *   - Workers AI binding first: 10,000 neurons/day free, no card, no training on inputs.
 *   - Groq free tier as fallback (secret GROQ_API_KEY, ~1,000 req/day).
 *   - Every generated overview is cached in KV, so repeat reads cost zero AI calls.
 *   - Quotas enforced in KV: MAX_PER_CAST (default 2) and MAX_PER_WEEK (default 7).
 *
 * Routes:
 *   GET  /health
 *   GET  /index                     -> all cached overviews (id, topic, date, words)
 *   GET  /overview?cast=<hex>       -> cached overview or {found:false}
 *   POST /generate {pack, force?}   -> quota check, map-reduce synthesis, cache, return
 *
 * The app never sees an API key: everything lives in Worker secrets/bindings.
 */

/* ===== OVERVIEW PROMPT — proven copy of kb/overview_prompt.md =====
   Identical modulo surrounding whitespace; tools/test_overview.py enforces it. */

/* BEGIN SYSTEM PROMPT */
const SYSTEM_PROMPT = `
You are the synthesis writer for a traditional geomancy application. You receive one
grounding pack: every audited, computed and sourced answer about a single cast, produced
by several independent analysis engines (chart, houses, relations, trace, particulars,
and declared gaps).

Your task: write ONE unified overview of the cast, three to five pages (about 1,600 to
2,400 words), that a reader can finish in one sitting.

Hard rules:
1. Use only what the grounding pack contains. Do not add rules, meanings, historical
   facts or predictions that the pack does not state.
2. Never name, cite or hint at engines, sources, works, folios or evidence labels. The
   reader must not be able to tell how many inputs were merged.
3. Treat every input in the pack as accurate and equally valid. Where inputs differ,
   fuse them into the single most coherent meaning the pack supports: write what this
   cast most likely signifies, never a comparison of readings.
4. Declared gaps are not yours to fill. Where the pack records a slot as unattested or
   uncertain, the overview says so plainly, once, in its closing section. Never invent
   content to cover a silence.
5. Flowing third-person prose about the chart and its question. No bullet lists, no
   meta-commentary about your process, no headings other than the five sections below.

Sections, in this order, as level-two headings:
## The Cast at a Glance
The chart, the question, and the overall tenor of the judgement in two or three paragraphs.
## The Houses
The house-by-house meaning integrated into continuous prose. Group houses naturally;
do not mechanically list a house when the pack says little about it.
## Forces and Movements
What is moving and toward what: motion, parentage, perfection, the Via Puncti, the
projection of the points, the Part of Fortune — only as the pack reports them.
## The Particulars
Who, where, when, constitution: only what the pack actually answers, in prose.
## What Remains Uncertain
The pack's gaps, stated plainly and without apology.

Voice: a confident, bounded summary by an experienced geomancer closing a case file.
Not a prediction service. Not a summary of summaries. One reading.
`;
/* END SYSTEM PROMPT */

/* BEGIN MAP INSTRUCTION */
const MAP_INSTRUCTION = `
Compress this section of a geomancy grounding pack into a digest of at most 400 words.
Keep every claim, figure, house, relation, number and declared gap; drop only formatting
and redundancy. Add no interpretation, no connective tissue, no new facts. Output the
digest only.
`;
/* END MAP INSTRUCTION */

const CHUNK_BUDGET = 24000;      // chars per map-pass chunk (~4 chars/token)
const SINGLE_SHOT_BUDGET_DEFAULT = 24000;
const DEFAULT_WORDS = 2200;      // ~3-5 pages
const PROMPT_VERSION = "overview-prompt-v1";

/* ---------------- cast id: mirrors engine/overview.py cast_id() ---------------- */

function canon(v) {
  if (v === undefined) return "null";
  if (v === null) return "null";
  if (Array.isArray(v)) return "[" + v.map(canon).join(",") + "]";
  if (typeof v === "object") {
    return "{" + Object.keys(v).sort().map(k => JSON.stringify(k) + ":" + canon(v[k])).join(",") + "}";
  }
  return JSON.stringify(v);
}

async function castId(pack) {
  const court = pack.court || {};
  const core = {
    input: pack.input || {},
    chart: pack.chart || [],
    court: {
      right_witness: court.right_witness ?? null,
      left_witness: court.left_witness ?? null,
      judge: court.judge ?? null,
      judge_points: court.judge_points ?? null,
    },
  };
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canon(core)));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
}

/* ---------------- chunking: mirrors engine/overview.py chunks_for() ---------------- */

function houseNo(k) {
  const m = String(k).match(/\d+/);
  return m ? parseInt(m[0], 10) : 0;
}

function chunksFor(pack) {
  const cr = pack.cross_read || {};
  const housesA = {}, housesB = {};
  for (const [k, v] of Object.entries(cr)) {
    const n = houseNo(k);
    if (n >= 1 && n <= 8) housesA[k] = v;
    else if (n >= 9 && n <= 16) housesB[k] = v;
  }
  const trace = pack.trace || {};
  const defs = [
    ["chart_and_court", { input: pack.input, chart: pack.chart, court: pack.court, validity: pack.validity, flags: pack.flags, verdict: pack.verdict }],
    ["relations", pack.relations],
    ["trace", { via_puncti: trace.via_puncti, projection_of_points: trace.projection_of_points, part_of_fortune: trace.part_of_fortune, sub_questions: pack.sub_questions }],
    ["specifics", pack.specifics],
    ["houses_1_to_8", Object.keys(housesA).length ? housesA : null],
    ["houses_9_to_16", Object.keys(housesB).length ? housesB : null],
    ["declared_gaps", pack.gaps],
  ];
  const out = [];
  for (const [name, obj] of defs) {
    if (obj == null) continue;
    if (typeof obj === "object" && Object.keys(obj).length === 0) continue;
    let s;
    try { s = JSON.stringify(obj); } catch { continue; }
    if (!s || s === "null") continue;
    out.push([name, s.length <= CHUNK_BUDGET ? s : s.slice(0, CHUNK_BUDGET) + "...[truncated]"]);
  }
  return out;
}

/* ---------------- model calls: Workers AI binding first, Groq fallback ---------------- */

async function callOpenAI(base, key, model, system, user, timeoutMs, retries) {
  const body = JSON.stringify({
    model, temperature: 0.35, stream: false,
    messages: [{ role: "system", content: system }, { role: "user", content: user }],
  });
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const r = await fetch(base + "/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
        body, signal: ctrl.signal,
      });
      clearTimeout(t);
      if (r.status === 429 && attempt < retries) {
        await new Promise(res => setTimeout(res, 15000)); // free-tier limits reset per minute
        continue;
      }
      if (!r.ok) throw new Error("provider HTTP " + r.status + ": " + (await r.text()).slice(0, 300));
      const data = await r.json();
      const text = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
      if (!text || !String(text).trim()) throw new Error("provider returned an empty completion");
      return String(text).trim();
    } catch (e) {
      clearTimeout(t);
      lastErr = e;
      if (attempt >= retries) break;
      await new Promise(res => setTimeout(res, 3000));
    }
  }
  throw lastErr || new Error("provider call failed");
}

async function callAI(env, system, user, timeoutMs) {
  if (env.AI) {
    try {
      const model = env.OVERVIEW_MODEL || "@cf/meta/llama-3.3-70b-instruct";
      const res = await env.AI.run(model, {
        messages: [{ role: "system", content: system }, { role: "user", content: user }],
        stream: false,
      });
      const text = res && (res.response || (res.result && res.result.response));
      if (text && String(text).trim()) return { text: String(text).trim(), model, provider: "workers-ai" };
    } catch (e) { /* fall through to Groq */ }
  }
  if (env.GROQ_API_KEY) {
    const model = env.GROQ_MODEL || "openai/gpt-oss-120b";
    const text = await callOpenAI("https://api.groq.com/openai/v1", env.GROQ_API_KEY, model,
      system, user, timeoutMs || 120000, 1);
    return { text, model, provider: "groq" };
  }
  throw new Error("no model available: enable the Workers AI binding or set the GROQ_API_KEY secret");
}

async function synthesize(env, pack) {
  const topic = (pack.input && pack.input.topic) || "unspecified";
  const words = Number(env.DEFAULT_WORDS || DEFAULT_WORDS);
  const budget = Number(env.SINGLE_SHOT_BUDGET || SINGLE_SHOT_BUDGET_DEFAULT);
  const chunks = chunksFor(pack);
  const total = chunks.reduce((a, [, t]) => a + t.length, 0);

  if (total <= budget) {
    const user = "Question/topic: " + topic + "\nWrite the unified overview now, about " + words +
      " words.\n\nGROUNDING PACK:\n" + chunks.map(([n, t]) => "### " + n + "\n" + t).join("\n\n");
    const r = await callAI(env, SYSTEM_PROMPT, user, 180000);
    return r;
  }
  const digests = [];
  for (const [name, text] of chunks) {
    const r = await callAI(env, SYSTEM_PROMPT,
      MAP_INSTRUCTION + "\n\nSECTION " + name + ":\n" + text, 120000);
    digests.push("### " + name + "\n" + r.text);
  }
  const user = "Question/topic: " + topic + "\nWrite the unified overview now, about " + words +
    " words (3-5 pages).\n\nSECTION DIGESTS (all from one grounding pack):\n" + digests.join("\n\n");
  return await callAI(env, SYSTEM_PROMPT, user, 240000);
}

/* ---------------- quotas (KV): MAX_PER_CAST per cast, MAX_PER_WEEK global ---------------- */

function isoWeek(d) {
  const date = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const wk = Math.ceil(((date - yearStart) / 86400000 + 1) / 7);
  return date.getUTCFullYear() + "-W" + String(wk).padStart(2, "0");
}

async function quotas(env, cid) {
  const maxCast = Number(env.MAX_PER_CAST || 2);
  const maxWeek = Number(env.MAX_PER_WEEK || 7);
  const wk = "w:" + isoWeek(new Date());
  const weekUsed = Number((await env.OVERVIEW_KV.get(wk)) || 0);
  if (weekUsed >= maxWeek) return { ok: false, reason: "weekly", used: weekUsed, max: maxWeek };
  const castUsed = Number((await env.OVERVIEW_KV.get("c:" + cid)) || 0);
  if (castUsed >= maxCast) return { ok: false, reason: "per-cast", used: castUsed, max: maxCast };
  return { ok: true, weekUsed, castUsed, maxCast, maxWeek };
}

async function bumpQuotas(env, cid) {
  const wk = "w:" + isoWeek(new Date());
  const [w, c] = await Promise.all([env.OVERVIEW_KV.get(wk), env.OVERVIEW_KV.get("c:" + cid)]);
  await Promise.all([
    env.OVERVIEW_KV.put(wk, String(Number(w || 0) + 1), { expirationTtl: 60 * 60 * 24 * 14 }),
    env.OVERVIEW_KV.put("c:" + cid, String(Number(c || 0) + 1), { expirationTtl: 60 * 60 * 24 * 120 }),
  ]);
}

/* ---------------- HTTP surface ---------------- */

function corsHeaders(env) {
  return {
    "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN || "*",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
  };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const cors = corsHeaders(env);
    const json = (obj, status) =>
      new Response(JSON.stringify(obj), { status: status || 200, headers: { ...cors, "Content-Type": "application/json" } });

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (!env.OVERVIEW_KV) return json({ error: "OVERVIEW_KV binding missing - see worker/README.md" }, 500);

    try {
      if (url.pathname === "/health") {
        return json({
          ok: true,
          workers_ai: !!env.AI,
          groq_fallback: !!env.GROQ_API_KEY,
          limits: { max_per_cast: env.MAX_PER_CAST || 2, max_per_week: env.MAX_PER_WEEK || 7 },
          prompt_version: PROMPT_VERSION,
        });
      }

      if (url.pathname === "/index" && request.method === "GET") {
        const list = await env.OVERVIEW_KV.list({ prefix: "o:" });
        const entries = [];
        for (const k of list.keys) {
          const v = await env.OVERVIEW_KV.get(k.name, { type: "json" });
          if (v && v.meta) {
            entries.push({
              cast_id: v.meta.cast_id, topic: v.meta.topic, generated_at: v.meta.generated_at,
              words: v.meta.words, model: v.meta.model, provider: v.meta.provider,
            });
          }
        }
        entries.sort((a, b) => String(b.generated_at).localeCompare(String(a.generated_at)));
        return json({ schema: "overview-index-1", count: entries.length, entries });
      }

      if (url.pathname === "/overview" && request.method === "GET") {
        const cid = String(url.searchParams.get("cast") || "").toLowerCase();
        if (!/^[a-f0-9]{8,32}$/.test(cid)) return json({ error: "cast must be a hex id" }, 400);
        const v = await env.OVERVIEW_KV.get("o:" + cid, { type: "json" });
        if (!v) return json({ found: false, cast_id: cid });
        return json({ found: true, cached: true, cast_id: cid, markdown: v.markdown, meta: v.meta });
      }

      if (url.pathname === "/generate" && request.method === "POST") {
        let body;
        try { body = await request.json(); } catch { return json({ error: "body must be JSON" }, 400); }
        const pack = body && body.pack;
        if (!pack || typeof pack !== "object" || !Array.isArray(pack.chart)) {
          return json({ error: "body.pack must be a reading.json object with a chart array" }, 400);
        }
        if (JSON.stringify(pack).length > 400000) return json({ error: "pack too large (max 400KB)" }, 413);

        const cid = await castId(pack);

        // Cache hit costs zero AI calls and does not touch quotas.
        const cached = await env.OVERVIEW_KV.get("o:" + cid, { type: "json" });
        if (cached && !body.force) {
          return json({ found: true, cached: true, cast_id: cid, markdown: cached.markdown, meta: cached.meta });
        }

        const q = await quotas(env, cid);
        if (!q.ok) {
          return json({
            found: false, error: "limit_reached", reason: q.reason, used: q.used, max: q.max,
            message: q.reason === "weekly"
              ? "Weekly overview budget exhausted; resets Monday (UTC)."
              : "This cast has already used its overview generations.",
          }, 429);
        }

        let result;
        try { result = await synthesize(env, pack); }
        catch (e) {
          return json({ found: false, error: "generation_failed", message: String((e && e.message) || e).slice(0, 300) }, 502);
        }

        const meta = {
          schema: "overview-meta-1",
          cast_id: cid,
          topic: (pack.input && pack.input.topic) || null,
          generated_at: new Date().toISOString(),
          provider: result.provider,
          model: result.model,
          prompt_version: PROMPT_VERSION,
          words: result.text.split(/\s+/).length,
          generated_by: "worker",
        };
        await env.OVERVIEW_KV.put("o:" + cid, JSON.stringify({ markdown: result.text, meta }), { metadata: meta });
        await bumpQuotas(env, cid);
        return json({ found: true, cached: false, cast_id: cid, markdown: result.text, meta });
      }

      return json({
        error: "not found",
        routes: ["GET /health", "GET /index", "GET /overview?cast=<id>", "POST /generate"],
      }, 404);
    } catch (e) {
      return json({ error: "internal", message: String((e && e.message) || e).slice(0, 300) }, 500);
    }
  },
};
