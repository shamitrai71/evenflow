/**
 * evenflow — auth.js  v4
 * Super Admin: shamitrai71 / super124
 *
 * All code is wrapped in a single try/catch so a localStorage block
 * (file://, Safari ITP, private mode) can never prevent functions loading.
 */

/* ─────────────────────────────────────────────────────────────────────────────
   STORAGE — completely safe wrapper; falls back to in-memory object
───────────────────────────────────────────────────────────────────────────── */
var _mem = {};          // in-memory fallback when localStorage is unavailable
var _useLS = false;

try {
  localStorage.setItem("_ab_test", "1");
  localStorage.removeItem("_ab_test");
  _useLS = true;
} catch(e) {
  console.warn("evenflow: localStorage unavailable, using in-memory storage.");
}

var _store = {
  get: function(k) {
    try { return _useLS ? localStorage.getItem(k) : (_mem[k] !== undefined ? _mem[k] : null); }
    catch(e) { return _mem[k] !== undefined ? _mem[k] : null; }
  },
  set: function(k, v) {
    try { if (_useLS) localStorage.setItem(k, v); } catch(e) {}
    _mem[k] = v;   // always write memory copy as backup
  },
  remove: function(k) {
    try { if (_useLS) localStorage.removeItem(k); } catch(e) {}
    delete _mem[k];
  }
};

/* ─────────────────────────────────────────────────────────────────────────────
   CONSTANTS & SEED DATA
───────────────────────────────────────────────────────────────────────────── */
var AUTH_KEY      = "evenflow_session";
var USERS_KEY     = "evenflow_users";
var APPROVALS_KEY = "evenflow_approvals";

var DEFAULT_USERS = [
  {
    id: "u1", name: "Shamit Rai", username: "shamitrai71",
    email: "shamitrai71@evenflow.app", password: "super124",
    role: "superadmin", status: "active",
    watchlist: "RELIANCE.NS,TCS.NS,HDFCBANK.NS,INFY.NS,WIPRO.NS,ICICIBANK.NS",
    created: "2024-01-01"
  },
  {
    id: "u2", name: "Admin User", username: "admin",
    email: "admin@evenflow.app", password: "admin123",
    role: "admin", status: "active",
    watchlist: "RELIANCE.NS,TCS.NS,HDFCBANK.NS",
    created: "2024-03-15"
  }
];

/* ─────────────────────────────────────────────────────────────────────────────
   USER STORE
───────────────────────────────────────────────────────────────────────────── */
function getUsers() {
  var raw = _store.get(USERS_KEY);
  if (!raw) {
    _store.set(USERS_KEY, JSON.stringify(DEFAULT_USERS));
    return DEFAULT_USERS.slice();
  }
  try {
    var users = JSON.parse(raw);
    /* Ensure correct super-admin is always present */
    var hasSA = false;
    for (var i = 0; i < users.length; i++) {
      if (users[i].role === "superadmin") {
        users[i].username = "shamitrai71";
        users[i].password = "super124";
        users[i].name     = "Shamit Rai";
        users[i].status   = "active";
        hasSA = true;
        break;
      }
    }
    if (!hasSA) users.unshift(DEFAULT_USERS[0]);
    return users;
  } catch(e) {
    return DEFAULT_USERS.slice();
  }
}

function saveUsers(users) {
  _store.set(USERS_KEY, JSON.stringify(users));
}

/* ─────────────────────────────────────────────────────────────────────────────
   APPROVAL QUEUE
───────────────────────────────────────────────────────────────────────────── */
function getApprovals() {
  var raw = _store.get(APPROVALS_KEY);
  if (!raw) return [];
  try { return JSON.parse(raw); } catch(e) { return []; }
}

function saveApprovals(list) {
  _store.set(APPROVALS_KEY, JSON.stringify(list));
}

function getPendingApprovals() {
  return getApprovals().filter(function(a) { return a.status === "pending"; });
}

function pendingCount() {
  return getPendingApprovals().length;
}

function queueApproval(user) {
  var list = getApprovals();
  list.push({
    id: "a" + Date.now(),
    userId: user.id, userName: user.name,
    userEmail: user.email, username: user.username,
    role: user.role,
    requestedAt: new Date().toISOString(),
    status: "pending", note: ""
  });
  saveApprovals(list);
}

function processApproval(approvalId, action, note) {
  var list = getApprovals();
  var approval = null;
  for (var i = 0; i < list.length; i++) {
    if (list[i].id === approvalId) { approval = list[i]; break; }
  }
  if (!approval) return { ok: false, error: "Not found." };
  approval.status      = action;
  approval.note        = note || "";
  approval.processedAt = new Date().toISOString();
  saveApprovals(list);

  var users = getUsers();
  for (var j = 0; j < users.length; j++) {
    if (users[j].id === approval.userId) {
      users[j].status = action === "approved" ? "active" : "inactive";
      break;
    }
  }
  saveUsers(users);
  return { ok: true };
}

/* ─────────────────────────────────────────────────────────────────────────────
   SESSION
───────────────────────────────────────────────────────────────────────────── */
function getSession() {
  var raw = _store.get(AUTH_KEY);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch(e) { return null; }
}

function setSession(user) {
  var s = {
    id: user.id, name: user.name, username: user.username,
    email: user.email, role: user.role,
    watchlist: user.watchlist, loginAt: new Date().toISOString()
  };
  _store.set(AUTH_KEY, JSON.stringify(s));
  return s;
}

function clearSession() {
  _store.remove(AUTH_KEY);
}

/* ─────────────────────────────────────────────────────────────────────────────
   AUTH FUNCTIONS  (these are what pages call)
───────────────────────────────────────────────────────────────────────────── */
function login(identifier, password) {
  var users = getUsers();
  var id    = (identifier || "").toLowerCase().trim();
  var user  = null;
  for (var i = 0; i < users.length; i++) {
    var u = users[i];
    var matchU = u.username && u.username.toLowerCase() === id;
    var matchE = u.email    && u.email.toLowerCase()    === id;
    if ((matchU || matchE) && u.password === password) { user = u; break; }
  }
  if (!user)
    return { ok: false, error: "Invalid username/email or password." };
  if (user.status === "pending")
    return { ok: false, error: "Your account is awaiting Super Admin approval." };
  if (user.status !== "active")
    return { ok: false, error: "Account inactive. Contact the Super Admin." };
  return { ok: true, session: setSession(user) };
}

function logout() {
  clearSession();
  window.location.href = "login.html";
}

function requireAuth(requiredRole) {
  var session = getSession();
  if (!session) { window.location.href = "login.html"; return null; }
  if (requiredRole) {
    var allowed = Array.isArray(requiredRole) ? requiredRole : [requiredRole];
    if (allowed.indexOf(session.role) === -1) { window.location.href = "index.html"; return null; }
  }
  return session;
}

function redirectIfLoggedIn() {
  if (getSession()) window.location.href = "index.html";
}

function isSuperAdmin(s) { return s != null && s.role === "superadmin"; }
function isAdmin(s)      { return s != null && (s.role === "admin" || s.role === "superadmin"); }

/* ─────────────────────────────────────────────────────────────────────────────
   NAVBAR + BACK BUTTON
───────────────────────────────────────────────────────────────────────────── */

/* Page hierarchy — defines where each page "lives" for breadcrumb + back logic */
var PAGE_META = {
  "dashboard": { label: "Dashboard", href: "index.html",   parent: null },
  "research":  { label: "Research",  href: "research.html", parent: "dashboard" },
  "news":      { label: "News",      href: "news.html",     parent: "dashboard" },
  "portfolio": { label: "Portfolio", href: "portfolio.html", parent: "dashboard" },
  "alerts":    { label: "Alerts",    href: "alerts.html",  parent: "dashboard" },
  "profile":   { label: "Profile",   href: "profile.html", parent: "dashboard" },
  "admin":     { label: "Admin",     href: "admin.html",   parent: "dashboard" }
};

/* Session-based history stack so back works across page loads */
var HIST_KEY = "evenflow_nav_history";

function getNavHistory() {
  try { return JSON.parse(_store.get(HIST_KEY) || "[]"); } catch(e) { return []; }
}

function pushNavHistory(pageId) {
  var hist = getNavHistory();
  /* Don't push duplicates of the same page consecutively */
  if (hist.length && hist[hist.length - 1] === pageId) return;
  hist.push(pageId);
  /* Keep last 10 pages only */
  if (hist.length > 10) hist = hist.slice(-10);
  _store.set(HIST_KEY, JSON.stringify(hist));
}

function popNavHistory() {
  var hist = getNavHistory();
  if (hist.length <= 1) return null;
  hist.pop(); /* remove current */
  var prev = hist[hist.length - 1];
  _store.set(HIST_KEY, JSON.stringify(hist));
  return prev;
}

function getPreviousPage() {
  var hist = getNavHistory();
  if (hist.length >= 2) {
    return hist[hist.length - 2];
  }
  /* Fall back to parent in hierarchy */
  return null;
}

function buildBreadcrumb(activePage) {
  var crumbs = [];
  var cur = activePage;
  while (cur) {
    var meta = PAGE_META[cur];
    if (!meta) break;
    crumbs.unshift({ id: cur, label: meta.label, href: meta.href });
    cur = meta.parent;
  }
  return crumbs;
}

function navigateBack() {
  /* Try browser history first */
  if (window.history.length > 1) {
    var prev = getPreviousPage();
    if (prev && PAGE_META[prev]) {
      window.location.href = PAGE_META[prev].href;
      return;
    }
    window.history.back();
    return;
  }
  /* Fall back to dashboard */
  window.location.href = "index.html";
}

function initNav(activePage) {
  var session  = getSession();
  var navLeft  = document.querySelector(".nav-left");
  var navRight = document.querySelector(".nav-right");
  if (!session) return;

  /* Push current page to history stack */
  pushNavHistory(activePage);

  /* ── Back button + breadcrumb (inject into nav-left) ── */
  if (navLeft && activePage !== "dashboard") {
    var prevPageId = getPreviousPage();
    var prevMeta   = prevPageId ? PAGE_META[prevPageId] : null;

    /* If no history, fall back to parent */
    if (!prevMeta) {
      var curMeta = PAGE_META[activePage];
      if (curMeta && curMeta.parent) {
        prevMeta = PAGE_META[curMeta.parent];
      }
    }

    var backLabel = prevMeta ? prevMeta.label : "Back";
    var backHref  = prevMeta ? prevMeta.href  : "index.html";

    /* Build breadcrumb trail */
    var crumbs = buildBreadcrumb(activePage);
    var crumbHtml = crumbs.map(function(cr, i) {
      var isLast = i === crumbs.length - 1;
      if (isLast) {
        return '<span class="crumb current">' + cr.label + '</span>';
      }
      return '<a href="' + cr.href + '" class="crumb">' + cr.label + '</a>' +
             '<span class="crumb-sep">›</span>';
    }).join('');

    /* Insert back btn + separator + breadcrumb after the logo elements */
    var logoImg  = navLeft.querySelector(".logo-small");
    var brand    = navLeft.querySelector(".nav-brand");
    var ticker   = navLeft.querySelector(".nav-ticker");

    /* Create back button element */
    var backBtn = document.createElement("a");
    backBtn.href      = "javascript:void(0)";
    backBtn.className = "nav-back-btn";
    backBtn.setAttribute("aria-label", "Go back to " + backLabel);
    backBtn.innerHTML =
      '<span class="nav-back-arrow">&#8592;</span>' +
      '<span class="back-label">' + backLabel + '</span>';
    backBtn.addEventListener("click", function(e) {
      e.preventDefault();
      navigateBack();
    });

    /* Keyboard support */
    backBtn.setAttribute("tabindex", "0");
    backBtn.addEventListener("keydown", function(e) {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); navigateBack(); }
    });

    /* Create breadcrumb element */
    var breadcrumbEl = document.createElement("div");
    breadcrumbEl.className = "nav-breadcrumb";
    breadcrumbEl.innerHTML = crumbHtml;

    /* Create separator */
    var sep = document.createElement("div");
    sep.className = "nav-back-sep";

    /* Insert: logo | brand | [sep] | [back] | [breadcrumb] | [ticker] */
    var insertAfter = ticker || brand;
    if (insertAfter && insertAfter.nextSibling) {
      navLeft.insertBefore(sep,         insertAfter.nextSibling);
      navLeft.insertBefore(backBtn,     sep);
    } else {
      navLeft.appendChild(sep);
      navLeft.appendChild(backBtn);
    }
    navLeft.appendChild(breadcrumbEl);
  }

  /* ── Right-side nav links ── */
  if (!navRight) return;

  var pages = [
    { href: "index.html",   label: "Dashboard", id: "dashboard" },
    { href: "research.html", label: "Research",  id: "research"  },
    { href: "news.html",     label: "News",      id: "news"      },
    { href: "portfolio.html", label: "Portfolio", id: "portfolio" },
    { href: "alerts.html",  label: "Alerts",    id: "alerts"    },
    { href: "profile.html", label: "Profile",   id: "profile"   }
  ];

  if (isSuperAdmin(session)) {
    var cnt = pendingCount();
    pages.push({
      href: "admin.html",
      label: "Admin" + (cnt > 0 ? ' <span class="nav-badge">' + cnt + "</span>" : ""),
      id: "admin"
    });
  }

  var html = "";
  for (var i = 0; i < pages.length; i++) {
    var cls = activePage === pages[i].id ? " active" : "";
    html += '<a href="' + pages[i].href + '" class="' + cls + '">' + pages[i].label + "</a>";
  }
  html += '<a href="#" class="nav-logout" onclick="logout();return false;">Logout</a>';
  navRight.innerHTML = html;
}
