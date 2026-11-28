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
