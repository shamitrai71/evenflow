/**
 * POST /.netlify/functions/summarize-news
 * body: { items: [{ id, symbol, company, source, category, title, time }] }   (max 20 per call)
 * -> { results: { [id]: { summary, sentiment: "POSITIVE"|"NEGATIVE"|"NEUTRAL" } } }
 * env: OPENAI_API_KEY (or ANTHROPIC_API_KEY), optional EVENFLOW_LLM_MODEL, optional EVENFLOW_ACCESS_KEY (header x-evenflow-key)
 * The model sees only the headline / filing subject, never the full document, and is told so.
 */
const MAX_ITEMS = 20;
const json = (code, body) => ({ statusCode: code, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

const SYSTEM = `You label stock-market news and exchange filings for an Indian equity investor.
You are given ONLY a headline or filing subject for each item, not the full document. Never invent numbers, reasons or details that are not in the text.
For each item return:
- "summary": ONE plain sentence (max 22 words) saying what happened and why it matters to a shareholder. If the text is too thin to say more (e.g. "Outcome of Board Meeting", "Updates"), say so briefly, e.g. "Board meeting outcome filed; the headline gives no details, open the filing."
- "sentiment": "POSITIVE", "NEGATIVE" or "NEUTRAL" from the point of view of the company's shareholders. Use NEUTRAL when the effect is unclear, routine, or cannot be judged from the text alone. Do not guess: a vague headline is NEUTRAL.
Typical guide: new large orders, higher dividends, upgrades, profit growth = POSITIVE; resignations of key people, auditor/regulator action, pledging, rating downgrades, fraud, losses, delays = NEGATIVE; routine compliance filings, trading-window notices, AGM logistics = NEUTRAL.
Reply with JSON only: {"results":[{"id":"...","summary":"...","sentiment":"POSITIVE|NEGATIVE|NEUTRAL"}]} with exactly one entry per input id.`;

function buildUser(items) {
  return "Items:\n" + items.map((it) => JSON.stringify({ id: it.id, company: it.company || it.symbol, source: it.source, category: it.category, headline: it.title, date: String(it.time || "").slice(0, 10) })).join("\n");
}

function parse(text, ids) {
  let t = String(text || "").trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a < 0 || b < a) throw new Error("Model did not return JSON");
  const o = JSON.parse(t.slice(a, b + 1));
  const out = {};
  (o.results || []).forEach((r) => {
    if (!r || !ids.has(String(r.id))) return;
    const s = String(r.sentiment || "").toUpperCase();
    const summary = String(r.summary || "").replace(/\s+/g, " ").trim().slice(0, 220);
    if (!summary) return;
    out[String(r.id)] = { summary, sentiment: s === "POSITIVE" || s === "NEGATIVE" ? s : "NEUTRAL" };
  });
  return out;
}

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return json(405, { error: "POST only" });
  const need = process.env.EVENFLOW_ACCESS_KEY;
  if (need && (event.headers["x-evenflow-key"] || "") !== need) return json(401, { error: "Invalid access key" });
  let body;
  try { body = JSON.parse(event.body || "{}"); } catch (e) { return json(400, { error: "Bad JSON" }); }
  const items = (Array.isArray(body.items) ? body.items : []).filter((i) => i && i.id && i.title).slice(0, MAX_ITEMS)
    .map((i) => ({ id: String(i.id).slice(0, 120), symbol: String(i.symbol || "").slice(0, 20), company: String(i.company || "").slice(0, 80),
      source: String(i.source || "").slice(0, 10), category: String(i.category || "").slice(0, 120), title: String(i.title).slice(0, 400), time: i.time }));
  if (!items.length) return json(400, { error: "No items" });
  const ids = new Set(items.map((i) => i.id)), user = buildUser(items);

  try {
    let text;
    if (process.env.OPENAI_API_KEY) {
      const r = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + process.env.OPENAI_API_KEY },
        body: JSON.stringify({ model: process.env.EVENFLOW_LLM_MODEL || "gpt-4o-mini", temperature: 0.1, response_format: { type: "json_object" },
          messages: [{ role: "system", content: SYSTEM }, { role: "user", content: user }] })
      });
      const d = await r.json();
      if (!r.ok) return json(502, { error: (d.error && d.error.message) || "LLM error " + r.status });
      text = d.choices[0].message.content;
    } else if (process.env.ANTHROPIC_API_KEY) {
      const r = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST", headers: { "Content-Type": "application/json", "x-api-key": process.env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model: process.env.EVENFLOW_LLM_MODEL || "claude-sonnet-4-5", max_tokens: 2048, temperature: 0.1, system: SYSTEM, messages: [{ role: "user", content: user }] })
      });
      const d = await r.json();
      if (!r.ok) return json(502, { error: (d.error && d.error.message) || "LLM error " + r.status });
      text = d.content.map((c) => c.text || "").join("");
    } else return json(501, { error: "No LLM key configured. Set OPENAI_API_KEY or ANTHROPIC_API_KEY in Netlify env vars." });
    return json(200, { results: parse(text, ids) });
  } catch (e) { return json(500, { error: e.message || String(e) }); }
};
exports._test = { parse, buildUser };
