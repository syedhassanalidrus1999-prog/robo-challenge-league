// ============================================================================
// ปิดรอบ / เริ่มรอบใหม่ (/board/seasons) — admin only
//   • ดูข้อมูลรอบปัจจุบัน + ดาวน์โหลดสำรอง (JSON)
//   • ปิดรอบ: ย้ายทีม คะแนน สลิป Pre-order คูปอง แบบประเมิน เข้าคลังรอบเก่า แล้วล้างตารางให้รอบใหม่
//     (บัญชีผู้ใช้ เกณฑ์คะแนน กรรมการ FAQ แกลเลอรี เอกสาร และการตั้งค่าอื่น ๆ ไม่ถูกแตะ)
//   • ดูรอบเก่า / ดาวน์โหลด / ลบข้อมูลส่วนตัวของรอบเก่า (PDPA)
// ============================================================================
const express = require("express");
const { requireLogin, requireAdmin } = require("../middleware/auth");
const S = require("../utils/seasons");
const { slipUrl } = require("../utils/slip-storage");

const router = express.Router();
router.use(requireLogin, requireAdmin);

const bkkDate = () => new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);

function sendJson(res, name, payload) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Content-Disposition", "attachment; filename*=UTF-8''" + encodeURIComponent(name));
  res.send(JSON.stringify(payload, null, 2));
}

function fileSafe(label) {
  return String(label).replace(/[^\w\u0E00-\u0E7F-]+/g, "_");
}

// ─── GET /board/seasons ───────────────────────────────────────────────────────
router.get("/", async (req, res) => {
  try {
    await S.ensureSeasonTables();
    const [counts, open, seasons] = await Promise.all([S.currentCounts(), S.openItems(), S.listSeasons()]);
    // suggested name: "RCL <year of the first team in this round>", else this year
    const { query } = require("../config/database");
    let year = new Date().getFullYear();
    try {
      const r = await query("SELECT MIN(created_at) AS d FROM teams");
      if (r.rows[0].d) year = new Date(r.rows[0].d).getFullYear();
    } catch (e) {}
    let suggest = "RCL " + year;
    const taken = new Set(seasons.map((s) => s.label));
    for (let i = 2; taken.has(suggest); i++) suggest = "RCL " + year + " (" + i + ")";

    res.render("board/seasons", {
      title: "ปิดรอบ / เริ่มรอบใหม่",
      pageTitle: "<span>ปิดรอบ</span> / เริ่มรอบใหม่",
      counts,
      open,
      seasons,
      suggest,
      TABLE_LABEL: S.TABLE_LABEL,
    });
  } catch (err) {
    console.error("[seasons]", err);
    req.flash("error", "โหลดข้อมูลรอบไม่ได้");
    res.redirect("/board/overview");
  }
});

// ─── GET /board/seasons/backup.json — the current round, before closing ──────
router.get("/backup.json", async (req, res) => {
  try {
    const data = await S.currentBackup();
    sendJson(res, "rcl-backup-current-" + bkkDate() + ".json", { exported_at: new Date().toISOString(), round: "current", tables: data });
  } catch (err) {
    console.error("[seasons] backup", err);
    req.flash("error", "ดาวน์โหลดสำรองข้อมูลไม่สำเร็จ");
    res.redirect("/board/seasons");
  }
});

// ─── POST /board/seasons/close ────────────────────────────────────────────────
router.post("/close", async (req, res) => {
  const label = S.cleanLabel(req.body.label);
  const confirmText = S.cleanLabel(req.body.confirm);
  if (!label) {
    req.flash("error", "กรุณาตั้งชื่อรอบที่จะปิด");
    return res.redirect("/board/seasons");
  }
  if (confirmText !== label) {
    req.flash("error", "พิมพ์ชื่อรอบยืนยันไม่ตรง — ยังไม่ได้ปิดรอบ");
    return res.redirect("/board/seasons");
  }
  try {
    const u = req.session.user || {};
    const out = await S.closeSeason(label, u.name || u.username, { resetSettings: req.body.reset_settings === "1" });
    console.log("[seasons] closed", label, "by", u.username, JSON.stringify(out.counts));
    req.flash(
      "success",
      "ปิดรอบ “" + label + "” แล้ว — ย้าย " + (out.counts.teams || 0) + " ทีม และ " + (out.counts.preorders || 0) +
        " คำสั่งซื้อเข้าคลังรอบเก่า ต่อไปตั้งวันที่รับสมัครและวันแข่งของรอบใหม่ในหน้าตั้งค่า",
    );
    return res.redirect("/board/seasons?closed=" + encodeURIComponent(label));
  } catch (err) {
    console.error("[seasons] close", err);
    req.flash("error", "ปิดรอบไม่สำเร็จ: " + (err.message || "เกิดข้อผิดพลาด") + " (ข้อมูลไม่ถูกเปลี่ยน)");
    return res.redirect("/board/seasons");
  }
});

// ─── GET /board/seasons/:label — one archived round ──────────────────────────
router.get("/:label", async (req, res) => {
  try {
    const season = await S.getSeason(req.params.label);
    if (!season) {
      req.flash("error", "ไม่พบรอบนี้");
      return res.redirect("/board/seasons");
    }
    const [teams, scores, payments, preorders] = await Promise.all([
      S.seasonRows(season.label, "teams"),
      S.seasonRows(season.label, "scores"),
      S.seasonRows(season.label, "payments"),
      S.seasonRows(season.label, "preorders"),
    ]);
    // best published-or-not total per team and round
    const best = {};
    scores.forEach((s) => {
      const t = Number(s.total_score);
      if (!isFinite(t)) return;
      const k = s.team_id;
      best[k] = best[k] || {};
      const r = s.round || 1;
      if (best[k][r] == null || t > best[k][r]) best[k][r] = t;
    });
    const tierOrder = { beginner: 0, intermediate: 1, advance: 2 };
    teams.sort((a, b) => (tierOrder[a.tier] ?? 9) - (tierOrder[b.tier] ?? 9) || String(a.id).localeCompare(String(b.id)));
    const paidByTeam = {};
    payments.forEach((p) => {
      if (p.kind === "team" && p.status === "approved") paidByTeam[p.team_id] = (paidByTeam[p.team_id] || 0) + Number(p.amount || 0);
    });
    const slips = payments
      .filter((p) => p.slip_public_id)
      .map((p) => ({ id: p.id, kind: p.kind, team_id: p.team_id, preorder_id: p.preorder_id, amount: p.amount, status: p.status, url: slipUrl(p.slip_public_id, p.slip_format) }));

    res.render("board/season", {
      title: "รอบ " + season.label,
      pageTitle: "<span>รอบ</span> " + require("ejs").escapeXML(season.label),
      season,
      teams,
      best,
      paidByTeam,
      preorders,
      payments,
      slips,
      TABLE_LABEL: S.TABLE_LABEL,
    });
  } catch (err) {
    console.error("[seasons] view", err);
    req.flash("error", "โหลดข้อมูลรอบนี้ไม่ได้");
    res.redirect("/board/seasons");
  }
});

// ─── GET /board/seasons/:label/backup.json ───────────────────────────────────
router.get("/:label/backup.json", async (req, res) => {
  try {
    const season = await S.getSeason(req.params.label);
    if (!season) return res.status(404).send("not found");
    const data = await S.archivedBackup(season.label);
    sendJson(res, "rcl-archive-" + fileSafe(season.label) + ".json", {
      exported_at: new Date().toISOString(),
      round: season.label,
      closed_at: season.closed_at,
      personal_data_removed_at: season.purged_at,
      summary: season.summary,
      tables: data,
    });
  } catch (err) {
    console.error("[seasons] archive backup", err);
    res.status(500).send("error");
  }
});

// ─── POST /board/seasons/:label/purge — remove personal data from an old round ─
router.post("/:label/purge", async (req, res) => {
  const back = "/board/seasons/" + encodeURIComponent(req.params.label);
  try {
    const season = await S.getSeason(req.params.label);
    if (!season) {
      req.flash("error", "ไม่พบรอบนี้");
      return res.redirect("/board/seasons");
    }
    if (S.cleanLabel(req.body.confirm) !== season.label) {
      req.flash("error", "พิมพ์ชื่อรอบยืนยันไม่ตรง — ยังไม่ได้ลบข้อมูล");
      return res.redirect(back);
    }
    await S.purgeSeasonPII(season.label);
    req.flash("success", "ลบข้อมูลส่วนตัวของรอบ “" + season.label + "” แล้ว (ชื่อทีม สถาบัน และผลคะแนนยังเก็บไว้)");
  } catch (err) {
    console.error("[seasons] purge", err);
    req.flash("error", "ลบข้อมูลส่วนตัวไม่สำเร็จ");
  }
  return res.redirect(back);
});

module.exports = router;
