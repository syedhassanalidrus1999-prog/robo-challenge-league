// ============================================================================
// Backend: check payment slips  /board/payments  (admin)
//   GET  /board/payments?status=pending|approved|rejected|all
//   POST /board/payments/:id/approve
//   POST /board/payments/:id/reject      (reason required — shown to the applicant on their profile page)
//   POST /board/payments/settings        fee + bank account details shown to applicants
// ============================================================================

const express = require("express");
const { query } = require("../config/database");
const { requireLogin, requireAdmin } = require("../middleware/auth");
const A = require("../utils/accounts");
const { slipUrl } = require("../utils/slip-storage");

const router = express.Router();
router.use(requireLogin, requireAdmin, A.accountTablesReady);

const STATUSES = ["pending", "approved", "rejected", "all"];

router.get("/", async (req, res, next) => {
  try {
    const status = STATUSES.includes(req.query.status) ? req.query.status : "pending";
    const r = await query(
      `SELECT p.*, a.display_name AS account_name, a.phone AS account_phone, a.email AS account_email,
              t.name AS team_name, t.institution AS team_institution, t.tier AS team_tier, t.status AS team_status,
              o.school_name AS order_school, o.total_price AS order_total, o.status AS order_status,
              u.name AS reviewer_name
         FROM payments p
         LEFT JOIN accounts a ON a.id = p.account_id
         LEFT JOIN teams t ON p.kind = 'team' AND t.id = p.team_id
         LEFT JOIN preorders o ON p.kind = 'preorder' AND o.id = p.preorder_id
         LEFT JOIN users u ON u.id = p.reviewed_by
        WHERE ($1 = 'all' OR p.status = $1)
        ORDER BY CASE WHEN p.status = 'pending' THEN 0 ELSE 1 END, p.created_at ${status === "pending" ? "ASC" : "DESC"}
        LIMIT 300`,
      [status],
    );
    const counts = (await query(`SELECT status, COUNT(*)::int n FROM payments GROUP BY status`, [])).rows.reduce((o, x) => ((o[x.status] = x.n), o), {});
    const pay = await A.getPaySettings();
    res.render("board/payments", {
      title: "ตรวจสลิปการชำระเงิน",
      pageTitle: "<span>ตรวจสลิป</span>การชำระเงิน",
      tierSelector: false,
      activeTier: "",
      payments: r.rows.map((p) => Object.assign(p, { slip: slipUrl(p.slip_public_id, p.slip_format) })),
      status,
      counts,
      pay,
    });
  } catch (err) {
    next(err);
  }
});

async function review(req, res, next, status) {
  try {
    const id = parseInt(req.params.id, 10);
    const reason = String(req.body.reason || "").trim().slice(0, 300);
    if (status === "rejected" && !reason) {
      req.flash("error", "กรุณาระบุเหตุผลที่ไม่ผ่าน (ผู้สมัครจะเห็นข้อความนี้)");
      return res.redirect("/board/payments");
    }
    const r = await query(
      `UPDATE payments SET status = $1, reject_reason = $2, reviewed_by = $3, reviewed_at = NOW()
        WHERE id = $4 AND status = 'pending' RETURNING id`,
      [status, status === "rejected" ? reason : null, req.session.user.id, id],
    );
    req.flash(r.rows[0] ? "success" : "error", r.rows[0] ? (status === "approved" ? "ยืนยันการชำระเงินแล้ว" : "บันทึกว่าสลิปไม่ผ่านแล้ว") : "รายการนี้ถูกตรวจไปแล้ว");
    res.redirect("/board/payments" + (req.body.back_status ? "?status=" + encodeURIComponent(req.body.back_status) : ""));
  } catch (err) {
    next(err);
  }
}

router.post("/:id/approve", (req, res, next) => review(req, res, next, "approved"));
router.post("/:id/reject", (req, res, next) => review(req, res, next, "rejected"));

router.post("/settings", async (req, res, next) => {
  try {
    const fee = parseFloat(req.body.registration_fee);
    const vals = {
      registration_fee: Number.isFinite(fee) && fee > 0 ? String(fee) : "2000",
      bank_name: String(req.body.bank_name || "").trim().slice(0, 100),
      bank_account_no: String(req.body.bank_account_no || "").trim().slice(0, 40),
      bank_account_name: String(req.body.bank_account_name || "").trim().slice(0, 150),
      bank_branch: String(req.body.bank_branch || "").trim().slice(0, 100),
    };
    for (const [k, v] of Object.entries(vals)) {
      await query(`INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [k, v]);
    }
    req.flash("success", "บันทึกข้อมูลบัญชีรับเงินแล้ว");
    res.redirect("/board/payments");
  } catch (err) {
    next(err);
  }
});

module.exports = router;
