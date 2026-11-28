/**
 * GET /.netlify/functions/news?symbol=INFY.NS&name=Infosys&bse=500209&days=7
 *   -> { symbol, items:[{id,source,time,title,category,tags,importance,url}], warnings:[] }
 *
 * Sources (all unofficial / best-effort - they can change or block cloud IPs without notice):
 *   BSE   corporate announcements (needs the BSE scrip code; resolved automatically when BSE's scrip_id == NSE symbol,
 *         otherwise pass ?bse=CODE)
 *   NSE   corporate announcements (needs a session cookie from the NSE home page)
 *   News  Google News RSS headline search by company name (headline + link only)
 * Check the exchanges' and Google's terms of use before relying on this commercially.
 */
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
const json = (code, body, cache) => ({ statusCode: code, headers: { "Content-Type": "application/json", "Cache-Control": cache || "no-store" }, body: JSON.stringify(body) });

async function tfetch(url, opts, ms) {
  const ctrl = new AbortController(), t = setTimeout(() => ctrl.abort(), ms || 7000);
  try { return await fetch(url, Object.assign({}, opts, { signal: ctrl.signal })); } finally { clearTimeout(t); }
}

/* ───────── classification ───────── */
const RULES = [
  { tag: "RESULTS",     imp: 3, re: /financial results|quarterly results|results for the (quarter|year|half)|unaudited.*results|audited.*results|\bearnings\b|\bq[1-4]\s?fy\s?\d{2}\b.*(result|profit|revenue)/i },
  { tag: "DIVIDEND",    imp: 3, re: /dividend/i },
  { tag: "CORP ACTION", imp: 3, re: /\bbonus\b|stock split|sub-?division of|buy-?back|rights issue|demerger|record date|scheme of arrangement|\bfpo\b|\bqip\b|preferential (issue|allotment)/i },
  { tag: "M&A",         imp: 3, re: /acqui(re|res|red|sition)|merger|amalgamation|takeover|open offer|stake (sale|purchase)|divest|joint venture/i },
  { tag: "GOVERNANCE",  imp: 3, re: /resign|cessation|appointment of (ceo|md|cfo|chairman|auditor|managing director)|change in (management|auditor)|\bauditor\b|fraud|\bsebi\b|penalt|show cause|investigation|\bdefault\b|pledge|encumbr|insider trading|raid|\bed\b notice|income tax (notice|search)/i },
  { tag: "BOARD MEETING", imp: 2, re: /board meeting|outcome of board|meeting of the board/i },
  { tag: "ORDER",       imp: 2, re: /order (win|worth|book)|bags? (an? )?order|secures? (an? )?(order|contract)|contract (worth|win)|letter of (intent|award)|awarded/i },
  { tag: "CONCALL",     imp: 2, re: /conference call|earnings call|analyst.{0,20}(meet|call)|investor (meet|presentation|call)|transcript|audio recording/i },
  { tag: "RATING",      imp: 2, re: /credit rating|\bcrisil\b|\bicra\b|care ratings|india ratings|rating (upgrade|downgrade|reaffirm)/i },
  { tag: "CAPEX/PLANT", imp: 2, re: /capacity expansion|new plant|capex|commission(ing|ed)|launch(es|ed)? (of )?(a )?new/i }
];
const ROUTINE = /newspaper (publication|advertisement)|certificate under|trading window|loss of share certificate|duplicate share|intimation of schedule|regulation 74|shareholders? (meeting|communication)|compliance certificate|disclosure under regulation 30\(?(?!.*(order|acqui))/i;

function classify(title, category, source) {
  const text = (title || "") + " " + (category || "");
  const tags = []; let imp = 0;
  for (const r of RULES) if (r.re.test(text)) { tags.push(r.tag); imp = Math.max(imp, r.imp); }
  if (!imp) imp = source === "News" ? 1 : (ROUTINE.test(text) ? 1 : 2);
  return { tags, importance: imp >= 3 ? "high" : imp === 2 ? "medium" : "low" };
}

/* ───────── date helpers ───────── */
const MON = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
function istToIso(y, mo, d, h, mi, s) { return new Date(Date.UTC(y, mo, d, h || 0, mi || 0, s || 0) - 5.5 * 3600e3).toISOString(); }
function parseTime(s) {
  s = String(s || "").trim(); if (!s) return null;
  let m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?$/.exec(s);            // BSE: no timezone -> IST
  if (m) return istToIso(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
  m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(s);             // NSE: 10-Nov-2026 16:22:33 (IST)
  if (m && MON[m[2].toLowerCase()] != null) return istToIso(+m[3], MON[m[2].toLowerCase()], +m[1], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  const d = new Date(s); return isNaN(d) ? null : d.toISOString();
}
const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const dmy = (d) => { const p = d.toISOString().slice(0, 10).split("-"); return p[2] + "-" + p[1] + "-" + p[0]; };

/* ───────── BSE ───────── */
let _bseMap = null, _bseAt = 0;
const BSEH = { "User-Agent": UA, Accept: "application/json, text/plain, */*", Referer: "https://www.bseindia.com/", Origin: "https://www.bseindia.com" };
async function resolveBse(base) {
  if (!_bseMap || Date.now() - _bseAt > 12 * 3600e3) {
    const r = await tfetch("https://api.bseindia.com/BseIndiaAPI/api/ListofScripData/w?Group=&Scripcode=&industry=&segment=Equity&status=Active", { headers: BSEH }, 9000);
    if (!r.ok) throw new Error("BSE scrip list HTTP " + r.status);
    const arr = await r.json(), map = {};
    (Array.isArray(arr) ? arr : []).forEach((x) => { const id = String(x.scrip_id || x.SCRIP_ID || "").toUpperCase(), cd = x.SCRIP_CD || x.scrip_cd; if (id && cd) map[id] = String(cd); });
    if (!Object.keys(map).length) throw new Error("BSE scrip list empty");
    _bseMap = map; _bseAt = Date.now();
  }
  return _bseMap[base.toUpperCase()] || null;
}
async function bseItems(code, days) {
  const to = new Date(), from = new Date(Date.now() - days * 864e5);
  const url = "https://api.bseindia.com/BseIndiaAPI/api/AnnSubCategoryGetData/w?pageno=1&strCat=-1&subcategory=-1&strPrevDate=" + ymd(from) +
              "&strScrip=" + encodeURIComponent(code) + "&strSearch=P&strToDate=" + ymd(to) + "&strType=C";
  const r = await tfetch(url, { headers: BSEH }, 8000);
  if (!r.ok) throw new Error("BSE announcements HTTP " + r.status);
  const d = await r.json(), rows = (d && d.Table) || [];
  return rows.map((x) => {
    const title = String(x.NEWSSUB || x.HEADLINE || "").replace(/\s+/g, " ").trim(), cat = [x.CATEGORYNAME, x.SUBCATNAME].filter(Boolean).join(" / ");
    const t = parseTime(x.NEWS_DT || x.DissemDT); if (!t || !title) return null;
    const head = String(x.HEADLINE || "").replace(/\s+/g, " ").trim();
    return Object.assign({ id: "bse-" + (x.NEWSID || t + title.slice(0, 20)), source: "BSE", time: t, title: head && head.length > title.length && head.length < 260 ? head : title, category: cat,
      url: x.ATTACHMENTNAME ? "https://www.bseindia.com/xml-data/corpfiling/AttachLive/" + x.ATTACHMENTNAME : "https://www.bseindia.com/corporates/ann.html?scrip=" + code },
      classify(title + " " + head, cat, "BSE"));
  }).filter(Boolean);
}

/* ───────── NSE ───────── */
async function nseItems(sym, days) {
  const r0 = await tfetch("https://www.nseindia.com/", { headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml", "Accept-Language": "en-US,en;q=0.9" }, redirect: "follow" }, 7000);
  const base = r0.url ? new URL(r0.url).origin : "https://www.nseindia.com";
  const jar = (r0.headers.getSetCookie ? r0.headers.getSetCookie() : []).map((c) => c.split(";")[0]).join("; ");
  const to = new Date(), from = new Date(Date.now() - days * 864e5);
  const url = base + "/api/corporate-announcements?index=equities&symbol=" + encodeURIComponent(sym) + "&from_date=" + dmy(from) + "&to_date=" + dmy(to);
  const r = await tfetch(url, { headers: { "User-Agent": UA, Accept: "application/json, text/plain, */*", Referer: base + "/companies-listing/corporate-filings-announcements", Cookie: jar } }, 8000);
  if (!r.ok) throw new Error("NSE announcements HTTP " + r.status);
  const rows = await r.json();
  return (Array.isArray(rows) ? rows : []).map((x) => {
    const t = parseTime(x.an_dt || x.sort_date), title = String(x.desc || "").trim(), body = String(x.attchmntText || "").replace(/\s+/g, " ").trim();
    if (!t || !title) return null;
    return Object.assign({ id: "nse-" + (x.seq_id || t + title.slice(0, 20)), source: "NSE", time: t, title: body && body.length < 260 ? title + " — " + body : title, category: title,
      url: x.attchmntFile || base + "/get-quotes/equity?symbol=" + encodeURIComponent(sym) }, classify(title + " " + body, title, "NSE"));
  }).filter(Boolean);
}

/* ───────── Google News RSS ───────── */
function decode(s) {
  return String(s || "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/<[^>]+>/g, "").trim();
}
function tag(block, name) { const m = new RegExp("<" + name + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + name + ">", "i").exec(block); return m ? decode(m[1]) : ""; }
function parseRss(xml, days) {
  const out = [], cutoff = Date.now() - days * 864e5, re = /<item>([\s\S]*?)<\/item>/gi; let m;
  while ((m = re.exec(xml)) && out.length < 25) {
    const b = m[1]; let title = tag(b, "title"), src = tag(b, "source"); const link = tag(b, "link"), t = parseTime(tag(b, "pubDate"));
    if (!title || !t || new Date(t).getTime() < cutoff) continue;
    if (src && title.endsWith(" - " + src)) title = title.slice(0, -(src.length + 3));
    out.push(Object.assign({ id: "news-" + link.slice(-40), source: "News", time: t, title, category: src || "News", url: link }, classify(title, "", "News")));
  }
  return out;
}
async function newsItems(name, days) {
  const q = '"' + name + '" (stock OR shares OR results OR earnings) when:' + Math.max(1, Math.min(days, 30)) + "d";
  const r = await tfetch("https://news.google.com/rss/search?q=" + encodeURIComponent(q) + "&hl=en-IN&gl=IN&ceid=IN:en", { headers: { "User-Agent": UA } }, 7000);
  if (!r.ok) throw new Error("Google News HTTP " + r.status);
  return parseRss(await r.text(), days);
}

/* ───────── merge ───────── */
function dedupe(items) {
  const seen = new Map();
  items.sort((a, b) => (a.time < b.time ? 1 : -1));
  for (const it of items) {
    const key = it.source === "News" ? it.id : it.time.slice(0, 10) + "|" + it.title.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 50);
    if (!seen.has(key)) seen.set(key, it);
  }
  return [...seen.values()];
}

exports.handler = async (event) => {
  const q = event.queryStringParameters || {};
  const symbol = String(q.symbol || "").trim().toUpperCase();
  if (!/^[A-Z0-9&\-]{1,20}(\.(NS|BO))?$/.test(symbol)) return json(400, { error: "bad symbol" });
  const base = symbol.replace(/\.(NS|BO)$/, "");
  const days = Math.max(1, Math.min(parseInt(q.days || "7", 10) || 7, 30));
  const name = String(q.name || "").replace(/[^\w &.\-']/g, " ").replace(/\s+/g, " ").trim().slice(0, 60) || base;
  const warnings = [];
  const tasks = [];

  tasks.push((async () => {                                                  // BSE
    let code = /^\d{5,6}$/.test(q.bse || "") ? q.bse : null;
    if (!code) { code = await resolveBse(base); if (!code) throw new Error("BSE code not found for " + base + " (pass it manually)"); }
    return bseItems(code, days);
  })().catch((e) => { warnings.push("BSE: " + e.message); return []; }));
  tasks.push(nseItems(base, days).catch((e) => { warnings.push("NSE: " + e.message); return []; }));
  tasks.push(newsItems(name, days).catch((e) => { warnings.push("News: " + e.message); return []; }));

  const all = (await Promise.all(tasks)).flat();
  const items = dedupe(all).slice(0, 80);
  // cache only if something came back; failures should not be cached
  return json(200, { symbol, fetchedAt: new Date().toISOString(), items, warnings }, items.length ? "public, max-age=900" : "no-store");
};
exports._test = { classify, parseTime, parseRss, dedupe };
