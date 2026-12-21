// ============================================================================
// Applicant profile  /my/*  (login required — sees only their own data)
//   GET  /my                       overview: my teams, pre-orders, payment history
//   GET  /my/teams/:id             team details + payment
//   POST /my/teams/:id             edit team details (only before the admin approves)
//   POST /my/teams/:id/pay         upload a registration-fee slip
//   GET  /my/orders/:id            pre-order details + payment
//   POST /my/orders/:id/pay        upload a pre-order slip
//   GET  /my/claim   POST          link a team registered before the login system (team ID + phone used to register)
//   GET  /my/settings  POST ...    edit name/phone, set email/password, link/unlink LINE
//
// every query filters by account_id = logged-in account → changing the number in the URL doesn't show someone else's data
// ============================================================================

const express = require("express");
const multer = require("multer");
const bcrypt = require("bcryptjs");
const { query } = require("../config/database");
const A = require("../utils/accounts");
const { requireAccount, csrfToken, verifyCsrf, rateLimit } = require("../middleware/account");
const { saveSlip, slipUrl, MAX_BYTES } = require("../utils/slip-storage");

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_BYTES, files: 1 } });
const claimLimit = rateLimit({ windowMs: 60 * 60 * 1000, max: 10, key: (req) => "c:" + (req.session.account && req.session.account.id) });

const TIER_NAME = { beginner: "Beginner", intermediate: "Intermediate", advance: "Advance" };

router.use(A.accountTablesReady, requireAccount, csrfToken);

// multer has to read the form before the CSRF check (multipart forms)
function withSlip(req, res, next) {
  upload.single("slip")(req, res, (err) => {
    if (err) {
      req.flash("error", err.code === "LIMIT_FILE_SIZE" ? req.tt("ไฟล์ใหญ่เกิน 5 MB", "The file is larger than 5 MB.") : req.tt("อัปโหลดไฟล์ไม่สำเร็จ", "The upload failed."));
      return res.redirect(req.originalUrl.replace(/\/pay$/, ""));
    }
    next();
  });
}
router.use((req, res, next) => (req.is("multipart/form-data") ? next() : verifyCsrf(req, res, next)));

const dateFmt = (loc) => (d, withTime) =>
  d ? new Date(d).toLocaleString(loc, Object.assign({ day: "numeric", month: "short", year: "2-digit", timeZone: "Asia/Bangkok" }, withTime ? { hour: "2-digit", minute: "2-digit" } : {})) : "-";
const fmtDate = dateFmt("th-TH");
const fmtDateEn = dateFmt("en-GB");
const fmtMoney = (n) => Number(n || 0).toLocaleString("th-TH", { minimumFractionDigits: 0, maximumFractionDigits: 2 });

// status labels in the page language (each label has text + en)
const inLang = (labels, en) => {
  if (!en) return labels;
  const out = {};
  for (const k of Object.keys(labels)) out[k] = Object.assign({}, labels[k], { text: labels[k].en || labels[k].text });
  return out;
};

function render(res, view, data) {
  const en = res.locals.lang === "en";
  res.render("my/" + view, Object.assign({
    layout: false, TIER_NAME,
    PAY_LABEL: inLang(A.PAY_LABEL, en), TEAM_LABEL: inLang(A.TEAM_LABEL, en), ORDER_LABEL: inLang(A.ORDER_LABEL, en),
    slipUrl, fmtDate: en ? fmtDateEn : fmtDate, fmtMoney,
  }, data));
}

async function paymentsFor(kind, ids) {
  if (!ids.length) return [];
  const col = kind === "team" ? "team_id" : "preorder_id";
  const r = await query(`SELECT * FROM payments WHERE kind = $1 AND ${col} = ANY($2) ORDER BY created_at DESC, id DESC`, [kind, ids]);
  return r.rows;
}

const sumApproved = (list) => list.filter((p) => p.status === "approved").reduce((n, p) => n + Number(p.amount), 0);

// ─── Overview ───────────────────────────────────────────────────────────────
router.get("/", async (req, res, next) => {
  try {
    const pay = await A.getPaySettings();
    const teams = (await query(`SELECT id, name, institution, tier, status, note, created_at FROM teams WHERE account_id = $1 ORDER BY created_at DESC NULLS LAST, id`, [req.account.id])).rows;
    const orders = (await query(`SELECT id, school_name, total_price, status, tracking_no, created_at FROM preorders WHERE account_id = $1 ORDER BY created_at DESC, id DESC`, [req.account.id])).rows;
    const tPays = await paymentsFor("team", teams.map((t) => t.id));
    const oPays = await paymentsFor("preorder", orders.map((o) => o.id));
    teams.forEach((t) => (t.payState = A.paymentState(tPays.filter((p) => p.team_id === t.id), pay.fee)));
    orders.forEach((o) => (o.payState = o.status === "cancelled" ? null : A.paymentState(oPays.filter((p) => p.preorder_id === o.id), o.total_price)));
    const history = tPays.concat(oPays).sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    const todo = teams.filter((t) => t.status !== "rejected" && (t.payState === "unpaid" || t.payState === "rejected")).length +
      orders.filter((o) => o.payState === "unpaid" || o.payState === "rejected").length;
    render(res, "index", { me: req.account, teams, orders, history, pay, todo, needPhone: !req.account.phone });
  } catch (err) {
    next(err);
  }
});

// ─── Team ───────────────────────────────────────────────────────────────────
async function ownTeam(req) {
  const r = await query("SELECT * FROM teams WHERE id = $1 AND account_id = $2", [String(req.params.id), req.account.id]);
  return r.rows[0] || null;
}

router.get("/teams/:id", async (req, res, next) => {
  try {
    const team = await ownTeam(req);
    if (!team) return res.status(404).render("404", { layout: "layouts/public", title: req.tt("ไม่พบทีมนี้", "Team not found") });
    const pay = await A.getPaySettings();
    const payments = await paymentsFor("team", [team.id]);
    const payState = A.paymentState(payments, pay.fee);
    const due = Math.max(0, pay.fee - sumApproved(payments));
    render(res, "team", { me: req.account, team, payments, payState, pay, due, canEdit: team.status === "pending", formErr: null });
  } catch (err) {
    next(err);
  }
});

router.post("/teams/:id", async (req, res, next) => {
  try {
    const team = await ownTeam(req);
    if (!team) return res.redirect("/my");
    if (team.status !== "pending") {
      req.flash("error", req.tt("ทีมนี้อนุมัติแล้ว แก้ไขข้อมูลไม่ได้ หากต้องการแก้ กรุณาติดต่อทีมงานทาง LINE @rcl.robo", "This team is approved, so its details are locked. To change them, please contact us on LINE @rcl.robo."));
      return res.redirect("/my/teams/" + encodeURIComponent(team.id));
    }
    const b = req.body;
    const t = (v, n) => (v ? String(v).trim().slice(0, n) : null);
    const name = t(b.name, 100), institution = t(b.institution, 200), phone = A.digits(b.phone);
    if (!name || !institution || phone.length < 9) {
      req.flash("error", req.tt("กรุณากรอกชื่อทีม สถาบัน และเบอร์โทรให้ครบ", "Please fill in the team name, school and phone number."));
      return res.redirect("/my/teams/" + encodeURIComponent(team.id) + "#edit");
    }
    const dob = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) ? v : null);
    await query(
      `UPDATE teams SET name=$1, institution=$2, phone=$3, coach=$4, coach_email=$5,
         student_1=$6, student_1_dob=$7, student_2=$8, student_2_dob=$9, student_3=$10, student_3_dob=$11, updated_at=NOW()
       WHERE id=$12 AND account_id=$13 AND status='pending'`,
      [name, institution, phone, t(b.coach, 100), A.normalizeEmail(b.coach_email), t(b.student_1, 100), dob(b.student_1_dob), t(b.student_2, 100), dob(b.student_2_dob), t(b.student_3, 100), dob(b.student_3_dob), team.id, req.account.id],
    );
    req.flash("success", req.tt("บันทึกข้อมูลทีมเรียบร้อย", "Team details saved."));
    res.redirect("/my/teams/" + encodeURIComponent(team.id));
  } catch (err) {
    if (err.constraint) {
      req.flash("error", req.tt("ชื่อทีมนี้มีอยู่แล้วในรุ่นและสถาบันเดียวกัน", "A team with this name already exists in the same category and school."));
      return res.redirect("/my/teams/" + encodeURIComponent(req.params.id) + "#edit");
    }
    next(err);
  }
});

// ─── Upload a slip (team / pre-order) ────────────────────────────────────────
async function handleSlip(req, res, { kind, back, amountDue, ownerId }) {
  const goBack = (msg, ok) => {
    req.flash(ok ? "success" : "error", msg);
    res.redirect(back + "#pay");
  };
  if (!req.file) return goBack(req.tt("กรุณาเลือกไฟล์สลิป", "Please choose a slip image."));
  if (amountDue <= 0) return goBack(req.tt("รายการนี้ชำระครบแล้ว", "This item is already paid in full."));
  let transferAt = null;
  if (req.body.transfer_at && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(req.body.transfer_at)) transferAt = req.body.transfer_at + ":00+07:00";
  let saved;
  try {
    saved = await saveSlip(req.file);
  } catch (e) {
    if (e.message === "BAD_TYPE") return goBack(req.tt("รองรับเฉพาะรูปภาพ JPG, PNG หรือ WEBP", "Only JPG, PNG or WEBP images are accepted."));
    if (e.message === "TOO_BIG") return goBack(req.tt("ไฟล์ใหญ่เกิน 5 MB", "The file is larger than 5 MB."));
    console.error("slip upload:", e.message);
    return goBack(req.tt("อัปโหลดสลิปไม่สำเร็จ กรุณาลองใหม่", "The slip upload failed. Please try again."));
  }
  await query(
    `INSERT INTO payments (account_id, kind, team_id, preorder_id, amount, transfer_at, slip_public_id, slip_format)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [req.account.id, kind, kind === "team" ? ownerId : null, kind === "preorder" ? ownerId : null, amountDue, transferAt, saved.publicId, saved.format],
  );
  goBack(req.tt("ส่งสลิปเรียบร้อย ทีมงานจะตรวจสอบภายใน 1–2 วันทำการ", "Slip sent. Our team will check it within 1–2 working days."), true);
}

router.post("/teams/:id/pay", withSlip, verifyCsrf, async (req, res, next) => {
  try {
    const team = await ownTeam(req);
    if (!team) return res.redirect("/my");
    const back = "/my/teams/" + encodeURIComponent(team.id);
    if (team.status === "rejected") {
      req.flash("error", req.tt("ทีมนี้ไม่ได้รับการอนุมัติ ไม่ต้องชำระเงิน", "This team was not approved, so no payment is needed."));
      return res.redirect(back);
    }
    const pay = await A.getPaySettings();
    const payments = await paymentsFor("team", [team.id]);
    const state = A.paymentState(payments, pay.fee);
    if (state === "paid" || state === "reviewing") {
      req.flash("error", state === "paid" ? req.tt("ทีมนี้ชำระครบแล้ว", "This team is already paid in full.") : req.tt("มีสลิปที่รอตรวจอยู่แล้ว", "A slip is already waiting to be checked."));
      return res.redirect(back);
    }
    await handleSlip(req, res, { kind: "team", back, ownerId: team.id, amountDue: Math.max(0, pay.fee - sumApproved(payments)) });
  } catch (err) {
    next(err);
  }
});

// ─── Pre-order ──────────────────────────────────────────────────────────────
async function ownOrder(req) {
  const id = parseInt(req.params.id, 10);
  if (!id) return null;
  const r = await query("SELECT * FROM preorders WHERE id = $1 AND account_id = $2", [id, req.account.id]);
  return r.rows[0] || null;
}

router.get("/orders/:id", async (req, res, next) => {
  try {
    const order = await ownOrder(req);
    if (!order) return res.status(404).render("404", { layout: "layouts/public", title: req.tt("ไม่พบคำสั่งซื้อนี้", "Order not found") });
    const pay = await A.getPaySettings();
    const payments = await paymentsFor("preorder", [order.id]);
    let items = {};
    try { items = JSON.parse(order.items_json || "{}"); } catch (e) { items = {}; }
    const payState = order.status === "cancelled" ? null : A.paymentState(payments, order.total_price);
    const due = Math.max(0, Number(order.total_price) - sumApproved(payments));
    render(res, "order", { me: req.account, order, items, payments, payState, pay, due, canCancel: canCancelOrder(order, payments) });
  } catch (err) {
    next(err);
  }
});

// the buyer may cancel only while nothing is in motion: still "pending" and no slip sent
// (a rejected slip is fine). Once a slip is waiting or approved, money has moved, so the team handles it.
function canCancelOrder(order, payments) {
  if (order.status !== "pending") return false;
  return !payments.some((p) => p.status === "pending" || p.status === "approved");
}

router.post("/orders/:id/cancel", async (req, res, next) => {
  try {
    const order = await ownOrder(req);
    if (!order) return res.redirect("/my");
    const back = "/my/orders/" + order.id;
    // one statement re-checks the same rule, so a slip uploaded in another tab can't slip through
    const r = await query(
      `UPDATE preorders SET status = 'cancelled', cancelled_at = NOW(), cancelled_by = 'customer'
        WHERE id = $1 AND account_id = $2 AND status = 'pending'
          AND NOT EXISTS (SELECT 1 FROM payments WHERE kind = 'preorder' AND preorder_id = $1 AND status IN ('pending', 'approved'))`,
      [order.id, req.account.id],
    );
    if (r.rowCount) req.flash("success", req.tt("ยกเลิกคำสั่งซื้อ #" + order.id + " แล้ว", "Order #" + order.id + " cancelled."));
    else req.flash("error", req.tt("ยกเลิกเองไม่ได้แล้ว เพราะส่งสลิปหรือทีมงานยืนยันคำสั่งซื้อแล้ว กรุณาติดต่อ LINE @rcl.robo", "This order can no longer be cancelled here, because a slip was sent or the order was confirmed. Please message LINE @rcl.robo."));
    res.redirect(back);
  } catch (err) {
    next(err);
  }
});

router.post("/orders/:id/pay", withSlip, verifyCsrf, async (req, res, next) => {
  try {
    const order = await ownOrder(req);
    if (!order) return res.redirect("/my");
    const back = "/my/orders/" + order.id;
    if (order.status === "cancelled") {
      req.flash("error", req.tt("คำสั่งซื้อนี้ถูกยกเลิกแล้ว", "This order was cancelled."));
      return res.redirect(back);
    }
    const payments = await paymentsFor("preorder", [order.id]);
    const state = A.paymentState(payments, order.total_price);
    if (state === "paid" || state === "reviewing") {
      req.flash("error", state === "paid" ? req.tt("คำสั่งซื้อนี้ชำระครบแล้ว", "This order is already paid in full.") : req.tt("มีสลิปที่รอตรวจอยู่แล้ว", "A slip is already waiting to be checked."));
      return res.redirect(back);
    }
    await handleSlip(req, res, { kind: "preorder", back, ownerId: order.id, amountDue: Math.max(0, Number(order.total_price) - sumApproved(payments)) });
  } catch (err) {
    next(err);
  }
});

// ─── Link an existing team ──────────────────────────────────────────────────
router.get("/claim", (req, res) => render(res, "claim", { me: req.account, errorMsg: null, form: {} }));

router.post("/claim", claimLimit, async (req, res, next) => {
  const form = { team_id: req.body.team_id || "", phone: req.body.phone || "" };
  const fail = (msg) => render(res, "claim", { me: req.account, errorMsg: msg, form });
  if (req.rateLimited) return fail(req.tt("ลองหลายครั้งเกินไป กรุณารอ 1 ชั่วโมง หรือติดต่อทีมงานทาง LINE @rcl.robo", "Too many attempts. Please wait 1 hour or contact us on LINE @rcl.robo."));
  const teamId = String(req.body.team_id || "").trim().toUpperCase();
  const phone = A.digits(req.body.phone);
  if (!teamId || phone.length < 9) return fail(req.tt("กรุณากรอกรหัสทีมและเบอร์โทรที่ใช้ตอนสมัคร", "Please enter the team ID and the phone number used to register."));
  try {
    const r = await query("SELECT id, name, phone, account_id FROM teams WHERE UPPER(id) = $1", [teamId]);
    const team = r.rows[0];
    // same message whether the team doesn't exist or the phone doesn't match → can't be used to probe
    if (!team || A.digits(team.phone) !== phone) return fail(req.tt("รหัสทีมหรือเบอร์โทรไม่ตรงกับข้อมูลที่สมัครไว้", "The team ID or phone number doesn't match the registration."));
    if (team.account_id && team.account_id !== req.account.id) return fail(req.tt("ทีมนี้ผูกกับบัญชีอื่นแล้ว หากเป็นทีมของคุณ กรุณาติดต่อทีมงานทาง LINE @rcl.robo", "This team is linked to another account. If it is yours, please contact us on LINE @rcl.robo."));
    await query("UPDATE teams SET account_id = $1 WHERE id = $2 AND (account_id IS NULL OR account_id = $1)", [req.account.id, team.id]);
    req.flash("success", req.tt("เพิ่มทีม " + team.name + " เข้าบัญชีของคุณแล้ว", "Team " + team.name + " added to your account."));
    res.redirect("/my/teams/" + encodeURIComponent(team.id));
  } catch (err) {
    next(err);
  }
});

// ─── Account settings ───────────────────────────────────────────────────────
router.get("/settings", (req, res) => {
  render(res, "settings", {
    me: req.account,
    welcome: req.query.welcome === "1",
    next: A.safeNext(req.query.next, "/my"),
    lineEnabled: !!(process.env.LINE_LOGIN_CHANNEL_ID && process.env.LINE_LOGIN_CHANNEL_SECRET),
    googleEnabled: !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
  });
});

router.post("/settings/profile", async (req, res, next) => {
  try {
    const name = String(req.body.display_name || "").trim().slice(0, 120);
    const phone = A.digits(req.body.phone);
    if (!name) req.flash("error", req.tt("กรุณากรอกชื่อ", "Please enter your name."));
    else if (phone && (phone.length < 9 || phone.length > 10)) req.flash("error", req.tt("เบอร์โทรต้องมี 9–10 หลัก", "Phone numbers need 9–10 digits."));
    else {
      await query("UPDATE accounts SET display_name = $1, phone = $2 WHERE id = $3", [name, phone || null, req.account.id]);
      req.session.account.name = name;
      req.flash("success", req.tt("บันทึกข้อมูลเรียบร้อย", "Details saved."));
      return res.redirect(A.safeNext(req.body.next, "/my/settings"));
    }
    res.redirect("/my/settings");
  } catch (err) {
    next(err);
  }
});

router.post("/settings/login", async (req, res, next) => {
  // set/change email + password (a LINE account can add email login as a backup)
  try {
    const me = (await query("SELECT * FROM accounts WHERE id = $1", [req.account.id])).rows[0];
    const email = A.normalizeEmail(req.body.email);
    const pw = String(req.body.password || "");
    if (me.password_hash && !(await bcrypt.compare(String(req.body.current_password || ""), me.password_hash))) {
      req.flash("error", req.tt("รหัสผ่านปัจจุบันไม่ถูกต้อง", "Your current password is wrong."));
      return res.redirect("/my/settings#login");
    }
    if (!email) {
      req.flash("error", req.tt("รูปแบบอีเมลไม่ถูกต้อง", "That email address doesn't look right."));
      return res.redirect("/my/settings#login");
    }
    if (pw && pw.length < 8) {
      req.flash("error", req.tt("รหัสผ่านใหม่ต้องมีอย่างน้อย 8 ตัวอักษร", "The new password needs at least 8 characters."));
      return res.redirect("/my/settings#login");
    }
    if (pw && pw !== String(req.body.password2 || "")) {
      req.flash("error", req.tt("ยืนยันรหัสผ่านไม่ตรงกัน", "The two passwords don't match."));
      return res.redirect("/my/settings#login");
    }
    if (!pw && !me.password_hash) {
      req.flash("error", req.tt("กรุณาตั้งรหัสผ่าน", "Please set a password."));
      return res.redirect("/my/settings#login");
    }
    const hash = pw ? await bcrypt.hash(pw, 10) : me.password_hash;
    await query("UPDATE accounts SET email = $1, password_hash = $2 WHERE id = $3", [email, hash, me.id]);
    req.flash("success", req.tt("บันทึกการเข้าสู่ระบบด้วยอีเมลเรียบร้อย", "Email login saved."));
    res.redirect("/my/settings");
  } catch (err) {
    if (err.code === "23505") {
      req.flash("error", req.tt("อีเมลนี้ถูกใช้กับบัญชีอื่นแล้ว", "This email is already used by another account."));
      return res.redirect("/my/settings#login");
    }
    next(err);
  }
});

// unlinking is allowed only when another way to log in remains (email+password, or the other provider)
function unlinkRoute(col, label, otherCol) {
  return async (req, res, next) => {
    try {
      const a = req.account;
      if (!((a.has_password && a.email) || a[otherCol])) {
        req.flash("error", req.tt("ตั้งอีเมลและรหัสผ่านก่อน จึงจะยกเลิกการเชื่อม " + label + " ได้ (ไม่อย่างนั้นจะเข้าสู่ระบบไม่ได้)", "Set an email and password before disconnecting " + label + ", or you won't be able to log in."));
      } else {
        await query(`UPDATE accounts SET ${col} = NULL WHERE id = $1`, [a.id]);
        req.flash("success", req.tt("ยกเลิกการเชื่อม " + label + " แล้ว", label + " disconnected."));
      }
      res.redirect("/my/settings");
    } catch (err) {
      next(err);
    }
  };
}
router.post("/settings/unlink-line", unlinkRoute("line_user_id", "LINE", "google_sub"));
router.post("/settings/unlink-google", unlinkRoute("google_sub", "Google", "line_user_id"));

module.exports = router;
