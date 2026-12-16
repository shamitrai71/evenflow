/**
 * GET /.netlify/functions/yahoo?symbol=INFY.NS
 * Server-side Yahoo chart fetch (no third-party CORS proxy). Fallback data source when Kite is not connected.
 */
exports.handler = async (event) => {
  const symbol = ((event.queryStringParameters || {}).symbol || "").trim();
  if (!/^[A-Z0-9&\-.^]{1,24}$/i.test(symbol)) return { statusCode: 400, body: JSON.stringify({ error: "bad symbol" }) };
  const range = ["5d", "1y", "2y", "5y", "10y"].includes((event.queryStringParameters || {}).range) ? event.queryStringParameters.range : "1y";
  const url = "https://query1.finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(symbol) +
              "?interval=1d&range=" + range + "&includePrePost=false&events=div%2Csplit";
  try {
    const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (compatible; evenflow/1.0)", Accept: "application/json" } });
    const body = await r.text();
    return { statusCode: r.status, headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=120" }, body };
  } catch (e) {
    return { statusCode: 502, body: JSON.stringify({ error: e.message }) };
  }
};
