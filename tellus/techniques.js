/* Tellus techniques: everything that can be worked out from one chart, in the phone page and in Node.
 *
 * This is the JavaScript copy of engine/deep_read.py and engine/export_reading.py. The Python files are the
 * reference: tests/test_techniques.py compares both on hundreds of charts and fails on the smallest difference.
 *
 *   const t = TellusTechniques(tables);                     // tables = techniques.json
 *   const r = t.reading(["Carcer", "Amissio", "Populus", "Via"], "marriage");
 *   const r = t.reading(mothers, "", 8);                    // no topic: name the house of the question
 *
 * The result has the same shape as reading.json of the repository, so worker/overview.js accepts it too.
 * It holds no planetary hour and no sub-question bank: those need the Python engine.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.TellusTechniques = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII", "XIII", "XIV", "XV", "XVI"];
  const sum = (p) => p.reduce((a, b) => a + b, 0);
  const same = (a, b) => a.join() === b.join();
  const PARENTS = { 8: [0, 1], 9: [2, 3], 10: [4, 5], 11: [6, 7], 12: [8, 9], 13: [10, 11], 14: [12, 13], 15: [14, 0] };

  return function TellusTechniques(T) {
    if (!T || T.format !== "tellus.techniques/1") throw new Error("This is not a Tellus techniques table.");
    const FIG = T.figures;
    const byPattern = Object.fromEntries(Object.entries(FIG).map(([n, f]) => [f.pattern.join(), n]));
    const fig = (p) => byPattern[p.join()];
    const add = (a, b) => a.map((x, i) => ((x + b[i]) % 2 ? 1 : 2));

    function build(mothers) {
      const M = mothers.map((m) => {
        if (!FIG[m]) throw new Error("There is no figure called " + m + ".");
        return FIG[m].pattern.slice();
      });
      if (M.length !== 4) throw new Error("A chart needs four Mothers.");
      const D = [0, 1, 2, 3].map((i) => M.map((m) => m[i]));
      const N = [add(M[0], M[1]), add(M[2], M[3]), add(D[0], D[1]), add(D[2], D[3])];
      const W = [add(N[0], N[1]), add(N[2], N[3])], J = add(W[0], W[1]);
      return [...M, ...D, ...N, ...W, J, add(J, M[0])];
    }

    function validity(H) {
      const out = [], first = fig(H[0]);
      if (first === "Cauda Draconis")
        out.push(["RECAST", "Cauda Draconis in house I: 'the figure should not be judged, but it must be broken and an other made one houre after that'. [Cattan 1591/1608]"]);
      if (first === "Rubeus")
        out.push(["DISTRUST", "Rubeus as first mother / in house I: the querent is not telling the truth about the matter. [stopping-figure rule]"]);
      if (fig(H[14]) === "Populus")
        out.push(["SUSPEND", "Populus as Judge: too much is moving at once; the verdict is crowd-voice, not decision. [stopping-figure rule]"]);
      out.push(sum(H[14]) % 2 ? ["ERROR", "Judge has an odd point total - impossible; the arithmetic is wrong."]
        : ["OK", `Judge is even in points (${sum(H[14])}) - arithmetically admissible.`]);
      out.push(["OK", `${new Set(H.map(String)).size} distinct figures among the 16 (a full cast must repeat at least one).`]);
      return out.map(([flag, note]) => ({ flag, note }));
    }

    function motus(H) {
      const out = {};
      for (const p of H) {
        const homes = H.map((q, j) => (same(p, q) ? j + 1 : 0)).filter(Boolean);
        if (homes.length > 1) out[fig(p)] = homes;
      }
      return out;
    }

    function parentage(H) {
      const out = [];
      for (let i = 4; i < 16; i++) {
        if (i < 8) {
          out.push({ house: ROMAN[i], parents: { kind: "transposition", note: H.slice(0, 4).map(fig) },
            tone: `Daughter: row ${i - 3} of the four Mothers, read as a figure of its own` });
          continue;
        }
        const [a, b] = PARENTS[i], qa = FIG[fig(H[a])].quality, qb = FIG[fig(H[b])].quality;
        const tone = qa === "bad" && qb === "bad" ? "evil from two parts" : qa === "good" && qb === "good" ? "good from two parts"
          : [qa, qb].some((q) => q === "communal" || !q) ? "mixed with a communal parent: takes the side of the question"
          : "mixed: judge by the stronger parent for this question";
        out.push({ house: ROMAN[i], parents: { kind: "sum", from: [ROMAN[a], ROMAN[b]], figures: [fig(H[a]), fig(H[b])] },
          tone: tone + (same(H[a], H[b]) ? " (both parents identical - the figure doubles its own tone)" : "") });
      }
      return out;
    }

    function perfection(H, qh) {
      if (qh === 1)
        return { mode: "self-query", verdict: "the question is about the querent, so the houses coincide", houses: [1, 1], degenerate: true };
      const me = H[0], it = H[qh - 1], near = (h) => [h - 1, h + 1].filter((x) => x >= 0 && x < 12 && x !== 0 && x !== qh - 1);
      const byIt = near(qh - 1), byMe = [1, 11].filter((h) => h !== qh - 1);
      const res = { houses: [1, qh], degenerate: qh === 2 || qh === 12 };
      const quality = (p) => FIG[fig(p)].quality;
      if (same(me, it)) {
        res.mode = "Occupation";
        res.verdict = quality(me) !== "bad" ? "YES - the thing already sits with you" : "YES but it will not satisfy you (occupation by an ill figure)";
      } else if (byIt.some((i) => same(H[i], me))) {
        res.mode = "Conjunction";
        res.verdict = "YES with work - the querent's own figure has moved next to the quesited";
      } else if (byMe.some((i) => same(H[i], it))) {
        res.mode = "Conjunction";
        res.verdict = "YES with no effort - the quesited's figure has come to the querent";
      } else {
        let mut = null, tra = null;
        for (let i = 0; i < 11 && !mut; i++) {
          if ([i, i + 1].some((x) => x === 0 || x === qh - 1)) continue;
          if ((same(H[i], me) && same(H[i + 1], it)) || (same(H[i], it) && same(H[i + 1], me))) mut = [i + 1, i + 2];
        }
        for (const i of byMe) for (const j of byIt) if (!tra && i !== j && same(H[i], H[j]) && !same(H[i], me) && !same(H[i], it)) tra = fig(H[i]);
        if (mut) {
          res.mode = "Mutation";
          res.verdict = `YES by an unexpected route - the two figures stand together in houses ${ROMAN[mut[0] - 1]} and ${ROMAN[mut[1] - 1]}; those houses name the route`;
        } else if (tra) {
          res.mode = "Translation";
          res.verdict = `YES, but only through outside help (by ${tra})` + (FIG[tra].quality === "bad" ? " - and the helper is ill-dignified, so expect an unpleasant passage" : "");
        } else {
          res.mode = "no relation";
          res.verdict = "NO - nothing binds the two houses; with unfavourable witnesses this is a plain refusal";
        }
      }
      if (res.degenerate && res.mode !== "Occupation")
        res.verdict += "  [caution: the question's house adjoins the querent's, so this mode is close to trivial - see priors]";
      return res;
    }

    function viaPuncti(H) {
      const up = (i) => (i >= 8 ? PARENTS[i] : null), ends = [], branches = [];
      const same1 = (i) => up(i).filter((q) => H[q][0] === H[i][0]);
      (function walk(i) {
        if (!up(i)) return void ends.push({ house: i + 1, figure: fig(H[i]), kind: "root" });
        const next = same1(i);
        if (!next.length) return void ends.push({ house: i + 1, figure: fig(H[i]), kind: "died" });
        for (const q of next.slice(1)) if (!branches.includes(fig(H[q]))) branches.push(fig(H[q]));
        next.forEach(walk);
      })(14);
      const path = [];
      for (let i = 14; i !== undefined; i = up(i) ? same1(i)[0] : undefined) path.push({ house: i + 1, figure: fig(H[i]) });
      return { path, branches, branch_count: Math.max(1, ends.length), endpoints: ends, formed: path.length > 1,
        rule: "follow the Judge's head line upward to the parent that matches" };
    }

    function constitution(H, qh) {
      const tally = {};
      for (const i of [0, qh - 1, 12, 13, 14])
        for (const q of ["hot", "cold", "wet", "dry", "moist"]) if ((FIG[fig(H[i])].nature || "").includes(q)) tally[q] = (tally[q] || 0) + 1;
      if (tally.wet && !tally.moist) tally.moist = tally.wet;
      const most = Object.entries(tally).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
      const cure = { hot: "what cools (water, rest, delay, Albus-type counsel)", cold: "what warms (motion, heat, a forward move, Puer-type push)",
        dry: "what moistens (negotiation, softening, a letter)", moist: "what dries (cutting to the point, a firm decision)", wet: "what dries (cutting to the point, a firm decision)" };
      return { tally, excess: most, remedy_reads_as: most ? cure[most] : null };
    }

    function who(H, qh) {
      const out = {};
      for (const [role, h] of [["you (querent)", 1], ["the person/thing asked about", qh], ["helper or friend", 11], ["opponent or hidden obstacle", 12], ["partner", 7]]) {
        const f = fig(H[h - 1]), d = FIG[f].details;
        out[role] = { figure: f, age: d.age_of_man ?? null, build: d.bodies ?? null, trade_or_disposition: d.meaning ?? null,
          "element/planet (GD table)": `${FIG[f].element}/${FIG[f].planet}` };
      }
      return out;
    }
    const where = (H, qh) => {
      const f = fig(H[qh - 1]), d = FIG[f].details;
      return { figure: f, place: d.place ?? null, direction: d.direction ?? null, colour: d.colour ?? null, metal: d.metal ?? null, number: d.numbers ?? null };
    };
    const when = (H, qh) => {
      const f = fig(H[qh - 1]), total = H.slice(0, 12).reduce((a, p) => a + sum(p), 0);
      const pace = { Saturn: "prolonged", Jupiter: "prolonged", Venus: "middling", Mercury: "short", Moon: "very short", Sun: "middling", Mars: "short" };
      return { figure_in_question_house: f, unit: FIG[f].time_unit || "unassigned in this source",
        count_A_digitsum_of_all_points: `${total} -> ${sum([...String(total)].map(Number))}`, count_B_points_of_that_figure: String(sum(H[qh - 1])),
        pace: pace[FIG[f].planet] || "", note: "unit and count are read together: e.g. count 12 + unit 'days' = twelve days" };
    };

    function reading(mothers, topic, house) {
      const H = build(mothers), qh = T.topics[topic] || house || 7, names = H.map(fig), names12 = (l) => l.map((h) => names[h]);
      const singles = H.slice(0, 12).flat().filter((v) => v === 1).length, total = H.slice(0, 12).reduce((a, p) => a + sum(p), 0);
      const perf = perfection(H, qh), share = Object.entries(T.priors["question_in_house_" + ROMAN[qh - 1]] || {}).find(([k]) => k.startsWith(perf.mode.toLowerCase().slice(0, 6)))?.[1];
      if (share !== undefined) {
        perf.base_rate_pct = share;
        perf.news_value = share < 8 ? "newsworthy" : share < 40 ? "ordinary" : "default - weak evidence";
      }
      const out = {
        schema: "1.0",
        input: { mothers, topic: topic || "house " + ROMAN[qh - 1], house: qh },
        chart: H.map((p, i) => ({ house: ROMAN[i], figure: names[i], pattern: p, points: sum(p) })),
        court: { right_witness: names[12], left_witness: names[13], judge: names[14], judge_points: sum(H[14]), sentence: names[15],
          sentence_rule: "XV + Mother I (al-Zanati: 'from the first and the fifteenth')" },
        validity: validity(H),
        relations: { motus: motus(H), parentage: parentage(H),
          triplicities: { golden_dawn: { "t1 self/health/outlook": names12([0, 1, 8]), "t2 present events": names12([2, 3, 9]), "t3 home/workplace": names12([4, 5, 10]), "t4 friends/authority": names12([6, 7, 11]) },
            read_also: T.houses[qh].extra_houses },
          perfection: perf },
        trace: { via_puncti: viaPuncti(H),
          projection_of_points: { single_dots: singles, house: ROMAN[(singles % 12 || 12) - 1], figure: names[(singles % 12 || 12) - 1] },
          part_of_fortune: { total_points: total, house: ROMAN[(total % 12 || 12) - 1], figure: names[(total % 12 || 12) - 1] } },
        specifics: { constitution: constitution(H, qh), who: who(H, qh), where: where(H, qh), when: when(H, qh) },
        cross_read: Object.fromEntries(names.map((n, i) => ["house " + (i + 1), { figure: n, arabic: FIG[n].arabic, arabic_gloss: FIG[n].gloss, ifa_odu_attested: FIG[n].ifa_odu }])),
        provenance_keys: Object.keys(FIG),
        flags: ["labels marked with * (Puer/Puella) are contested between traditions"],
      };
      const gaps = new Set();
      const look = (slot, d) => Object.entries(d).forEach(([k, v]) => (v === null || v === "" || v === undefined) && gaps.add(`${slot}.${k}: not in the extracted source table`));
      Object.values(out.specifics.who).forEach((d) => look("who", d));
      look("where", out.specifics.where);
      look("when", out.specifics.when);
      out.gaps = [...gaps].sort();
      const mode = perf.mode.toLowerCase();
      out.verdict = { does_it_perfect: mode.startsWith("occupation") ? "yes" : mode.startsWith("no") ? "no" : "qualified", mode: perf.mode,
        base_rate_pct: perf.base_rate_pct ?? null, news_value: perf.news_value ?? null, judge: names[14], sentence: names[15],
        blockers: out.validity.map((v) => v.flag).filter((f) => f !== "OK"), headline: perf.verdict, trace_heads: out.trace.via_puncti.endpoints.length };
      return out;
    }
    return { reading, build, ROMAN, figures: FIG, houses: T.houses, topics: T.topics };
  };
});
