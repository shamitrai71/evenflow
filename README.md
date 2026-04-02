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
├── auth.js          ← Auth reference (already inlined in all pages)
└── assets/
    ├── logo.png     ← Add your logo here
    └── favicon.png  ← Add your favicon here
```

## Backend (Python FastAPI)

The dashboard connects to a FastAPI backend for live signals.
Deploy it separately on Railway/Render, then set the URL via:
**Admin Panel → System tab → Backend API URL**

Without the backend the dashboard shows a friendly offline message.

## Notes
- All auth is localStorage-based (client-side demo mode)
- Super admin credentials are hardcoded and self-heal on every load
- For production: swap auth.js logic for Netlify Identity or Supabase Auth
