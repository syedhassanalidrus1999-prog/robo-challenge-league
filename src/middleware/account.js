// ============================================================================
// Applicant accounts — middleware
//   accountLocals   res.locals.account (for the topbar: "เข้าสู่ระบบ" button or the account name)
//   requireAccount  pages that need login → send to /account/login?next=current page
//   csrfToken / verifyCsrf  stop other sites submitting forms on the user's behalf (POST under /account, /my)
// ============================================================================

const crypto = require("crypto");
const { getAccount, ensureAccountTables } = require("../utils/accounts");

// what the topbar account menu needs: name, email, picture (+ the CSRF token for its logout button)
function setAccountLocals(req, res, a) {
  const name = String(a.name || "").trim();
  res.locals.account = {
    id: a.id,
    name: name,
    email: a.email || null,
    picture: /^https:\/\//.test(a.picture || "") ? a.picture : null,
    initial: (name.match(/[A-Za-z0-9\u0E01-\u0E2E]/) || ["?"])[0].toUpperCase(),
  };
  if (!req.session.csrf) req.session.csrf = crypto.randomBytes(24).toString("hex");
  res.locals.accountCsrf = req.session.csrf;
}

// copy email / picture into the session so normal pages need no database query
function syncSessionAccount(session, row) {
  session.account.name = row.display_name;
  session.account.email = row.email || null;
  session.account.picture = row.picture_url || null;
}

async function accountLocals(req, res, next) {
  const a = req.session && req.session.account;
  res.locals.account = null;
  if (!a) return next();
  // sessions from before the account menu have no email/picture yet: fetch once, then they stay in the session
  if (a.email === undefined) {
    try {
      const row = await getAccount(a.id);
      if (row) syncSessionAccount(req.session, row);
      else a.email = null;
    } catch (e) {
      a.email = null; // the menu still works with the name only
    }
  }
  setAccountLocals(req, res, req.session.account);
  next();
}

// check the account is still usable (not closed or deleted) → put the full data in req.account
async function requireAccount(req, res, next) {
  const a = req.session && req.session.account;
  if (!a) {
    const nextUrl = req.method === "GET" ? req.originalUrl : req.get("referer") || "/my";
    return res.redirect("/account/login?next=" + encodeURIComponent(nextUrl));
  }
  try {
    await ensureAccountTables();
    const row = await getAccount(a.id);
    if (!row || !row.is_active) {
      delete req.session.account;
      if (typeof req.flash === "function") req.flash("error", (req.tt ? req.tt("บัญชีนี้ใช้งานไม่ได้แล้ว กรุณาติดต่อทีมงานทาง LINE @rcl.robo", "This account can no longer be used. Please contact us on LINE @rcl.robo.") : "บัญชีนี้ใช้งานไม่ได้แล้ว กรุณาติดต่อทีมงานทาง LINE @rcl.robo"));
      return res.redirect("/account/login");
    }
    req.account = row;
    syncSessionAccount(req.session, row);
    setAccountLocals(req, res, req.session.account);
    next();
  } catch (err) {
    next(err);
  }
}

function csrfToken(req, res, next) {
  if (!req.session.csrf) req.session.csrf = crypto.randomBytes(24).toString("hex");
  res.locals.csrf = req.session.csrf;
  next();
}

function verifyCsrf(req, res, next) {
  if (req.method !== "POST") return next();
  const sent = (req.body && req.body._csrf) || req.get("x-csrf-token") || "";
  const ok =
    req.session.csrf &&
    sent.length === req.session.csrf.length &&
    crypto.timingSafeEqual(Buffer.from(sent), Buffer.from(req.session.csrf));
  if (ok) return next();
  if (typeof req.flash === "function") req.flash("error", (req.tt ? req.tt("หน้านี้หมดอายุแล้ว กรุณาลองใหม่อีกครั้ง", "This page expired. Please try again.") : "หน้านี้หมดอายุแล้ว กรุณาลองใหม่อีกครั้ง"));
  return res.redirect(req.get("referer") && req.get("referer").startsWith(req.protocol + "://" + req.get("host")) ? req.get("referer") : "/my");
}

// simple rate limit (in memory) — enough for one server
function rateLimit({ windowMs, max, key }) {
  const hits = new Map();
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (now - v.start > windowMs) hits.delete(k);
  }, windowMs).unref();
  return function (req, res, next) {
    const k = key(req);
    const now = Date.now();
    const h = hits.get(k);
    if (!h || now - h.start > windowMs) {
      hits.set(k, { start: now, n: 1 });
      return next();
    }
    h.n += 1;
    if (h.n <= max) return next();
    req.rateLimited = true;
    return next();
  };
}

module.exports = { accountLocals, requireAccount, csrfToken, verifyCsrf, rateLimit };
