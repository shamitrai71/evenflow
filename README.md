# evenflow — Algo Signal Dashboard

## Deploy to Netlify (3 steps)

1. **Create a GitHub repo** and push all files from this ZIP to the root
2. **Go to [app.netlify.com](https://app.netlify.com)** → Add new site → Import from Git → select your repo
3. Netlify auto-detects `netlify.toml` → click **Deploy Site** ✅

## Login Credentials

| Role        | Username      | Password  |
|-------------|---------------|-----------|
| Super Admin | `shamitrai71` | `super124`|
| Admin       | `admin`       | `admin123`|

## File Structure

```
/
├── index.html       ← Dashboard (protected, requires login)
├── login.html       ← Sign in page
├── admin.html       ← Super Admin panel (approvals, users, system)
├── profile.html     ← User profile & watchlist settings
├── alerts.html      ← Alert channel configuration
├── styles.css       ← Global stylesheet (all pages)
├── netlify.toml     ← Netlify deploy config
├── research.html    ← Per-stock research (fundamentals, AI call analysis, scores)
├── engine.js, callprompt.js, research-store.js, market-data.js, kite-client.js, kite-callback.html
├── netlify/functions/ ← analyze-call, kite, yahoo
├── auth.js          ← Auth (inlined in older pages, loaded by research.html)
└── assets/
    ├── logo.png     ← Add your logo here
    └── favicon.png  ← Add your favicon here
```

## What's new (v5)

- **Scoring engine** (`engine.js`): Technical 6 factors x 10 (RSI, volume, momentum, A/D, EMA structure, breakout), Fundamental 40 pts (ROE, ROCE, debt, sales, profit, promoter), Management score from AI call analysis, and an Overall score (Tech 45 / Fund 30 / Mgmt 25, re-weighted to 60/40 when no call analysis exists). BUY >= 70, SELL <= 35.
- **Research page** (`research.html?symbol=INFY`): factor breakdowns, MACD/ADX/Supertrend/ATR/OBV, fundamentals entry + CSV import, transcript upload (PDF/MD/TXT) and AI call analysis (summary, management score, risks, opportunities, Q&A, guidance change vs previous quarter, bull/bear, stickiness vs moat, 3-year view). Results are stored as JSON and reused.
- **Dashboard**: Tech / Fund / Mgmt / Overall columns, sorted by overall score, symbols link to Research.
- **Data layer** (`market-data.js`): Kite Connect -> Yahoo via Netlify function -> public CORS proxies.

- **News & filings** (`news.html`, Research page section, dashboard badges): BSE and NSE announcements plus Google News headlines for the watchlist, fetched on demand by `netlify/functions/news.js`, cached in the browser for 30 minutes, tagged (results, dividend, corporate action, M&A, governance, board meeting, order, concall, rating) and ranked by importance. The browser remembers what you've seen, so each visit highlights what is new. These are unofficial public endpoints; they can change or block cloud servers. No API keys needed. If BSE filings don't appear for a stock, enter its 6-digit BSE code on the Research page.

### Netlify environment variables
| Variable | Purpose |
|---|---|
| `OPENAI_API_KEY` or `ANTHROPIC_API_KEY` | AI call analysis (`EVENFLOW_LLM_MODEL` optional) |
| `EVENFLOW_ACCESS_KEY` | optional shared secret for the AI function |
| `KITE_API_KEY`, `KITE_API_SECRET` | Zerodha Kite Connect |

Kite: in the Kite developer console set the **redirect URL** to `https://<your-site>/kite-callback.html`, then click **Connect Kite** on the dashboard once each trading day (tokens expire ~6 AM IST). The Kite function was written to the v3 docs and has not been run against a live account - test it first.

Without those variables everything still works: Yahoo data, manual fundamentals, and the "copy prompt / paste JSON" route for call analysis.

## Backend (legacy FastAPI, optional)

The dashboard connects to a FastAPI backend for live signals.
Deploy it separately on Railway/Render, then set the URL via:
**Admin Panel → System tab → Backend API URL**

Without the backend the dashboard shows a friendly offline message.

## Notes
- All auth is localStorage-based (client-side demo mode)
- Super admin credentials are hardcoded and self-heal on every load
- For production: swap auth.js logic for Netlify Identity or Supabase Auth


## Portfolio (Zerodha holdings)

`portfolio.html` shows your Zerodha holdings with Evenflow ratings. It uses the same Kite login as the dashboard (no new env vars) via the `holdings` action of `netlify/functions/kite.js`, which calls Kite's `/portfolio/holdings`.

- Holdings are stored only in this browser (`localStorage` key `evenflow_holdings`) and are never sent to an Evenflow server. "Clear from this browser" removes them.
- The Kite session expires about 6 AM IST; the last snapshot stays visible and you reconnect to refresh.
- Shows value, P&L, day change, weight, overall/tech/fund score, a value-weighted portfolio score and "Worth a look" flags (SELL-rated large positions, concentration, deep losses, low management score).
- "Use as watchlist" saves the holdings as a watchlist named "Zerodha holdings" so the Dashboard and News follow it.
- Written against the Kite Connect v3 docs; not run against a live account in development.


## AI news summaries

On the News page, **✨ AI summaries** adds a one-line summary and a Positive / Negative / Neutral tag to each key event (importance "high") in the chosen period, and the **sentiment** filter lets you show only negative or positive items.

- Backend: `netlify/functions/summarize-news.js`, using the same env vars as call analysis (`OPENAI_API_KEY` or `ANTHROPIC_API_KEY`, optional `EVENFLOW_LLM_MODEL` and `EVENFLOW_ACCESS_KEY`). Up to 15 items per model call and 45 per click.
- It runs only when you click, so you control the cost. Results are cached per item in this browser (`evenflow_news_ai`, latest 800), so each item is summarised once.
- The model sees only the headline or filing subject, not the full document. Vague headlines are tagged Neutral and say so.

### Sentiment on the Dashboard and Portfolio

Once key events have been tagged on the News page, the tags show up elsewhere:

- **Dashboard:** a news badge turns red when any new announcement for that stock is tagged negative, and the "what's new" strip lists the affected stocks.
- **Portfolio:** a "News (7d)" column counts negative and positive key events per holding (and how many are still untagged), and holdings of 3% or more with a negative key event get a "Worth a look" flag.
- Tags are read from the browser cache only; nothing is summarised automatically, so no AI cost is incurred on these pages.

## Volatility and Monte Carlo risk

- **Volatility (engine.js `volatility`)**: RiskMetrics EWMA (λ = 0.94) on daily log returns, i.e. a GARCH(1,1) with ω = 0, α = 0.06, β = 0.94, not a fitted GARCH. Shows annualised volatility, its percentile over the last year (CALM / NORMAL / ELEVATED / HIGH) and typical 1-day and 5-day moves. It says how large moves are likely to be, not their direction, and it cannot see scheduled shocks such as results or the budget. Shown as chips on Research and a "Vol p.a." column plus a flag on Portfolio.
- **Monte Carlo (engine.js `monteCarlo`)**: on the Portfolio page, "Run simulation" fetches 5 years of daily history per holding (Netlify `yahoo` function, `range=5y`) and runs a joint block bootstrap (10-day blocks, same days for every stock, 2,000 paths, buy-and-hold). Output: percentile range of outcomes for 1 or 3 years, chance of loss, and drawdown. Holdings with under about 3 years of history are left out and listed. The default "no drift" option removes each stock's historical average return so the range shows risk only; "as the last 5 years went" is optimistic and is labelled so.

## Fibonacci extensions (guide only, not scored)

- **Engine** (`engine.js`): a causal ATR-zigzag finds swing pivots (a swing counts only after price reverses 3 x ATR). A setup is a rising low A, high B and higher pullback low C (retracement 38.2%-78.6%, leg of at least 6 ATR), with price back above C. Targets are `C + ratio x (B - A)` for 1.272, 1.618, 2.0, 2.618; stop reference is C - 0.5 ATR. Long side only.
- **Where it shows**: Research ("Fibonacci extension targets" card with levels, % from price and reward:risk); Dashboard (price lines on the chart for the selected stock, and a "&#9670; 1.272" tag beside the symbol when price is within 1% of a level); Portfolio ("Next Fib target" column).
- **Backtest** (Research: this stock; Portfolio: pooled over holdings): walk-forward, uses only data available at each bar, enters when C is first confirmed, counts a level as reached if hit before the stop within 6 months (same-bar = stop first), and compares each Fibonacci ratio with the non-Fibonacci levels around it. On random-walk test data the Fibonacci levels showed no edge (within about 0.6 points), as they should.
- It does not feed the Tech/Overall score.

## Live index boxes

The index boxes in the Watchlist Manager (Nifty Indices tab) show each index's day change, tinted green or red (stronger tint for bigger moves) and flash three times, in green or red, when the quote first loads and whenever the number changes. They refresh every minute while the NSE is open (Mon-Fri 9:15-15:30 IST) and the tab is visible. Quotes come from Yahoo index tickers (`INDEX_QUOTE` in `index.html`); an index with no mapped or working ticker simply stays uncoloured. The flashing stops for people who have reduced motion switched on.

Also fixed: the day's change for stocks is now calculated against the previous session's close (the candle before the latest). Yahoo's `chartPreviousClose` is the close before the start of the requested range, which for a 1-year chart is about a year ago.

## More indices and world markets

- The Nifty Indices tab now also has PSU Bank, Private Bank, Media, Oil & Gas, Commodities, CPSE, PSE, MNC, Services Sector, India Consumption, Capital Markets, Chemicals, India Defence, India Digital, India Manufacturing, India Tourism, Mobility, Housing, Midsmallcap 400 and Largemidcap 250 (Microcap 250 and Total Market were already there). Their stocks load live from NSE's index archive files (`nse-lists`, which now tries both spellings of each file name); there is no built-in fallback list, so if NSE has renamed a file or blocks the request you get a "needs the live NSE list" message.
- Day-change quotes for all index boxes come first from `netlify/functions/index-quotes.js` (NSE `allIndices`, one call for every index, unofficial and sometimes blocked from cloud IPs), then from Yahoo tickers (`INDEX_QUOTE` in `index.html`) for any index NSE did not supply.
- A "World markets" block (S&P 500, Dow, Nasdaq, Russell 2000, TSX, Bovespa, FTSE, DAX, CAC, Euro Stoxx 50, Nikkei, Hang Seng, Shanghai, KOSPI, Taiwan, ASX 200, Straits Times, India VIX, CBOE VIX, USD/INR, Brent, Gold) uses Yahoo tickers (`WORLD`). India VIX, CBOE VIX and USD/INR are tinted red when they rise. Quotes load when you open the Watchlist Manager, not at page load.
- Fixed: a symbol Yahoo could not find (JSON error from the `yahoo` function) no longer makes the app think the function is missing and drop to slow public CORS proxies.

## Index quotes from Zerodha Kite

When Kite is connected (the same daily login as the rest), the index boxes and India VIX get their quotes from Kite first: `kite.js` action `index-quotes` reads the NSE index names from Kite's instrument list (rows with segment `INDICES`), matches your cards to them (case, spaces and "SMLCAP"/"SMALLCAP"-style spelling differences are ignored), and fetches all of them in one `/quote` call. The day's change is last price against `ohlc.close` (previous close). Indices Kite cannot match or price fall back to NSE's feed, then Yahoo tickers. If the Kite session has expired the app drops the token and continues with NSE and Yahoo. World indices, gold, Brent and USD/INR still come from Yahoo (Kite offers Indian exchanges only).

Also: the instrument-list parser is now quote-aware, so a company name containing a comma can no longer shift the columns.

Like the rest of the Kite code, this was written against the Kite Connect v3 documentation and tested with mocked responses, not a live account.
