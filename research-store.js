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
    getCalls: getCalls, latestCall: latestCall, addCall: addCall, deleteCall: deleteCall, decorate: decorate,
    accessKey: function () { return get(ACCESS_KEY) || ""; }, setAccessKey: function (v) { set(ACCESS_KEY, v || ""); },
    FUND_FIELDS: FUND_FIELDS
  };
})(window);
