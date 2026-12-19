const { query } = require("../config/database");

// ─── อันดับสาธารณะ (หน้าผลสรุปคะแนน / ผู้ชนะหน้าแรก) ─────────────────────────
// กติกาเดียวกับหลังบ้าน (getRanked ใน routes/board.js) และเกียรติบัตร (getRanking ใน routes/certificate.js):
//   1. คะแนนรอบที่ดีที่สุดมาก่อน
//   2. คะแนนเท่ากัน → เวลาของ "รอบที่ได้คะแนนนั้น" น้อยกว่ามาก่อน (ถ้า R1 = R2 ใช้เวลาที่ดีกว่า)
//   3. ยังเท่ากัน → team id (ผลคงที่ทุกครั้ง)
// ต่างจากหลังบ้านเพียงอย่างเดียว: นับเฉพาะคะแนนที่เผยแพร่แล้ว และเฉพาะทีมที่อนุมัติ
// tier = null → ทุกรุ่น (เรียงตาม tier ก่อน)
async function getPublicRanking(tier) {
  const result = await query(
    `WITH x AS (
       SELECT t.id, t.name, t.institution, t.tier,
         CASE WHEN s1.is_published IS TRUE THEN s1.total_score END  AS r1_score,
         CASE WHEN s1.is_published IS TRUE THEN s1.time_seconds END AS r1_time,
         CASE WHEN s2.is_published IS TRUE THEN s2.total_score END  AS r2_score,
         CASE WHEN s2.is_published IS TRUE THEN s2.time_seconds END AS r2_time
       FROM teams t
       LEFT JOIN scores s1 ON s1.team_id = t.id AND s1.round = 1
       LEFT JOIN scores s2 ON s2.team_id = t.id AND s2.round = 2
       WHERE t.status = 'approved' AND ($1::text IS NULL OR t.tier::text = $1::text)
     )
     SELECT x.*,
       GREATEST(COALESCE(r1_score, 0), COALESCE(r2_score, 0)) AS best_score,
       CASE
         WHEN COALESCE(r1_score, -1) > COALESCE(r2_score, -1) THEN r1_time
         WHEN COALESCE(r2_score, -1) > COALESCE(r1_score, -1) THEN r2_time
         ELSE LEAST(r1_time, r2_time)
       END AS best_time
     FROM x
     ORDER BY tier, best_score DESC, best_time ASC NULLS LAST, id ASC`,
    [tier || null],
  );
  return result.rows;
}

// ─── อันดับ 1–3 ของแต่ละรุ่น (หน้าแรก หลังจบงาน) ───────────────────────────────
const WINNER_TIERS = ["beginner", "intermediate", "advance"];
async function getTopWinners() {
  const rows = await getPublicRanking(null);
  const out = {};
  WINNER_TIERS.forEach(function (t) { out[t] = []; });
  rows.forEach(function (r) {
    var list = out[r.tier];
    if (list && list.length < 3 && Number(r.best_score) > 0) {
      list.push({
        rank: list.length + 1,
        name: r.name,
        institution: r.institution,
        score: Number(r.best_score),
      });
    }
  });
  return WINNER_TIERS.some(function (t) { return out[t].length; }) ? out : null;
}

module.exports = { getTopWinners, getPublicRanking };
