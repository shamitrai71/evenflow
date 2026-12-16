/**
 * GET /.netlify/functions/index-quotes
 *   -> { asOf, indices: [{ name, last, pct, prev }] }   every NSE index in one call (NSE allIndices, incl. sectoral, thematic, microcap)
 * Unofficial NSE endpoint that needs a session cookie from the home page; NSE can block cloud IPs, so the client falls back to Yahoo tickers.
 */
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
const json = (code, body, cache) => ({ statusCode: code, headers: { "Content-Type": "application/json", "Cache-Control": cache || "no-store" }, body: JSON.stringify(body) });
async function tfetch(url, opts, ms) {
  const ctrl = new AbortController(), t = setTimeout(() => ctrl.abort(), ms || 8000);
  try { return await fetch(url, Object.assign({}, opts, { signal: ctrl.signal })); } finally { clearTimeout(t); }
}
function shape(d) {
  return (Array.isArray(d && d.data) ? d.data : []).map((x) => {
    const last = Number(x.last), prev = Number(x.previousClose);
    let pct = Number(x.percentChange); if (!isFinite(pct) && prev) pct = (last / prev - 1) * 100;
    return { name: String(x.index || x.indexSymbol || "").trim(), last, pct, prev };
  }).filter((x) => x.name && isFinite(x.last) && isFinite(x.pct));
}
exports.handler = async () => {
  try {
    const r0 = await tfetch("https://www.nseindia.com/", { headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml", "Accept-Language": "en-US,en;q=0.9" }, redirect: "follow" });
    const base = r0.url ? new URL(r0.url).origin : "https://www.nseindia.com";
    const jar = (r0.headers.getSetCookie ? r0.headers.getSetCookie() : []).map((c) => c.split(";")[0]).join("; ");
    const r = await tfetch(base + "/api/allIndices", { headers: { "User-Agent": UA, Accept: "application/json, text/plain, */*", Referer: base + "/market-data/live-market-indices", Cookie: jar } });
    if (!r.ok) return json(502, { error: "NSE returned " + r.status });
    const indices = shape(await r.json());
    if (!indices.length) return json(502, { error: "NSE returned no indices" });
    return json(200, { asOf: new Date().toISOString(), indices }, "public, max-age=30");
  } catch (e) { return json(502, { error: e.message || String(e) }); }
};
exports._test = { shape };
