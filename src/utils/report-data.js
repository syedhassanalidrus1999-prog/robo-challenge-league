// ============================================================================
// ข้อมูลรายงานสรุป (ทีมที่สมัคร + ผลคะแนน) — ใช้ร่วมกันทั้ง
//   หน้าแดชบอร์ด /board/reports, ไฟล์ Excel และไฟล์ PDF
// ตัวเลขทุกที่จึงตรงกันเสมอ
//
// อันดับใช้ getRanked() ของ routes/board.js (ลำดับเดียวกับหน้าสรุปผลและเกียรติบัตร)
// ============================================================================

const { query } = require("../config/database");
const { formatTime } = require("./time");

const TIERS = ["beginner", "intermediate", "advance"];
const TIER_LABEL = {
  beginner: "Beginner",
  intermediate: "Intermediate",
  advance: "Advance",
};
const STATUS_LABEL = {
  approved: "อนุมัติแล้ว",
  pending: "รอพิจารณา",
  rejected: "ไม่อนุมัติ",
};

function num(v) {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function round2(n) {
  return n === null ? null : Math.round(n * 100) / 100;
}

// ตัดอักขระที่มองไม่เห็น (zero-width) ที่ติดมาจากการคัดลอกวาง แล้ว trim
function clean(s) {
  return String(s || "")
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, "")
    .trim();
}

// key สำหรับนับ/รวมโรงเรียน — ชื่อที่พิมพ์ต่างกันเล็กน้อยถือเป็นที่เดียวกัน
// ("โรงเรียนสะเดา "ขรรค์ชัย..." = "โรงเรียนสะเดา"ขรรค์ชัย...", "คัมภีร์วิทยา" = "โรงเรียนคัมภีร์วิทยา")
function institutionKey(name) {
  return clean(name)
    .toLowerCase()
    .replace(/^โรงเรียน/, "")
    .replace(/[\s"'“”‘’.]/g, "");
}

function dateKey(d) {
  if (!d) return null;
  const x = d instanceof Date ? d : new Date(d);
  if (isNaN(x)) return null;
  return (
    x.getFullYear() +
    "-" +
    String(x.getMonth() + 1).padStart(2, "0") +
    "-" +
    String(x.getDate()).padStart(2, "0")
  );
}

function fmtThaiDateTime(d) {
  return new Date(d).toLocaleString("th-TH", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "Asia/Bangkok",
  });
}

function fmtThaiDate(d) {
  if (!d) return "";
  const x = new Date(d);
  return isNaN(x)
    ? ""
    : x.toLocaleDateString("th-TH", { day: "numeric", month: "short", year: "numeric" });
}

// mission_details (jsonb) → { [missionNo]: total }
function missionTotals(details) {
  const out = {};
  if (!Array.isArray(details)) return out;
  details.forEach(function (m) {
    const k = Number(m && m.mission);
    if (Number.isFinite(k)) out[k] = num(m.total) || 0;
  });
  return out;
}

function students(t) {
  return [
    { name: clean(t.student_1), dob: t.student_1_dob, checkedIn: !!t.student_1_checked_in },
    { name: clean(t.student_2), dob: t.student_2_dob, checkedIn: !!t.student_2_checked_in },
    { name: clean(t.student_3), dob: t.student_3_dob, checkedIn: !!t.student_3_checked_in },
  ].filter((s) => s.name);
}

function stats(values) {
  const v = values.filter((x) => x !== null);
  if (!v.length) return { count: 0, max: null, min: null, avg: null };
  const sum = v.reduce((a, b) => a + b, 0);
  return {
    count: v.length,
    max: Math.max.apply(null, v),
    min: Math.min.apply(null, v),
    avg: round2(sum / v.length),
  };
}

async function buildReport() {
  // require ตอนเรียกใช้ — กัน circular require กับ routes/board.js
  const { getRanked } = require("../routes/board");

  const [criteriaRes, teamsRes, scoresRes, rankedList] = await Promise.all([
    query(
      `SELECT id, tier, mission, name, max_score, max_pieces
       FROM criteria ORDER BY tier, mission`,
      [],
    ),
    query(
      `SELECT t.*, u.name AS judge_name
       FROM teams t LEFT JOIN users u ON u.id = t.judge_id
       ORDER BY t.tier, t.id`,
      [],
    ),
    query(
      `SELECT s.team_id, s.round, s.total_score, s.time_seconds, s.is_published,
              s.scored_at, s.mission_details, u.name AS judge_name
       FROM scores s LEFT JOIN users u ON u.id = s.judge_id`,
      [],
    ),
    Promise.all(TIERS.map((t) => getRanked(t))),
  ]);

  // ---------- เกณฑ์ / คะแนนเต็ม ----------
  const criteria = {};
  const maxScore = {};
  TIERS.forEach((t) => {
    criteria[t] = [];
    maxScore[t] = 0;
  });
  criteriaRes.rows.forEach(function (c) {
    if (!criteria[c.tier]) return;
    const full = (num(c.max_score) || 0) * (num(c.max_pieces) || 1);
    criteria[c.tier].push({ mission: c.mission, name: c.name, max: full });
    maxScore[c.tier] += full;
  });

  // ---------- คะแนนรายรอบ ----------
  const scoreByTeam = {};
  scoresRes.rows.forEach(function (s) {
    (scoreByTeam[s.team_id] = scoreByTeam[s.team_id] || {})[s.round] = {
      score: num(s.total_score),
      time: num(s.time_seconds),
      timeText: formatTime(s.time_seconds),
      published: !!s.is_published,
      judge: s.judge_name || "",
      scoredAt: s.scored_at,
      missions: missionTotals(s.mission_details),
    };
  });

  // ---------- ทีม ----------
  const teamById = {};
  const teams = teamsRes.rows.map(function (t) {
    const st = students(t);
    const team = {
      id: t.id,
      name: clean(t.name),
      institution: clean(t.institution),
      tier: t.tier,
      tierLabel: TIER_LABEL[t.tier] || t.tier,
      status: t.status,
      statusLabel: STATUS_LABEL[t.status] || t.status || "",
      coach: clean(t.coach),
      coachEmail: clean(t.coach_email),
      phone: clean(t.phone),
      students: st,
      studentCount: st.length,
      checkedInCount: st.filter((s) => s.checkedIn).length,
      judge: t.judge_name || "",
      note: clean(t.note),
      createdAt: t.created_at,
      createdText: fmtThaiDate(t.created_at),
      r1: (scoreByTeam[t.id] || {})[1] || null,
      r2: (scoreByTeam[t.id] || {})[2] || null,
      rank: null,
      best: null,
      bestTime: null,
      bestTimeText: "",
    };
    teamById[t.id] = team;
    return team;
  });

  // ---------- อันดับ (ลำดับจาก getRanked) ----------
  const ranking = {};
  TIERS.forEach(function (tier, i) {
    let rank = 0;
    ranking[tier] = [];
    rankedList[i].forEach(function (r) {
      const team = teamById[r.id];
      if (!team) return;
      const hasScore = num(r.r1_score) !== null || num(r.r2_score) !== null;
      if (hasScore) {
        rank += 1;
        team.rank = rank;
        team.best = num(r.best_score);
        team.bestTime = num(r.best_time);
        team.bestTimeText = formatTime(r.best_time);
      }
      ranking[tier].push(team);
    });
  });

  // ---------- ภาพรวมแยกรุ่น ----------
  function summarize(list, tier) {
    const insts = new Set(list.map((t) => institutionKey(t.institution)).filter(Boolean));
    const scored = list.filter((t) => t.rank !== null);
    const s = stats(scored.map((t) => t.best));
    return {
      tier: tier || "all",
      label: tier ? TIER_LABEL[tier] : "รวมทุกรุ่น",
      teams: list.length,
      approved: list.filter((t) => t.status === "approved").length,
      pending: list.filter((t) => t.status === "pending").length,
      rejected: list.filter((t) => t.status === "rejected").length,
      students: list.reduce((a, t) => a + t.studentCount, 0),
      checkedIn: list.reduce((a, t) => a + t.checkedInCount, 0),
      coaches: list.filter((t) => t.coach).length,
      institutions: insts.size,
      scoredTeams: scored.length,
      unscoredTeams: list.length - scored.length,
      round1: list.filter((t) => t.r1).length,
      round2: list.filter((t) => t.r2).length,
      unpublishedRounds: list.reduce(
        (a, t) => a + (t.r1 && !t.r1.published ? 1 : 0) + (t.r2 && !t.r2.published ? 1 : 0),
        0,
      ),
      maxScore: tier ? maxScore[tier] : null,
      best: s.max,
      avg: s.avg,
      low: s.min,
      top3: tier ? scored.slice(0, 3) : [],
    };
  }

  const overview = TIERS.map((t) => summarize(ranking[t], t));
  const totals = summarize(teams, null);

  // ---------- สถิติรายภารกิจ (ทุกรอบที่บันทึก) ----------
  const missionStats = {};
  TIERS.forEach(function (tier) {
    const rounds = [];
    ranking[tier].forEach((t) => {
      if (t.r1) rounds.push(t.r1);
      if (t.r2) rounds.push(t.r2);
    });
    missionStats[tier] = criteria[tier].map(function (c) {
      const vals = rounds.map((r) => (r.missions[c.mission] !== undefined ? r.missions[c.mission] : 0));
      const st = stats(vals);
      const fullCount = vals.filter((v) => c.max > 0 && v >= c.max).length;
      return {
        mission: c.mission,
        name: c.name,
        max: c.max,
        rounds: vals.length,
        avg: st.avg,
        avgPct: c.max > 0 && st.avg !== null ? round2((st.avg / c.max) * 100) : null,
        fullCount,
        fullPct: vals.length ? round2((fullCount / vals.length) * 100) : null,
      };
    });
  });

  // ---------- สรุปตามโรงเรียน ----------
  const instMap = {};
  teams.forEach(function (t) {
    const key = institutionKey(t.institution) || "(ไม่ระบุ)";
    // แสดงชื่อที่ยาวที่สุดที่พบ (มักเป็นชื่อเต็มที่มีคำว่า "โรงเรียน")
    if (instMap[key] && t.institution.length > instMap[key].name.length) instMap[key].name = t.institution;
    const it = (instMap[key] = instMap[key] || {
      name: t.institution || "(ไม่ระบุ)",
      teams: 0,
      students: 0,
      tiers: { beginner: 0, intermediate: 0, advance: 0 },
      bestRank: null,
      bestRankTier: "",
      bestScoreTeam: "",
    });
    it.teams += 1;
    it.students += t.studentCount;
    if (it.tiers[t.tier] !== undefined) it.tiers[t.tier] += 1;
    if (t.rank !== null && (it.bestRank === null || t.rank < it.bestRank)) {
      it.bestRank = t.rank;
      it.bestRankTier = t.tierLabel;
      it.bestScoreTeam = t.name;
    }
  });
  const institutions = Object.values(instMap).sort(
    (a, b) => b.teams - a.teams || b.students - a.students || a.name.localeCompare(b.name, "th"),
  );

  // ---------- การสมัครรายวัน ----------
  const dayMap = {};
  teams.forEach(function (t) {
    const k = dateKey(t.createdAt);
    if (!k) return;
    const d = (dayMap[k] = dayMap[k] || { date: k, beginner: 0, intermediate: 0, advance: 0, total: 0 });
    if (d[t.tier] !== undefined) d[t.tier] += 1;
    d.total += 1;
  });
  let running = 0;
  const registrationsByDay = Object.values(dayMap)
    .sort((a, b) => (a.date < b.date ? -1 : 1))
    .map((d) => {
      running += d.total;
      return Object.assign({}, d, { cumulative: running });
    });

  const now = new Date();
  return {
    generatedAt: now,
    generatedText: fmtThaiDateTime(now),
    tiers: TIERS,
    tierLabel: TIER_LABEL,
    criteria,
    maxScore,
    teams,
    ranking,
    overview,
    totals,
    missionStats,
    institutions,
    registrationsByDay,
  };
}

module.exports = { buildReport, TIERS, TIER_LABEL, STATUS_LABEL };
