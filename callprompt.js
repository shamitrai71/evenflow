/**
 * evenflow — callprompt.js
 * Shared by the browser (copy-prompt fallback) and the Netlify function.
 * Defines the conference-call analysis prompt and normalises the model's JSON.
 */
(function (root) {
  "use strict";

  var SYSTEM =
    "You are an equity research analyst covering Indian listed companies. " +
    "You read earnings / conference call transcripts and return ONLY a single JSON object, no prose, no markdown fences. " +
    "Ground every statement in the transcript; never invent numbers. If something is not discussed, use null or an empty list. " +
    "Scores are 0-10 (10 = best). For risk_profile, 10 means LOW risk.";

  var SHAPE = {
    summary: { outlook: "POSITIVE | NEUTRAL | NEGATIVE", headline: "one line", bullets: ["3-6 short bullets"] },
    scores: {
      management_confidence: "0-10: tone, specificity, ownership of misses",
      growth_visibility: "0-10: order book, pipeline, guidance clarity",
      risk_profile: "0-10: 10 = low risk",
      capital_allocation: "0-10: capex discipline, dividends, buybacks, M&A, leverage",
      analyst_reception: "0-10: how analyst questions read (sceptical vs comfortable)"
    },
    risks: [{ title: "", detail: "", severity: "HIGH | MEDIUM | LOW" }],
    opportunities: [{ title: "", detail: "" }],
    qa: [{ analyst_question: "", management_response: "", theme: "" }],
    repeated_themes: ["themes analysts kept returning to"],
    guidance: {
      overall: "RAISED | CUT | MAINTAINED | NEW | NONE",
      items: [{ metric: "", previous: "string or null", current: "", change: "RAISED | CUT | MAINTAINED | NEW | WITHDRAWN" }]
    },
    bull: ["bull case points"],
    bear: ["bear case points"],
    business_quality: {
      stickiness: { score: "0-10", note: "customer switching costs / repeat revenue" },
      moat: { score: "0-10", note: "pricing power, scale, brand, IP - judged separately from stickiness" }
    },
    three_year_view: "2-3 sentences on the 3-year outlook implied by the call",
    verdict: { stance: "BUY | HOLD | SELL (based on this call only)", rationale: "one or two sentences" }
  };

  function buildUserPrompt(opts) {
    opts = opts || {};
    var p = "Company: " + (opts.symbol || "unknown") + (opts.quarter ? " | Period: " + opts.quarter : "") + "\n\n";
    p += "Return JSON with exactly this shape:\n" + JSON.stringify(SHAPE, null, 2) + "\n\n";
    if (opts.previous) {
      p += "PREVIOUS CALL (for guidance comparison - compare metric by metric and set 'previous' accordingly):\n" +
           JSON.stringify(opts.previous) + "\n\n";
    } else {
      p += "No previous call supplied: set guidance.items[].previous to null unless the speaker states the prior figure.\n\n";
    }
    p += "TRANSCRIPT:\n\"\"\"\n" + (opts.transcript || "") + "\n\"\"\"";
    return p;
  }

  function n10(v) { var x = Number(v); return isFinite(x) ? Math.max(0, Math.min(10, x)) : null; }
  function arr(v) { return Array.isArray(v) ? v : []; }
  function str(v) { return v == null ? "" : String(v); }
  function oneOf(v, list, d) { v = str(v).toUpperCase(); return list.indexOf(v) > -1 ? v : d; }

  /** Accepts raw text or object; strips fences; returns a clean analysis object or throws. */
  function parseAnalysis(raw) {
    var o = raw;
    if (typeof raw === "string") {
      var t = raw.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
      var a = t.indexOf("{"), b = t.lastIndexOf("}");
      if (a < 0 || b < 0) throw new Error("No JSON object found");
      o = JSON.parse(t.slice(a, b + 1));
    }
    if (!o || typeof o !== "object") throw new Error("Invalid analysis");
    var s = o.scores || {};
    var bq = o.business_quality || {};
    var out = {
      summary: {
        outlook: oneOf(o.summary && o.summary.outlook, ["POSITIVE", "NEUTRAL", "NEGATIVE"], "NEUTRAL"),
        headline: str(o.summary && o.summary.headline),
        bullets: arr(o.summary && o.summary.bullets).map(str)
      },
      scores: {
        management_confidence: n10(s.management_confidence), growth_visibility: n10(s.growth_visibility),
        risk_profile: n10(s.risk_profile), capital_allocation: n10(s.capital_allocation),
        analyst_reception: n10(s.analyst_reception)
      },
      risks: arr(o.risks).map(function (r) { return { title: str(r.title), detail: str(r.detail), severity: oneOf(r.severity, ["HIGH", "MEDIUM", "LOW"], "MEDIUM") }; }),
      opportunities: arr(o.opportunities).map(function (r) { return { title: str(r.title), detail: str(r.detail) }; }),
      qa: arr(o.qa).map(function (q) { return { analyst_question: str(q.analyst_question), management_response: str(q.management_response), theme: str(q.theme) }; }),
      repeated_themes: arr(o.repeated_themes).map(str),
      guidance: {
        overall: oneOf(o.guidance && o.guidance.overall, ["RAISED", "CUT", "MAINTAINED", "NEW", "NONE"], "NONE"),
        items: arr(o.guidance && o.guidance.items).map(function (g) {
          return { metric: str(g.metric), previous: g.previous == null ? null : str(g.previous), current: str(g.current),
                   change: oneOf(g.change, ["RAISED", "CUT", "MAINTAINED", "NEW", "WITHDRAWN"], "NEW") };
        })
      },
      bull: arr(o.bull).map(str), bear: arr(o.bear).map(str),
      business_quality: {
        stickiness: { score: n10(bq.stickiness && bq.stickiness.score), note: str(bq.stickiness && bq.stickiness.note) },
        moat: { score: n10(bq.moat && bq.moat.score), note: str(bq.moat && bq.moat.note) }
      },
      three_year_view: str(o.three_year_view),
      verdict: { stance: oneOf(o.verdict && o.verdict.stance, ["BUY", "HOLD", "SELL"], "HOLD"), rationale: str(o.verdict && o.verdict.rationale) }
    };
    return out;
  }

  var api = { SYSTEM: SYSTEM, SHAPE: SHAPE, buildUserPrompt: buildUserPrompt, parseAnalysis: parseAnalysis };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.EFPrompt = api;
})(typeof window !== "undefined" ? window : this);
