/** evenflow - fib-ui.js : shared rendering for the Fibonacci setup and its backtest (used by research.html and portfolio.html) */
(function (root) {
  "use strict";
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function inr(v) { return "&#8377;" + Number(v).toLocaleString("en-IN", { maximumFractionDigits: 2 }); }
  function sg(v) { return (v >= 0 ? "+" : "") + v.toFixed(1) + "%"; }

  function renderSetup(f) {
    if (!f) return "<p class='muted'>Not enough price history.</p>";
    if (!f.active) return "<p class='muted' style='line-height:1.6'>" + esc(f.note) + "</p>";
    var h = "<p style='line-height:1.7;margin:0 0 10px'>Rising swing: low <b>" + inr(f.A.price) + "</b> (" + esc(f.A.date) + ") &rarr; high <b>" + inr(f.B.price) + "</b> (" + esc(f.B.date) +
      ") &rarr; pullback low <b>" + inr(f.C.price) + "</b> (" + esc(f.C.date) + "), retracing " + f.retracePct + "% of the rise. Price is now " + inr(f.price) + ".</p>";
    h += "<div style='overflow-x:auto'><table class='fib-t'><thead><tr><th>Extension</th><th>Level</th><th>From price</th><th>Reward : risk</th><th>Status</th></tr></thead><tbody>";
    f.levels.forEach(function (l) {
      h += "<tr><td>" + l.ratio + "</td><td>" + inr(l.price) + "</td><td>" + sg(l.pctFromPrice) + "</td><td>" + (l.rr == null ? "&mdash;" : l.rr + " : 1") + "</td><td>" +
        (l.reached ? "<span class='pos'>reached</span>" : (Math.abs(l.pctFromPrice) <= 1 ? "<b style='color:var(--gold)'>within 1%</b>" : "open")) + "</td></tr>";
    });
    h += "</tbody></table></div><p class='muted' style='margin-top:8px;line-height:1.6'>Stop reference " + inr(f.stop) + " (just under the pullback low, " + f.riskPct + "% below price). A close below the pullback low cancels the setup. Reward : risk is the gain to each level divided by the loss to the stop.</p>";
    return h;
  }

  function renderBacktest(sum, label) {
    if (!sum || !sum.setups) return "<p class='muted'>No setups found in this history, so there is nothing to test.</p>";
    var fibs = sum.rows.filter(function (r) { return r.fib && r.excessPct != null; }), avg = fibs.length ? fibs.reduce(function (a, r) { return a + r.excessPct; }, 0) / fibs.length : 0;
    var verdict;
    if (sum.setups < 30) verdict = "<b>Too few setups (" + sum.setups + ") to conclude anything.</b> Results this small are mostly luck.";
    else if (Math.abs(avg) < 3) verdict = "<b>No sign the Fibonacci levels are special.</b> They were reached about as often as the ordinary levels around them (" + (avg >= 0 ? "+" : "") + avg.toFixed(1) + " points on average).";
    else if (avg < 0) verdict = "<b>Fibonacci levels were reached less often</b> than the levels around them (" + avg.toFixed(1) + " points), which is consistent with price stalling there.";
    else verdict = "<b>Fibonacci levels were reached more often</b> than the levels around them (+" + avg.toFixed(1) + " points). With limited data, treat this as a hint, not proof.";
    var h = "<p style='line-height:1.6;margin:0 0 8px'>" + verdict + " Based on <b>" + sum.setups + "</b> past setup" + (sum.setups > 1 ? "s" : "") + (label ? " " + esc(label) : "") + ".</p>";
    h += "<div style='overflow-x:auto'><table class='fib-t'><thead><tr><th>Level</th><th>Reached before the stop</th><th>Stopped out first</th><th>Avg result (R)</th><th>Compared with nearby levels</th></tr></thead><tbody>";
    sum.rows.forEach(function (r) {
      if (r.hitPct == null) return;
      h += "<tr class='" + (r.fib ? "fibrow" : "") + "'><td>" + r.ratio + (r.fib ? " &#9670;" : "") + "</td><td>" + r.hitPct + "%</td><td>" + r.stopPct + "%</td><td class='" + (r.avgR > 0 ? "pos" : "neg") + "'>" + (r.avgR > 0 ? "+" : "") + r.avgR + "</td><td>" +
        (r.excessPct != null ? (r.excessPct >= 0 ? "+" : "") + r.excessPct + " pts (expected " + r.expectedPct + "%)" : "") + "</td></tr>";
    });
    h += "</tbody></table></div><p class='muted' style='margin-top:8px;line-height:1.6'>&#9670; = Fibonacci level. Each setup is entered when the pullback low is first confirmed, using only data available at that time. A level counts as reached if price touched it before touching the stop within 6 months; when both happen on the same day, the stop is assumed first. R is profit in multiples of the risk to the stop (a stop-out is &minus;1R). Average results include the market's own upward drift, so a positive R does not by itself prove the levels add anything; the last column is the fairer test. Costs and slippage are ignored.</p>";
    return h;
  }
  root.EFFib = { renderSetup: renderSetup, renderBacktest: renderBacktest };
})(window);
