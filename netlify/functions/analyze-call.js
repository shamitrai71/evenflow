/**
 * POST /.netlify/functions/analyze-call
 * body: { symbol, quarter, transcript, previous? }
 * env:  OPENAI_API_KEY  (or ANTHROPIC_API_KEY)
 *       EVENFLOW_LLM_MODEL   optional (default gpt-4o-mini / claude-sonnet-4-5)
 *       EVENFLOW_ACCESS_KEY  optional shared secret; if set, requests must send header x-evenflow-key
 */
const P = require("../../callprompt.js");

const MAX_CHARS = 150000;
const json = (code, body) => ({ statusCode: code, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return json(405, { error: "POST only" });

  const need = process.env.EVENFLOW_ACCESS_KEY;
  if (need && (event.headers["x-evenflow-key"] || "") !== need) return json(401, { error: "Invalid access key" });

  let body;
  try { body = JSON.parse(event.body || "{}"); } catch (e) { return json(400, { error: "Bad JSON" }); }
  let transcript = String(body.transcript || "").trim();
  if (transcript.length < 500) return json(400, { error: "Transcript too short" });
  const truncated = transcript.length > MAX_CHARS;
  if (truncated) transcript = transcript.slice(0, MAX_CHARS);

  const user = P.buildUserPrompt({ symbol: body.symbol, quarter: body.quarter, previous: body.previous, transcript });

  try {
    let text;
    if (process.env.OPENAI_API_KEY) {
      const r = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + process.env.OPENAI_API_KEY },
        body: JSON.stringify({
          model: process.env.EVENFLOW_LLM_MODEL || "gpt-4o-mini",
          temperature: 0.2,
          response_format: { type: "json_object" },
          messages: [{ role: "system", content: P.SYSTEM }, { role: "user", content: user }]
        })
      });
      const d = await r.json();
      if (!r.ok) return json(502, { error: (d.error && d.error.message) || "LLM error " + r.status });
      text = d.choices[0].message.content;
    } else if (process.env.ANTHROPIC_API_KEY) {
      const r = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-api-key": process.env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({
          model: process.env.EVENFLOW_LLM_MODEL || "claude-sonnet-4-5",
          max_tokens: 4096, temperature: 0.2, system: P.SYSTEM,
          messages: [{ role: "user", content: user }]
        })
      });
      const d = await r.json();
      if (!r.ok) return json(502, { error: (d.error && d.error.message) || "LLM error " + r.status });
      text = d.content.map((c) => c.text || "").join("");
    } else {
      return json(501, { error: "No LLM key configured. Set OPENAI_API_KEY or ANTHROPIC_API_KEY in Netlify env vars." });
    }
    const analysis = P.parseAnalysis(text);
    return json(200, { analysis, truncated });
  } catch (e) {
    return json(500, { error: e.message || String(e) });
  }
};
