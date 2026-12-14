/**
 * evenflow — engine.js
 * Pure scoring logic (no DOM, no network). Works in the browser (window.EF)
 * and in Node (module.exports) so it can be unit-tested.
 *
 *  Technical    6 factors x 10 pts = 60 pts  -> normalised to 0-100
 *  Fundamental  ROE 10, ROCE 10, Debt 5, Sales 5, Profit 5, Promoter 5 = 40 pts -> 0-100
 *  Management   AI call analysis, weighted 30/25/20/10/15 -> 0-100
 *  Overall      Tech 45 / Fund 30 / Mgmt 25 (re-normalised over what is available,
 *               so Tech+Fund alone gives the plan's 60/40 blend)
 */
(function (root) {
  "use strict";

  var CONFIG = {
    weights:    { technical: 45, fundamental: 30, management: 25 },
    buyAt:      70,
    sellAt:     35
  };

  /* ───────────── helpers ───────────── */
  function sum(a) { var s = 0; for (var i = 0; i < a.length; i++) s += a[i]; return s; }
  function avg(a) { return a.length ? sum(a) / a.length : 0; }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function r2(v) { return Math.round(v * 100) / 100; }
  function num(v) { if (v === "" || v == null) return null; var n = Number(v); return isFinite(n) ? n : null; }

  /* ───────────── indicators (series) ───────────── */
  function emaSeries(arr, period) {
    var out = new Array(arr.length), k = 2 / (period + 1);
    if (arr.length < period) { for (var z = 0; z < arr.length; z++) out[z] = null; return out; }
    var e = avg(arr.slice(0, period));
    for (var i = 0; i < arr.length; i++) {
      if (i < period - 1) { out[i] = null; continue; }
      if (i === period - 1) { out[i] = e; continue; }
      e = arr[i] * k + e * (1 - k); out[i] = e;
    }
    return out;
  }
  function last(a) { return a[a.length - 1]; }

  function rsi(closes, period) {
    period = period || 14;
    if (closes.length < period + 1) return 50;
    var g = 0, l = 0, i, d;
    for (i = 1; i <= period; i++) { d = closes[i] - closes[i - 1]; if (d > 0) g += d; else l -= d; }
    var ag = g / period, al = l / period;
    for (i = period + 1; i < closes.length; i++) {
      d = closes[i] - closes[i - 1];
      ag = (ag * (period - 1) + (d > 0 ? d : 0)) / period;
      al = (al * (period - 1) + (d < 0 ? -d : 0)) / period;
    }
    if (al === 0) return 100;
    return Math.round(100 - 100 / (1 + ag / al));
  }

  function roc(closes, period) {
    if (closes.length <= period) return 0;
    var p = closes[closes.length - 1 - period];
    return p ? r2((last(closes) - p) / p * 100) : 0;
  }

  function macd(closes) {
    var e12 = emaSeries(closes, 12), e26 = emaSeries(closes, 26), line = [], i;
    for (i = 0; i < closes.length; i++) line.push(e12[i] != null && e26[i] != null ? e12[i] - e26[i] : null);
    var valid = line.filter(function (v) { return v != null; });
    var sig = emaSeries(valid, 9);
    var m = last(valid), s = last(sig);
    if (m == null || s == null) return { macd: 0, signal: 0, hist: 0 };
    return { macd: r2(m), signal: r2(s), hist: r2(m - s) };
  }

  function trueRanges(c) {
    var tr = [];
    for (var i = 0; i < c.length; i++) {
      if (i === 0) { tr.push(c[i].high - c[i].low); continue; }
      var pc = c[i - 1].close;
      tr.push(Math.max(c[i].high - c[i].low, Math.abs(c[i].high - pc), Math.abs(c[i].low - pc)));
    }
    return tr;
  }

  function atrSeries(c, period) {           // Wilder smoothing
    period = period || 14;
    var tr = trueRanges(c), out = new Array(c.length), a = null;
    for (var i = 0; i < c.length; i++) {
      if (i < period - 1) { out[i] = null; continue; }
      if (i === period - 1) { a = avg(tr.slice(0, period)); }
      else a = (a * (period - 1) + tr[i]) / period;
      out[i] = a;
    }
    return out;
  }

  function adx(c, period) {
    period = period || 14;
    if (c.length < period * 2 + 1) return { adx: 0, plusDI: 0, minusDI: 0 };
    var tr = trueRanges(c), pdm = [0], mdm = [0], i;
    for (i = 1; i < c.length; i++) {
      var up = c[i].high - c[i - 1].high, dn = c[i - 1].low - c[i].low;
      pdm.push(up > dn && up > 0 ? up : 0);
      mdm.push(dn > up && dn > 0 ? dn : 0);
    }
    var atr = sum(tr.slice(1, period + 1)), p = sum(pdm.slice(1, period + 1)), m = sum(mdm.slice(1, period + 1));
    var dx = [], pDI = 0, mDI = 0;
    for (i = period; i < c.length; i++) {
      if (i > period) { atr = atr - atr / period + tr[i]; p = p - p / period + pdm[i]; m = m - m / period + mdm[i]; }
      pDI = atr ? 100 * p / atr : 0; mDI = atr ? 100 * m / atr : 0;
      dx.push(pDI + mDI ? 100 * Math.abs(pDI - mDI) / (pDI + mDI) : 0);
    }
    var a = avg(dx.slice(0, period));
    for (i = period; i < dx.length; i++) a = (a * (period - 1) + dx[i]) / period;
    return { adx: Math.round(a), plusDI: Math.round(pDI), minusDI: Math.round(mDI) };
  }

  function supertrend(c, period, mult) {
    period = period || 10; mult = mult || 3;
    var atr = atrSeries(c, period), dir = 1, fu = null, fl = null, st = null;
    for (var i = 0; i < c.length; i++) {
      if (atr[i] == null) continue;
      var hl2 = (c[i].high + c[i].low) / 2;
      var bu = hl2 + mult * atr[i], bl = hl2 - mult * atr[i];
      if (fu == null) { fu = bu; fl = bl; dir = c[i].close >= hl2 ? 1 : -1; }
      else {
        var pc = c[i - 1].close;
        fu = (bu < fu || pc > fu) ? bu : fu;
        fl = (bl > fl || pc < fl) ? bl : fl;
        if (dir === 1 && c[i].close < fl) dir = -1;
        else if (dir === -1 && c[i].close > fu) dir = 1;
      }
      st = dir === 1 ? fl : fu;
    }
    return { direction: dir === 1 ? "UP" : "DOWN", level: st == null ? null : r2(st) };
  }

  /** Bollinger Bands (20, 2). Not scored: %B, bandwidth and a squeeze flag (bandwidth in the lowest 15% of the last ~6 months). */
  function bollinger(closes, period, mult) {
    period = period || 20; mult = mult || 2;
    var n = closes.length;
    if (n < period + 5) return null;
    var bw = [], i, j;
    for (i = period - 1; i < n; i++) {
      var w = closes.slice(i - period + 1, i + 1), m = avg(w), v = 0;
      for (j = 0; j < w.length; j++) v += (w[j] - m) * (w[j] - m);
      var sd = Math.sqrt(v / period);
      bw.push({ mid: m, up: m + mult * sd, lo: m - mult * sd, width: m ? (2 * mult * sd) / m : 0 });
    }
    var cur = last(bw), price = last(closes);
    var hist = bw.slice(-126), below = 0;
    for (i = 0; i < hist.length; i++) if (hist[i].width <= cur.width) below++;
    var pctile = Math.round(below / hist.length * 100);       // 0 = tightest in window
    var recent = bw.slice(-10).some(function (b) {
      var c = 0; for (var k = 0; k < hist.length; k++) if (hist[k].width <= b.width) c++;
      return c / hist.length <= 0.15;
    });
    var rng = cur.up - cur.lo;
    return {
      upper: r2(cur.up), middle: r2(cur.mid), lower: r2(cur.lo),
      percentB: rng ? r2((price - cur.lo) / rng) : 0.5,        // 0 = lower band, 1 = upper band
      bandwidthPct: r2(cur.width * 100), widthPercentile: pctile,
      squeeze: hist.length >= 60 && pctile <= 15,
      recentSqueeze: hist.length >= 60 && recent
    };
  }

  function adLine(c) {                       // Accumulation / Distribution
    var out = [], run = 0;
    for (var i = 0; i < c.length; i++) {
      var rng = c[i].high - c[i].low;
      var mfm = rng > 0 ? ((c[i].close - c[i].low) - (c[i].high - c[i].close)) / rng : 0;
      run += mfm * (c[i].volume || 0);
      out.push(run);
    }
    return out;
  }
  function obvSeries(c) {
    var out = [0];
    for (var i = 1; i < c.length; i++) {
      var d = c[i].close > c[i - 1].close ? 1 : c[i].close < c[i - 1].close ? -1 : 0;
      out.push(out[i - 1] + d * (c[i].volume || 0));
    }
    return out;
  }

  /* ───────────── TECHNICAL SCORE (6 x 10 = 60) ───────────── */
  /**
   * candles: [{time, open, high, low, close, volume}] oldest -> newest
   * live (optional): {price, prevClose}
   */
  function computeTechnical(candles, live) {
    var c = candles.filter(function (x) { return x && x.close > 0; });
    var n = c.length;
    if (n < 30) return null;
    if (live && live.price > 0) {                       // patch latest bar with live price
      c = c.slice(); var lb = Object.assign({}, c[n - 1]);
      lb.close = live.price; lb.high = Math.max(lb.high, live.price); lb.low = Math.min(lb.low, live.price);
      c[n - 1] = lb;
    }
    var closes = c.map(function (x) { return x.close; });
    var vols = c.map(function (x) { return x.volume || 0; });
    var price = last(closes);
    var prevClose = (live && live.prevClose) || closes[n - 2] || price;
    var changePct = r2((price - prevClose) / prevClose * 100);

    /* 1 RSI */
    var rsiV = rsi(closes, 14), rsiPts;
    if (rsiV >= 50 && rsiV < 65) rsiPts = 10;
    else if (rsiV >= 65 && rsiV < 70) rsiPts = 8;
    else if (rsiV >= 40 && rsiV < 50) rsiPts = 6;
    else if (rsiV >= 70 && rsiV < 80) rsiPts = 5;
    else if (rsiV >= 30 && rsiV < 40) rsiPts = 4;
    else if (rsiV < 30) rsiPts = 3;                      // oversold: reversal potential, not strength
    else rsiPts = 2;                                     // >= 80 exhausted
    var rsiLabel = rsiV >= 70 ? "OVERBOUGHT" : rsiV <= 30 ? "OVERSOLD" : "HEALTHY";

    /* 2 Volume strength (direction aware) */
    var base = vols.slice(-21, -1).filter(function (v) { return v > 0; });
    var avgV = base.length ? avg(base) : 0;
    var volRatio = avgV ? r2(last(vols) / avgV) : 1;
    var up = price >= prevClose, volPts;
    if (volRatio >= 2) volPts = up ? 10 : 1;
    else if (volRatio >= 1.5) volPts = up ? 8 : 2;
    else if (volRatio >= 1) volPts = up ? 6 : 4;
    else if (volRatio >= 0.7) volPts = 4;
    else volPts = 2;
    var volLabel = volRatio >= 2 ? "SURGE" : volRatio >= 1.5 ? "HIGH" : "NORMAL";

    /* 3 Momentum (10d & 20d rate of change) */
    var mom10 = roc(closes, 10), mom20 = roc(closes, 20), momPts;
    if (mom10 > 5 && mom20 > 5) momPts = 10;
    else if (mom10 > 2) momPts = 8;
    else if (mom10 > 0) momPts = 6;
    else if (mom10 > -3) momPts = 3;
    else momPts = 0;

    /* 4 Accumulation / Distribution trend (20 bars) */
    var ad = adLine(c), win = 20, adSlope = 0, adPts;
    var volWin = sum(vols.slice(-win));
    if (volWin > 0) adSlope = (last(ad) - ad[n - 1 - win]) / volWin;
    if (adSlope > 0.15) adPts = 10;
    else if (adSlope > 0.05) adPts = 8;
    else if (adSlope > 0) adPts = 6;
    else if (adSlope > -0.05) adPts = 3;
    else adPts = 0;
    var obv = obvSeries(c);
    var obvTrend = last(obv) > obv[n - 1 - win] ? "RISING" : "FALLING";

    /* 5 EMA structure */
    var e20 = last(emaSeries(closes, 20)), e50 = last(emaSeries(closes, 50)), e200 = last(emaSeries(closes, 200));
    var emaPts;
    if (e50 == null) { emaPts = price > e20 ? 6 : 2; }
    else if (e200 != null && price > e20 && e20 > e50 && e50 > e200) emaPts = 10;
    else if (price > e20 && e20 > e50) emaPts = e200 == null ? 9 : 8;
    else if (price > e50) emaPts = 5;
    else if (e20 > e50) emaPts = 3;
    else emaPts = 0;
    var trend = (e50 != null ? e20 > e50 : price > e20) ? "UP" : "DOWN";

    /* 6 Breakout strength */
    var factorsNoteBO = null;
    var look = c.slice(-Math.min(252, n));
    var high52 = Math.max.apply(null, look.map(function (x) { return x.high; }));
    var pctHigh = r2((price / high52 - 1) * 100);
    var prior20 = Math.max.apply(null, c.slice(-21, -1).map(function (x) { return x.high; }));
    var brokeOut = price > prior20, boPts;
    if (brokeOut && volRatio >= 1.5) boPts = 10;
    else if (brokeOut) boPts = 8;
    else if (pctHigh >= -2) boPts = 7;
    else if (pctHigh >= -5) boPts = 5;
    else if (pctHigh >= -15) boPts = 3;
    else boPts = 1;
    var breakout = (brokeOut || pctHigh >= -2) ? "YES" : "NO";
    var bb = bollinger(closes, 20, 2);
    if (bb && brokeOut && bb.recentSqueeze) factorsNoteBO = "Above 20d high, out of a squeeze";

    var pts = rsiPts + volPts + momPts + adPts + emaPts + boPts;       // 0-60
    var score = Math.round(pts / 60 * 100);

    return {
      price: r2(price), prev_close: r2(prevClose), change_pct: changePct,
      trend: trend, momentum: mom10, momentum20: mom20,
      rsi: rsiV, rsi_label: rsiLabel,
      volume_ratio: volRatio, volume_label: volLabel,
      breakout: breakout, pct_from_52w_high: pctHigh,
      tech_score: score, tech_points: pts,
      factors: {
        RSI:      { pts: rsiPts, max: 10, note: "RSI " + rsiV },
        Volume:   { pts: volPts, max: 10, note: volRatio + "x 20d avg, " + (up ? "up day" : "down day") },
        Momentum: { pts: momPts, max: 10, note: "10d " + mom10 + "% / 20d " + mom20 + "%" },
        "A/D":    { pts: adPts,  max: 10, note: "A/D slope " + r2(adSlope) + ", OBV " + obvTrend.toLowerCase() },
        "EMA":    { pts: emaPts, max: 10, note: "EMA20 " + r2(e20) + (e50 != null ? " / EMA50 " + r2(e50) : "") + (e200 != null ? " / EMA200 " + r2(e200) : "") },
        Breakout: { pts: boPts,  max: 10, note: factorsNoteBO || (brokeOut ? "Above 20d high" : pctHigh + "% from 52w high") }
      },
      extras: {
        bollinger: bb, macd: macd(closes), adx: adx(c, 14), supertrend: supertrend(c, 10, 3),
        atr: (function () { var a = last(atrSeries(c, 14)); return a ? { value: r2(a), pct: r2(a / price * 100) } : null; })(),
        obv_trend: obvTrend, volatility: volatility(closes), fib: fibSetup(c)
      }
    };
  }

  /* ───────────── FUNDAMENTAL SCORE (40 pts) ───────────── */
  function band(v, bands) {                 // bands: [[min, pts], ...] descending
    for (var i = 0; i < bands.length; i++) if (v >= bands[i][0]) return bands[i][1];
    return 0;
  }
  /**
   * f: {roe, roce, debtEquity, salesGrowth, profitGrowth, promoter, pledge, isFinancial}
   * Missing factors are skipped and the score re-normalised over what is available.
   */
  function computeFundamental(f) {
    if (!f) return null;
    var roe = num(f.roe), roce = num(f.roce), de = num(f.debtEquity), sg = num(f.salesGrowth),
        pg = num(f.profitGrowth), ph = num(f.promoter), pl = num(f.pledge);
    var fin = !!f.isFinancial, rows = {}, earned = 0, avail = 0;

    function add(name, max, pts, note) { rows[name] = { pts: pts, max: max, note: note }; earned += pts; avail += max; }
    if (roe != null)  add("ROE", 10, band(roe,  [[20, 10], [15, 8], [12, 6], [8, 3]]), "ROE " + roe + "%");
    if (roce != null) add("ROCE", 10, band(roce, [[20, 10], [15, 8], [12, 6], [8, 3]]), "ROCE " + roce + "%");
    if (fin) add("Debt", 5, 3, "Leverage not scored for financials");
    else if (de != null) add("Debt", 5, de <= 0.1 ? 5 : de <= 0.5 ? 4 : de <= 1 ? 3 : de <= 2 ? 1 : 0, "D/E " + de);
    if (sg != null) add("Sales growth", 5, band(sg, [[20, 5], [12, 4], [6, 3], [0, 1]]), "Sales " + sg + "% YoY");
    if (pg != null) add("Profit growth", 5, band(pg, [[20, 5], [12, 4], [6, 3], [0, 1]]), "Profit " + pg + "% YoY");
    if (ph != null) {
      var pp = band(ph, [[60, 5], [45, 4], [30, 3], [15, 1]]), note = "Promoter " + ph + "%";
      if (pl != null && pl > 20) { pp = Math.max(0, pp - 2); note += ", " + pl + "% pledged"; }
      add("Promoter", 5, pp, note);
    }
    if (avail < 20) return { score: null, points: earned, available: avail, coverage: Math.round(avail / 40 * 100), factors: rows };
    return { score: Math.round(earned / avail * 100), points: earned, available: avail, coverage: Math.round(avail / 40 * 100), factors: rows };
  }

  /* ───────────── MANAGEMENT SCORE (from AI call analysis) ───────────── */
  /** a: AI JSON with scores 0-10: management_confidence, growth_visibility, risk_profile, capital_allocation, analyst_reception */
  function computeManagement(a) {
    if (!a) return null;
    var s = a.scores || a, w = { confidence: 30, visibility: 25, risk: 20, capital: 10, reception: 15 };
    var map = {
      confidence: num(s.management_confidence), visibility: num(s.growth_visibility),
      risk: num(s.risk_profile), capital: num(s.capital_allocation), reception: num(s.analyst_reception)
    };
    var tot = 0, wt = 0, k;
    for (k in map) if (map[k] != null) { tot += clamp(map[k], 0, 10) * w[k]; wt += w[k]; }
    if (wt < 70) return null;                     // need most dimensions to trust it
    return { score: Math.round(tot / wt * 10), parts: map };
  }

  /* ───────────── OVERALL ───────────── */
  function ratingFor(score) {
    return score >= CONFIG.buyAt ? "BUY" : score <= CONFIG.sellAt ? "SELL" : "HOLD";
  }
  function computeOverall(tech, fund, mgmt) {
    var comps = [], W = CONFIG.weights;
    if (tech != null) comps.push(["technical", tech, W.technical]);
    if (fund != null) comps.push(["fundamental", fund, W.fundamental]);
    if (mgmt != null) comps.push(["management", mgmt, W.management]);
    if (!comps.length) return null;
    var tw = 0, t = 0, used = {};
    comps.forEach(function (x) { tw += x[2]; });
    comps.forEach(function (x) { t += x[1] * x[2] / tw; used[x[0]] = Math.round(x[2] / tw * 100); });
    var score = Math.round(t);
    return { score: score, rating: ratingFor(score), weights: used };
  }

  /* ───────────── ANALYST TARGETS (separate from the score) ───────────── */
  var RATING_BUCKETS = {
    BUY: ["BUY","STRONG BUY","ADD","ACCUMULATE","OUTPERFORM","OVERWEIGHT","POSITIVE","LONG-TERM BUY","TOP PICK"],
    HOLD:["HOLD","NEUTRAL","MARKET PERFORM","EQUAL WEIGHT","EQUAL-WEIGHT","MAINTAIN","INLINE","IN-LINE"],
    SELL:["SELL","REDUCE","UNDERPERFORM","UNDERWEIGHT","NEGATIVE","STRONG SELL","EXIT"]
  };
  function ratingBucket(r) {
    r = String(r || "").trim().toUpperCase();
    for (var b in RATING_BUCKETS) if (RATING_BUCKETS[b].indexOf(r) > -1) return b;
    return null;
  }
  var RANK = { SELL: 0, HOLD: 1, BUY: 2 };
  function median(a) { if (!a.length) return null; var s = a.slice().sort(function (x, y) { return x - y; }), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }

  /** Indian results season -> reporting quarter label (default only; user can override). */
  function deriveQuarter(iso) {
    var m = /^(\d{4})-(\d{2})-\d{2}$/.exec(iso || ""); if (!m) return "";
    var y = +m[1], mo = +m[2], q, fy;
    if (mo >= 7 && mo <= 9) { q = 1; fy = y + 1; } else if (mo >= 10) { q = 2; fy = y + 1; }
    else if (mo <= 3) { q = 3; fy = y; } else { q = 4; fy = y; }
    return "Q" + q + " FY" + String(fy).slice(-2);
  }

  /**
   * recs: [{id,date:'YYYY-MM-DD',broker,rating,target,quarter,note}]
   * price: current price (for upside); nowMs: Date.now()
   * returns { calls (newest first, with revision info), consensus|null, ratings, quarters (oldest first), staleBrokers }
   */
  function analystAnalysis(recs, price, nowMs, windowDays) {
    windowDays = windowDays || 180;
    var list = (recs || []).filter(function (r) { return r && r.date && r.broker && num(r.target) > 0; })
      .map(function (r) { return Object.assign({}, r, { target: num(r.target), bucket: ratingBucket(r.rating) }); })
      .sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    var byBroker = {}, i;
    for (i = 0; i < list.length; i++) {
      var r = list[i], k = r.broker.trim().toUpperCase(), prev = byBroker[k];
      r.prevTarget = prev ? prev.target : null;
      r.changePct = prev ? r2((r.target - prev.target) / prev.target * 100) : null;
      r.action = prev && r.bucket && prev.bucket && r.bucket !== prev.bucket ? (RANK[r.bucket] > RANK[prev.bucket] ? "UPGRADE" : "DOWNGRADE") : "";
      byBroker[k] = r;
    }
    var cutoff = (nowMs || Date.now()) - windowDays * 864e5, cur = [], stale = 0;
    Object.keys(byBroker).forEach(function (k) {
      if (new Date(byBroker[k].date + "T00:00:00Z").getTime() >= cutoff) cur.push(byBroker[k]); else stale++;
    });
    var consensus = null, ratings = { BUY: 0, HOLD: 0, SELL: 0 };
    if (cur.length) {
      var ts = cur.map(function (x) { return x.target; });
      cur.forEach(function (x) { if (x.bucket) ratings[x.bucket]++; });
      consensus = {
        n: cur.length, mean: r2(avg(ts)), median: r2(median(ts)), high: Math.max.apply(null, ts), low: Math.min.apply(null, ts),
        upsidePct: price > 0 ? r2((avg(ts) / price - 1) * 100) : null,
        spreadPct: r2((Math.max.apply(null, ts) - Math.min.apply(null, ts)) / avg(ts) * 100),
        buyPct: Math.round(ratings.BUY / cur.length * 100)
      };
    }
    // quarterly trend
    var qs = {};
    list.forEach(function (x) { var q = x.quarter || deriveQuarter(x.date) || "Unassigned"; (qs[q] = qs[q] || []).push(x); });
    var quarters = Object.keys(qs).map(function (q) {
      var rs = qs[q], lb = {};
      rs.forEach(function (x) { lb[x.broker.trim().toUpperCase()] = x; });          // latest per broker inside the quarter
      var latest = Object.keys(lb).map(function (k) { return lb[k]; }), t = latest.map(function (x) { return x.target; });
      var up = 0, dn = 0, flat = 0, bu = 0;
      rs.forEach(function (x) { if (x.changePct == null) return; if (x.changePct > 0.5) up++; else if (x.changePct < -0.5) dn++; else flat++; });
      latest.forEach(function (x) { if (x.bucket === "BUY") bu++; });
      return { quarter: q, first: rs[0].date, n: latest.length, mean: r2(avg(t)), median: r2(median(t)), high: Math.max.apply(null, t), low: Math.min.apply(null, t),
               buyPct: Math.round(bu / latest.length * 100), raised: up, cut: dn, unchanged: flat };
    }).sort(function (a, b) { return a.first < b.first ? -1 : 1; });
    for (i = 0; i < quarters.length; i++) quarters[i].qoqPct = i ? r2((quarters[i].mean / quarters[i - 1].mean - 1) * 100) : null;
    return { calls: list.slice().reverse(), consensus: consensus, ratings: ratings, quarters: quarters, staleBrokers: stale };
  }

  /* ───────────── VOLATILITY (RiskMetrics EWMA) ─────────────
   * sigma2[t] = L*sigma2[t-1] + (1-L)*r[t]^2 on daily log returns (L = 0.94). This is a GARCH(1,1) with omega = 0,
   * alpha = 0.06, beta = 0.94 - not a fitted GARCH. It forecasts how large moves are likely to be, not their direction. */
  function volatility(closes, lambda) {
    var L = lambda || 0.94, n = closes.length;
    if (n < 40) return null;
    var r = [], i;
    for (i = 1; i < n; i++) r.push(Math.log(closes[i] / closes[i - 1]));
    var seed = r.slice(0, 20), m = seed.reduce(function (a, b) { return a + b; }, 0) / seed.length;
    var v = seed.reduce(function (a, b) { return a + (b - m) * (b - m); }, 0) / (seed.length - 1), series = [];
    for (i = 0; i < r.length; i++) { v = L * v + (1 - L) * r[i] * r[i]; series.push(Math.sqrt(v)); }
    var cur = series[series.length - 1], hist = series.slice(-252);
    var below = hist.filter(function (x) { return x <= cur; }).length, pct = Math.round(below / hist.length * 100);
    var mean = r.reduce(function (a, b) { return a + b; }, 0) / r.length;
    var lr = Math.sqrt(r.reduce(function (a, b) { return a + (b - mean) * (b - mean); }, 0) / (r.length - 1));
    return {
      daily_pct: r2(cur * 100), annual_pct: r2(cur * Math.sqrt(252) * 100), long_run_annual_pct: r2(lr * Math.sqrt(252) * 100),
      ratio: r2(cur / lr), percentile: pct,
      regime: pct >= 90 ? "HIGH" : pct >= 70 ? "ELEVATED" : pct >= 20 ? "NORMAL" : "CALM",
      move_1d_pct: r2(cur * 100), move_5d_pct: r2(cur * Math.sqrt(5) * 100)
    };
  }

  /* ───────────── MONTE CARLO (joint block bootstrap of daily returns) ─────────────
   * assets: [{ symbol, weight, dates:[ISO], closes:[...] }]  (weights need not sum to 1; they are renormalised)
   * Each simulated path draws blocks of consecutive historical days, the SAME days for every holding, so correlations,
   * volatility clustering and fat tails in the history carry over. Buy-and-hold (no rebalancing).
   * opts: { horizonDays, paths=2000, block=10, drift:"zero"|"history", seed, minDays=750, bandEvery=21 }
   * Returns percentiles of terminal value (start = 100), drawdown stats and percentile bands over time. */
  function mulberry32(a) { return function () { a |= 0; a = (a + 0x6D2B79F5) | 0; var t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  function pctile(sorted, p) { var k = (sorted.length - 1) * p, f = Math.floor(k), c = Math.ceil(k); return sorted[f] + (sorted[c] - sorted[f]) * (k - f); }

  function monteCarlo(assets, opts) {
    opts = opts || {};
    var H = opts.horizonDays || 252, N = opts.paths || 2000, B = Math.max(1, opts.block || 10), minDays = opts.minDays || 750,
        every = opts.bandEvery || 21, rnd = mulberry32(opts.seed == null ? 12345 : opts.seed), zero = opts.drift !== "history";
    var totalW = assets.reduce(function (a, x) { return a + (x.weight > 0 ? x.weight : 0); }, 0);
    var ok = assets.filter(function (a) { return a.closes && a.closes.length >= minDays && a.weight > 0; });
    var excluded = assets.filter(function (a) { return ok.indexOf(a) < 0; }).map(function (a) { return a.symbol; });
    var okW = ok.reduce(function (a, x) { return a + x.weight; }, 0);
    if (!ok.length || okW / totalW < 0.5) return { error: "Not enough price history (" + minDays + "+ sessions) for at least half of the portfolio by value.", excluded: excluded };

    // common dates
    var count = {}; ok.forEach(function (a) { a.dates.forEach(function (d) { count[d] = (count[d] || 0) + 1; }); });
    var dates = Object.keys(count).filter(function (d) { return count[d] === ok.length; }).sort();
    if (dates.length < minDays * 0.8) return { error: "Holdings share too little common history (" + dates.length + " sessions).", excluded: excluded };
    var idx = ok.map(function (a) { var m = {}; a.dates.forEach(function (d, i) { m[d] = a.closes[i]; }); return m; });
    var T = dates.length - 1, K = ok.length, R = [], k, t;
    for (k = 0; k < K; k++) {
      var row = new Float64Array(T), mean = 0;
      for (t = 0; t < T; t++) { row[t] = idx[k][dates[t + 1]] / idx[k][dates[t]] - 1; mean += row[t]; }
      mean /= T; if (zero) for (t = 0; t < T; t++) row[t] -= mean;
      R.push(row);
    }
    var w = ok.map(function (a) { return a.weight / okW; });
    var nb = Math.floor(H / every), term = new Float64Array(N), mdd = new Float64Array(N), cp = []; for (var q = 0; q < nb; q++) cp.push(new Float64Array(N));
    var val = new Float64Array(K), day, p, peak, port, start, j;
    for (p = 0; p < N; p++) {
      for (k = 0; k < K; k++) val[k] = w[k] * 100;
      peak = 100; var worst = 0; day = 0;
      while (day < H) {
        start = Math.floor(rnd() * T);
        for (j = 0; j < B && day < H; j++, day++) {
          var tt = (start + j) % T; port = 0;
          for (k = 0; k < K; k++) { val[k] *= 1 + R[k][tt]; port += val[k]; }
          if (port > peak) peak = port; else { var dd = port / peak - 1; if (dd < worst) worst = dd; }
          if (day + 1 >= every && (day + 1) % every === 0 && (day + 1) / every <= nb) cp[(day + 1) / every - 1][p] = port;
        }
      }
      port = 0; for (k = 0; k < K; k++) port += val[k];
      term[p] = port; mdd[p] = worst;
    }
    var ts = Array.prototype.slice.call(term).sort(function (a, b) { return a - b; }), md = Array.prototype.slice.call(mdd).sort(function (a, b) { return a - b; });
    var bands = cp.map(function (arr, i) { var s2 = Array.prototype.slice.call(arr).sort(function (a, b) { return a - b; });
      return { day: (i + 1) * every, p5: r2(pctile(s2, .05)), p25: r2(pctile(s2, .25)), p50: r2(pctile(s2, .5)), p75: r2(pctile(s2, .75)), p95: r2(pctile(s2, .95)) }; });
    function share(f) { var c = 0; for (var i = 0; i < ts.length; i++) if (f(ts[i])) c++; return Math.round(c / ts.length * 1000) / 10; }
    return {
      horizonDays: H, paths: N, block: B, drift: zero ? "zero" : "history", seed: opts.seed == null ? 12345 : opts.seed,
      historyStart: dates[0], historyEnd: dates[dates.length - 1], historyDays: dates.length,
      coveragePct: r2(okW / totalW * 100), excluded: excluded, included: ok.map(function (a) { return a.symbol; }),
      terminal: { p5: r2(pctile(ts, .05)), p25: r2(pctile(ts, .25)), p50: r2(pctile(ts, .5)), p75: r2(pctile(ts, .75)), p95: r2(pctile(ts, .95)) },
      probLossPct: share(function (v) { return v < 100; }), probLoss20Pct: share(function (v) { return v < 80; }), probLoss40Pct: share(function (v) { return v < 60; }),
      drawdown: { median: r2(pctile(md, .5) * 100), worst5pct: r2(pctile(md, .05) * 100) },
      bands: bands
    };
  }

  /* ───────────── FIBONACCI EXTENSIONS (long side) ─────────────
   * 1. Causal ATR-zigzag finds swing pivots: a leg is only "confirmed" once price has reversed by k x ATR from its extreme.
   * 2. A setup is a rising swing A(low) -> B(high) -> C(higher low), with C confirmed and a retracement of 38.2%-78.6%.
   * 3. Targets are projected from C: C + ratio x (B - A). Stop reference = C - 0.5 x ATR. Not part of any score. */
  var FIB_RATIOS = [1.272, 1.618, 2.0, 2.618];
  function zigzag(c, k, atr) {
    var piv = [], n = c.length, dir = 0, ext = 0, extI = 0, hiI = 0, loI = 0, i;
    for (i = 0; i < n; i++) {
      var a = atr[i] != null ? atr[i] : null; if (a == null) continue;
      var thr = k * a;
      if (dir === 0) {
        if (!hiI || c[i].high > c[hiI].high) hiI = i; if (!loI || c[i].low < c[loI].low) loI = i;
        if (c[hiI].high - c[i].low >= thr && hiI < i) { piv.push({ i: hiI, p: c[hiI].high, t: "H", conf: i }); dir = -1; ext = c[i].low; extI = i; }
        else if (c[i].high - c[loI].low >= thr && loI < i) { piv.push({ i: loI, p: c[loI].low, t: "L", conf: i }); dir = 1; ext = c[i].high; extI = i; }
      } else if (dir === 1) {
        if (c[i].high > ext) { ext = c[i].high; extI = i; }
        else if (ext - c[i].low >= thr) { piv.push({ i: extI, p: ext, t: "H", conf: i }); dir = -1; ext = c[i].low; extI = i; }
      } else {
        if (c[i].low < ext) { ext = c[i].low; extI = i; }
        else if (c[i].high - ext >= thr) { piv.push({ i: extI, p: ext, t: "L", conf: i }); dir = 1; ext = c[i].high; extI = i; }
      }
    }
    return piv;
  }
  /** setup as known at bar t using only data up to t. pivots must come from zigzag over the same candles. */
  function fibAt(c, piv, t, atrT, opts) {
    var minLeg = (opts && opts.minLeg) || 6, ps = [], j;
    for (j = 0; j < piv.length; j++) if (piv[j].conf <= t) ps.push(piv[j]);
    if (ps.length < 3) return null;
    var C = ps[ps.length - 1], B = ps[ps.length - 2], A = ps[ps.length - 3];
    if (C.t !== "L" || B.t !== "H" || A.t !== "L") return null;
    var leg = B.p - A.p; if (!(leg > 0) || C.p <= A.p) return null;
    if (leg < minLeg * atrT) return null;
    var retr = (B.p - C.p) / leg; if (retr < 0.382 || retr > 0.786) return null;
    var price = c[t].close; if (price <= C.p) return null;          // setup is dead once price closes back under C
    return { A: A, B: B, C: C, leg: leg, retr: retr };
  }
  function fibLevels(st, ratios) { return ratios.map(function (r) { return { ratio: r, price: st.C.p + r * st.leg }; }); }

  function fibSetup(c, opts) {
    opts = opts || {};
    var n = c.length; if (n < 60) return null;
    var atr = atrSeries(c, 14), k = opts.k || 3, t = n - 1, atrT = atr[t]; if (!atrT) return null;
    var piv = zigzag(c, k, atr), st = fibAt(c, piv, t, atrT, opts);
    if (!st) return { active: false, note: "No clean setup: needs a rising swing and a pullback of 38%-79% that has turned back up." };
    var price = c[t].close, stop = st.C.p - 0.5 * atrT, risk = price - stop, hiSince = 0, i;
    for (i = st.C.i + 1; i < n; i++) if (c[i].high > hiSince) hiSince = c[i].high;
    var levels = fibLevels(st, FIB_RATIOS).map(function (l) {
      var reached = hiSince >= l.price;
      return { ratio: l.ratio, price: r2(l.price), pctFromPrice: r2((l.price / price - 1) * 100), reached: reached,
               rr: !reached && risk > 0 ? r2((l.price - price) / risk) : null };
    });
    var near = null;
    levels.forEach(function (l) { if (!l.reached && Math.abs(l.pctFromPrice) <= 1) near = l.ratio; });
    return { active: true, price: r2(price), stop: r2(stop), riskPct: r2(risk / price * 100), retracePct: r2(st.retr * 100),
             A: { price: r2(st.A.p), date: c[st.A.i].time }, B: { price: r2(st.B.p), date: c[st.B.i].time }, C: { price: r2(st.C.p), date: c[st.C.i].time },
             levels: levels, near: near, nextTarget: levels.filter(function (l) { return !l.reached; })[0] || null,
             allReached: levels.every(function (l) { return l.reached; }) };
  }

  /** Walk-forward: at every bar use only past data; when a new setup first appears, enter at that close, stop = C - 0.5 ATR.
   *  For each ratio record whether the target was hit before the stop (same-bar = stop first, the cautious call) within maxBars. */
  var BT_RATIOS = [1.0, 1.1, 1.2, 1.272, 1.4, 1.5, 1.618, 1.8, 1.9, 2.0, 2.2, 2.4, 2.618, 3.0];
  function fibBacktest(c, opts) {
    opts = opts || {};
    var n = c.length, k = opts.k || 3, maxBars = opts.maxBars || 126, atr = atrSeries(c, 14), piv = zigzag(c, k, atr), seen = {}, rows = {}, setups = 0, t, q;
    BT_RATIOS.forEach(function (r) { rows[r] = { r: r, hit: 0, stop: 0, timeout: 0, sumR: 0 }; });
    for (t = 60; t < n - 1; t++) {
      if (!atr[t]) continue;
      var st = fibAt(c, piv, t, atr[t], opts); if (!st) continue;
      var key = st.C.i + "-" + st.B.i; if (seen[key]) continue;
      if (st.C.conf !== t) continue;                                  // enter on the bar where C is confirmed
      seen[key] = true;
      var entry = c[t].close, stop = st.C.p - 0.5 * atr[t], risk = entry - stop; if (risk <= 0) continue;
      var end = Math.min(n - 1, t + maxBars), stopBar = -1, j;
      for (j = t + 1; j <= end; j++) if (c[j].low <= stop) { stopBar = j; break; }
      var lim = stopBar < 0 ? end : stopBar, hiRun = 0, firstHit = {};
      for (j = t + 1; j <= lim; j++) { if (c[j].high > hiRun) hiRun = c[j].high;
        BT_RATIOS.forEach(function (r) { if (firstHit[r] == null && hiRun >= st.C.p + r * st.leg && !(stopBar === j && c[j].low <= stop)) firstHit[r] = j; }); }
      setups++;
      BT_RATIOS.forEach(function (r) {
        var T = st.C.p + r * st.leg, row = rows[r];
        if (firstHit[r] != null) { row.hit++; row.sumR += (T - entry) / risk; }
        else if (stopBar >= 0) { row.stop++; row.sumR += -1; }
        else { row.timeout++; row.sumR += (c[end].close - entry) / risk; }
      });
    }
    return { setups: setups, rows: BT_RATIOS.map(function (r) { return rows[r]; }) };
  }
  /** pool several fibBacktest results and compare each Fibonacci ratio with its non-Fibonacci neighbours */
  function fibSummarize(results) {
    var setups = 0, agg = {};
    BT_RATIOS.forEach(function (r) { agg[r] = { r: r, hit: 0, stop: 0, timeout: 0, sumR: 0 }; });
    results.forEach(function (res) { if (!res) return; setups += res.setups; res.rows.forEach(function (x) { var a = agg[x.r]; a.hit += x.hit; a.stop += x.stop; a.timeout += x.timeout; a.sumR += x.sumR; }); });
    var rows = BT_RATIOS.map(function (r) {
      var a = agg[r], nn = a.hit + a.stop + a.timeout;
      return { ratio: r, fib: r === 1.272 || r === 1.618 || r === 2.0 || r === 2.618, n: nn, hitPct: nn ? r2(a.hit / nn * 100) : null, stopPct: nn ? r2(a.stop / nn * 100) : null, avgR: nn ? r2(a.sumR / nn) : null };
    });
    rows.forEach(function (row, i) {
      if (!row.fib || row.hitPct == null) return;
      var lo = null, hi = null, x;
      for (x = i - 1; x >= 0; x--) if (!rows[x].fib && rows[x].hitPct != null) { lo = rows[x]; break; }
      for (x = i + 1; x < rows.length; x++) if (!rows[x].fib && rows[x].hitPct != null) { hi = rows[x]; break; }
      if (lo && hi) { var w = (row.ratio - lo.ratio) / (hi.ratio - lo.ratio); row.expectedPct = r2(lo.hitPct + (hi.hitPct - lo.hitPct) * w); row.excessPct = r2(row.hitPct - row.expectedPct); }
    });
    return { setups: setups, rows: rows };
  }

  var api = {
    fibSetup: fibSetup, fibBacktest: fibBacktest, fibSummarize: fibSummarize, zigzag: zigzag,
    volatility: volatility, monteCarlo: monteCarlo,
    analystAnalysis: analystAnalysis, deriveQuarter: deriveQuarter, ratingBucket: ratingBucket,
    CONFIG: CONFIG, emaSeries: emaSeries, rsi: rsi, roc: roc, macd: macd, adx: adx,
    bollinger: bollinger, supertrend: supertrend, atrSeries: atrSeries, adLine: adLine, obvSeries: obvSeries,
    computeTechnical: computeTechnical, computeFundamental: computeFundamental,
    computeManagement: computeManagement, computeOverall: computeOverall, ratingFor: ratingFor
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.EF = api;
})(typeof window !== "undefined" ? window : this);
