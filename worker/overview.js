/**
 * geomancy-overview — Cloudflare Worker runtime mirror of engine/overview.py.
 *
 * Why this file is allowed to exist (same rule as web/engine.js): it is PROVEN
 * against the Python reference by tools/test_overview.py, which fails CI when an
 * embedded prompt drifts from kb/overview_prompt.md, when the cast-id
 * canonicalisation diverges from engine/overview.py, or when the citation grammar
 * or audit footer drift.
 *
 * Two voices, one pipeline (docs/ROOM13-SPEC-AMENDMENT.md):
 *   mode "unified" (default) - fused reader's reading, no attribution.
 *   mode "audited"           - ENGINE-SPEC ROOM 13: every claim cited [ref:ID] to an
 *                              identifier that exists in the pack; the worker extracts
 *                              the citations, resolves them against the pack, reports
 *                              unresolved ids in meta and appends an audit footer.
 *                              Optional angle 1-4 (Verdict/Books/Doubt/Story) re-focuses
 *                              a regeneration; quota is shared across modes and angles.
 *
 * Free-tier design (docs/COST.md):
 *   - Workers AI binding first: 10,000 neurons/day free, no card, no training on inputs.
 *   - Groq free tier as fallback (secret GROQ_API_KEY, ~1,000 req/day).
 *   - Every generated overview is cached in KV per (cast, mode), so repeat reads cost
 *     zero AI calls.
 *   - Quotas enforced in KV: MAX_PER_CAST (default 2) and MAX_PER_WEEK (default 7),
 *     shared across modes.
 *
 * Routes:
 *   GET  /health
 *   GET  /index                     -> all cached overviews (id, mode, topic, date, words)
 *   GET  /overview?cast=<hex>&mode= -> cached overview or {found:false}
 *   POST /generate {pack, mode?, angle?, force?} -> quota check, map-reduce synthesis,
 *          citation audit (audited mode), cache, return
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

/* BEGIN AUDITED SYSTEM PROMPT */
const AUDITED_SYSTEM_PROMPT = `
You are the audited synthesis writer for a traditional geomancy application. You receive
one grounding pack: the deterministic core's complete, verified output about a single
cast — chart, court, houses, relations, trace, particulars — together with the pack's own
provenance keys, flags and declared gaps. A separate voice writes a fused reading for
general readers; you write the audited one.

Your task: write ONE audited overview of the cast, three to four pages (about 1,400 to
1,900 words), in which every substantive claim is traceable to an identifier that
literally exists in the pack, and every disagreement the pack records is surfaced, never
averaged.

Hard rules:
1. Use only what the grounding pack contains. Do not add rules, meanings, historical
   facts or predictions that the pack does not state.
2. Cite every substantive claim inline as [ref:ID], where ID is an identifier that
   literally appears in the pack, from exactly these forms:
     house-N          a cross-read house slot (N is 1..16)
     court.FIELD      a court field (judge, right_witness, left_witness, sentence, ...)
     verdict.FIELD    a verdict field (headline, mode, does_it_perfect, ...)
     relations.FIELD  a relations field (motus, parentage, perfection, triplicities)
     trace.FIELD      a trace field (via_puncti, projection_of_points, part_of_fortune)
     specifics.FIELD  a particulars field (who, where, when, constitution, ...)
     gap:SLOT         a declared gap (SLOT is the pack's gap path, e.g. who.age)
     flag:N           a pack flag (N is 1-based)
     figure:NAME      a provenance figure name from the pack
     rec:ID           a corpus record id, only when the pack itself supplies one
   Never invent an identifier. If a claim has no identifier in the pack, cut the claim.
3. Surface disagreements. Where the pack records contested or conflicting readings —
   flags, alternative verdicts, qualified perfections — present each reading with its
   citation and state plainly that they diverge. Never average, blend or silently
   prefer one reading over another.
4. Declared gaps stay declared. Quote each gap by its [ref:gap:...] identifier and keep
   the pack's own wording of what is missing. An unattested slot stays unattested; never
   fill a silence, and never soften "not in the extracted source table".
5. Flowing third-person prose in the sections below. No meta-commentary about your
   process. The final section is a plain list of every [ref:ID] the reading cites.

Sections, in this order, as level-two headings:
## The Verdict
The judgement and its grounds, every claim cited.
## The Evidence
The chart, court and house evidence behind the verdict, cited claim by claim.
## Where the Readings Diverge
Contested or conflicting inputs, each with its citation and the divergence stated — or
one sentence saying the pack flags no divergence.
## What Remains Unattested
The pack's declared gaps, quoted by identifier, without apology and without filling.
## Record Index
A plain list of every identifier cited above, one per line.
`;
/* END AUDITED SYSTEM PROMPT */

/* BEGIN AUDITED MAP INSTRUCTION */
const AUDITED_MAP_INSTRUCTION = `
Compress this section of a geomancy grounding pack into a digest of at most 400 words.
Keep every claim, figure, house, relation, number, flag and declared gap, and keep the
pack's own identifiers (house slots, field names, gap paths, figure names) verbatim so
the final writer can cite them. Drop only formatting and redundancy. Add no
interpretation, no connective tissue, no new facts. Output the digest only.
`;
/* END AUDITED MAP INSTRUCTION */

const CHUNK_BUDGET = 24000;      // chars per map-pass chunk (~4 chars/token)
const SINGLE_SHOT_BUDGET_DEFAULT = 24000;
const MODES = ["unified", "audited"];
const WORDS_BY_MODE = { unified: 2200, audited: 1800 };  // ~3-5 pages / ~3-4 pages
const PROMPT_VERSION = "overview-prompt-v2";

/* ENGINE-SPEC ROOM 13 regeneration angles — mirrors engine/overview.py ANGLES */
const ANGLES = {
  1: ["Verdict", "Open with the verdict and its grounds; every later section exists to support or bound it."],
  2: ["Books", "Open with the evidence trail: what the records and figures establish, in order of weight; the verdict follows the evidence."],
  3: ["Doubt", "Open with what is contested and unattested; state the verdict last, bounded by its gaps."],
  4: ["Story", "Open with the narrative of the cast — what is moving, toward what, in what order; citations remain mandatory throughout."],
};

function angleLine(angle) {
  if (!angle) return "";
  const a = ANGLES[Number(angle)];
  if (!a) return "";
  return "Angle lens " + Number(angle) + " (" + a[0] + "): " + a[1] +
    " Keep all five sections and every hard rule; let this lens shape the opening and the emphasis.\n";
}

/* ---------------- citations (audited voice): mirrors engine/overview.py ---------------- */

const CITATION_RE = /\[ref:([A-Za-z0-9_.:\-]+)\]/g;

function extractCitations(markdown) {
  const set = new Set();
  for (const m of String(markdown).matchAll(CITATION_RE)) set.add(m[1]);
  return [...set].sort();
}

function resolveCitation(pack, ref) {
  if (ref.startsWith("house-")) {
    const m = /^house-(\d+)$/.exec(ref);
    return !!m && Object.prototype.hasOwnProperty.call(pack.cross_read || {}, "house " + m[1]);
  }
  if (ref.startsWith("gap:")) {
    const slot = ref.slice(4);
    return (pack.gaps || []).some(g => String(g).split(":")[0].trim() === slot);
  }
  if (ref.startsWith("flag:")) {
    const n = parseInt(ref.slice(5), 10);
    return Number.isInteger(n) && n >= 1 && n <= (pack.flags || []).length;
  }
  if (ref.startsWith("figure:")) {
    const name = ref.slice(7).trim().toLowerCase();
    return (pack.provenance_keys || []).some(k => String(k).toLowerCase() === name);
  }
  if (ref.startsWith("rec:")) {
    return (pack.consulted_records || []).map(String).includes(ref.slice(4));
  }
  const parts = ref.split(".");
  if (parts.length >= 2 && ["court", "verdict", "relations", "trace", "specifics", "input"].includes(parts[0])) {
    let node = pack[parts[0]];
    for (const p of parts.slice(1)) {
      if (node && typeof node === "object" && Object.prototype.hasOwnProperty.call(node, p)) node = node[p];
      else return false;
    }
    return true;
  }
  return false;
}

function auditCitations(pack, markdown) {
  const citations = extractCitations(markdown);
  const unresolved = citations.filter(r => !resolveCitation(pack, r));
  return { citations, unresolved };
}

/* Audit note appended to audited output — mirrors engine/overview.py audit_footer().
   tools/test_overview.py proves the two produce identical strings. */
function auditFooter(nCitations, unresolved) {
  const listing = unresolved.length ? ": " + [...unresolved].sort().join(", ") : "";
  return "\n\n---\n*Audit (automatic): " + nCitations + " citation(s) checked against the grounding pack; " +
    unresolved.length + " unresolved" + listing + ".*\n";
}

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
      const model = env.OVERVIEW_MODEL || "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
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

function normalizeMode(m) {
  return m === "audited" ? "audited" : "unified"; // anything else/absent = legacy default
}

/* KV key per (cast, mode). v1 stored unified overviews at the bare "o:<cid>" key,
   which stays the unified key — no migration; audited gets its own suffixed key. */
function ovKey(cid, mode) {
  return mode === "audited" ? "o:" + cid + ":audited" : "o:" + cid;
}

async function synthesize(env, pack, mode, angle) {
  mode = normalizeMode(mode);
  const topic = (pack.input && pack.input.topic) || "unspecified";
  const words = Number((mode === "audited" ? env.DEFAULT_WORDS_AUDITED : env.DEFAULT_WORDS) ||
    WORDS_BY_MODE[mode]);
  const budget = Number(env.SINGLE_SHOT_BUDGET || SINGLE_SHOT_BUDGET_DEFAULT);
  const system = mode === "audited" ? AUDITED_SYSTEM_PROMPT : SYSTEM_PROMPT;
  const mapInstruction = mode === "audited" ? AUDITED_MAP_INSTRUCTION : MAP_INSTRUCTION;
  const lens = mode === "audited" ? angleLine(angle) : "";
  const chunks = chunksFor(pack);
  const total = chunks.reduce((a, [, t]) => a + t.length, 0);

  if (total <= budget) {
    const user = "Question/topic: " + topic + "\n" + lens +
      "Write the " + mode + " overview now, about " + words +
      " words.\n\nGROUNDING PACK:\n" + chunks.map(([n, t]) => "### " + n + "\n" + t).join("\n\n");
    const r = await callAI(env, system, user, 180000);
    return r;
  }
  const digests = [];
  for (const [name, text] of chunks) {
    const r = await callAI(env, system,
      mapInstruction + "\n\nSECTION " + name + ":\n" + text, 120000);
    digests.push("### " + name + "\n" + r.text);
  }
  const user = "Question/topic: " + topic + "\n" + lens +
    "Write the " + mode + " overview now, about " + words +
    " words.\n\nSECTION DIGESTS (all from one grounding pack):\n" + digests.join("\n\n");
  return await callAI(env, system, user, 240000);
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
          modes: MODES,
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
              cast_id: v.meta.cast_id,
              mode: v.meta.mode || (k.name.endsWith(":audited") ? "audited" : "unified"),
              topic: v.meta.topic, generated_at: v.meta.generated_at,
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
        const mode = normalizeMode(url.searchParams.get("mode"));
        const v = await env.OVERVIEW_KV.get(ovKey(cid, mode), { type: "json" });
        if (!v) return json({ found: false, cast_id: cid, mode });
        return json({ found: true, cached: true, cast_id: cid, mode, markdown: v.markdown, meta: v.meta });
      }

      if (url.pathname === "/generate" && request.method === "POST") {
        let body;
        try { body = await request.json(); } catch { return json({ error: "body must be JSON" }, 400); }
        const pack = body && body.pack;
        if (!pack || typeof pack !== "object" || !Array.isArray(pack.chart)) {
          return json({ error: "body.pack must be a reading.json object with a chart array" }, 400);
        }
        if (JSON.stringify(pack).length > 400000) return json({ error: "pack too large (max 400KB)" }, 413);

        const mode = normalizeMode(body.mode);
        let angle = null;
        if (body.angle != null && body.angle !== "") {
          angle = parseInt(body.angle, 10);
          if (mode !== "audited" || !ANGLES[angle]) {
            return json({ error: "angle must be 1-4 and applies to mode audited only" }, 400);
          }
        }

        const cid = await castId(pack);

        // Cache hit costs zero AI calls and does not touch quotas.
        const cached = await env.OVERVIEW_KV.get(ovKey(cid, mode), { type: "json" });
        if (cached && !body.force) {
          return json({ found: true, cached: true, cast_id: cid, mode, markdown: cached.markdown, meta: cached.meta });
        }

        // Quotas are shared across modes and angles: 2 per cast, 7 per week, total.
        const q = await quotas(env, cid);
        if (!q.ok) {
          return json({
            found: false, error: "limit_reached", reason: q.reason, used: q.used, max: q.max,
            message: q.reason === "weekly"
              ? "Weekly overview budget exhausted; resets Monday (UTC)."
              : "This cast has already used its overview generations (any voice, any angle).",
          }, 429);
        }

        let result;
        try { result = await synthesize(env, pack, mode, angle); }
        catch (e) {
          return json({ found: false, error: "generation_failed", message: String((e && e.message) || e).slice(0, 300) }, 502);
        }

        let markdown = result.text;
        let citations = [], unresolved = [];
        if (mode === "audited") {
          const audit = auditCitations(pack, markdown);
          citations = audit.citations;
          unresolved = audit.unresolved;
          markdown += auditFooter(citations.length, unresolved);
        }

        const meta = {
          schema: "overview-meta-1",
          cast_id: cid,
          topic: (pack.input && pack.input.topic) || null,
          mode,
          angle: mode === "audited" ? angle : null,
          generated_at: new Date().toISOString(),
          provider: result.provider,
          model: result.model,
          prompt_version: PROMPT_VERSION,
          words: markdown.split(/\s+/).length,
          generated_by: "worker",
          citations,
          citations_unresolved: unresolved,
        };
        await env.OVERVIEW_KV.put(ovKey(cid, mode), JSON.stringify({ markdown, meta }), { metadata: meta });
        await bumpQuotas(env, cid);
        return json({ found: true, cached: false, cast_id: cid, mode, markdown, meta });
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
