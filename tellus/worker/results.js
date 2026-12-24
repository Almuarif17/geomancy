/* Tellus results: receives readings that came true or did not, for research.
 *
 * POST /v1/results       one result from the app. Sending the same id again replaces it.
 * GET  /v1/results.csv   everything, only with the owner's key (header "Authorization: Bearer ...").
 *
 * It keeps exactly the fields below. It never asks for or stores a question, name, date, account or IP address. */

const CODE = /^[0-9A-F]{4}$/, ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const small = (n) => Number.isInteger(n) && n >= 0 && n <= 5000;
const FIELDS = {
  card: (v) => /^[a-z_]{2,30}$/.test(v),
  side: (v) => ["for", "against", "split", "none"].includes(v),
  for: small,
  against: small,
  code: (v) => CODE.test(v),
  result: (v) => ["yes", "partly", "no"].includes(v),
  days: small,
  early: (v) => typeof v === "boolean",
  pack: (v) => typeof v === "string" && /^[A-Za-z0-9._-]{1,60}$/.test(v),
};
const NAMES = Object.keys(FIELDS);
const reply = (body, status = 200, type = "application/json") =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "Content-Type": type, "Cache-Control": "no-store" } });

/* Compares every character, so the time it takes tells nothing about the key. */
function same(a, b) {
  let d = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i % (b.length || 1));
  return d === 0;
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === "/health") return reply({ ok: !!env.RESULTS, key_set: !!env.OWNER_KEY });

    if (pathname === "/v1/results" && request.method === "POST") {
      const text = await request.text();
      if (text.length > 1000) return reply({ error: "too large" }, 413);
      let d;
      try {
        d = JSON.parse(text);
      } catch {
        return reply({ error: "not JSON" }, 400);
      }
      if (!d || d.v !== 1 || !ID.test(d.id || "")) return reply({ error: "wrong format" }, 400);
      const bad = NAMES.filter((k) => !FIELDS[k](d[k]));
      if (bad.length) return reply({ error: "wrong value: " + bad.join(", ") }, 400);
      await env.RESULTS.put("r:" + d.id, "", { metadata: NAMES.map((k) => d[k]) });
      return reply({ ok: true });
    }

    if (pathname === "/v1/results.csv" && request.method === "GET") {
      const key = (request.headers.get("Authorization") || "").replace(/^Bearer /, "");
      if (!env.OWNER_KEY || !same(key, env.OWNER_KEY)) return reply({ error: "not allowed" }, 401);
      const rows = [["id", ...NAMES].join(",")];
      let cursor;
      do {
        const page = await env.RESULTS.list({ prefix: "r:", cursor });
        for (const k of page.keys) rows.push([k.name.slice(2), ...k.metadata].join(","));
        cursor = page.list_complete ? undefined : page.cursor;
      } while (cursor);
      return reply(rows.join("\n") + "\n", 200, "text/csv; charset=utf-8");
    }
    return reply({ error: "not found" }, 404);
  },
};
