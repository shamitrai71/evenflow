/**
 * evenflow — market-data.js
 * One place that fetches candles and turns them into a decorated signal.
 * Source order:  Kite Connect (if logged in today)  ->  Netlify Yahoo function  ->  public CORS proxies.
 * Requires engine.js, research-store.js, kite-client.js.
 */
(function (root) {
  "use strict";
  var CACHE_TTL = 3 * 60 * 1000, MAX_CONCURRENT = 4;
  var cache = {};

  /* ── public CORS proxies (last resort) ── */
  var PROXIES = [
    function (ep) { return "https://corsproxy.io/?" + encodeURIComponent(ep); },
    function (ep) { return "https://api.allorigins.win/raw?url=" + encodeURIComponent(ep); },
    function (ep) { return "https://api.codetabs.com/v1/proxy?quest=" + encodeURIComponent(ep); }
  ];
  var health = PROXIES.map(function () { return { fails: 0, lastFail: 0 }; });
  function sortedProxies() {
    return PROXIES.map(function (fn, i) { return { fn: fn, i: i }; }).sort(function (a, b) {
      var ca = Date.now() - health[a.i].lastFail > 30000 ? 0 : health[a.i].fails;
      var cb = Date.now() - health[b.i].lastFail > 30000 ? 0 : health[b.i].fails;
      return ca - cb;
    });
  }
  function yahooEp(sym, host, range) {
    return "https://" + host + ".finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(sym) +
           "?interval=1d&range=" + (range || "1y") + "&includePrePost=false&events=div%2Csplit";
  }

  async function getJson(url, timeoutMs) {
    var ctrl = new AbortController(), tid = setTimeout(function () { ctrl.abort(); }, timeoutMs || 9000);
    try {
      var res = await fetch(url, { signal: ctrl.signal });
      if (!res.ok) {
        var err = new Error("HTTP " + res.status); err.status = res.status;
        try { err.json = JSON.parse(await res.text()); } catch (e2) {}   // a JSON error body means the server itself answered
        throw err;
      }
      var text = await res.text(), json;
      try { json = JSON.parse(text); } catch (e) { throw new Error("Invalid JSON"); }
      if (json && typeof json.contents === "string") { try { json = JSON.parse(json.contents); } catch (e) { throw new Error("Wrapped JSON invalid"); } }
      return json;
    } finally { clearTimeout(tid); }
  }
  function validChart(j) { return j && j.chart && j.chart.result && j.chart.result[0]; }

  var fnWorks = null;                                   // null = unknown, false = not deployed (e.g. file:// or no functions)
  async function yahooJson(symbol, range) {
    if (fnWorks !== false) {
      try {
        var j = await getJson("/.netlify/functions/yahoo?symbol=" + encodeURIComponent(symbol) + (range ? "&range=" + range : ""), 12000);
        if (validChart(j)) { fnWorks = true; return j; }
        throw new Error("Empty chart result");
      } catch (e) {
        // The function answered with a JSON error (e.g. Yahoo says "symbol not found"): it IS deployed, so do not fall back to slow public proxies
        if (e.status && e.json) { fnWorks = true; throw e; }
        if (fnWorks === null) fnWorks = false; if (fnWorks) throw e;
      }
    }
    var proxies = sortedProxies(), lastErr = null;
    for (var pi = 0; pi < proxies.length; pi++) {
      var hosts = ["query1", "query2"];
      for (var hi = 0; hi < hosts.length; hi++) {
        try {
          var json = await getJson(proxies[pi].fn(yahooEp(symbol, hosts[hi], range)), 9000);
          if (!validChart(json)) throw new Error("Empty chart result");
          health[proxies[pi].i].fails = 0; return json;
        } catch (e) {
          lastErr = e;
          if (e.name === "AbortError" || /HTTP/.test(e.message || "")) { health[proxies[pi].i].fails++; health[proxies[pi].i].lastFail = Date.now(); }
        }
      }
    }
    throw new Error(lastErr ? lastErr.message : "All proxies failed");
  }

  function parseYahoo(json) {
    var r = json.chart.result[0], ts = r.timestamp || [], q = r.indicators.quote[0], meta = r.meta || {};
    function clean(a) { return (a || []).map(function (v) { return v != null && !isNaN(v) ? v : 0; }); }
    var C = clean(q.close), O = clean(q.open), H = clean(q.high), L = clean(q.low), V = clean(q.volume);
    var seen = {}, candles = [];
    for (var i = 0; i < ts.length; i++) {
      if (!C[i]) continue;
      var d = new Date(ts[i] * 1000).toISOString().split("T")[0];
      if (seen[d]) continue; seen[d] = true;
      candles.push({ time: d, open: +(O[i] || C[i]).toFixed(2), high: +(H[i] || C[i]).toFixed(2),
                     low: +(L[i] || C[i]).toFixed(2), close: +C[i].toFixed(2), volume: V[i] || 0 });
    }
    var lastC = candles.length ? candles[candles.length - 1].close : 0;
    return { candles: candles, price: meta.regularMarketPrice || lastC,
             // Previous session's close = the candle before the latest one. Yahoo's chartPreviousClose is the close BEFORE THE START of the
             // requested range (about a year ago for range=1y), so it must not be used for the day's change.
             prevClose: (candles[candles.length - 2] || {}).close || meta.previousClose || lastC };
  }

  /* ── concurrency limiter for Yahoo path ── */
  var inFlight = 0, queue = [];
  function queued(fn) {
    return new Promise(function (resolve, reject) { queue.push({ fn: fn, resolve: resolve, reject: reject }); drain(); });
  }
  function drain() {
    while (inFlight < MAX_CONCURRENT && queue.length) {
      (function (item) {
        inFlight++;
        item.fn().then(function (v) { inFlight--; item.resolve(v); drain(); }, function (e) { inFlight--; item.reject(e); drain(); });
      })(queue.shift());
    }
  }

  /** returns { signal, candles, ts, source } ; signal is decorated (tech+fund+mgmt+overall) */
  async function fetchSymbol(symbol, opts) {
    opts = opts || {};
    var now = Date.now(), c = cache[symbol];
    if (c && !opts.force && now - c.ts < CACHE_TTL) { root.EFStore.decorate(c.signal); return c; }

    var raw = null, source = "yahoo";
    if (root.EFKite && root.EFKite.enabled()) {
      try { raw = await root.EFKite.fetchOne(symbol); source = "kite"; }
      catch (e) { if (e && e.kiteAuth && opts.onKiteExpired) opts.onKiteExpired(); /* fall through to Yahoo */ }
    }
    if (!raw) raw = parseYahoo(await queued(function () { return yahooJson(symbol); }));

    var tech = root.EF.computeTechnical(raw.candles, { price: raw.price, prevClose: raw.prevClose });
    if (!tech) throw new Error("Not enough history (need 30+ sessions)");
    tech.symbol = symbol; tech.source = source;
    root.EFStore.decorate(tech);
    var res = { signal: tech, candles: raw.candles, ts: now, source: source };
    cache[symbol] = res;
    return res;
  }

  /** Light quote for an index or any symbol: {price, prevClose, pct}. 5-day range keeps it cheap. */
  async function fetchQuote(symbol) {
    var raw = parseYahoo(await queued(function () { return yahooJson(symbol, "5d"); }));
    if (!raw.candles.length || !raw.prevClose) throw new Error("no quote");
    return { price: raw.price, prevClose: raw.prevClose, pct: (raw.price - raw.prevClose) / raw.prevClose * 100 };
  }

  /** Long price history for simulations (Yahoo only; cached 6 h in memory). Returns {dates, closes}. */
  var hist = {};
  async function fetchHistory(symbol, range) {
    var key = symbol + "|" + range, h = hist[key];
    if (h && Date.now() - h.ts < 6 * 3600e3) return h.v;
    var raw = parseYahoo(await queued(function () { return yahooJson(symbol, range || "5y"); }));
    var v = { dates: raw.candles.map(function (c) { return c.time; }), closes: raw.candles.map(function (c) { return c.close; }), candles: raw.candles };
    hist[key] = { ts: Date.now(), v: v }; return v;
  }

  root.EFData = {
    fetchSymbol: fetchSymbol, fetchHistory: fetchHistory, fetchQuote: fetchQuote,
    cached: function (s) { return cache[s] || null; },
    clearCache: function () { cache = {}; }
  };
})(window);
