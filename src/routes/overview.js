// ============================================================================
// ภาพรวมหลังบ้าน (/board/overview) — หน้าแรกของแอดมินหลังเข้าสู่ระบบ
//   • งานที่รอ: สลิปรอตรวจ / ทีมรออนุมัติ / Pre-order รอยืนยัน
//   • ตัวเลขหลัก: ทีม ผู้แข่งขัน ค่าสมัครที่ตรวจแล้ว Pre-order
//   • แยกตามรุ่น: ทีม / อนุมัติ / ชำระครบ / เช็คอิน / ลงคะแนน
//   • ล่าสุด: ทีมที่สมัคร และสลิปที่ส่งเข้ามา
// อ่านอย่างเดียว — ไม่มีการเขียนข้อมูลในหน้านี้
// ============================================================================
const express = require("express");
const { query } = require("../config/database");
const { requireLogin, requireAdmin } = require("../middleware/auth");
const { getEventPhase, parseLocal } = require("../utils/event-phase");

const router = express.Router();
const TIERS = ["beginner", "intermediate", "advance"];

// a query that may hit a table not created yet (fresh install) → empty result instead of an error
async function rows(sql, params) {
  try {
    return (await query(sql, params || [])).rows;
  } catch (err) {
    console.error("[overview]", err.message);
    return [];
  }
}

const DAY = 24 * 60 * 60 * 1000;
function daysUntil(d, now) {
  if (!d) return null;
  // whole days in Thai time (midnight to midnight)
  const bkk = (x) => new Date(x.getTime() + 7 * 60 * 60 * 1000);
  const a = bkk(now), b = bkk(d);
  const ua = Date.UTC(a.getUTCFullYear(), a.getUTCMonth(), a.getUTCDate());
  const ub = Date.UTC(b.getUTCFullYear(), b.getUTCMonth(), b.getUTCDate());
  return Math.round((ub - ua) / DAY);
}

router.get("/", requireLogin, requireAdmin, async (req, res) => {
  const now = new Date();
  const [settingRows, teams, teamPaid, payAgg, preAgg, scored, recentTeams, recentPays] = await Promise.all([
    rows("SELECT key, value FROM settings"),
    rows(`SELECT id, tier, status,
            (CASE WHEN student_1 IS NOT NULL AND student_1 <> '' THEN 1 ELSE 0 END +
             CASE WHEN student_2 IS NOT NULL AND student_2 <> '' THEN 1 ELSE 0 END +
             CASE WHEN student_3 IS NOT NULL AND student_3 <> '' THEN 1 ELSE 0 END) AS students,
            (COALESCE(student_1_checked_in, FALSE) OR COALESCE(student_2_checked_in, FALSE) OR COALESCE(student_3_checked_in, FALSE)) AS checked_in
          FROM teams`),
    rows(`SELECT team_id, SUM(amount)::float AS paid FROM payments
          WHERE kind = 'team' AND status = 'approved' GROUP BY team_id`),
    rows(`SELECT kind, status, COUNT(*)::int AS n, COALESCE(SUM(amount), 0)::float AS amount
          FROM payments GROUP BY kind, status`),
    rows(`SELECT status, COUNT(*)::int AS n, COALESCE(SUM(total_price), 0)::float AS amount
          FROM preorders GROUP BY status`),
    rows(`SELECT t.tier, s.round, COUNT(DISTINCT s.team_id)::int AS n
          FROM scores s JOIN teams t ON t.id = s.team_id GROUP BY t.tier, s.round`),
    rows(`SELECT id, name, institution, tier, status, created_at FROM teams
          ORDER BY created_at DESC NULLS LAST, id DESC LIMIT 6`),
    rows(`SELECT p.id, p.kind, p.team_id, p.preorder_id, p.amount::float AS amount, p.status, p.created_at,
                 t.name AS team_name, o.school_name
          FROM payments p
          LEFT JOIN teams t ON t.id = p.team_id
          LEFT JOIN preorders o ON o.id = p.preorder_id
          ORDER BY p.created_at DESC, p.id DESC LIMIT 6`),
  ]);

  const settings = {};
  settingRows.forEach((r) => (settings[r.key] = r.value));
  const fee = parseFloat(settings.registration_fee) > 0 ? parseFloat(settings.registration_fee) : 2000;

  // ── per tier ──
  const paidBy = {};
  teamPaid.forEach((r) => (paidBy[r.team_id] = r.paid));
  const blank = () => ({ teams: 0, approved: 0, pending: 0, rejected: 0, paid: 0, students: 0, checkedIn: 0, round1: 0, round2: 0 });
  const byTier = { beginner: blank(), intermediate: blank(), advance: blank() };
  const total = blank();
  teams.forEach((t) => {
    const row = byTier[t.tier];
    if (!row) return;
    [row, total].forEach((x) => {
      x.teams++;
      if (t.status === "approved") x.approved++;
      else if (t.status === "rejected") x.rejected++;
      else x.pending++;
      if ((paidBy[t.id] || 0) >= fee - 0.001) x.paid++;
      if (t.status !== "rejected") x.students += Number(t.students) || 0;
      if (t.checked_in) x.checkedIn++;
    });
  });
  scored.forEach((r) => {
    const row = byTier[r.tier];
    if (!row) return;
    const k = Number(r.round) === 2 ? "round2" : "round1";
    row[k] += r.n;
    total[k] += r.n;
  });

  // ── money ──
  const pay = { team: {}, preorder: {} };
  payAgg.forEach((r) => {
    if (pay[r.kind]) pay[r.kind][r.status] = { n: r.n, amount: r.amount };
  });
  const pick = (k, s) => (pay[k][s] || { n: 0, amount: 0 });
  const pre = {};
  preAgg.forEach((r) => (pre[r.status] = { n: r.n, amount: r.amount }));
  const preGet = (s) => pre[s] || { n: 0, amount: 0 };

  // ── dates ──
  const phase = getEventPhase(settings, now);
  const eventStart = parseLocal(settings.event_date, false);
  const regOpen = parseLocal(settings.registration_open_date, false);
  const regClose = parseLocal(settings.registration_close_date, false);

  res.render("board/overview", {
    title: "ภาพรวม",
    pageTitle: "<span>ภาพรวม</span>หลังบ้าน",
    tierSelector: false,
    activeTier: "",
    phase,
    eventStart,
    eventEnd: parseLocal(settings.event_date_end || settings.event_date, true),
    daysToEvent: daysUntil(eventStart, now),
    regOpen,
    regClose,
    daysToRegOpen: daysUntil(regOpen, now),
    daysToRegClose: daysUntil(regClose, now),
    venue: settings.event_date_label || "",
    fee,
    tiers: TIERS,
    byTier,
    total,
    todo: {
      slips: pick("team", "pending").n + pick("preorder", "pending").n,
      slipsAmount: pick("team", "pending").amount + pick("preorder", "pending").amount,
      teams: total.pending,
      preorders: preGet("pending").n,
    },
    money: {
      teamApproved: pick("team", "approved").amount,
      preorderApproved: pick("preorder", "approved").amount,
      pending: pick("team", "pending").amount + pick("preorder", "pending").amount,
    },
    preorders: {
      active: preGet("pending").n + preGet("confirmed").n + preGet("shipped").n,
      shipped: preGet("shipped").n,
      value: preGet("pending").amount + preGet("confirmed").amount + preGet("shipped").amount,
    },
    recentTeams,
    recentPays,
  });
});

module.exports = router;
