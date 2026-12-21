// ============================================================================
// Applicant accounts (separate from the backend staff "users" table)
//
//   accounts        applicant accounts — log in with LINE or email + password
//   account_tokens  password-reset links (only the token hash is stored)
//   payments        payment slips: team registration fee and pre-orders, checked by an admin
//   teams.account_id / preorders.account_id   owner of each item
//   preorders.tracking_no                     parcel tracking number
//
// Tables/columns are created automatically on first use (CREATE/ALTER ... IF NOT EXISTS),
// following the project's other files — existing data is never deleted or changed.
// ============================================================================

const crypto = require("crypto");
const { query } = require("../config/database");

let ready = null;

function ensureAccountTables() {
  if (!ready) {
    ready = (async () => {
      await query(`
        CREATE TABLE IF NOT EXISTS accounts (
          id SERIAL PRIMARY KEY,
          email VARCHAR(190),
          password_hash VARCHAR(100),
          line_user_id VARCHAR(64),
          display_name VARCHAR(120) NOT NULL,
          phone VARCHAR(30),
          picture_url TEXT,
          is_active BOOLEAN NOT NULL DEFAULT TRUE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          last_login_at TIMESTAMPTZ
        )`);
      await query(`CREATE UNIQUE INDEX IF NOT EXISTS accounts_email_uq ON accounts (LOWER(email)) WHERE email IS NOT NULL`);
      await query(`CREATE UNIQUE INDEX IF NOT EXISTS accounts_line_uq ON accounts (line_user_id) WHERE line_user_id IS NOT NULL`);
      await query(`ALTER TABLE accounts ADD COLUMN IF NOT EXISTS google_sub VARCHAR(64)`);
      await query(`CREATE UNIQUE INDEX IF NOT EXISTS accounts_google_uq ON accounts (google_sub) WHERE google_sub IS NOT NULL`);

      await query(`
        CREATE TABLE IF NOT EXISTS account_tokens (
          token_hash CHAR(64) PRIMARY KEY,
          account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
          purpose VARCHAR(20) NOT NULL,
          expires_at TIMESTAMPTZ NOT NULL,
          used_at TIMESTAMPTZ
        )`);

      await query(`ALTER TABLE teams ADD COLUMN IF NOT EXISTS account_id INTEGER`);
      await query(`CREATE INDEX IF NOT EXISTS teams_account_idx ON teams (account_id)`);
      await query(`ALTER TABLE preorders ADD COLUMN IF NOT EXISTS account_id INTEGER`);
      await query(`ALTER TABLE preorders ADD COLUMN IF NOT EXISTS tracking_no VARCHAR(60)`);
      // who cancelled and when: 'customer' = the buyer used "ยกเลิกคำสั่งซื้อ" in /my
      await query(`ALTER TABLE preorders ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ`);
      await query(`ALTER TABLE preorders ADD COLUMN IF NOT EXISTS cancelled_by VARCHAR(20)`);
      await query(`CREATE INDEX IF NOT EXISTS preorders_account_idx ON preorders (account_id)`);

      await query(`
        CREATE TABLE IF NOT EXISTS payments (
          id SERIAL PRIMARY KEY,
          account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
          kind VARCHAR(10) NOT NULL CHECK (kind IN ('team', 'preorder')),
          team_id VARCHAR(20),
          preorder_id INTEGER,
          amount NUMERIC(10,2) NOT NULL,
          transfer_at TIMESTAMPTZ,
          slip_public_id TEXT NOT NULL,
          slip_format VARCHAR(10),
          status VARCHAR(10) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
          reject_reason TEXT,
          reviewed_by INTEGER,
          reviewed_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )`);
      await query(`CREATE INDEX IF NOT EXISTS payments_team_idx ON payments (team_id)`);
      await query(`CREATE INDEX IF NOT EXISTS payments_preorder_idx ON payments (preorder_id)`);
      await query(`CREATE INDEX IF NOT EXISTS payments_status_idx ON payments (status)`);
    })().catch((err) => {
      ready = null; // try again on the next request
      throw err;
    });
  }
  return ready;
}

// middleware: wait until the tables are ready before entering routes that use them
function accountTablesReady(req, res, next) {
  ensureAccountTables().then(() => next(), next);
}

// ─── helpers ─────────────────────────────────────────────────────────────────

const digits = (v) => String(v || "").replace(/\D/g, "");

function normalizeEmail(v) {
  const e = String(v || "").trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) && e.length <= 190 ? e : null;
}

// allow only paths on this site (blocks open redirects such as //evil.com or https://...)
function safeNext(v, fallback = "/my") {
  const s = String(v || "");
  return /^\/(?![\/\\])[^\s]*$/.test(s) ? s : fallback;
}

function newToken() {
  const raw = crypto.randomBytes(32).toString("hex");
  return { raw, hash: hashToken(raw) };
}

function hashToken(raw) {
  return crypto.createHash("sha256").update(String(raw)).digest("hex");
}

async function getAccount(id) {
  const r = await query(
    `SELECT id, email, line_user_id, google_sub, display_name, phone, picture_url, is_active,
            (password_hash IS NOT NULL) AS has_password
       FROM accounts WHERE id = $1`,
    [id],
  );
  return r.rows[0] || null;
}

// put the account in the session (regenerate the session first to prevent session fixation)
function loginAccount(req, account, cb) {
  const keepStaff = req.session.user; // a staff member logged in on the same browser stays logged in
  const keepFlash = req.session.flash; // messages set before login (e.g. "Account created") survive the new session
  req.session.regenerate((err) => {
    if (err) return cb(err);
    if (keepStaff) req.session.user = keepStaff;
    if (keepFlash) req.session.flash = keepFlash;
    req.session.account = {
      id: account.id,
      name: account.display_name,
      email: account.email || null,
      picture: account.picture_url || null, // shown in the topbar account menu
    };
    req.session.cookie.maxAge = 1000 * 60 * 60 * 24 * 30; // applicants: 30 days
    query("UPDATE accounts SET last_login_at = NOW() WHERE id = $1", [account.id]).catch(() => {});
    req.session.save(cb);
  });
}

// ─── payment settings (edited at /board/payments) ─────────────────────────────

const PAY_KEYS = ["registration_fee", "bank_name", "bank_account_no", "bank_account_name", "bank_branch"];

async function getPaySettings() {
  const r = await query("SELECT key, value FROM settings WHERE key = ANY($1)", [PAY_KEYS]);
  const s = {};
  r.rows.forEach((x) => (s[x.key] = x.value));
  const fee = parseFloat(s.registration_fee);
  return {
    fee: Number.isFinite(fee) && fee > 0 ? fee : 2000,
    bankName: s.bank_name || "",
    accountNo: s.bank_account_no || "",
    accountName: s.bank_account_name || "",
    branch: s.bank_branch || "",
    ready: !!(s.bank_name && s.bank_account_no && s.bank_account_name),
  };
}

// ─── payment status of one item ──────────────────────────────────────────────
//   paid       verified and the total covers the full amount
//   reviewing  slip submitted, waiting for an admin to check it
//   rejected   latest slip rejected → can upload a new one
//   unpaid     no payment yet
function paymentState(payments, amount) {
  const list = payments || [];
  const approved = list.filter((p) => p.status === "approved").reduce((n, p) => n + Number(p.amount), 0);
  if (approved >= Number(amount) - 0.001) return "paid";
  if (list.some((p) => p.status === "pending")) return "reviewing";
  const last = list[0]; // newest first
  if (last && last.status === "rejected") return "rejected";
  return "unpaid";
}

const PAY_LABEL = {
  paid: { text: "ชำระแล้ว", en: "Paid", cls: "is-ok", icon: "ti-circle-check" },
  reviewing: { text: "รอตรวจสลิป", en: "Slip in review", cls: "is-wait", icon: "ti-hourglass" },
  rejected: { text: "สลิปไม่ผ่าน", en: "Slip rejected", cls: "is-bad", icon: "ti-alert-circle" },
  unpaid: { text: "ยังไม่ชำระ", en: "Not paid", cls: "is-todo", icon: "ti-wallet" },
};

const TEAM_LABEL = {
  pending: { text: "รอตรวจสอบ", en: "In review", cls: "is-wait", icon: "ti-hourglass" },
  approved: { text: "อนุมัติแล้ว", en: "Approved", cls: "is-ok", icon: "ti-circle-check" },
  rejected: { text: "ไม่อนุมัติ", en: "Not approved", cls: "is-bad", icon: "ti-circle-x" },
};

const ORDER_LABEL = {
  pending: { text: "รอยืนยัน", en: "Awaiting confirmation", cls: "is-wait", icon: "ti-hourglass" },
  confirmed: { text: "ยืนยันแล้ว", en: "Confirmed", cls: "is-info", icon: "ti-checks" },
  shipped: { text: "จัดส่งแล้ว", en: "Shipped", cls: "is-ok", icon: "ti-truck-delivery" },
  cancelled: { text: "ยกเลิก", en: "Cancelled", cls: "is-bad", icon: "ti-circle-x" },
};

module.exports = {
  ensureAccountTables,
  accountTablesReady,
  digits,
  normalizeEmail,
  safeNext,
  newToken,
  hashToken,
  getAccount,
  loginAccount,
  getPaySettings,
  paymentState,
  PAY_LABEL,
  TEAM_LABEL,
  ORDER_LABEL,
};
