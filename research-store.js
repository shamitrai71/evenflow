/**
 * evenflow — research-store.js
 * Browser-side storage for fundamentals + AI call analyses, and the helper that
 * merges them with a technical result into Tech / Fund / Mgmt / Overall.
 * Needs engine.js loaded first. Uses localStorage with an in-memory fallback.
 */
(function (root) {
  "use strict";
  var FUND_KEY = "evenflow_fundamentals", CALL_KEY = "evenflow_calls", ACCESS_KEY = "evenflow_access_key";
  var mem = {};
  function get(k) { try { var v = localStorage.getItem(k); return v == null ? (mem[k] || null) : v; } catch (e) { return mem[k] || null; } }
  function set(k, v) { mem[k] = v; try { localStorage.setItem(k, v); } catch (e) {} }
  function readObj(k) { try { return JSON.parse(get(k) || "{}") || {}; } catch (e) { return {}; } }

  function norm(sym) { sym = String(sym || "").trim().toUpperCase(); return sym && sym.indexOf(".") < 0 ? sym + ".NS" : sym; }

  /* ── fundamentals ── */
  var FUND_FIELDS = ["roe", "roce", "debtEquity", "salesGrowth", "profitGrowth", "promoter", "pledge"];
  function getFund(sym) { return readObj(FUND_KEY)[norm(sym)] || null; }
  function allFund() { return readObj(FUND_KEY); }
  function setFund(sym, f) {
    var all = readObj(FUND_KEY), o = { isFinancial: !!f.isFinancial, updated: new Date().toISOString(), source: f.source || "manual" };
    FUND_FIELDS.forEach(function (k) { var n = f[k] === "" || f[k] == null ? null : Number(f[k]); o[k] = isFinite(n) ? n : null; });
    all[norm(sym)] = o; set(FUND_KEY, JSON.stringify(all)); return o;
  }
  function deleteFund(sym) { var all = readObj(FUND_KEY); delete all[norm(sym)]; set(FUND_KEY, JSON.stringify(all)); }

  /** CSV header: symbol,roe,roce,debtEquity,salesGrowth,profitGrowth,promoter,pledge,isFinancial  (case-insensitive, any order) */
  function importFundCSV(text) {
    var lines = String(text || "").split(/\r?\n/).filter(function (l) { return l.trim(); });
    if (lines.length < 2) return { imported: 0, skipped: 0, error: "Need a header row and at least one data row" };
    var head = lines[0].split(",").map(function (h) { return h.trim().toLowerCase().replace(/[^a-z]/g, ""); });
    var alias = { symbol: "symbol", ticker: "symbol", roe: "roe", roce: "roce", debtequity: "debtEquity", de: "debtEquity",
      debttoequity: "debtEquity", salesgrowth: "salesGrowth", revenuegrowth: "salesGrowth", profitgrowth: "profitGrowth",
      patgrowth: "profitGrowth", promoter: "promoter", promoterholding: "promoter", pledge: "pledge", pledged: "pledge",
      isfinancial: "isFinancial", financial: "isFinancial" };
    var cols = head.map(function (h) { return alias[h] || null; });
    if (cols.indexOf("symbol") < 0) return { imported: 0, skipped: 0, error: "No 'symbol' column found" };
    var ok = 0, bad = 0;
    for (var i = 1; i < lines.length; i++) {
      var cells = lines[i].split(","), rec = {};
      cols.forEach(function (c, j) { if (c) rec[c] = (cells[j] || "").trim(); });
      if (!rec.symbol) { bad++; continue; }
      rec.isFinancial = /^(1|y|yes|true)$/i.test(rec.isFinancial || "");
      rec.source = "csv";
      setFund(rec.symbol, rec); ok++;
    }
    return { imported: ok, skipped: bad };
  }

  /* ── AI call analyses (newest first per symbol) ── */
  function getCalls(sym) { return readObj(CALL_KEY)[norm(sym)] || []; }
  function latestCall(sym) { return getCalls(sym)[0] || null; }
  function addCall(sym, quarter, analysis) {
    var all = readObj(CALL_KEY), k = norm(sym), list = all[k] || [];
    list = list.filter(function (c) { return c.quarter !== quarter; });          // same quarter -> replace
    list.unshift({ id: "c" + Date.now(), quarter: quarter || "Latest", savedAt: new Date().toISOString(), analysis: analysis });
    all[k] = list.slice(0, 12); set(CALL_KEY, JSON.stringify(all)); return list[0];
  }
  function deleteCall(sym, id) {
    var all = readObj(CALL_KEY), k = norm(sym);
    all[k] = (all[k] || []).filter(function (c) { return c.id !== id; }); set(CALL_KEY, JSON.stringify(all));
  }

  /* ── analyst targets (manual / CSV; kept separate from the score) ── */
  var TGT_KEY = "evenflow_targets";
  function isoDate(s) {
    s = String(s || "").trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    var m = /^(\d{1,2})[-\/. ](\d{1,2})[-\/. ](\d{4})$/.exec(s);                 // Indian style DD-MM-YYYY
    if (m) return m[3] + "-" + ("0" + m[2]).slice(-2) + "-" + ("0" + m[1]).slice(-2);
    return "";
  }
  function getTargets(sym) { return readObj(TGT_KEY)[norm(sym)] || []; }
  function addTarget(sym, r) {
    var date = isoDate(r.date), broker = String(r.broker || "").trim(), tp = Number(r.target);
    if (!date || isNaN(new Date(date).getTime())) return { ok: false, error: "Date must be YYYY-MM-DD or DD-MM-YYYY" };
    if (!broker) return { ok: false, error: "Broker is required" };
    if (!(tp > 0)) return { ok: false, error: "Target price must be a positive number" };
    var all = readObj(TGT_KEY), k = norm(sym), list = all[k] || [];
    list = list.filter(function (x) { return !(x.date === date && x.broker.toUpperCase() === broker.toUpperCase()); });   // same broker+date -> replace
    list.push({ id: "t" + Date.now() + Math.floor(Math.random() * 1000), date: date, broker: broker, rating: String(r.rating || "").trim().toUpperCase(),
      target: tp, quarter: String(r.quarter || "").trim().toUpperCase(), note: String(r.note || "").slice(0, 200) });
    all[k] = list.slice(-400); set(TGT_KEY, JSON.stringify(all)); return { ok: true };
  }
  function deleteTarget(sym, id) {
    var all = readObj(TGT_KEY), k = norm(sym); all[k] = (all[k] || []).filter(function (x) { return x.id !== id; }); set(TGT_KEY, JSON.stringify(all));
  }
  /** CSV header (any order): symbol,date,broker,rating,target,quarter,note.  defaultSym is used when there is no symbol column. */
  function importTargetsCSV(text, defaultSym) {
    var lines = String(text || "").split(/\r?\n/).filter(function (l) { return l.trim(); });
    if (lines.length < 2) return { imported: 0, skipped: 0, error: "Need a header row and at least one data row" };
    var alias = { symbol: "symbol", ticker: "symbol", date: "date", calldate: "date", broker: "broker", brokerage: "broker", analyst: "broker", firm: "broker",
      rating: "rating", reco: "rating", recommendation: "rating", call: "rating", target: "target", targetprice: "target", tp: "target", price: "target",
      quarter: "quarter", period: "quarter", note: "note", notes: "note" };
    var cols = lines[0].split(",").map(function (h) { return alias[h.trim().toLowerCase().replace(/[^a-z]/g, "")] || null; });
    if (cols.indexOf("date") < 0 || cols.indexOf("broker") < 0 || cols.indexOf("target") < 0) return { imported: 0, skipped: 0, error: "Header needs date, broker and target columns" };
    var ok = 0, bad = 0, firstErr = "";
    for (var i = 1; i < lines.length; i++) {
      var cells = lines[i].split(","), rec = {};
      cols.forEach(function (c, j) { if (c) rec[c] = (cells[j] || "").trim(); });
      var sym = rec.symbol || defaultSym;
      var res = sym ? addTarget(sym, rec) : { ok: false, error: "No symbol" };
      if (res.ok) ok++; else { bad++; if (!firstErr) firstErr = "Row " + (i + 1) + ": " + res.error; }
    }
    return { imported: ok, skipped: bad, firstError: firstErr };
  }

  /* ── merge into one decorated row ── */
  function decorate(tech) {
    if (!tech) return tech;
    var sym = tech.symbol, EF = root.EF;
    var f = EF.computeFundamental(getFund(sym));
    var lc = latestCall(sym), m = lc ? EF.computeManagement(lc.analysis) : null;
    var fs = f && f.score != null ? f.score : null, ms = m ? m.score : null;
    var ov = EF.computeOverall(tech.tech_score, fs, ms);
    tech.fund_score = fs; tech.fund = f; tech.mgmt_score = ms; tech.mgmt = m;
    tech.overall = ov.score; tech.score = ov.score; tech.rating = ov.rating; tech.weights = ov.weights;
    tech.signal = ov.rating; tech.signal_class = ov.rating === "BUY" ? "buy" : ov.rating === "SELL" ? "sell" : "hold";
    return tech;
  }

  root.EFStore = {
    norm: norm, getFund: getFund, allFund: allFund, setFund: setFund, deleteFund: deleteFund, importFundCSV: importFundCSV,
    getTargets: getTargets, addTarget: addTarget, deleteTarget: deleteTarget, importTargetsCSV: importTargetsCSV,
    getCalls: getCalls, latestCall: latestCall, addCall: addCall, deleteCall: deleteCall, decorate: decorate,
    accessKey: function () { return get(ACCESS_KEY) || ""; }, setAccessKey: function (v) { set(ACCESS_KEY, v || ""); },
    FUND_FIELDS: FUND_FIELDS
  };
})(window);
