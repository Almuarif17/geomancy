/* node tellus/tests/test_overview.cjs   (no packages, no internet) */
const path = require("path"), assert = require("assert"), here = (...p) => path.join(__dirname, "..", ...p);
const pack = require(here("pack.json")), judge = require(here("judge.js"))(pack), tech = require(here("techniques.js"))(require(here("techniques.json")));
const o = require(here("overview.js"))(tech, judge);
const names = Object.keys(tech.figures), ids = new Set([...pack.entries.map((e) => e.id), ...Object.keys(pack.rules)]);
let seed = 5;
const any = (list) => list[(seed = (seed * 48271) % 2147483647) % list.length];

/* 1. Every card on many charts: numbered facts, a source for every fact, nothing empty, and the answer of the judge first. */
let made = 0, longest = 0;
for (let i = 0; i < 2000; i++) {
  const card = i % 10 ? any(judge.cards).id : "none", mothers = [0, 0, 0, 0].map(() => any(names)), house = 1 + (i % 12);
  const f = o.facts({ mothers, question: "Test?", topic: i % 3 ? any(Object.keys(tech.topics)) : "", house, label: "Test", card });
  f.list.forEach((x, k) => {
    assert.equal(x.n, k + 1);
    assert(x.text && !/undefined|null|NaN|\[object/.test(x.text), x.text);
    if (/^[CL]-/.test(x.source)) assert(ids.has(x.source), x.source + " is not in the pack");
    const at = x.part === "books" && x.text.match(/^(.+) in house ([IVX]+): “/);
    if (at) assert.equal(f.names[tech.ROMAN.indexOf(at[2])], at[1]);
  });
  if (card !== "none") assert(f.list[0].text.startsWith(judge.read(f.names, card).headline));
  const said = f.list.filter((x) => x.part === "books").map((x) => x.text).join("\n");
  assert(!/kill themsel|suicid/i.test(said), "a line about suicide");
  if (f.quiet) assert(!/\b(death|dies|dead|die|kill|short life|shortens life|murder|buried)\b/i.test(said), "talk of death on a health question");
  const p = o.plain(f), shown = new Set(p.flatMap((s) => s.items.flatMap((x) => x.refs)));
  assert.equal(shown.size, f.list.length, "the plain overview must show every fact");
  longest = Math.max(longest, o.messages(f, "English")[1].content.length);
  made++;
}
assert(longest < 24000, "the list for the AI is too long: " + longest);

/* 2. What an AI writes is checked before anybody reads it. */
const f = o.facts({ mothers: ["Acquisitio", "Carcer", "Laetitia", "Via"], question: "Will the stolen goods come back?", topic: "lost_things", card: "stolen_goods" });
const good = "The books lean yes [1]. Carcer stands in house II, and that house speaks of goods [3][9]. ".repeat(12);
const page = (extra) => ["The answer in short", "Why the chart says this", "What is moving, and what is hidden", "What the chart does not tell"].map((h, i) => `## ${h}\n${good}${i ? "" : extra}`).join("\n\n");
assert(o.check(page(""), f).ok);
for (const wrong of ["Rubeus stands in house II [9].", "Carcer (the Prison) is in the ninth house [9].", "The Prison is in houses II and VII [9].", "This is proven [999]."]) {
  const c = o.check(page(wrong), f);
  assert.equal(c.removed.length, 1, wrong);
  assert(!JSON.stringify(c.sections).includes(wrong.slice(0, 20)));
}
for (const right of ["Carcer is in houses II and VI [9].", "Via lies in the fourth house [11].", "The Part of Fortune is in house VIII [26].", "Carcer holds the way in house II [9]."]) assert.equal(o.check(page(right), f).removed.length, 0, right);
assert(!o.check("The books say yes.", f).ok, "a short text without sources must not pass");
assert(!o.check("", f).ok);
const ill = o.facts({ mothers: ["Acquisitio", "Carcer", "Laetitia", "Via"], question: "Will I get well?", topic: "", house: 6, card: judge.cards.find((c) => c.quiet).id });
assert(ill.quiet);
const illPage = ["The answer in short", "Why the chart says this", "What is moving, and what is hidden", "What the chart does not tell"].map((h) => `## ${h}\n${"The books lean hopeful in this matter and one of them says the opposite [1]. ".repeat(8)}`).join("\n\n");
assert.equal(o.check(illPage, ill).removed.length, 0);
for (const grim of ["The books say that the sick person dies [2].", "It marks a short life [2]."]) assert.equal(o.check(illPage + "\n" + grim, ill).removed.length, 1, grim);
const ask = o.messages(o.facts({ mothers: ["Via", "Via", "Via", "Via"], question: "x".repeat(9000), topic: "", house: 3, card: "none" }), "English");
assert(ask[1].content.includes("x".repeat(4000)) && !ask[1].content.includes("x".repeat(4001)));
console.log(`${made} overviews made, every fact has its source; wrong houses and invented sources are taken out. Longest list for the AI: ${longest} characters.`);
