/**
 * Zerodha Kite Connect proxy. The API secret never reaches the browser.
 * env: KITE_API_KEY, KITE_API_SECRET
 *
 *  GET  ?action=login-url                      -> { url }
 *  GET  ?action=session&request_token=XXX      -> { access_token }   (valid until ~6 AM IST next day)
 *  POST ?action=holdings body {token}          -> { holdings:[{symbol,exchange,qty,avg,last,close,pnl,dayPct,isin}], fetchedAt }
 *  POST ?action=index-quotes body {token, items:[{key,name}]}
 *                                              -> { quotes:{key:{price,prevClose,pct,kiteName}}, unmatched:[key] }   (NSE indices incl. India VIX; one /quote call)
 *  POST ?action=data   body {token, symbols:["INFY.NS",...], days?:400}
 *                                              -> { data: {SYM:{candles,price,prevClose}}, errors:{SYM:msg} }
 *
 * NOTE: written against the Kite Connect v3 docs; not run against a live account in development.
 */
const crypto = require("crypto");
const json = (code, body) => ({ statusCode: code, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const KITE = "https://api.kite.trade";

let _instruments = null, _indices = null, _instAt = 0;   // warm-lambda cache: NSE equity tokens + NSE index names
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function csvLine(l) {                       // quote-aware: instrument names can contain commas
  const out = []; let cur = "", q = false;
  for (const ch of l) { if (ch === '"') q = !q; else if (ch === "," && !q) { out.push(cur); cur = ""; } else cur += ch; }
  out.push(cur); return out;
}
/** Same normalisation as the browser (index.html normIdx), so card names line up with Kite's index names. */
function normIdx(n) {
  return String(n || "").toUpperCase().replace(/&/g, "AND").replace(/SMLCAP/g, "SMALLCAP").replace(/MIDSML/g, "MIDSMALLCAP")
    .replace(/LARGEMID(?!CAP)/g, "LARGEMIDCAP").replace(/[^A-Z0-9]/g, "");
}

async function loadInstruments(auth) {
  if (_instruments && Date.now() - _instAt < 6 * 3600e3) return _instruments;
  const r = await fetch(KITE + "/instruments/NSE", { headers: { "X-Kite-Version": "3", Authorization: auth } });
  if (!r.ok) throw new Error("Instruments HTTP " + r.status);
  const lines = (await r.text()).split("\n");
  const head = lines[0].trim().split(",");
  const iTok = head.indexOf("instrument_token"), iSym = head.indexOf("tradingsymbol"), iType = head.indexOf("instrument_type"), iSeg = head.indexOf("segment");
  const map = {}, idx = {};
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i]) continue;
    const c = csvLine(lines[i]);
    if (iSeg >= 0 && c[iSeg] === "INDICES") idx[normIdx(c[iSym])] = c[iSym];
    else if (c[iType] === "EQ") map[c[iSym]] = c[iTok];
  }
  _instruments = map; _indices = idx; _instAt = Date.now();
  return map;
}

const ymd = (d) => d.toISOString().slice(0, 10);

exports.handler = async (event) => {
  const key = process.env.KITE_API_KEY, secret = process.env.KITE_API_SECRET;
  if (!key || !secret) return json(501, { error: "KITE_API_KEY / KITE_API_SECRET not set in Netlify env vars" });
  const q = event.queryStringParameters || {};

  try {
    if (q.action === "login-url") return json(200, { url: "https://kite.zerodha.com/connect/login?v=3&api_key=" + encodeURIComponent(key) });

    if (q.action === "session") {
      if (!q.request_token) return json(400, { error: "request_token missing" });
      const checksum = crypto.createHash("sha256").update(key + q.request_token + secret).digest("hex");
      const r = await fetch(KITE + "/session/token", {
        method: "POST",
        headers: { "X-Kite-Version": "3", "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ api_key: key, request_token: q.request_token, checksum }).toString()
      });
      const d = await r.json();
      if (!r.ok || d.status !== "success") return json(502, { error: d.message || "Session failed" });
      return json(200, { access_token: d.data.access_token });
    }

    if (q.action === "holdings") {
      if (event.httpMethod !== "POST") return json(405, { error: "POST only" });
      const b = JSON.parse(event.body || "{}");
      if (!b.token) return json(401, { error: "Kite access token missing - log in again" });
      const r = await fetch(KITE + "/portfolio/holdings", { headers: { "X-Kite-Version": "3", Authorization: "token " + key + ":" + b.token } });
      const d = await r.json().catch(() => ({}));
      if (r.status === 403 || (d && d.error_type === "TokenException")) return json(401, { error: "Kite session expired - log in again" });
      if (!r.ok || d.status !== "success") return json(502, { error: d.message || "Holdings HTTP " + r.status });
      const holdings = (d.data || []).map((h) => {
        const qty = (Number(h.quantity) || 0) + (Number(h.t1_quantity) || 0) + (Number(h.collateral_quantity) || 0);
        return {
          symbol: String(h.tradingsymbol || "").replace(/-[A-Z]{1,2}$/, ""),   // strip series suffixes like -BE
          exchange: h.exchange, isin: h.isin, qty,
          avg: Number(h.average_price) || 0, last: Number(h.last_price) || 0, close: Number(h.close_price) || 0,
          pnl: Number(h.pnl) || 0, dayPct: Number(h.day_change_percentage) || 0
        };
      }).filter((h) => h.qty > 0 && /^[A-Z0-9&_-]{1,25}$/i.test(h.symbol));
      return json(200, { holdings, fetchedAt: new Date().toISOString() });
    }

    if (q.action === "index-quotes") {
      if (event.httpMethod !== "POST") return json(405, { error: "POST only" });
      const b = JSON.parse(event.body || "{}");
      if (!b.token) return json(401, { error: "Kite access token missing - log in again" });
      const auth = "token " + key + ":" + b.token, headers = { "X-Kite-Version": "3", Authorization: auth };
      await loadInstruments(auth);
      const items = (Array.isArray(b.items) ? b.items : []).filter((i) => i && i.key && i.name).slice(0, 200);
      const resolved = {}, unmatched = [];
      items.forEach((i) => { const ts = _indices[normIdx(i.name)]; if (ts) resolved[i.key] = ts; else unmatched.push(i.key); });
      const keys = Object.keys(resolved), quotes = {};
      if (keys.length) {
        const qr = await fetch(KITE + "/quote?" + keys.map((k) => "i=" + encodeURIComponent("NSE:" + resolved[k])).join("&"), { headers });
        const qd = await qr.json().catch(() => ({}));
        if (qr.status === 403 || (qd && qd.error_type === "TokenException")) return json(401, { error: "Kite session expired - log in again" });
        if (!qr.ok || qd.status !== "success") return json(502, { error: qd.message || "Quote HTTP " + qr.status });
        keys.forEach((k) => {
          const x = qd.data && qd.data["NSE:" + resolved[k]], prev = x && x.ohlc ? Number(x.ohlc.close) : NaN, last = x ? Number(x.last_price) : NaN;
          if (x && isFinite(last) && isFinite(prev) && prev > 0 && last > 0) quotes[k] = { price: last, prevClose: prev, pct: (last / prev - 1) * 100, kiteName: resolved[k] };
          else unmatched.push(k);
        });
      }
      return json(200, { quotes, unmatched });
    }

    if (q.action === "data") {
      if (event.httpMethod !== "POST") return json(405, { error: "POST only" });
      const b = JSON.parse(event.body || "{}");
      if (!b.token) return json(401, { error: "Kite access token missing - log in again" });
      const syms = (b.symbols || []).slice(0, 4);               // keep within function time limit
      const auth = "token " + key + ":" + b.token;
      const headers = { "X-Kite-Version": "3", Authorization: auth };
      const inst = await loadInstruments(auth);
      const to = new Date(), from = new Date(Date.now() - (b.days || 400) * 864e5);
      const data = {}, errors = {};

      // quotes in one call
      const qs = syms.map((s) => "i=" + encodeURIComponent("NSE:" + s.replace(/\.NS$/, "")));
      const qr = await fetch(KITE + "/quote?" + qs.join("&"), { headers });
      const qd = await qr.json();
      if (qr.status === 403 || (qd && qd.error_type === "TokenException")) return json(401, { error: "Kite session expired - log in again" });

      for (const s of syms) {
        const ts = s.replace(/\.NS$/, "");
        try {
          const tok = inst[ts];
          if (!tok) throw new Error("Symbol not in NSE equity list");
          await sleep(350);                                       // Kite historical limit ~3 req/s
          const r = await fetch(`${KITE}/instruments/historical/${tok}/day?from=${ymd(from)}&to=${ymd(to)}`, { headers });
          const d = await r.json();
          if (!r.ok || d.status !== "success") throw new Error(d.message || "HTTP " + r.status);
          const candles = d.data.candles.map((k) => ({
            time: String(k[0]).slice(0, 10), open: k[1], high: k[2], low: k[3], close: k[4], volume: k[5]
          }));
          const quote = qd.data && qd.data["NSE:" + ts];
          data[s] = {
            candles,
            price: quote ? quote.last_price : candles[candles.length - 1].close,
            prevClose: quote && quote.ohlc ? quote.ohlc.close : (candles[candles.length - 2] || {}).close
          };
        } catch (e) { errors[s] = e.message; }
      }
      return json(200, { data, errors });
    }
    return json(400, { error: "Unknown action" });
  } catch (e) {
    return json(500, { error: e.message || String(e) });
  }
};

exports._test = { csvLine, normIdx };
