const express = require("express");
const router = express.Router();
const { query } = require("../config/database");
const { requireLogin, requireAdmin } = require("../middleware/auth");

const TIERS = ["beginner", "intermediate", "advance"];

function safeTier(value) {
  return TIERS.includes(value) ? value : "beginner";
}

// list view also has "all" (every category on one page)
function viewTier(value) {
  return value === "all" ? "all" : safeTier(value);
}

// where to go back to after an action: same category + filters the admin was looking at
function backTo(req) {
  const q = new URLSearchParams();
  q.set("tier", viewTier(req.query.tier || req.query.back_tier || req.body.back_tier));
  const status = req.query.status || req.query.back_status || req.body.back_status;
  if (status) q.set("status", String(status).slice(0, 20));
  return "/teams?" + q.toString();
}

const A = require("../utils/accounts");

// Check-in: แอดมิน + สตาฟสวัสดิการ (สิทธิ์กำหนดใน utils/permissions.js)
const { can, homeFor } = require("../utils/permissions");
function requireCheckinAccess(req, res, next) {
  const user = req.session && req.session.user;
  if (can(user, "teams.checkin")) {
    return next();
  }
  req.flash("error", "ไม่มีสิทธิ์เปลี่ยนสถานะ Check-in");
  return res.redirect(homeFor(user));
}

// ─── GET /teams ───────────────────────────────────────────────────────────────
router.get("/", requireLogin, async (req, res) => {
  const tier = viewTier(req.query.tier);
  try {
    const [teamsResult, countsResult, participantsResult] = await Promise.all([
      tier === "all"
        ? query("SELECT * FROM teams ORDER BY created_at ASC", [])
        : query("SELECT * FROM teams WHERE tier = $1 ORDER BY created_at ASC", [tier]),
      query("SELECT tier, COUNT(*) as cnt FROM teams GROUP BY tier", []),
      query(
        `
        SELECT
          tier,
          GROUPING(tier) AS is_total,
          SUM(
            (NULLIF(TRIM(student_1), '') IS NOT NULL)::int +
            (NULLIF(TRIM(student_2), '') IS NOT NULL)::int +
            (NULLIF(TRIM(student_3), '') IS NOT NULL)::int
          )::int AS students,
          COUNT(DISTINCT NULLIF(REGEXP_REPLACE(TRIM(coach), '\\s+', ' ', 'g'), ''))::int AS coaches
        FROM teams
        GROUP BY ROLLUP(tier)
      `,
        [],
      ),
    ]);

    const counts = { beginner: 0, intermediate: 0, advance: 0 };
    countsResult.rows.forEach(function (r) {
      counts[r.tier] = parseInt(r.cnt);
    });

    // จำนวนนักเรียน / โค้ช (โค้ชนับแบบไม่ซ้ำชื่อ)
    const participantCounts = {
      beginner: { students: 0, coaches: 0 },
      intermediate: { students: 0, coaches: 0 },
      advance: { students: 0, coaches: 0 },
      all: { students: 0, coaches: 0 },
    };
    participantsResult.rows.forEach(function (r) {
      const key = Number(r.is_total) === 1 ? "all" : r.tier;
      if (!key) return;
      participantCounts[key] = {
        students: parseInt(r.students) || 0,
        coaches: parseInt(r.coaches) || 0,
      };
    });

    // payment state of each team (paid / reviewing / rejected / unpaid) — only if the payment tables exist
    let fee = 2000;
    const payState = {};
    const pendingByTier = { beginner: 0, intermediate: 0, advance: 0 };
    try {
      const ids = teamsResult.rows.map((t) => t.id);
      const [payInfo, payRows, pendingRows] = await Promise.all([
        A.getPaySettings(),
        ids.length
          ? query("SELECT team_id, amount, status FROM payments WHERE kind = 'team' AND team_id = ANY($1) ORDER BY created_at DESC, id DESC", [ids])
          : Promise.resolve({ rows: [] }),
        query("SELECT tier, COUNT(*)::int AS n FROM teams WHERE status = 'pending' GROUP BY tier", []),
      ]);
      fee = payInfo.fee;
      const byTeam = {};
      payRows.rows.forEach((p) => (byTeam[p.team_id] = byTeam[p.team_id] || []).push(p));
      ids.forEach((id) => (payState[id] = A.paymentState(byTeam[id] || [], fee)));
      pendingRows.rows.forEach((r) => (pendingByTier[r.tier] = r.n));
    } catch (e) {
      console.error("[teams] payment state:", e.message);
    }

    return res.render("teams/index", {
      title: "จัดการทีม",
      pageTitle: "<span>จัดการ</span>ทีม",
      activeTier: tier,
      teams: teamsResult.rows,
      counts,
      participantCounts,
      payState,
      pendingByTier,
      fee,
      statusFilter: ["pending", "approved", "rejected", "unpaid", "reviewing", "paid"].includes(req.query.status) ? req.query.status : "",
    });
  } catch (err) {
    console.error(err);
    req.flash("error", "โหลดข้อมูลไม่ได้");
    return res.redirect("/board");
  }
});

// ─── POST /teams ──────────────────────────────────────────────────────────────
router.post("/", requireLogin, requireAdmin, async (req, res) => {
  const {
    name,
    institution,
    phone,
    coach,
    coach_email,
    tier,
    student_1,
    student_1_dob,
    student_2,
    student_2_dob,
    student_3,
    student_3_dob,
  } = req.body;
  try {
    const prefix =
      tier === "beginner" ? "B" : tier === "intermediate" ? "I" : "A";
    const countResult = await query(
      "SELECT MAX(CAST(SUBSTRING(id FROM 2 FOR 3) AS INT)) as maxnum FROM teams WHERE tier = $1",
      [tier],
    );
    const num = (parseInt(countResult.rows[0].maxnum) || 0) + 1;
    const id = "T" + String(num).padStart(3, "0") + "_" + prefix;
    await query(
      `INSERT INTO teams (id, name, institution, phone, coach, coach_email, tier,
        student_1, student_1_dob, student_2, student_2_dob, student_3, student_3_dob, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [
        id,
        name.trim(),
        institution.trim(),
        phone ? phone.trim() : null,
        coach ? coach.trim() : null,
        coach_email ? coach_email.trim() : null,
        tier,
        student_1 ? student_1.trim() : null,
        student_1_dob || null,
        student_2 ? student_2.trim() : null,
        student_2_dob || null,
        student_3 ? student_3.trim() : null,
        student_3_dob || null,
        "pending",
      ],
    );
    req.flash("success", "เพิ่มทีมแล้ว");
    return res.redirect("/teams?tier=" + tier);
  } catch (err) {
    console.error(err);
    req.flash("error", "เพิ่มทีมไม่ได้");
    return res.redirect("/teams?tier=" + (req.body.tier || "beginner"));
  }
});

// ─── PUT /teams/:id ───────────────────────────────────────────────────────────
router.put("/:id", requireLogin, requireAdmin, async (req, res) => {
  const { id } = req.params;
  const tier = req.body.tier || req.query.tier || "beginner";
  const {
    name,
    institution,
    phone,
    coach,
    coach_email,
    status,
    note,
    student_1,
    student_1_dob,
    student_2,
    student_2_dob,
    student_3,
    student_3_dob,
  } = req.body;
  try {
    await query(
      `UPDATE teams SET name=$1, institution=$2, phone=$3, coach=$4, coach_email=$5, tier=$6, status=$7, note=$8,
        student_1=$9, student_1_dob=$10, student_2=$11, student_2_dob=$12,
        student_3=$13, student_3_dob=$14 WHERE id=$15`,
      [
        name.trim(),
        institution.trim(),
        phone ? phone.trim() : null,
        coach ? coach.trim() : null,
        coach_email ? coach_email.trim() : null,
        tier,
        status,
        note ? note.trim() : null,
        student_1 ? student_1.trim() : null,
        student_1_dob || null,
        student_2 ? student_2.trim() : null,
        student_2_dob || null,
        student_3 ? student_3.trim() : null,
        student_3_dob || null,
        id,
      ],
    );
    req.flash("success", "อัปเดตทีมแล้ว");
    return res.redirect(req.query.back_tier ? backTo(req) : "/teams?tier=" + tier);
  } catch (err) {
    console.error(err);
    req.flash("error", "อัปเดตไม่ได้");
    return res.redirect(req.query.back_tier ? backTo(req) : "/teams?tier=" + tier);
  }
});

// ─── POST /teams/:id/status ───────────────────────────────────────────────────
// one-click approve / reject / back to pending from the list (reject keeps a reason in note,
// which the applicant sees on their team page)
router.post("/:id/status", requireLogin, requireAdmin, async (req, res) => {
  const status = req.body.status;
  if (!["approved", "rejected", "pending"].includes(status)) {
    req.flash("error", "สถานะไม่ถูกต้อง");
    return res.redirect(backTo(req));
  }
  try {
    const note = status === "rejected" ? String(req.body.note || "").trim().slice(0, 500) : null;
    const r = await query(
      status === "rejected"
        ? "UPDATE teams SET status = $1, note = COALESCE(NULLIF($3, ''), note) WHERE id = $2 RETURNING name"
        : "UPDATE teams SET status = $1 WHERE id = $2 RETURNING name",
      status === "rejected" ? [status, req.params.id, note] : [status, req.params.id],
    );
    if (!r.rows.length) req.flash("error", "ไม่พบทีมนี้");
    else {
      const label = status === "approved" ? "อนุมัติ" : status === "rejected" ? "ไม่อนุมัติ" : "เปลี่ยนเป็นรอพิจารณา";
      req.flash("success", label + "ทีม " + r.rows[0].name + " แล้ว");
    }
  } catch (err) {
    console.error(err);
    req.flash("error", "เปลี่ยนสถานะไม่สำเร็จ");
  }
  return res.redirect(backTo(req));
});

// ─── DELETE /teams/:id ────────────────────────────────────────────────────────
router.delete("/:id", requireLogin, requireAdmin, async (req, res) => {
  try {
    await query("DELETE FROM scores WHERE team_id = $1", [req.params.id]);
    await query("DELETE FROM teams WHERE id = $1", [req.params.id]);
    req.flash("success", "ลบทีมแล้ว");
  } catch (err) {
    console.error(err);
    req.flash("error", "ลบไม่ได้");
  }
  return res.redirect(backTo(req));
});

// ─── POST /teams/:id/checkin ──────────────────────────────────────────────────
// Check-in ทั้งทีมในครั้งเดียว: ติ๊กชื่อที่มา (present=1&present=3) → คนที่ไม่ติ๊ก = ยังไม่มา
// admin + viewer ใช้ได้
router.post(
  "/:id/checkin",
  requireLogin,
  requireCheckinAccess,
  async (req, res) => {
    const { id } = req.params;
    const back = backTo(req);

    const raw = req.body.present;
    const picked = new Set(
      (Array.isArray(raw) ? raw : raw === undefined ? [] : [raw]).map((v) =>
        String(v),
      ),
    );

    try {
      const result = await query(
        `UPDATE teams
       SET student_1_checked_in = $2, student_2_checked_in = $3, student_3_checked_in = $4
       WHERE id = $1
       RETURNING name, student_1, student_2, student_3`,
        [id, picked.has("1"), picked.has("2"), picked.has("3")],
      );

      if (!result.rows.length) {
        req.flash("error", "ไม่พบทีมนี้");
      } else {
        const t = result.rows[0];
        const total = [t.student_1, t.student_2, t.student_3].filter(
          (n) => n && String(n).trim(),
        ).length;
        const came = [1, 2, 3].filter(
          (n) => picked.has(String(n)) && t["student_" + n],
        ).length;
        req.flash(
          "success",
          "Check-in ทีม " + t.name + ": มาแล้ว " + came + "/" + total + " คน",
        );
      }
    } catch (err) {
      console.error(err);
      req.flash("error", "บันทึก Check-in ไม่สำเร็จ");
    }

    return res.redirect(back);
  },
);

// ─── POST /teams/:id/checkin/:studentNum ──────────────────────────────────────
// admin + viewer สลับสถานะ Check-in ได้
router.post(
  "/:id/checkin/:studentNum",
  requireLogin,
  requireCheckinAccess,
  async (req, res) => {
    const { id, studentNum } = req.params;
    const back = backTo(req);

    if (!["1", "2", "3"].includes(studentNum)) {
      req.flash("error", "ข้อมูลไม่ถูกต้อง");
      return res.redirect(back);
    }

    const col = "student_" + studentNum + "_checked_in";

    try {
      // สลับค่าในคำสั่งเดียว (กดพร้อมกันหลายเครื่องก็ไม่เพี้ยน)
      const result = await query(
        "UPDATE teams SET " +
          col +
          " = NOT COALESCE(" +
          col +
          ", false) WHERE id = $1 RETURNING " +
          col +
          " AS checked_in",
        [id],
      );

      if (!result.rows.length) {
        req.flash("error", "ไม่พบทีมนี้");
      } else {
        req.flash(
          "success",
          result.rows[0].checked_in ? "เช็คชื่อแล้ว" : "ยกเลิกเช็คชื่อแล้ว",
        );
      }
    } catch (err) {
      console.error(err);
      req.flash("error", "เกิดข้อผิดพลาด");
    }

    return res.redirect(back);
  },
);

module.exports = router;
