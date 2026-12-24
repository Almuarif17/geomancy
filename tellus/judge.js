/* Tellus judge: turns one chart and one question into an answer with its evidence.
 *
 * It runs offline, in the phone page and in Node. It never invents a sentence about the outcome:
 * every point it gives is a passage or a rule from pack.json, with the record it comes from.
 *
 *   const judge = TellusJudge(pack);
 *   const card  = judge.findCard("Will my stolen phone come back?", "branch_1_5");
 *   const read  = judge.read(namesOfTheTwelveHouses, card.id);
 *
 * How it counts:
 *   1. The card says which houses decide the question.
 *   2. In each of those houses, the passages of one book are added up to one side, for or against.
 *   3. A book has one voice, however many passages it has. Copies of the same book share a voice.
 *   4. More voices for than against: it leans yes. The reverse: it leans no. Equal: the books are divided.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.TellusJudge = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"];
  const sign = (n) => (n > 0) - (n < 0);
  const plain = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[’‘`]/g, "'");

  /* A few old lines speak of suicide. The book keeps its vote and its source, but the words are not shown. */
  const SELF_HARM = /suicid|(kill|hang|drown|poison|destroy|murder)\w* (him|her|them|one|your|my)-?sel(f|ves)|hands? (up)?on (him|her|them)sel(f|ves)|take\w* (his|her|their) own li(f|v)e/i;
  const HIDDEN = "This passage speaks of suicide. Tellus does not show its words here.";

  return function TellusJudge(pack) {
    if (!pack || pack.format !== "tellus.pack/1") throw new Error("This is not a Tellus pack.");
    const cards = new Map(pack.cards.map((c) => [c.id, c]));
    const cells = new Map();
    for (const e of pack.entries) {
      const key = e.f + "|" + e.h;
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push(e);
    }
    const book = (id) => pack.books[id] || { short: id, year: "", voice: id };

    /* The question's own words choose the card. The topic picked in the app only breaks a tie. */
    function findCard(question, topic) {
      const text = " " + plain(question).replace(/[^a-z0-9']+/g, " ").trim() + " ";
      const hints = pack.topics[topic] || [];
      let best = null;
      for (const c of pack.cards) {
        let score = hints.includes(c.id) ? 1.5 - hints.indexOf(c.id) * 0.25 : 0;
        for (const w of c.words) {
          const word = plain(w).replace(/-/g, " ");
          if (text.includes(" " + word + " ") || (word.length > 4 && text.includes(" " + word + "s "))) score += 1;
        }
        if (score > 0 && (!best || score > best.score)) best = { id: c.id, score };
      }
      return best;
    }

    const places = (names, house) => ROMAN.map((_, i) => i + 1).filter((h) => names[h - 1] === names[house - 1]);

    function test(t, names) {
      if (t.holds) {
        const at = t.holds.any.filter((h) => names[h - 1] === t.holds.figure);
        return { met: at.length > 0, seen: at };
      }
      if (t.motion) {
        const met = Object.entries(t.motion).every(([h, way]) => pack.motion[way].includes(names[h - 1]));
        return { met, seen: Object.keys(t.motion).map(Number) };
      }
      const also = places(names, t.from).filter((h) => h !== t.from);
      if (t.to === "nowhere") return { met: also.length === 0, seen: [t.from] };
      const hit = also.filter((h) => t.to.includes(h));
      return { met: hit.length > 0, seen: hit.length ? [t.from, ...hit] : [t.from] };
    }

    function passages(names, house, subject) {
      const out = [];
      const seen = new Set();
      for (const e of cells.get(names[house - 1] + "|" + house) || []) {
        const b = book(e.b);
        for (const [text, marks] of e.s) {
          const lean = subject ? marks && marks[subject] : undefined;
          if (subject && lean === undefined) continue;
          const key = b.voice + plain(text).replace(/[^a-z]/g, "").slice(0, 24);
          if (seen.has(key)) continue;
          seen.add(key);
          out.push({ id: e.id, book: b.short, year: b.year, voice: b.voice, figure: e.f, house, roman: ROMAN[house - 1],
            text: SELF_HARM.test(text) ? HIDDEN : text.charAt(0).toUpperCase() + text.slice(1), lean: subject ? lean : 0 });
        }
      }
      return out;
    }

    function checkNames(names) {
      if (!Array.isArray(names) || names.length < 12) throw new Error("A reading needs the figures of the twelve houses.");
      return names.slice(0, 12);
    }

    /* No card fits: show what the books say about the chosen house, and do not claim an answer. */
    function look(allNames, house) {
      const names = checkNames(allNames);
      return { card: null, side: "none", headline: "No question card fits this question yet.",
        detail: "Below is what the books say about " + names[house - 1] + " in house " + ROMAN[house - 1] + ".",
        roles: [{ key: "house", name: "The house you chose", decides: true,
          houses: [{ house, roman: ROMAN[house - 1], figure: names[house - 1], also: places(names, house).filter((h) => h !== house) }] }],
        rules: [], says: passages(names, house, null), voices: [], counts: { for: 0, against: 0, divided: 0 } };
    }

    function read(allNames, cardId) {
      const names = checkNames(allNames);
      const c = cards.get(cardId);
      if (!c) throw new Error("There is no card called " + cardId + ".");
      const roles = c.roles.map((r) => ({ key: r.key, name: r.name, decides: c.decides.includes(r.key),
        houses: r.houses.map((h) => ({ house: h, roman: ROMAN[h - 1], figure: names[h - 1],
          also: places(names, h).filter((x) => x !== h) })) }));

      const says = [];
      const tally = new Map(); // voice -> { book, score }
      const add = (voice, name, n, signs) => {
        const v = tally.get(voice) || { voice, books: new Set(), score: 0, signs: new Set() };
        for (const b of [].concat(name)) v.books.add(b);
        v.score += n;
        for (const s of signs || [n]) v.signs.add(s);
        tally.set(voice, v);
      };
      for (const r of c.roles) {
        if (!r.asks) continue;
        const decides = c.decides.includes(r.key);
        for (const h of r.houses) {
          const list = passages(names, h, r.asks);
          const perVoice = new Map();
          for (const p of list) {
            says.push({ ...p, role: r.name, counts: decides && p.lean !== 0 });
            const v = perVoice.get(p.voice) || { books: new Set(), sum: 0, signs: new Set() };
            v.sum += p.lean;
            if (p.lean) v.books.add(p.book), v.signs.add(p.lean);
            perVoice.set(p.voice, v);
          }
          if (decides) for (const [voice, v] of perVoice) if (v.signs.size) add(voice, [...v.books], sign(v.sum), v.signs);
        }
      }
      const rules = [];
      for (const t of c.tests) {
        const { met, seen } = test(t, names);
        const lean = met ? { for: 1, against: -1 }[t.lean] || 0 : t.otherwise === "against" ? -1 : 0;
        if (!met && !t.no) continue;
        rules.push({ id: t.source, met, lean, text: met ? t.yes : t.no, when: t.when || "", houses: seen, quote: t.quote || pack.rules[t.source] });
        if (lean) add("fasciculus", "Fasciculus", lean);
      }
      const voices = [...tally.values()].map((v) => ({ voice: v.voice, book: [...v.books].sort().join(" and "), both: v.signs.has(1) && v.signs.has(-1), side: { 1: "for", 0: "divided", "-1": "against" }[sign(v.score)] }))
        .sort((a, b) => a.book.localeCompare(b.book));
      const count = (s) => voices.filter((v) => v.side === s).length;
      const counts = { for: count("for"), against: count("against"), divided: count("divided") };
      const side = counts.for > counts.against ? "for" : counts.against > counts.for ? "against" : voices.length ? "split" : "none";

      const books = (n) => n + (n === 1 ? " book" : " books");
      const [most, least] = side === "against" ? [counts.against, counts.for] : [counts.for, counts.against];
      let headline = { for: "The books lean yes: " + c.say + ".", against: "The books lean no.", split: "The books are divided.",
        none: "The books are silent on this." }[side];
      let detail = {
        for: books(most) + " for" + (least ? ", " + least + " against" : ", none against") + (counts.divided ? ", " + counts.divided + " divided" : "") + ".",
        against: "The question was whether " + c.say + ". " + books(most) + " against" + (least ? ", " + least + " for" : ", none for") + (counts.divided ? ", " + counts.divided + " divided" : "") + ".",
        split: "They do not agree on whether " + c.say + ". Read both sides below before you decide.",
        none: "None of the books in the pack speaks of this figure in this house for your question.",
      }[side];
      // Health questions get the evidence and the advice to see somebody, not a verdict.
      if (c.quiet && voices.length) [headline, detail] = [c.quiet, "Hopeful: " + books(counts.for) + ". Not hopeful: " + books(counts.against) + "." + (counts.divided ? " Divided: " + books(counts.divided) + "." : "")];
      const torn = voices.filter((v) => v.both && v.side !== "divided").map((v) => v.book);
      if (torn.length) detail += " " + torn.join(", ") + (torn.length > 1 ? " each say" : " says") + " both things, but more on one side.";
      return { card: c.id, name: c.name, side, headline, detail, quiet: !!c.quiet, care: c.care || "", swap: c.swap || "", counts, voices, roles, rules, says,
        sources: c.sources };
    }

    /* The two or three points to show first: rules that were met, then the strongest passages of each side. */
    function main(reading, n) {
      const wanted = reading.side === "against" ? [-1, 1] : [1, -1];
      const grim = (p) => /suicid|death|\bdie|\bdead|corpse|grave\b/i.test(p.text); // kept in the full list, not put first
      const counted = reading.says.filter((p) => p.counts);
      const calm = counted.filter((p) => !grim(p)), has = (list) => list.some((p) => p.lean === wanted[0]);
      const list = reading.quiet || has(calm) || !has(counted) ? calm : counted; // but an answer always shows its reason
      const first = reading.rules.filter((r) => r.met || r.lean).map((r) => ({ ...r, kind: "rule" }));
      const pick = [];
      for (const lean of wanted) {
        const voices = new Set();
        for (const p of list.filter((x) => x.lean === lean).sort((a, b) => a.text.length - b.text.length)) {
          if (voices.has(p.voice)) continue;
          voices.add(p.voice);
          pick.push({ ...p, kind: "passage" });
        }
      }
      const all = [...first, ...pick], out = all.slice(0, n || 5);
      const other = all.find((p) => p.lean === wanted[1]); // the other side is always heard
      if (other && !out.includes(other)) out[out.length - 1] = other;
      return out;
    }

    return { findCard, read, look, main, cards: pack.cards, books: pack.books, corpus: pack.corpus, ROMAN };
  };
});
