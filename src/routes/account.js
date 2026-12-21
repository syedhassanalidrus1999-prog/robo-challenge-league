// ============================================================================
// Applicant login  /account/*
//   GET  /account/login              login page (LINE button + email form)
//   POST /account/login              log in with email + password
//   GET  /account/register  POST     create an account with email
//   POST /account/logout
//   GET  /account/forgot   POST      ask for a password-reset link (sent by email)
//   GET  /account/reset/:token  POST set a new password
//   GET  /account/line               go to LINE (log in, or link LINE to the logged-in account)
//   GET  /account/line/callback      LINE sends the user back
//   GET  /account/google             go to Google (log in / sign up with Gmail, or link Google to the logged-in account)
//   GET  /account/google/callback    Google sends the user back
//
// LINE Login — set these on the server (from the LINE Developers Console → LINE Login channel):
//   LINE_LOGIN_CHANNEL_ID, LINE_LOGIN_CHANNEL_SECRET
//   LINE_LOGIN_CALLBACK_URL  e.g. https://<domain>/account/line/callback (must match the one in the console)
//   LINE_BOT_PROMPT=aggressive (optional) → offer to add @rcl.robo as a friend at login (the OA must be linked to the channel)
//
// Google sign-in — Google Cloud Console → APIs & Services → Credentials → OAuth client ID (Web application):
//   GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET
//   GOOGLE_CALLBACK_URL  e.g. https://<domain>/account/google/callback (add it under "Authorized redirect URIs")
// ============================================================================

const crypto = require("crypto");
const express = require("express");
const bcrypt = require("bcryptjs");
const { query } = require("../config/database");
const A = require("../utils/accounts");
const { csrfToken, verifyCsrf, rateLimit } = require("../middleware/account");
const { mailEnabled, sendMail } = require("../utils/mailer");

const router = express.Router();
router.use(A.accountTablesReady, csrfToken, verifyCsrf);

const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 10);
const lineEnabled = () => !!(process.env.LINE_LOGIN_CHANNEL_ID && process.env.LINE_LOGIN_CHANNEL_SECRET);
const googleEnabled = () => !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
const ip = (req) => req.ip || "x";
const loginLimit = rateLimit({ windowMs: 15 * 60 * 1000, max: 10, key: (req) => "l:" + ip(req) + ":" + String((req.body && req.body.email) || "").toLowerCase() });
const registerLimit = rateLimit({ windowMs: 60 * 60 * 1000, max: 20, key: (req) => "r:" + ip(req) });
const forgotLimit = rateLimit({ windowMs: 60 * 60 * 1000, max: 5, key: (req) => "f:" + ip(req) });

function render(res, view, data) {
  res.render("account/" + view, Object.assign({ layout: false, lineEnabled: lineEnabled(), googleEnabled: googleEnabled(), mailEnabled: mailEnabled(), errorMsg: null, form: {} }, data));
}

// ─── Login ──────────────────────────────────────────────────────────────────
router.get("/login", (req, res) => {
  const next = A.safeNext(req.query.next);
  if (req.session.account) return res.redirect(next);
  render(res, "login", { next, oauthError: req.query.line === "error" ? "LINE" : req.query.google === "error" ? "Google" : null });
});

router.post("/login", loginLimit, async (req, res, nextFn) => {
  const next = A.safeNext(req.body.next);
  const email = A.normalizeEmail(req.body.email);
  const fail = (msg) => render(res, "login", { next, errorMsg: msg, form: { email: req.body.email || "" } });
  if (req.rateLimited) return fail(req.tt("ลองเข้าสู่ระบบหลายครั้งเกินไป กรุณารอ 15 นาทีแล้วลองใหม่", "Too many login attempts. Please wait 15 minutes and try again."));
  if (!email || !req.body.password) return fail(req.tt("กรุณากรอกอีเมลและรหัสผ่าน", "Please enter your email and password."));
  try {
    const r = await query("SELECT * FROM accounts WHERE LOWER(email) = $1", [email]);
    const acc = r.rows[0];
    // compare against a fake hash even when the email doesn't exist → response time doesn't reveal whether the email is registered
    const ok = await bcrypt.compare(String(req.body.password), (acc && acc.password_hash) || DUMMY_HASH);
    if (!acc || !acc.password_hash || !ok) return fail(req.tt("อีเมลหรือรหัสผ่านไม่ถูกต้อง", "Wrong email or password."));
    if (!acc.is_active) return fail(req.tt("บัญชีนี้ถูกปิดใช้งาน กรุณาติดต่อทีมงานทาง LINE @rcl.robo", "This account is disabled. Please contact us on LINE @rcl.robo."));
    A.loginAccount(req, acc, (err) => (err ? nextFn(err) : res.redirect(next)));
  } catch (err) {
    nextFn(err);
  }
});

// ─── Register (email) ──────────────────────────────────────────────────────
router.get("/register", (req, res) => {
  const next = A.safeNext(req.query.next);
  if (req.session.account) return res.redirect(next);
  render(res, "register", { next });
});

router.post("/register", registerLimit, async (req, res, nextFn) => {
  const next = A.safeNext(req.body.next);
  const form = { display_name: req.body.display_name || "", email: req.body.email || "", phone: req.body.phone || "" };
  const fail = (msg) => render(res, "register", { next, errorMsg: msg, form });
  if (req.rateLimited) return fail(req.tt("สมัครหลายครั้งเกินไป กรุณาลองใหม่ภายหลัง", "Too many sign-up attempts. Please try again later."));

  const name = String(req.body.display_name || "").trim().slice(0, 120);
  const email = A.normalizeEmail(req.body.email);
  const phone = A.digits(req.body.phone);
  const pw = String(req.body.password || "");
  if (!name) return fail(req.tt("กรุณากรอกชื่อ-นามสกุล", "Please enter your full name."));
  if (!email) return fail(req.tt("รูปแบบอีเมลไม่ถูกต้อง", "That email address doesn't look right."));
  if (phone.length < 9 || phone.length > 10) return fail(req.tt("กรุณากรอกเบอร์โทรศัพท์ 9–10 หลัก", "Please enter a 9–10 digit phone number."));
  if (pw.length < 8) return fail(req.tt("รหัสผ่านต้องมีอย่างน้อย 8 ตัวอักษร", "Passwords need at least 8 characters."));
  if (pw !== String(req.body.password2 || "")) return fail(req.tt("ยืนยันรหัสผ่านไม่ตรงกัน", "The two passwords don't match."));
  if (req.body.consent !== "1") return fail(req.tt("กรุณายอมรับการเก็บและใช้ข้อมูลส่วนบุคคล", "Please agree to the collection and use of personal data."));

  try {
    const hash = await bcrypt.hash(pw, 10);
    const r = await query(
      `INSERT INTO accounts (email, password_hash, display_name, phone) VALUES ($1,$2,$3,$4)
       ON CONFLICT DO NOTHING RETURNING *`,
      [email, hash, name, phone],
    );
    if (!r.rows[0]) return fail(req.tt("อีเมลนี้มีบัญชีอยู่แล้ว — เข้าสู่ระบบ หรือกด “ลืมรหัสผ่าน”", "This email already has an account. Log in, or use “Forgot password”."));
    req.flash("success", req.tt("สร้างบัญชีเรียบร้อย ยินดีต้อนรับ " + name, "Account created. Welcome, " + name + "!"));
    A.loginAccount(req, r.rows[0], (err) => (err ? nextFn(err) : res.redirect(next)));
  } catch (err) {
    nextFn(err);
  }
});

// ─── Logout ─────────────────────────────────────────────────────────────────
router.post("/logout", (req, res) => {
  delete req.session.account;
  req.session.save(() => res.redirect("/"));
});

// ─── Forgot / reset password ───────────────────────────────────────────────
router.get("/forgot", (req, res) => render(res, "forgot", { sent: false }));

router.post("/forgot", forgotLimit, async (req, res, nextFn) => {
  // always reply the same way → nobody can probe which emails are registered
  const done = () => render(res, "forgot", { sent: true });
  if (req.rateLimited || !mailEnabled()) return done();
  const email = A.normalizeEmail(req.body.email);
  if (!email) return done();
  try {
    const r = await query("SELECT id, display_name FROM accounts WHERE LOWER(email) = $1 AND is_active", [email]);
    const acc = r.rows[0];
    if (acc) {
      const t = A.newToken();
      await query(`UPDATE account_tokens SET used_at = NOW() WHERE account_id = $1 AND purpose = 'reset' AND used_at IS NULL`, [acc.id]);
      await query(`INSERT INTO account_tokens (token_hash, account_id, purpose, expires_at) VALUES ($1,$2,'reset', NOW() + INTERVAL '1 hour')`, [t.hash, acc.id]);
      const base = process.env.PUBLIC_BASE_URL || req.protocol + "://" + req.get("host");
      const link = base + "/account/reset/" + t.raw;
      await sendMail({
        to: email,
        subject: "ตั้งรหัสผ่านใหม่ — ROBO Challenge League",
        text: `สวัสดี ${acc.display_name}\n\nกดลิงก์นี้เพื่อตั้งรหัสผ่านใหม่ (ใช้ได้ 1 ชั่วโมง):\n${link}\n\nถ้าคุณไม่ได้ขอ ไม่ต้องทำอะไร รหัสผ่านเดิมยังใช้ได้\n\nROBO Challenge League`,
      });
    }
    done();
  } catch (err) {
    console.error("forgot password:", err.message);
    done();
  }
});

async function findResetToken(raw) {
  if (!/^[a-f0-9]{64}$/.test(String(raw))) return null;
  const r = await query(
    `SELECT t.token_hash, a.id, a.display_name FROM account_tokens t JOIN accounts a ON a.id = t.account_id
      WHERE t.token_hash = $1 AND t.purpose = 'reset' AND t.used_at IS NULL AND t.expires_at > NOW() AND a.is_active`,
    [A.hashToken(raw)],
  );
  return r.rows[0] || null;
}

router.get("/reset/:token", async (req, res, nextFn) => {
  try {
    const t = await findResetToken(req.params.token);
    render(res, "reset", { token: req.params.token, valid: !!t, done: false });
  } catch (err) {
    nextFn(err);
  }
});

router.post("/reset/:token", async (req, res, nextFn) => {
  try {
    const t = await findResetToken(req.params.token);
    if (!t) return render(res, "reset", { token: req.params.token, valid: false, done: false });
    const pw = String(req.body.password || "");
    if (pw.length < 8) return render(res, "reset", { token: req.params.token, valid: true, done: false, errorMsg: req.tt("รหัสผ่านต้องมีอย่างน้อย 8 ตัวอักษร", "Passwords need at least 8 characters.") });
    if (pw !== String(req.body.password2 || "")) return render(res, "reset", { token: req.params.token, valid: true, done: false, errorMsg: req.tt("ยืนยันรหัสผ่านไม่ตรงกัน", "The two passwords don't match.") });
    await query("UPDATE accounts SET password_hash = $1 WHERE id = $2", [await bcrypt.hash(pw, 10), t.id]);
    await query("UPDATE account_tokens SET used_at = NOW() WHERE token_hash = $1", [t.token_hash]);
    render(res, "reset", { token: "", valid: true, done: true });
  } catch (err) {
    nextFn(err);
  }
});

// ─── LINE Login ─────────────────────────────────────────────────────────────
function callbackUrl(req) {
  return process.env.LINE_LOGIN_CALLBACK_URL || req.protocol + "://" + req.get("host") + "/account/line/callback";
}

router.get("/line", (req, res) => {
  if (!lineEnabled()) return res.redirect("/account/login");
  const state = crypto.randomBytes(16).toString("hex");
  const nonce = crypto.randomBytes(16).toString("hex");
  req.session.lineAuth = {
    state,
    nonce,
    next: A.safeNext(req.query.next),
    link: req.query.link === "1" && !!req.session.account, // link to the logged-in account
    at: Date.now(),
  };
  const p = new URLSearchParams({
    response_type: "code",
    client_id: process.env.LINE_LOGIN_CHANNEL_ID,
    redirect_uri: callbackUrl(req),
    state,
    scope: "profile openid email",
    nonce,
  });
  if (process.env.LINE_BOT_PROMPT) p.set("bot_prompt", process.env.LINE_BOT_PROMPT);
  req.session.save(() => res.redirect("https://access.line.me/oauth2/v2.1/authorize?" + p.toString()));
});

router.get("/line/callback", async (req, res, nextFn) => {
  const saved = req.session.lineAuth;
  delete req.session.lineAuth;
  const back = (q) => res.redirect("/account/login?line=" + q);
  if (!saved || !req.query.state || req.query.state !== saved.state || Date.now() - saved.at > 10 * 60 * 1000) return back("error");
  if (req.query.error || !req.query.code) return res.redirect(saved.link ? "/my/settings" : "/account/login");

  try {
    // 1) trade the code for a token
    const tokRes = await fetch("https://api.line.me/oauth2/v2.1/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: String(req.query.code),
        redirect_uri: callbackUrl(req),
        client_id: process.env.LINE_LOGIN_CHANNEL_ID,
        client_secret: process.env.LINE_LOGIN_CHANNEL_SECRET,
      }),
    });
    const tok = await tokRes.json();
    if (!tokRes.ok || !tok.id_token) throw new Error("LINE token: " + (tok.error_description || tokRes.status));

    // 2) have LINE verify the id_token (signature, audience, expiry, nonce)
    const verRes = await fetch("https://api.line.me/oauth2/v2.1/verify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ id_token: tok.id_token, client_id: process.env.LINE_LOGIN_CHANNEL_ID, nonce: saved.nonce }),
    });
    const prof = await verRes.json();
    if (!verRes.ok || !prof.sub) throw new Error("LINE verify: " + (prof.error_description || verRes.status));

    const lineId = String(prof.sub);
    const existing = (await query("SELECT * FROM accounts WHERE line_user_id = $1", [lineId])).rows[0];

    // linking LINE to the logged-in account (from the account settings page)
    if (saved.link && req.session.account) {
      if (existing && existing.id !== req.session.account.id) {
        req.flash("error", req.tt("บัญชี LINE นี้ผูกกับบัญชีอื่นอยู่แล้ว", "This LINE account is already linked to another account."));
      } else {
        await query("UPDATE accounts SET line_user_id = $1, picture_url = COALESCE(picture_url, $2) WHERE id = $3", [lineId, prof.picture || null, req.session.account.id]);
        req.flash("success", req.tt("เชื่อมบัญชี LINE เรียบร้อย ต่อไปกด “เข้าสู่ระบบด้วย LINE” ได้เลย", "LINE connected. From now on you can use “Continue with LINE”."));
      }
      return res.redirect("/my/settings");
    }

    let acc = existing;
    if (!acc) {
      // new account from LINE — don't merge with an email account automatically (prevents taking over someone else's account)
      // the email from LINE (if any) is stored only when no other account already uses it
      const email = A.normalizeEmail(prof.email);
      const taken = email ? (await query("SELECT 1 FROM accounts WHERE LOWER(email) = $1", [email])).rows.length : 0;
      acc = (
        await query(
          `INSERT INTO accounts (line_user_id, display_name, picture_url, email) VALUES ($1,$2,$3,$4) RETURNING *`,
          [lineId, String(prof.name || "ผู้ใช้ LINE").slice(0, 120), prof.picture || null, email && !taken ? email : null],
        )
      ).rows[0];
      req.flash("success", req.tt("สร้างบัญชีด้วย LINE เรียบร้อย กรุณาเพิ่มเบอร์โทรในหน้าตั้งค่าบัญชี", "Account created with LINE. Please add your phone number in account settings."));
    } else {
      await query("UPDATE accounts SET picture_url = $1 WHERE id = $2", [prof.picture || acc.picture_url, acc.id]);
    }
    if (!acc.is_active) return back("error");
    A.loginAccount(req, acc, (err) => (err ? nextFn(err) : res.redirect(existing ? saved.next : "/my/settings?welcome=1&next=" + encodeURIComponent(saved.next))));
  } catch (err) {
    console.error("LINE login error:", err.message);
    back("error");
  }
});

// ─── Google sign-in (Gmail) ─────────────────────────────────────────────────
function googleCallbackUrl(req) {
  return process.env.GOOGLE_CALLBACK_URL || req.protocol + "://" + req.get("host") + "/account/google/callback";
}

router.get("/google", (req, res) => {
  if (!googleEnabled()) return res.redirect("/account/login");
  const state = crypto.randomBytes(16).toString("hex");
  const nonce = crypto.randomBytes(16).toString("hex");
  req.session.googleAuth = {
    state,
    nonce,
    next: A.safeNext(req.query.next),
    link: req.query.link === "1" && !!req.session.account,
    at: Date.now(),
  };
  const p = new URLSearchParams({
    response_type: "code",
    client_id: process.env.GOOGLE_CLIENT_ID,
    redirect_uri: googleCallbackUrl(req),
    scope: "openid email profile",
    state,
    nonce,
    prompt: "select_account",
  });
  req.session.save(() => res.redirect("https://accounts.google.com/o/oauth2/v2/auth?" + p.toString()));
});

router.get("/google/callback", async (req, res, nextFn) => {
  const saved = req.session.googleAuth;
  delete req.session.googleAuth;
  const back = (q) => res.redirect("/account/login?google=" + q);
  if (!saved || !req.query.state || req.query.state !== saved.state || Date.now() - saved.at > 10 * 60 * 1000) return back("error");
  if (req.query.error || !req.query.code) return res.redirect(saved.link ? "/my/settings" : "/account/login");

  try {
    // 1) trade the code for tokens (server-to-server over HTTPS with our client secret)
    const tokRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: String(req.query.code),
        redirect_uri: googleCallbackUrl(req),
        client_id: process.env.GOOGLE_CLIENT_ID,
        client_secret: process.env.GOOGLE_CLIENT_SECRET,
      }),
    });
    const tok = await tokRes.json();
    if (!tokRes.ok || !tok.id_token) throw new Error("Google token: " + (tok.error_description || tok.error || tokRes.status));

    // 2) read the id_token. It came straight from Google's token endpoint over TLS, so per OpenID Connect the
    //    signature check can be skipped — but the issuer, audience, expiry and nonce must still match.
    const part = String(tok.id_token).split(".")[1] || "";
    const prof = JSON.parse(Buffer.from(part.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
    if (!["https://accounts.google.com", "accounts.google.com"].includes(prof.iss)) throw new Error("Google: bad iss");
    if (prof.aud !== process.env.GOOGLE_CLIENT_ID) throw new Error("Google: bad aud");
    if (!prof.exp || prof.exp * 1000 < Date.now()) throw new Error("Google: expired");
    if (prof.nonce !== saved.nonce) throw new Error("Google: bad nonce");
    if (!prof.sub) throw new Error("Google: no sub");

    const sub = String(prof.sub);
    const email = prof.email_verified ? A.normalizeEmail(prof.email) : null;
    const existing = (await query("SELECT * FROM accounts WHERE google_sub = $1", [sub])).rows[0];

    // linking Google to the logged-in account (from the account settings page)
    if (saved.link && req.session.account) {
      if (existing && existing.id !== req.session.account.id) {
        req.flash("error", req.tt("บัญชี Google นี้ผูกกับบัญชีอื่นอยู่แล้ว", "This Google account is already linked to another account."));
      } else {
        await query(
          `UPDATE accounts SET google_sub = $1, picture_url = COALESCE(picture_url, $2),
                  email = COALESCE(email, CASE WHEN NOT EXISTS (SELECT 1 FROM accounts WHERE LOWER(email) = $4) THEN $4 END)
            WHERE id = $3`,
          [sub, prof.picture || null, req.session.account.id, email],
        );
        req.flash("success", req.tt("เชื่อมบัญชี Google เรียบร้อย ต่อไปกด “เข้าสู่ระบบด้วย Google” ได้เลย", "Google connected. From now on you can use “Continue with Google”."));
      }
      return res.redirect("/my/settings");
    }

    let acc = existing;
    if (!acc) {
      // an account with this email already exists (made with email+password or LINE) → don't merge automatically,
      // because that email was never verified by us (someone else could have registered it first)
      if (email && (await query("SELECT 1 FROM accounts WHERE LOWER(email) = $1", [email])).rows.length) {
        req.flash("error", req.tt("อีเมล " + email + " มีบัญชีอยู่แล้ว กรุณาเข้าสู่ระบบด้วยรหัสผ่าน (หรือกด “ลืมรหัสผ่าน”) แล้วกด “เชื่อมบัญชี Google” ในหน้าตั้งค่าบัญชี", "The email " + email + " already has an account. Log in with your password (or use “Forgot password”), then use “Connect Google” in account settings."));
        return res.redirect("/account/login");
      }
      acc = (
        await query(
          `INSERT INTO accounts (google_sub, display_name, picture_url, email) VALUES ($1,$2,$3,$4) RETURNING *`,
          [sub, String(prof.name || (email || "").split("@")[0] || "ผู้ใช้ Google").slice(0, 120), prof.picture || null, email],
        )
      ).rows[0];
      req.flash("success", req.tt("สร้างบัญชีด้วย Google เรียบร้อย กรุณาเพิ่มเบอร์โทรในหน้าตั้งค่าบัญชี", "Account created with Google. Please add your phone number in account settings."));
    } else if (prof.picture) {
      await query("UPDATE accounts SET picture_url = $1 WHERE id = $2", [prof.picture, acc.id]);
    }
    if (!acc.is_active) return back("error");
    A.loginAccount(req, acc, (err) => (err ? nextFn(err) : res.redirect(existing ? saved.next : "/my/settings?welcome=1&next=" + encodeURIComponent(saved.next))));
  } catch (err) {
    console.error("Google login error:", err.message);
    back("error");
  }
});

module.exports = router;
