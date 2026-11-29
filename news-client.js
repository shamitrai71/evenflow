/**
 * evenflow — news-client.js
 * Fetches filings + headlines through /.netlify/functions/news, caches them in the browser,
 * tracks what you have already seen, and renders item lists. No server-side storage.
 */
(function (root) {
  "use strict";
  var AK = "evenflow_news_ai", CK = "evenflow_news_cache", SK = "evenflow_news_seen", BK = "evenflow_bse_codes", NK = "evenflow_names", TTL = 30 * 60 * 1000;
  var mem = {};
  function get(k) { try { var v = localStorage.getItem(k); return v == null ? (mem[k] || null) : v; } catch (e) { return mem[k] || null; } }
  function set(k, v) { mem[k] = v; try { localStorage.setItem(k, v); } catch (e) {} }
  function obj(k) { try { return JSON.parse(get(k) || "{}") || {}; } catch (e) { return {}; } }
  function esc(s) { return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
  function norm(sym) { sym = String(sym || "").trim().toUpperCase(); return sym && sym.indexOf(".") < 0 ? sym + ".NS" : sym; }
  var RANK = { high: 3, medium: 2, low: 1 };

  /* ── company names (used for the news search) ── */
  function saveNames(list) {                         // list: [{sym,name}]
    var m = obj(NK), n = 0;
    list.forEach(function (x) { if (x && x.sym && x.name && m[x.sym] !== x.name) { m[x.sym] = x.name; n++; } });
    if (n) set(NK, JSON.stringify(m));
  }
  function nameFor(sym) {
    var n = obj(NK)[norm(sym)] || "";
    return n.replace(/\b(limited|ltd\.?)\b/ig, "").replace(/\s+/g, " ").trim();
  }

  /* ── BSE code overrides ── */
  function bseCode(sym) { return obj(BK)[norm(sym)] || ""; }
  function setBseCode(sym, code) { var m = obj(BK); if (/^\d{5,6}$/.test(code)) m[norm(sym)] = code; else delete m[norm(sym)]; set(BK, JSON.stringify(m)); }

  /* ── fetching + cache ── */
  function cached(sym) { return obj(CK)[norm(sym)] || null; }
  function itemsFor(sym) { var c = cached(sym); return c ? c.items : []; }
  async function fetchFor(sym, o) {
    o = o || {}; sym = norm(sym);
    var c = cached(sym);
    if (c && !o.force && Date.now() - c.t < TTL) return c;
    var url = "/.netlify/functions/news?symbol=" + encodeURIComponent(sym) + "&days=" + (o.days || 14);
    var nm = nameFor(sym); if (nm) url += "&name=" + encodeURIComponent(nm);
    var bc = bseCode(sym); if (bc) url += "&bse=" + bc;
    var r = await fetch(url), d;
    try { d = await r.json(); } catch (e) { throw new Error(r.status === 404 ? "News function not deployed (works on the Netlify site only)" : "Bad response " + r.status); }
    if (!r.ok) throw new Error(d.error || "HTTP " + r.status);
    var all = obj(CK); all[sym] = { t: Date.now(), items: (d.items || []).slice(0, 40), warnings: d.warnings || [] };
    set(CK, JSON.stringify(all));
    return all[sym];
  }
  /** Fetch many symbols with a small pool. onEach(sym, entryOrNull, error) after each one. */
  async function prefetch(symbols, o) {
    o = o || {}; var list = symbols.map(norm).slice(0, o.max || 25), i = 0, done = 0, errs = 0, fatal = null;
    async function worker() {
      while (i < list.length && !fatal) {
        var s = list[i++];
        try { var e = await fetchFor(s, o); done++; if (o.onEach) o.onEach(s, e, null, done + errs, list.length); }
        catch (err) { errs++; if (/not deployed/.test(err.message)) fatal = err; if (o.onEach) o.onEach(s, null, err, done + errs, list.length); }
      }
    }
    var ws = []; for (var k = 0; k < (o.concurrency || 3); k++) ws.push(worker());
    await Promise.all(ws);
    return { done: done, errors: errs, total: list.length, fatal: fatal };
  }

  /* ── seen / new ── */
  function seenAt(sym) { return obj(SK)[norm(sym)] || null; }
  function markSeen(sym) { var m = obj(SK); m[norm(sym)] = new Date().toISOString(); set(SK, JSON.stringify(m)); }
  function markAllSeen(syms) { var m = obj(SK), t = new Date().toISOString(); syms.forEach(function (s) { m[norm(s)] = t; }); set(SK, JSON.stringify(m)); }
  function isNew(item, since) {                      // since: ISO string or null (never seen -> last 48h counts as new)
    var cut = since || new Date(Date.now() - 48 * 3600e3).toISOString();
    return item.time > cut;
  }
  function newCount(sym, minImp) {
    var since = seenAt(sym), min = RANK[minImp || "medium"];
    return itemsFor(sym).filter(function (x) { return RANK[x.importance] >= min && isNew(x, since); }).length;
  }

  /** key-event tally for one stock over the last `days`: {key, neg, pos, unsummarised, negItems} (sentiment only for items already summarised) */
  function sentimentSummary(sym, days) {
    var cut = Date.now() - (days || 7) * 864e5, r = { key: 0, neg: 0, pos: 0, unsummarised: 0, negItems: [] };
    itemsFor(sym).forEach(function (x) {
      if (RANK[x.importance] < 3 || new Date(x.time).getTime() < cut) return;
      r.key++; var t = sentimentOf(x);
      if (t === "NEGATIVE") { r.neg++; r.negItems.push(x); } else if (t === "POSITIVE") r.pos++; else if (!t) r.unsummarised++;
    });
    return r;
  }
  /** number of NEW (unseen) medium+ items for a stock that the AI tagged negative */
  function newNegCount(sym) {
    var since = seenAt(sym);
    return itemsFor(sym).filter(function (x) { return RANK[x.importance] >= 2 && isNew(x, since) && sentimentOf(x) === "NEGATIVE"; }).length;
  }

  /* ── rendering ── */
  function safeUrl(u) { return /^https?:\/\//i.test(u || "") ? u : "#"; }
  var DAYFMT = { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" };
  function dayKey(iso) { return new Date(iso).toLocaleDateString("en-CA", DAYFMT); }
  function dayLabel(iso) {
    var k = dayKey(iso), today = dayKey(new Date().toISOString()), yest = dayKey(new Date(Date.now() - 864e5).toISOString());
    var base = new Date(iso).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short" });
    return k === today ? "Today · " + base : k === yest ? "Yesterday · " + base : base;
  }
  function timeLabel(iso) { return new Date(iso).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false }); }

  /* ── AI one-line summary + sentiment (headline-based; cached per item id in this browser) ── */
  var AI_KEEP = 800, AI_BATCH = 15;
  function aiFor(id) { return obj(AK)[id] || null; }
  function saveAi(results) {
    var m = obj(AK), now = Date.now();
    Object.keys(results).forEach(function (id) { m[id] = { s: results[id].summary, t: results[id].sentiment, at: now }; });
    var keys = Object.keys(m);
    if (keys.length > AI_KEEP) keys.sort(function (a, b) { return m[a].at - m[b].at; }).slice(0, keys.length - AI_KEEP).forEach(function (k) { delete m[k]; });
    set(AK, JSON.stringify(m));
  }
  /** items: [{id, symbol, source, category, title, time}] (those already summarised are skipped).
   *  opts.onProgress(done,total). Returns {done, failed, error?, unavailable?} */
  async function summarize(items, opts) {
    opts = opts || {};
    var todo = items.filter(function (it) { return it.id && !aiFor(it.id); }), done = 0, failed = 0, err = null;
    var key = ""; try { key = localStorage.getItem("evenflow_access_key") || ""; } catch (e) {}
    for (var i = 0; i < todo.length; i += AI_BATCH) {
      var group = todo.slice(i, i + AI_BATCH);
      try {
        var headers = { "Content-Type": "application/json" }; if (key) headers["x-evenflow-key"] = key;
        var r = await fetch("/.netlify/functions/summarize-news", { method: "POST", headers: headers, body: JSON.stringify({ items: group.map(function (g) {
          return { id: g.id, symbol: g.symbol, company: nameFor(g.symbol), source: g.source, category: g.category, title: g.title, time: g.time }; }) }) });
        var d = await r.json().catch(function () { return {}; });
        if (!r.ok) { err = d.error || "HTTP " + r.status; failed += todo.length - i; break; }
        saveAi(d.results || {});
        var got = Object.keys(d.results || {}).length; done += got; failed += group.length - got;
      } catch (e) { err = e.message || String(e); failed += todo.length - i; break; }
      if (opts.onProgress) opts.onProgress(Math.min(i + AI_BATCH, todo.length), todo.length);
    }
    return { done: done, failed: failed, error: err, requested: todo.length };
  }
  function sentimentOf(it) { var a = aiFor(it.id); return a ? a.t : null; }

  /** items: [{symbol?, ...item}]; opts: {showSymbol, seenMap:{sym:iso|null}} */
  function renderItems(items, opts) {
    opts = opts || {};
    if (!items.length) return "<div class='muted' style='padding:14px 0'>Nothing to show for these filters.</div>";
    var out = "", lastDay = "";
    items.forEach(function (it) {
      var dk = dayKey(it.time);
      if (dk !== lastDay) { out += "<div class='news-day'>" + esc(dayLabel(it.time)) + "</div>"; lastDay = dk; }
      var sym = it.symbol, fresh = isNew(it, opts.seenMap ? opts.seenMap[sym] : opts.since);
      out += "<div class='news-row imp-" + esc(it.importance) + "'>" +
        "<div class='news-time'>" + timeLabel(it.time) + (fresh ? "<span class='news-new' title='New since you last marked as seen'></span>" : "") + "</div>" +
        "<div class='news-main'>" +
          "<div class='news-top'>" +
            (opts.showSymbol && sym ? "<a class='news-sym' href='research.html?symbol=" + encodeURIComponent(sym) + "'>" + esc(sym.replace(/\.(NS|BO)$/, "")) + "</a>" : "") +
            (it.tags || []).map(function (t) { return "<span class='news-tag'>" + esc(t) + "</span>"; }).join("") +
          "</div>" +
          "<a class='news-title' href='" + esc(safeUrl(it.url)) + "' target='_blank' rel='noopener noreferrer'>" + esc(it.title) + "</a>" +
          aiLine(it) +
          "<div class='news-meta'>" + esc(it.source) + (it.category && it.category !== it.source ? " · " + esc(it.category) : "") + "</div>" +
        "</div></div>";
    });
    return out;
  }
  function aiLine(it) {
    var a = aiFor(it.id); if (!a) return "";
    var cls = a.t === "POSITIVE" ? "pos" : a.t === "NEGATIVE" ? "neg" : "neu", ic = a.t === "POSITIVE" ? "&#9650; Positive" : a.t === "NEGATIVE" ? "&#9660; Negative" : "&#9679; Neutral";
    return "<div class='news-ai'><span class='ai-tag " + cls + "'>" + ic + "</span> " + esc(a.s) + "</div>";
  }
  /** apply filters. f: {days, minImp: 'high'|'medium'|'low', sources:{BSE:true,...}} */
  function filter(items, f) {
    var cut = Date.now() - (f.days || 7) * 864e5, min = RANK[f.minImp || "medium"];
    return items.filter(function (x) { return new Date(x.time).getTime() >= cut && RANK[x.importance] >= min && (!f.sources || f.sources[x.source] !== false) &&
      (!f.sentiment || f.sentiment === "all" || sentimentOf(x) === f.sentiment); })
                .sort(function (a, b) { return a.time < b.time ? 1 : -1; });
  }
  function warningsFor(syms) {
    var w = {};
    syms.forEach(function (s) { var c = cached(s); if (c) c.warnings.forEach(function (m) { var k = m.split(":")[0]; (w[k] = w[k] || []).push(s.replace(/\.NS$/, "") + " (" + m.replace(/^[^:]+:\s*/, "") + ")"); }); });
    return w;
  }

  root.EFNews = { norm: norm, saveNames: saveNames, nameFor: nameFor, bseCode: bseCode, setBseCode: setBseCode, cached: cached, itemsFor: itemsFor,
    fetchFor: fetchFor, prefetch: prefetch, seenAt: seenAt, markSeen: markSeen, markAllSeen: markAllSeen, isNew: isNew, newCount: newCount,
    renderItems: renderItems, aiFor: aiFor, summarize: summarize, sentimentOf: sentimentOf, sentimentSummary: sentimentSummary, newNegCount: newNegCount, filter: filter, warningsFor: warningsFor, esc: esc };
})(window);
