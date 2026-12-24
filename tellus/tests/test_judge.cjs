/* node tellus/tests/test_judge.cjs   (no packages needed) */
const fs = require("fs"), path = require("path"), assert = require("assert");
const here = (...p) => path.join(__dirname, "..", ...p);
const pack = JSON.parse(fs.readFileSync(here("pack.json"), "utf8")), judge = require(here("judge.js"))(pack);
const engine = require(here("../web/engine.js"));

/* 1. Forty questions must reach the right card. At least 36; a wrong card counts as a miss, "none" is allowed. */
const asked = [
  ["Will I get back the phone that was stolen?", "stolen_goods"], ["Who stole my money and will it return?", "stolen_goods"],
  ["Will the police find the thief?", "stolen_goods"], ["An sace min babur, zan same shi?", "stolen_goods"],
  ["Where are my lost keys?", "lost_property"], ["I lost my ring, will I find it?", "lost_property"], ["Is my missing passport in the house?", "lost_property"],
  ["Will Musa pay the money he owes me?", "debt"], ["Will my loan be repaid this month?", "debt"], ["Zan sami bashi na?", "debt"],
  ["Is it safe to travel to Zaria on Friday?", "journey"], ["Will my trip to Kano be good?", "journey"], ["Should I make this journey?", "journey"],
  ["Should I marry Zainab?", "marriage"], ["Will this marriage be happy?", "marriage"], ["Is he a good husband for me?", "marriage"],
  ["Will my father recover from his illness?", "illness"], ["How will the sickness go?", "illness"], ["Will the operation in hospital go well?", "illness"],
  ["Will I win the court case?", "court_case"], ["How will the judge decide the lawsuit?", "court_case"],
  ["Is my business partner honest?", "business_partner"], ["Should I go into partnership with Bello?", "business_partner"],
  ["Will my new shop succeed?", "business"], ["Should I start this business?", "business"],
  ["Is my brother abroad safe?", "absent"], ["Will the prisoner be released?", "prisoner"], ["When will he come out of prison?", "prisoner"],
  ["Will my runaway son be found?", "runaway"], ["Will he keep his promise?", "promise"], ["Will I receive the scholarship?", "promise"],
  ["Is she pregnant?", "pregnancy"], ["Is there a pregnancy?", "pregnancy"], ["Is the news true?", "news"], ["Will I get a good message?", "news"],
  ["Will my friend help me?", "friend"], ["Is my new worker loyal?", "servant"], ["Will I get the promotion?", "office"],
  ["Will I be appointed to the post?", "office"], ["Will I win the election?", "office"],
];
const misses = [];
let wrong = 0;
for (const [q, want] of asked) {
  const got = judge.findCard(q)?.id || "none";
  if (got !== want) misses.push(`${q} -> ${got}, should be ${want}`);
  if (got !== want && got !== "none") wrong++;
}
console.log(`${asked.length - misses.length} of ${asked.length} questions reach their card.`);
misses.forEach((m) => console.log("  " + m));
assert(asked.length - misses.length >= 36 && wrong <= 2, "too many questions reach the wrong card");

/* 2. Every one of the 65,536 charts can be answered with every card, and every line has a source. */
const patterns = [];
for (let i = 0; i < 16; i++) patterns.push([8, 4, 2, 1].map((b) => (i & b ? 1 : 2)));
const ids = new Set([...pack.entries.map((e) => e.id), ...Object.keys(pack.rules)]);
const sides = {};
let n = 0;
for (let i = 0; i < 65536; i++) {
  const names = engine.cast([i >> 12, (i >> 8) & 15, (i >> 4) & 15, i & 15].map((k) => patterns[k])).names;
  const c = judge.cards[i % judge.cards.length], r = judge.read(names, c.id);
  n++;
  (sides[c.id] ||= { for: 0, against: 0, split: 0, none: 0 })[r.side]++;
  assert.equal(r.counts.for + r.counts.against + r.counts.divided, r.voices.length);
  for (const p of [...r.says, ...r.rules]) assert(ids.has(p.id), "no source for " + p.text);
  const points = judge.main(r);
  if (!c.quiet && (r.side === "for" || r.side === "against")) assert(points.some((p) => p.lean === (r.side === "for" ? 1 : -1)), "an answer without a reason: " + c.id + " " + names);
  if (c.quiet) assert(!/lean/.test(r.headline), "a health question must not get a verdict");
}
console.log(`${n} charts answered. How often each card leans yes and no over all charts:`);
for (const [id, s] of Object.entries(sides)) {
  const all = s.for + s.against + s.split + s.none, pc = (x) => String(Math.round((x / all) * 100)).padStart(3) + "%";
  console.log(`  ${id.padEnd(17)} yes ${pc(s.for)}   no ${pc(s.against)}   divided ${pc(s.split)}   silent ${pc(s.none)}`);
  assert(s.for / all <= 0.9 && s.against / all <= 0.9, id + " almost always gives the same answer");
}

/* 3. A known chart, worked by hand: 9A70 for stolen goods. */
const names = engine.cast([[1, 2, 2, 1], [1, 2, 1, 2], [2, 1, 1, 1], [2, 2, 2, 2]]).names;
assert.deepEqual(names.slice(0, 4), ["Carcer", "Amissio", "Caput Draconis", "Populus"]);
const r = judge.read(names, "stolen_goods");
assert.equal(r.side, "against");
assert(r.rules.some((x) => x.id === "C-FASCICULUS-1704-1594" && x.met));
assert(judge.main(r).some((p) => p.lean === 1), "the other side is shown too");

/* 4. Books that copy each other count once. */
for (const v of r.voices) assert.equal(r.voices.filter((x) => x.voice === v.voice).length, 1);

/* 5. Names follow the 4 December decision: Puer 1-1-2-1, Puella 1-2-1-1. */
assert.deepEqual(engine.FIG.Puer, [1, 1, 2, 1], "merge arena/b8b3bd19-geomancy first: Puer and Puella are still swapped");

/* 6. Old lines about suicide keep their vote and their source, but their words are never shown. */
let hidden = 0;
for (let h = 1; h <= 12; h++) for (const figure of Object.keys(engine.FIG)) {
  const row = Array.from({ length: 12 }, () => figure);
  for (const p of [judge.look(row, h).says, ...judge.cards.map((c) => judge.read(row, c.id).says)].flat()) {
    if (/Tellus does not show its words/.test(p.text)) hidden++;
    else assert(!/suicid|kill themselves|hands? (up)?on themselves/i.test(p.text), p.id);
  }
}
assert(hidden > 0);
console.log("PASS judge");
