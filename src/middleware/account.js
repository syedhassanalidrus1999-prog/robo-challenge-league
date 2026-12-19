// ============================================================================
// Applicant accounts — middleware
//   accountLocals   res.locals.account (for the topbar: "เข้าสู่ระบบ" button or the account name)
//   requireAccount  pages that need login → send to /account/login?next=current page
//   csrfToken / verifyCsrf  stop other sites submitting forms on the user's behalf (POST under /account, /my)
// ============================================================================

const crypto = require("crypto");
const { getAccount, ensureAccountTables } = require("../utils/accounts");

function accountLocals(req, res, next) {
  const a = req.session && req.session.account;
  res.locals.account = a ? { id: a.id, name: a.name } : null;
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
      if (typeof req.flash === "function") req.flash("error", "บัญชีนี้ใช้งานไม่ได้แล้ว กรุณาติดต่อทีมงานทาง LINE @rcl.robo");
      return res.redirect("/account/login");
    }
    req.account = row;
    res.locals.account = { id: row.id, name: row.display_name };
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
  if (typeof req.flash === "function") req.flash("error", "หน้านี้หมดอายุแล้ว กรุณาลองใหม่อีกครั้ง");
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
