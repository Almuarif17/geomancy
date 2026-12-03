/**
 * app/overview-client.js — the OPTIONAL AI overview for the reader and the phone
 * app. One file, no dependencies, no build step.
 *
 * Two voices, one toggle (docs/ROOM13-SPEC-AMENDMENT.md):
 *   - "unified" (default): one fused meaning, no attribution, gaps kept honest.
 *   - "audited": the ENGINE-SPEC ROOM 13 voice — every claim cited [ref:…] to an
 *     identifier in the pack, disagreements surfaced, citations auto-resolved by the
 *     Worker and reported in the meta line.
 * The chosen voice persists per device; each (cast, voice) pair is cached separately.
 *
 * Optional by design (this is the whole point of the file):
 *   - OFF by default. The toggle gates every network call; while it is off the
 *     client is inert and nothing is fetched or sent.
 *   - Even when on, a model is only called after an explicit "Generate" tap —
 *     the repo's standing AI rule: nothing is sent unless the user asks.
 *   - Cached overviews render for free, including offline (localStorage).
 *   - No key ever lives here: auth is a Worker secret/binding. The app only
 *     knows a URL.
 *
 * Integration (already wired at the bottom of app/index.html and app/mobile.html):
 *   <script src="overview-client.js"></script>
 *   <script>GeomancyOverview.init({ surface: "app" });</script>
 *
 * Feeding the client the current cast (any one of these; otherwise the panel
 * offers a file picker / paste box for a reading.json pack):
 *   GeomancyOverview.setPack(() => currentReadingJson);  // function or object
 *   window.__geomancyPack = pack;                        // global, re-read on demand
 *   addEventListener("geomancy:pack", e => ...)          // your side dispatches it
 */
(function () {
  "use strict";
  if (window.GeomancyOverview) return; // idempotent

  var LS_ENABLED = "geomancy.overview.enabled";
  var LS_URL = "geomancy.overview.workerUrl";
  var LS_CACHE = "geomancy.overview.cache";
  var LS_MODE = "geomancy.overview.mode"; // "unified" (default) | "audited"
  var CACHE_MAX = 8;

  var state = {
    enabled: false,
    url: "",
    mode: "unified",
    packFn: null,
    manualPack: null,
    lastCid: null,
    currentCast: null, // {cast_id, markdown, meta, cached}
    surface: "app",
    inited: false,
  };

  /* ------------------------------ helpers ------------------------------ */

  function lsGet(key, dflt) {
    try { var v = localStorage.getItem(key); return v == null ? dflt : JSON.parse(v); }
    catch (e) { return dflt; }
  }
  function lsSet(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) { /* private mode */ }
  }
  function esc(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function $(id) { return document.getElementById(id); }

  function isBlockStart(l) {
    return /^\s{0,3}(#{1,6}\s|```|~~~|>)/.test(l)
      || /^\s{0,3}([-*+]|\d+[.)])\s+/.test(l)
      || /^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(l);
  }

  /* compact markdown renderer — the overview is prose with ## headings */
  function mdToHtml(src) {
    var lines = String(src || "").split(/\r?\n/);
    var html = [], i = 0;
    function inline(s) {
      s = esc(s);
      var codes = [];
      s = s.replace(/`([^`]+)`/g, function (m, c) { codes.push(c); return "\u0000" + (codes.length - 1) + "\u0000"; });
      s = s.replace(/\[([^\]]+)\]\(([^)\s]+)[^)]*\)/g, function (m, t, u) {
        return /^(javascript|data):/i.test(u) ? t : '<a href="' + u + '" target="_blank" rel="noopener">' + t + "</a>";
      });
      s = s.replace(/\*\*\*([^*]+)\*\*\*/g, "<strong><em>$1</em></strong>");
      s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
      s = s.replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>");
      s = s.replace(/(^|[\s(])_([^_\s][^_]*)_/g, "$1<em>$2</em>");
      s = s.replace(/\u0000(\d+)\u0000/g, function (m, k) { return "<code>" + codes[+k] + "</code>"; });
      return s;
    }
    while (i < lines.length) {
      var line = lines[i];
      if (/^\s*$/.test(line)) { i++; continue; }
      var f = line.match(/^\s{0,3}(`{3,}|~{3,})\s*(\S*)/);
      if (f) {
        var fc = f[1][0], buf = [];
        i++;
        while (i < lines.length && lines[i].trim().indexOf(fc.repeat(3)) !== 0) { buf.push(lines[i]); i++; }
        i++;
        html.push("<pre><code>" + esc(buf.join("\n")) + "</code></pre>");
        continue;
      }
      var h = line.match(/^\s{0,3}(#{1,6})\s+(.*)$/);
      if (h) {
        var l = Math.min(h[1].length, 6);
        html.push("<h" + l + ">" + inline(h[2]) + "</h" + l + ">");
        i++; continue;
      }
      if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) { html.push("<hr>"); i++; continue; }
      if (/^\s{0,3}>/.test(line)) {
        var qb = [];
        while (i < lines.length && /^\s{0,3}>/.test(lines[i])) { qb.push(lines[i].replace(/^\s{0,3}>\s?/, "")); i++; }
        html.push("<blockquote>" + mdToHtml(qb.join("\n")) + "</blockquote>");
        continue;
      }
      if (/^\s{0,3}([-*+]|\d+[.)])\s+/.test(line)) {
        var items = [];
        while (i < lines.length) {
          var m = lines[i].match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
          if (!m) break;
          items.push({ ind: m[1].length, ord: /\d/.test(m[2]), txt: m[3] });
          i++;
          while (i < lines.length && /^\s{2,}\S/.test(lines[i])) { items[items.length - 1].txt += " " + lines[i].trim(); i++; }
        }
        var out = "", k = 0;
        while (k < items.length) {
          var ord = items[k].ord, run = [];
          while (k < items.length && items[k].ord === ord) { run.push(items[k]); k++; }
          out += (ord ? "<ol>" : "<ul>") + run.map(function (it) {
            return '<li style="margin-left:' + (Math.min(it.ind, 6) * 0.5) + 'em">' + inline(it.txt) + "</li>";
          }).join("") + (ord ? "</ol>" : "</ul>");
        }
        html.push(out);
        continue;
      }
      var pb = [line]; i++;
      while (i < lines.length && !/^\s*$/.test(lines[i]) && !isBlockStart(lines[i])) { pb.push(lines[i]); i++; }
      html.push("<p>" + inline(pb.join(" ")) + "</p>");
    }
    return html.join("\n");
  }

  /* cast-id: mirrors engine/overview.py cast_id() and worker/overview.js canon() */
  function canon(v) {
    if (v === undefined || v === null) return "null";
    if (Array.isArray(v)) return "[" + v.map(canon).join(",") + "]";
    if (typeof v === "object") {
      return "{" + Object.keys(v).sort().map(function (k) {
        return JSON.stringify(k) + ":" + canon(v[k]);
      }).join(",") + "}";
    }
    return JSON.stringify(v);
  }
  function castId(pack) {
    if (!pack || !Array.isArray(pack.chart)) return Promise.resolve(null);
    var court = pack.court || {};
    var core = {
      input: pack.input || {},
      chart: pack.chart || [],
      court: {
        right_witness: court.right_witness != null ? court.right_witness : null,
        left_witness: court.left_witness != null ? court.left_witness : null,
        judge: court.judge != null ? court.judge : null,
        judge_points: court.judge_points != null ? court.judge_points : null,
      },
    };
    if (!window.crypto || !crypto.subtle) return Promise.resolve(null); // non-secure context
    return crypto.subtle.digest("SHA-256", new TextEncoder().encode(canon(core)))
      .then(function (buf) {
        return Array.prototype.map.call(new Uint8Array(buf), function (b) {
          return b.toString(16).padStart(2, "0");
        }).join("").slice(0, 16);
      })
      .catch(function () { return null; });
  }

  /* ------------------------------- cache ------------------------------- */

  /* Cache is keyed per (cast, mode). v1 stored entries under the bare cast id —
     those were unified readings, so they are adopted (not discarded) on first read. */
  function cacheKey(cid, mode) { return cid + ":" + (mode === "audited" ? "audited" : "unified"); }
  function cacheGet(cid, mode) {
    if (!cid) return null;
    var c = lsGet(LS_CACHE, {});
    var k = cacheKey(cid, mode);
    if (c[k]) return c[k];
    if (mode !== "audited" && c[cid]) {
      c[k] = c[cid];
      delete c[cid];
      lsSet(LS_CACHE, c);
      return c[k];
    }
    return null;
  }
  function cachePut(cid, mode, entry) {
    if (!cid) return;
    var c = lsGet(LS_CACHE, {});
    c[cacheKey(cid, mode)] = entry;
    delete c[cid]; // retire any v1 entry for this cast
    var keys = Object.keys(c);
    if (keys.length > CACHE_MAX) {
      keys.sort(function (a, b) { return (c[a].ts || 0) - (c[b].ts || 0); });
      keys.slice(0, keys.length - CACHE_MAX).forEach(function (k) { delete c[k]; });
    }
    lsSet(LS_CACHE, c);
  }

  /* -------------------------------- pack ------------------------------- */

  function currentPack() {
    try {
      if (typeof state.packFn === "function") {
        var p = state.packFn();
        if (p && typeof p.then === "function") return null; // async hook: use event/global
        if (p) return p;
      }
      if (state.manualPack) return state.manualPack;
      if (window.__geomancyPack) return window.__geomancyPack;
    } catch (e) { /* a broken host hook must never take the page down */ }
    return null;
  }
  function packOk(p) { return !!(p && typeof p === "object" && Array.isArray(p.chart)); }

  /* ------------------------------ network ------------------------------ */

  function api(path, opts) {
    var ctrl = new AbortController();
    var t = setTimeout(function () { ctrl.abort(); }, 240000);
    opts = opts || {};
    opts.signal = ctrl.signal;
    return fetch(state.url.replace(/\/+$/, "") + path, opts)
      .then(function (r) {
        clearTimeout(t);
        return r.json().catch(function () { return { error: "bad_json", status: r.status }; })
          .then(function (j) { return { status: r.status, body: j }; });
      })
      .catch(function (e) {
        clearTimeout(t);
        return { status: 0, body: { error: "network", message: String((e && e.message) || e) } };
      });
  }

  /* ------------------------------- UI ------------------------------- */

  var CSS = [
    "#go-pill{position:fixed;right:14px;bottom:14px;z-index:9998;background:#241f1a;color:#e8ddca;",
    "border:1px solid #4a3f33;border-radius:999px;padding:8px 14px;font:600 12.5px/1 system-ui,sans-serif;",
    "cursor:pointer;box-shadow:0 2px 10px rgba(0,0,0,.35);user-select:none}",
    "#go-pill.off{opacity:.62;font-weight:400}",
    "#go-panel{position:fixed;right:14px;bottom:58px;z-index:9999;width:min(430px,calc(100vw - 28px));",
    "max-height:min(76vh,640px);display:flex;flex-direction:column;background:#1c1915;color:#e8ddca;",
    "border:1px solid #4a3f33;border-radius:14px;box-shadow:0 8px 34px rgba(0,0,0,.5);",
    "font:13.5px/1.5 system-ui,-apple-system,sans-serif}",
    "#go-panel[hidden]{display:none}",
    "#go-head{display:flex;align-items:center;justify-content:space-between;padding:12px 16px;",
    "border-bottom:1px solid #352c22;font-weight:700;font-size:14px}",
    "#go-close{background:none;border:none;color:#a2937d;font-size:20px;cursor:pointer;line-height:1}",
    "#go-body{padding:12px 16px 14px;overflow-y:auto}",
    ".go-row{margin-bottom:10px}",
    ".go-switch{display:flex;align-items:center;gap:9px;cursor:pointer;font-weight:600}",
    ".go-switch input{width:17px;height:17px;accent-color:#c98a4b;cursor:pointer}",
    ".go-modes{display:flex;gap:16px;align-items:center;font-size:12.5px;color:#d8c9ae;flex-wrap:wrap}",
    ".go-modes label{display:flex;gap:6px;align-items:center;cursor:pointer}",
    ".go-modes input{accent-color:#c98a4b;cursor:pointer}",
    "#go-modehint{color:#8d7f6a;font-size:11px;line-height:1.45;margin:-4px 0 10px}",
    "#go-url{width:100%;box-sizing:border-box;background:#141210;color:#e8ddca;border:1px solid #3d3428;",
    "border-radius:8px;padding:8px 10px;font-size:12px}",
    ".go-btn{background:#2b251d;color:#e8ddca;border:1px solid #4a3f33;border-radius:8px;",
    "padding:7px 12px;font-size:12.5px;cursor:pointer;margin:0 6px 6px 0}",
    ".go-btn:hover{border-color:#c98a4b}",
    ".go-btn.primary{background:#c98a4b;border-color:#c98a4b;color:#1c1207;font-weight:700}",
    ".go-btn[disabled]{opacity:.45;cursor:not-allowed}",
    "#go-packstate{display:block;color:#a2937d;font-size:12px;margin-bottom:6px}",
    "#go-pastearea{width:100%;box-sizing:border-box;height:110px;background:#141210;color:#c9d4e3;",
    "border:1px solid #3d3428;border-radius:8px;padding:8px;font:11.5px/1.45 ui-monospace,Menlo,monospace}",
    "#go-status{padding:8px 10px;border-radius:8px;background:#241f1a;border:1px solid #3d3428;",
    "font-size:12.5px;color:#d8c9ae}",
    "#go-status.err{border-color:#8a4b3a;color:#e8a58a}",
    "#go-out{border:1px solid #352c22;border-radius:10px;padding:12px 14px;background:#171410;",
    "max-height:44vh;overflow-y:auto}",
    "#go-out h2{font-size:15px;margin:.9em 0 .35em;color:#e5c07b}",
    "#go-out h2:first-child{margin-top:0}",
    "#go-out h3{font-size:13.5px;margin:.8em 0 .3em}",
    "#go-out p{margin:.55em 0}",
    "#go-out code{background:#141210;border:1px solid #352c22;border-radius:4px;padding:0 4px;font-size:.88em}",
    "#go-out pre{background:#141210;border:1px solid #352c22;border-radius:8px;padding:10px;overflow-x:auto}",
    "#go-out blockquote{border-left:3px solid #c98a4b;margin:.8em 0;padding:.1em 0 .1em .9em;color:#b3a488}",
    "#go-meta{color:#a2937d;font-size:11.5px;margin:8px 0 0}",
    "#go-notice{color:#8d7f6a;font-size:11px;line-height:1.5;margin-top:12px;border-top:1px solid #352c22;padding-top:9px}",
    "@media(max-width:560px){#go-panel{right:0;left:0;bottom:0;width:100%;max-height:78vh;",
    "border-radius:14px 14px 0 0}#go-pill{bottom:10px;right:10px}}",
  ].join("\n");

  function buildDom() {
    var style = document.createElement("style");
    style.textContent = CSS;
    document.head.appendChild(style);

    var pill = document.createElement("div");
    pill.id = "go-pill";
    pill.setAttribute("role", "button");
    pill.setAttribute("tabindex", "0");
    pill.title = "Optional AI overview — toggle inside";
    document.body.appendChild(pill);

    var panel = document.createElement("div");
    panel.id = "go-panel";
    panel.hidden = true;
    panel.innerHTML =
      '<div id="go-head"><span>Unified Overview <span style="font-weight:400;color:#a2937d">(AI)</span></span>' +
      '<button id="go-close" aria-label="close">×</button></div>' +
      '<div id="go-body">' +
      '<label class="go-row go-switch"><input type="checkbox" id="go-enabled">' +
      "<span>Enable AI overview</span></label>" +
      '<div class="go-row go-modes" id="go-modesrow" hidden>' +
      '<label><input type="radio" name="go-mode" value="unified"> Unified reading</label>' +
      '<label><input type="radio" name="go-mode" value="audited"> Audited reading (cited)</label>' +
      "</div>" +
      '<div id="go-modehint" hidden></div>' +
      '<div class="go-row" id="go-urlrow"><input id="go-url" placeholder="Worker URL — https://….workers.dev" spellcheck="false"> ' +
      '<button class="go-btn" id="go-save">Save</button></div>' +
      '<div class="go-row"><span id="go-packstate">No cast loaded.</span>' +
      '<button class="go-btn" id="go-file">Load reading.json…</button>' +
      '<button class="go-btn" id="go-pastebtn">Paste JSON</button>' +
      '<input type="file" id="go-fileinput" accept=".json,application/json" hidden></div>' +
      '<div class="go-row" id="go-pasterow" hidden><textarea id="go-pastearea" spellcheck="false" placeholder="paste a reading.json grounding pack here"></textarea>' +
      '<button class="go-btn" id="go-pasteuse">Use this pack</button></div>' +
      '<div class="go-row" id="go-status" hidden></div>' +
      '<div class="go-row" id="go-actions" hidden>' +
      '<button class="go-btn primary" id="go-gen">Generate overview</button>' +
      '<button class="go-btn" id="go-regen">Regenerate</button></div>' +
      '<div id="go-out" hidden></div>' +
      '<div id="go-notice">AI synthesis of the computed reading — optional, never part of the ' +
      "source-cited output. Pick a voice: Unified fuses everything into one meaning; Audited cites " +
      "every claim to the pack and surfaces disagreements. Nothing is sent until you tap Generate. " +
      "Results are cached on this device and then re-read for free. Each cast can be generated at " +
      "most twice across both voices; the service also keeps a small weekly budget.</div>" +
      "</div>";
    document.body.appendChild(panel);

    pill.addEventListener("click", togglePanel);
    pill.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); togglePanel(); } });
    $("go-close").addEventListener("click", function () { panel.hidden = true; });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") panel.hidden = true; });

    $("go-enabled").addEventListener("change", function (e) {
      state.enabled = e.target.checked;
      lsSet(LS_ENABLED, state.enabled);
      paintPill();
      if (state.enabled) { saveUrl(); refresh(); } else { hideOutput(); setStatus(""); }
    });
    $("go-save").addEventListener("click", function () { saveUrl(); refresh(); });
    $("go-url").addEventListener("change", saveUrl);
    $("go-file").addEventListener("click", function () { $("go-fileinput").click(); });
    $("go-fileinput").addEventListener("change", function (e) {
      var file = e.target.files && e.target.files[0];
      if (!file) return;
      file.text().then(function (txt) {
        try {
          var p = JSON.parse(txt);
          if (!packOk(p)) throw new Error("not a reading.json pack (needs a chart array)");
          state.manualPack = p;
          setStatus("Loaded " + file.name + ".");
          refresh();
        } catch (err) { setStatus("Could not use that file: " + err.message, true); }
      });
      e.target.value = "";
    });
    $("go-pastebtn").addEventListener("click", function () { $("go-pasterow").hidden = !$("go-pasterow").hidden; });
    $("go-pasteuse").addEventListener("click", function () {
      try {
        var p = JSON.parse($("go-pastearea").value);
        if (!packOk(p)) throw new Error("not a reading.json pack (needs a chart array)");
        state.manualPack = p;
        $("go-pasterow").hidden = true;
        setStatus("Using pasted pack.");
        refresh();
      } catch (err) { setStatus("Could not parse that JSON: " + err.message, true); }
    });
    $("go-gen").addEventListener("click", function () { generate(false); });
    $("go-regen").addEventListener("click", function () {
      if (confirm("Regenerating spends one of this cast's two generations (shared across both voices). Continue?")) generate(true);
    });
    Array.prototype.forEach.call(document.querySelectorAll('input[name="go-mode"]'), function (r) {
      r.addEventListener("change", function () {
        if (!r.checked) return;
        state.mode = r.value === "audited" ? "audited" : "unified";
        lsSet(LS_MODE, state.mode);
        paintMode();
        hideOutput();
        setStatus("");
        if (state.enabled) refresh();
      });
    });
  }

  function paintPill() {
    var pill = $("go-pill");
    if (!pill) return;
    pill.classList.toggle("off", !state.enabled);
    pill.textContent = state.enabled ? "◈ Overview" : "AI overview · off";
    var cb = $("go-enabled");
    if (cb) cb.checked = state.enabled;
    var mr = $("go-modesrow"), mh = $("go-modehint");
    if (mr) mr.hidden = !state.enabled;
    if (mh) mh.hidden = !state.enabled;
    paintMode();
  }

  function paintMode() {
    Array.prototype.forEach.call(document.querySelectorAll('input[name="go-mode"]'), function (r) {
      r.checked = r.value === state.mode;
    });
    var hint = $("go-modehint");
    if (hint) {
      hint.textContent = state.mode === "audited"
        ? "Audited: every claim cited to the pack, disagreements surfaced, citations auto-checked by the service."
        : "Unified: one fused meaning, no citations — declared gaps kept honest.";
    }
  }

  function togglePanel() {
    var panel = $("go-panel");
    panel.hidden = !panel.hidden;
    if (!panel.hidden) { paintPill(); refresh(); }
  }

  function setStatus(msg, isErr) {
    var el = $("go-status");
    el.hidden = !msg;
    el.className = "go-row" + (isErr ? " err" : "");
    el.textContent = msg || "";
  }

  function hideOutput() {
    $("go-out").hidden = true;
    $("go-actions").hidden = true;
    state.currentCast = null;
  }

  function saveUrl() {
    var v = $("go-url").value.trim();
    if (v && !/^https?:\/\//i.test(v)) { setStatus("Worker URL must start with http(s)://", true); return; }
    state.url = v;
    lsSet(LS_URL, v);
    setStatus(v ? "" : "Set the Worker URL first (see worker/README.md).");
  }

  function renderCast(c) {
    state.currentCast = c;
    var out = $("go-out");
    out.hidden = false;
    out.innerHTML = mdToHtml(c.markdown);
    var meta = c.meta || {};
    var m = document.createElement("div");
    m.id = "go-meta";
    m.textContent = "cast " + (c.cast_id || "?") +
      (meta.mode ? " · " + meta.mode : "") +
      (meta.generated_at ? " · " + meta.generated_at.replace("T", " ").slice(0, 16) + " UTC" : "") +
      (meta.words ? " · " + meta.words + " words" : "") +
      (meta.citations
        ? " · " + meta.citations.length + " cited" +
          (meta.citations_unresolved && meta.citations_unresolved.length
            ? " (" + meta.citations_unresolved.length + " unresolved)" : "")
        : "") +
      (c.cached ? " · cached" : "");
    out.appendChild(m);
    $("go-actions").hidden = false;
    $("go-gen").hidden = true;
    $("go-regen").hidden = false;
    $("go-regen").textContent = "Regenerate (spends quota)";
  }

  /* ------------------------------- flows ------------------------------- */

  function refresh() {
    if (!state.enabled || !state.url) {
      $("go-packstate").textContent = !state.enabled
        ? "Overview is off — nothing is sent."
        : "Set the Worker URL first.";
      hideOutput();
      return;
    }
    var pack = currentPack();
    if (!packOk(pack)) {
      $("go-packstate").textContent = "No cast loaded — cast in the app, or load/paste a reading.json pack.";
      hideOutput();
      return;
    }
    $("go-packstate").textContent = "Cast loaded" +
      ((pack.input && pack.input.topic) ? " · topic: " + pack.input.topic : "") + ".";
    castId(pack).then(function (cid) {
      state.lastCid = cid;
      var mode = state.mode;
      var local = cacheGet(cid, mode);
      if (local) { renderCast({ cast_id: cid, markdown: local.markdown, meta: local.meta, cached: true }); }
      if (!cid) {
        // no crypto.subtle (non-secure context): server computes the id on generate
        $("go-actions").hidden = false;
        $("go-gen").hidden = false;
        $("go-regen").hidden = true;
        if (!local) setStatus("This browser context cannot compute cast ids; tap Generate to fetch one.");
        return;
      }
      // free cache lookup on the Worker (no quota, no model call)
      setStatus("Checking for a stored " + mode + " overview…");
      api("/overview?cast=" + encodeURIComponent(cid) + "&mode=" + mode).then(function (r) {
        if (!state.enabled || state.mode !== mode) return; // toggled off / voice switched mid-flight
        if (r.status === 200 && r.body && r.body.found) {
          var entry = { markdown: r.body.markdown, meta: r.body.meta, ts: Date.now() };
          cachePut(cid, r.body.mode || mode, entry);
          renderCast({ cast_id: cid, markdown: entry.markdown, meta: entry.meta, cached: true });
          setStatus("");
        } else if (!local) {
          $("go-actions").hidden = false;
          $("go-gen").hidden = false;
          $("go-regen").hidden = true;
          setStatus(r.status === 404 || (r.body && r.body.found === false)
            ? "No " + mode + " overview stored for this cast yet. Generate one (spends quota — at most twice per cast across both voices)."
            : "Could not check the service: " + ((r.body && r.body.message) || r.body.error || "HTTP " + r.status), true);
        }
      });
    });
  }

  function generate(force) {
    if (!state.enabled) { setStatus("Overview is turned off.", true); return; }
    if (!state.url) { setStatus("Set the Worker URL first.", true); return; }
    var pack = currentPack();
    if (!packOk(pack)) { setStatus("No cast to generate from — load a pack first.", true); return; }
    var reqMode = state.mode;
    setStatus(force ? "Regenerating — this spends one of the cast's two generations…"
                    : "Generating — the model may take up to a minute…");
    $("go-gen").disabled = true;
    $("go-regen").disabled = true;
    api("/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pack: pack, mode: reqMode, force: !!force }),
    }).then(function (r) {
      $("go-gen").disabled = false;
      $("go-regen").disabled = false;
      if (!state.enabled) return;
      var b = r.body || {};
      if (r.status === 200 && b.found) {
        var wmode = b.mode || (b.meta && b.meta.mode) || "unified";
        var entry = { markdown: b.markdown, meta: b.meta, ts: Date.now() };
        cachePut(b.cast_id, wmode, entry);
        renderCast({ cast_id: b.cast_id, markdown: b.markdown, meta: b.meta, cached: false });
        if (reqMode === "audited" && wmode === "unified" && !b.mode && !(b.meta && b.meta.mode)) {
          setStatus("Note: this Worker returned a unified reading — redeploy worker/overview.js to enable the audited voice.", true);
        } else {
          setStatus("");
        }
        return;
      }
      if (r.status === 429) {
        setStatus((b.message || "Limit reached.") + (b.reason === "weekly"
          ? " The weekly budget resets Monday (UTC)." : ""), true);
        return;
      }
      setStatus("Generation failed: " + (b.message || b.error || "HTTP " + r.status), true);
    });
  }

  /* -------------------------------- init -------------------------------- */

  function init(opts) {
    if (state.inited) return;
    state.inited = true;
    opts = opts || {};
    state.surface = opts.surface || "app";
    state.enabled = lsGet(LS_ENABLED, false) === true; // OFF unless explicitly enabled
    state.url = lsGet(LS_URL, "") || "";
    state.mode = lsGet(LS_MODE, "unified") === "audited" ? "audited" : "unified";
    if (opts.mode === "audited" || opts.mode === "unified") {
      state.mode = opts.mode;
      lsSet(LS_MODE, state.mode);
    }
    if (opts.pack) state.packFn = opts.pack;

    buildDom();
    paintPill();
    $("go-url").value = state.url;

    addEventListener("geomancy:pack", function (e) {
      if (e && e.detail) { state.manualPack = e.detail; if (state.enabled) refresh(); }
    });
  }

  window.GeomancyOverview = {
    init: init,
    setPack: function (fn) { state.packFn = fn; if (state.enabled && state.inited) refresh(); },
    enable: function (on) {
      state.enabled = on !== false;
      lsSet(LS_ENABLED, state.enabled);
      paintPill();
    },
    isEnabled: function () { return state.enabled; },
    getMode: function () { return state.mode; },
    setMode: function (m) {
      state.mode = m === "audited" ? "audited" : "unified";
      lsSet(LS_MODE, state.mode);
      paintMode();
      hideOutput();
      if (state.enabled && state.inited) refresh();
    },
    setWorkerUrl: function (u) {
      state.url = String(u || "").trim();
      lsSet(LS_URL, state.url);
      if ($("go-url")) $("go-url").value = state.url;
    },
  };
})();
