/**
 * evenflow — kite-client.js
 * Browser side of the Zerodha Kite Connect integration (the secret lives in the Netlify function).
 * Flow: Connect -> Kite login -> kite-callback.html -> token stored here until ~6 AM IST next day.
 */
(function (root) {
  "use strict";
  var TK = "evenflow_kite_token", PREF = "evenflow_use_kite", FN = "/.netlify/functions/kite";
  function get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function del(k) { try { localStorage.removeItem(k); } catch (e) {} }

  function expiry6amIST() {                       // Kite tokens die ~6 AM IST
    var now = new Date(), ist = new Date(now.getTime() + 5.5 * 3600e3);
    var next = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate(), 6, 0, 0) - 5.5 * 3600e3);
    if (next.getTime() <= now.getTime()) next = new Date(next.getTime() + 864e5);
    return next.getTime();
  }
  function token() {
    try { var o = JSON.parse(get(TK) || "null"); if (o && o.token && o.exp > Date.now()) return o.token; } catch (e) {}
    return null;
  }
  function saveToken(t) { set(TK, JSON.stringify({ token: t, exp: expiry6amIST() })); }
  function disconnect() { del(TK); }
  function enabled() { return !!token() && get(PREF) !== "0"; }
  function setEnabled(v) { set(PREF, v ? "1" : "0"); }

  async function connect() {
    var r = await fetch(FN + "?action=login-url"), d = await r.json();
    if (!r.ok) throw new Error(d.error || "Kite not configured on server");
    location.href = d.url;
  }
  async function completeLogin(requestToken) {
    var r = await fetch(FN + "?action=session&request_token=" + encodeURIComponent(requestToken)), d = await r.json();
    if (!r.ok) throw new Error(d.error || "Login failed");
    saveToken(d.access_token); return true;
  }

  /* Batched fetch: groups symbols into calls of 4, strictly one call at a time (Kite rate limits). */
  var pending = [], timer = null, chain = Promise.resolve();
  function fetchOne(sym) {
    return new Promise(function (resolve, reject) {
      pending.push({ sym: sym, resolve: resolve, reject: reject });
      if (!timer) timer = setTimeout(flush, 60);
    });
  }
  function flush() {
    timer = null;
    var items = pending.splice(0);
    for (var i = 0; i < items.length; i += 4) (function (group) { chain = chain.then(function () { return runGroup(group); }); })(items.slice(i, i + 4));
  }
  async function runGroup(group) {
    try {
      var r = await fetch(FN + "?action=data", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: token(), symbols: group.map(function (g) { return g.sym; }) }) });
      var d = await r.json();
      if (r.status === 401) { disconnect(); var e401 = new Error("kite-auth"); e401.kiteAuth = true; throw e401; }
      if (!r.ok) throw new Error(d.error || "HTTP " + r.status);
      group.forEach(function (g) {
        if (d.data && d.data[g.sym]) g.resolve(d.data[g.sym]);
        else g.reject(new Error((d.errors && d.errors[g.sym]) || "No data"));
      });
    } catch (e) { group.forEach(function (g) { g.reject(e); }); }
  }

  async function holdings() {
    var r = await fetch(FN + "?action=holdings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: token() }) });
    var d = await r.json();
    if (r.status === 401) { disconnect(); var e = new Error("Kite session expired - connect again"); e.kiteAuth = true; throw e; }
    if (!r.ok) throw new Error(d.error || "HTTP " + r.status);
    return d;
  }

  /** items: [{key, name}] -> {quotes:{key:{price,prevClose,pct}}, unmatched:[key]} for NSE indices (one Kite /quote call) */
  async function indexQuotes(items) {
    var r = await fetch(FN + "?action=index-quotes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: token(), items: items }) });
    var d = await r.json().catch(function () { return {}; });
    if (r.status === 401) { disconnect(); var e = new Error("Kite session expired"); e.kiteAuth = true; throw e; }
    if (!r.ok) throw new Error(d.error || "HTTP " + r.status);
    return d;
  }

  root.EFKite = { indexQuotes: indexQuotes, holdings: holdings, token: token, enabled: enabled, setEnabled: setEnabled, connect: connect, completeLogin: completeLogin,
                  disconnect: disconnect, fetchOne: fetchOne };
})(window);
