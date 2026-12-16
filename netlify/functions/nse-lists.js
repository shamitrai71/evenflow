/**
 * GET /.netlify/functions/nse-lists?type=equity
 *      -> { stocks: [{sym:"INFY.NS", name:"Infosys Limited"}, ...] }   all NSE-listed equities (EQUITY_L.csv)
 * GET /.netlify/functions/nse-lists?type=index&file=ind_niftybanklist
 *      -> { stocks: ["HDFCBANK.NS", ...] }                            current index constituents
 * Data comes from NSE's public archive files; NSE can block cloud IPs at times, so the client keeps fallbacks.
 */
const json = (code, body, cache) => ({
  statusCode: code,
  headers: { "Content-Type": "application/json", "Cache-Control": cache || "no-store" },
  body: JSON.stringify(body)
});
const HEAD = { "User-Agent": "Mozilla/5.0 (compatible; evenflow/1.0)", Accept: "text/csv,*/*", Referer: "https://www.nseindia.com/" };

function csvRows(text) {
  return text.replace(/^﻿/, "").split(/\r?\n/).filter(Boolean).map((l) => {
    const out = []; let cur = "", q = false;
    for (const ch of l) {
      if (ch === '"') q = !q; else if (ch === "," && !q) { out.push(cur.trim()); cur = ""; } else cur += ch;
    }
    out.push(cur.trim()); return out;
  });
}
const clean = (s) => /^[A-Z0-9&\-]{1,20}$/.test(s);

exports.handler = async (event) => {
  const q = event.queryStringParameters || {};
  try {
    if (q.type === "equity") {
      const r = await fetch("https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv", { headers: HEAD });
      if (!r.ok) return json(502, { error: "NSE returned " + r.status });
      const rows = csvRows(await r.text()), h = rows[0].map((x) => x.toUpperCase());
      const iS = h.indexOf("SYMBOL"), iN = h.findIndex((x) => x.indexOf("NAME OF COMPANY") === 0), iT = h.findIndex((x) => x.trim() === "SERIES");
      if (iS < 0) return json(502, { error: "Unexpected NSE file format" });
      const stocks = rows.slice(1).filter((c) => clean(c[iS]) && (iT < 0 || c[iT] === "EQ" || c[iT] === "BE"))
        .map((c) => ({ sym: c[iS] + ".NS", name: c[iN] || c[iS] }));
      return json(200, { stocks }, "public, max-age=43200");
    }
    if (q.type === "index") {
      if (!/^ind_[a-z0-9]{3,40}$/.test(q.file || "")) return json(400, { error: "bad index file" });
      // NSE is not consistent about underscores in these file names (ind_niftymedialist vs ind_niftychemicals_list), so try the variants
      const f = q.file, variants = [...new Set([f, f.replace(/_?list$/, "list"), f.replace(/_?list$/, "_list"), f.replace(/^ind_nifty_?/, "ind_nifty_"), f.replace(/^ind_nifty_?/, "ind_nifty_").replace(/_?list$/, "list")])];
      let r = null;
      for (const v of variants) { r = await fetch("https://nsearchives.nseindia.com/content/indices/" + v + ".csv", { headers: HEAD }); if (r.ok) break; }
      if (!r.ok) return json(502, { error: "NSE returned " + r.status + " (file name not found)" });
      const rows = csvRows(await r.text()), h = rows[0].map((x) => x.toUpperCase()), iS = h.indexOf("SYMBOL");
      if (iS < 0) return json(502, { error: "Unexpected NSE file format" });
      const stocks = rows.slice(1).map((c) => c[iS]).filter(clean).map((s) => s + ".NS");
      return json(200, { stocks }, "public, max-age=43200");
    }
    return json(400, { error: "type must be equity or index" });
  } catch (e) { return json(502, { error: e.message || String(e) }); }
};
