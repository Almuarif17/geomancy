/* node tellus/tests/test_results.mjs   (no packages needed) */
import assert from "node:assert";
import worker from "../worker/results.js";
const kept = new Map();
const env = { OWNER_KEY: "secret-key", RESULTS: {
  put: async (k, v, o) => void kept.set(k, o.metadata),
  list: async ({ cursor }) => { // two pages, as Cloudflare does with long lists
    const all = [...kept].map(([name, metadata]) => ({ name, metadata })), at = Number(cursor || 0);
    return { keys: all.slice(at, at + 1), list_complete: at + 1 >= all.length, cursor: String(at + 1) };
  } } };
const call = (path, o) => worker.fetch(new Request("https://x.test" + path, o), env);
const post = (d) => call("/v1/results", { method: "POST", body: typeof d === "string" ? d : JSON.stringify(d) });
const good = { v: 1, id: "0b0e7c1a-1111-4222-8333-444455556666", card: "debt", side: "for", for: 2, against: 1, pack: "records-v116-5727", code: "9A70", result: "yes", days: 12, early: true };
assert.equal((await post(good)).status, 200);
assert.equal((await post({ ...good, result: "no" })).status, 200);
assert.equal(kept.size, 1, "the same result sent twice is kept once");
assert.equal((await post({ ...good, id: "0b0e7c1a-1111-4222-8333-444455556667", question: "Will Musa pay?", name: "Amina" })).status, 200);
assert(!JSON.stringify([...kept]).match(/Musa|Amina/), "unknown fields are not stored");
for (const bad of ["{", "null", { ...good, v: 2 }, { ...good, id: "x" }, { ...good, card: "=cmd()" }, { ...good, code: "ZZZZ" }, { ...good, days: -1 }, { ...good, pack: "a,b" }, "x".repeat(1001)])
  assert((await post(bad)).status >= 400, JSON.stringify(bad));
assert.equal((await call("/v1/results.csv")).status, 401);
assert.equal((await call("/v1/results.csv", { headers: { Authorization: "Bearer secret-kez" } })).status, 401);
const csv = await (await call("/v1/results.csv", { headers: { Authorization: "Bearer secret-key" } })).text();
assert.equal(csv.trim().split("\n").length, 3);
assert(csv.startsWith("id,card,side,for,against,code,result,days,early,pack\n") && csv.includes(",9A70,no,12,true,"));
console.log("PASS results Worker");
