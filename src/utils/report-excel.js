// ============================================================================
// รายงานสรุปฉบับเต็ม → Excel (ใช้ข้อมูลจาก utils/report-data.js)
// ชีต: ภาพรวม / ทีมที่สมัคร / ผล Beginner / ผล Intermediate / ผล Advance /
//      สถิติภารกิจ / สรุปตามโรงเรียน / การสมัครรายวัน
// ============================================================================

const ExcelJS = require("exceljs");

const HEAD_FILL = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E293B" } };
const TITLE_FONT = { bold: true, size: 16, color: { argb: "FF1E293B" } };
const SUB_FONT = { size: 10, color: { argb: "FF64748B" } };
const TIER_ARGB = { beginner: "FF16A34A", intermediate: "FF2563EB", advance: "FFEA580C" };
const BORDER = { style: "thin", color: { argb: "FFE2E8F0" } };

function styleHeader(row, height) {
  row.font = { bold: true, color: { argb: "FFFFFFFF" } };
  row.fill = HEAD_FILL;
  row.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
  row.height = height || 30;
}

function borderAll(ws, fromRow, toRow, colCount) {
  for (let r = fromRow; r <= toRow; r++) {
    for (let c = 1; c <= colCount; c++) {
      ws.getCell(r, c).border = { top: BORDER, left: BORDER, bottom: BORDER, right: BORDER };
    }
  }
}

// ตารางธรรมดา: header + rows (array of arrays) เริ่มที่แถว startRow
function addTable(ws, startRow, headers, rows, opts) {
  opts = opts || {};
  const hr = ws.getRow(startRow);
  hr.values = headers;
  styleHeader(hr, opts.headerHeight);
  rows.forEach((vals, i) => {
    const row = ws.getRow(startRow + 1 + i);
    row.values = vals;
    row.alignment = { vertical: "top", wrapText: true };
  });
  borderAll(ws, startRow, startRow + rows.length, headers.length);
  return startRow + rows.length + 1;
}

function titleBlock(ws, title, report, sub) {
  ws.getCell("A1").value = title;
  ws.getCell("A1").font = TITLE_FONT;
  ws.getCell("A2").value = (sub ? sub + " · " : "") + "ข้อมูล ณ " + report.generatedText;
  ws.getCell("A2").font = SUB_FONT;
}

// pg อ่าน DATE / timestamp เป็นเวลาท้องถิ่นของเครื่อง แต่ ExcelJS เขียนเป็น UTC
// → ย้ายค่าเวลาท้องถิ่นไปเป็น UTC ตรง ๆ เพื่อให้วันที่ใน Excel ไม่เลื่อน
function xlDate(d) {
  if (!d) return null;
  const x = d instanceof Date ? d : new Date(d);
  if (isNaN(x)) return null;
  return new Date(Date.UTC(x.getFullYear(), x.getMonth(), x.getDate(), x.getHours(), x.getMinutes(), x.getSeconds()));
}

function pct(n) {
  return n === null || n === undefined ? null : n / 100;
}

// ---------------------------------------------------------------------------
// 1. ภาพรวม
// ---------------------------------------------------------------------------
function sheetOverview(wb, R) {
  const ws = wb.addWorksheet("ภาพรวม", { views: [{ showGridLines: false }] });
  ws.columns = [{ width: 34 }, { width: 16 }, { width: 16 }, { width: 16 }, { width: 16 }];
  titleBlock(ws, "รายงานสรุป ROBO CHALLENGE LEAGUE", R);

  const cols = R.overview.concat([R.totals]);
  const metric = (label, fn) => [label].concat(cols.map(fn));
  const rows = [
    metric("จำนวนทีมที่สมัคร", (o) => o.teams),
    metric("  อนุมัติแล้ว", (o) => o.approved),
    metric("  รอพิจารณา", (o) => o.pending),
    metric("  ไม่อนุมัติ", (o) => o.rejected),
    metric("จำนวนนักเรียน", (o) => o.students),
    metric("นักเรียนเช็คอินแล้ว", (o) => o.checkedIn),
    metric("ครูผู้ควบคุมทีม", (o) => o.coaches),
    metric("จำนวนโรงเรียน / สังกัด", (o) => o.institutions),
    metric("ทีมที่มีคะแนนแล้ว", (o) => o.scoredTeams),
    metric("ทีมที่ยังไม่มีคะแนน", (o) => o.unscoredTeams),
    metric("บันทึกคะแนนรอบที่ 1 (ทีม)", (o) => o.round1),
    metric("บันทึกคะแนนรอบที่ 2 (ทีม)", (o) => o.round2),
    metric("รอบที่ยังไม่เผยแพร่", (o) => o.unpublishedRounds),
    metric("คะแนนเต็ม", (o) => o.maxScore),
    metric("คะแนนสูงสุด", (o) => o.best),
    metric("คะแนนเฉลี่ย", (o) => o.avg),
    metric("คะแนนต่ำสุด", (o) => o.low),
  ];
  let next = addTable(ws, 4, ["รายการ"].concat(cols.map((o) => o.label)), rows);
  for (let r = 5; r < next; r++) {
    for (let c = 2; c <= 5; c++) ws.getCell(r, c).alignment = { horizontal: "center" };
  }

  // Top 3
  next += 1;
  ws.getCell(next, 1).value = "อันดับ 1–3 ของแต่ละรุ่น";
  ws.getCell(next, 1).font = { bold: true, size: 13 };
  next += 1;
  const topRows = [];
  R.overview.forEach((o) => {
    if (!o.top3.length) topRows.push([o.label, "—", "ยังไม่มีคะแนน", "", ""]);
    o.top3.forEach((t) =>
      topRows.push([o.label, t.rank, t.name, t.institution, t.best + " (" + (t.bestTimeText || "-") + ")"]),
    );
  });
  addTable(ws, next, ["รุ่น", "อันดับ", "ทีม", "สังกัด", "คะแนน (เวลา)"], topRows);
}

// ---------------------------------------------------------------------------
// 2. ทีมที่สมัคร
// ---------------------------------------------------------------------------
function sheetTeams(wb, R) {
  const ws = wb.addWorksheet("ทีมที่สมัคร", { views: [{ state: "frozen", ySplit: 1, xSplit: 2 }] });
  ws.columns = [
    { header: "รหัสทีม", key: "id", width: 11 },
    { header: "ชื่อทีม", key: "name", width: 24 },
    { header: "รุ่น", key: "tier", width: 13 },
    { header: "สถานะ", key: "status", width: 12 },
    { header: "โรงเรียน / สังกัด", key: "inst", width: 30 },
    { header: "ครูผู้ควบคุมทีม", key: "coach", width: 22 },
    { header: "เบอร์โทร", key: "phone", width: 14 },
    { header: "อีเมล", key: "email", width: 26 },
    { header: "นักเรียนคนที่ 1", key: "s1", width: 22 },
    { header: "วันเกิด 1", key: "d1", width: 12, style: { numFmt: "dd/mm/yyyy" } },
    { header: "นักเรียนคนที่ 2", key: "s2", width: 22 },
    { header: "วันเกิด 2", key: "d2", width: 12, style: { numFmt: "dd/mm/yyyy" } },
    { header: "นักเรียนคนที่ 3", key: "s3", width: 22 },
    { header: "วันเกิด 3", key: "d3", width: 12, style: { numFmt: "dd/mm/yyyy" } },
    { header: "จำนวนนักเรียน", key: "n", width: 10 },
    { header: "เช็คอินแล้ว", key: "ci", width: 10 },
    { header: "กรรมการประจำทีม", key: "judge", width: 18 },
    { header: "วันที่สมัคร", key: "created", width: 16, style: { numFmt: "dd/mm/yyyy hh:mm" } },
    { header: "อันดับ", key: "rank", width: 8 },
    { header: "คะแนนดีที่สุด", key: "best", width: 11 },
    { header: "หมายเหตุ", key: "note", width: 30 },
  ];
  R.teams.forEach((t) => {
    const s = t.students;
    ws.addRow({
      id: t.id,
      name: t.name,
      tier: t.tierLabel,
      status: t.statusLabel,
      inst: t.institution,
      coach: t.coach,
      phone: t.phone,
      email: t.coachEmail,
      s1: s[0] ? s[0].name : "",
      d1: s[0] ? xlDate(s[0].dob) : null,
      s2: s[1] ? s[1].name : "",
      d2: s[1] ? xlDate(s[1].dob) : null,
      s3: s[2] ? s[2].name : "",
      d3: s[2] ? xlDate(s[2].dob) : null,
      n: t.studentCount,
      ci: t.checkedInCount,
      judge: t.judge,
      created: xlDate(t.createdAt),
      rank: t.rank,
      best: t.best,
      note: t.note,
    });
  });
  styleHeader(ws.getRow(1), 34);
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: ws.columns.length } };
  ws.eachRow((row, i) => {
    if (i > 1) {
      row.alignment = { vertical: "top" };
      const tier = R.teams[i - 2].tier;
      row.getCell("tier").font = { bold: true, color: { argb: TIER_ARGB[tier] || "FF000000" } };
    }
  });
}

// ---------------------------------------------------------------------------
// 3. ผลคะแนนแยกรุ่น (พร้อมคะแนนรายภารกิจของทั้ง 2 รอบ)
// ---------------------------------------------------------------------------
function sheetTierScores(wb, R, tier) {
  const label = R.tierLabel[tier];
  const ws = wb.addWorksheet("ผล " + label, { views: [{ state: "frozen", ySplit: 1, xSplit: 3 }] });
  const crit = R.criteria[tier];
  const max = R.maxScore[tier];

  const base = [
    { header: "อันดับ", key: "rank", width: 7 },
    { header: "รหัสทีม", key: "id", width: 10 },
    { header: "ชื่อทีม", key: "name", width: 24 },
    { header: "สังกัด", key: "inst", width: 28 },
    { header: "รอบ 1 คะแนน", key: "r1", width: 10 },
    { header: "รอบ 1 เวลา", key: "r1t", width: 11 },
    { header: "รอบ 1 กรรมการ", key: "r1j", width: 16 },
    { header: "รอบ 1 เผยแพร่", key: "r1p", width: 10 },
    { header: "รอบ 2 คะแนน", key: "r2", width: 10 },
    { header: "รอบ 2 เวลา", key: "r2t", width: 11 },
    { header: "รอบ 2 กรรมการ", key: "r2j", width: 16 },
    { header: "รอบ 2 เผยแพร่", key: "r2p", width: 10 },
    { header: "คะแนนดีที่สุด", key: "best", width: 11 },
    { header: "เวลา (รอบที่ดีที่สุด)", key: "bestt", width: 13 },
    { header: "% ของคะแนนเต็ม (" + max + ")", key: "pct", width: 12, style: { numFmt: "0.0%" } },
  ];
  const missionCols = [];
  [1, 2].forEach((rd) =>
    crit.forEach((c) =>
      missionCols.push({
        header: "ร" + rd + " · " + c.mission + ". " + c.name + " (" + c.max + ")",
        key: "r" + rd + "m" + c.mission,
        width: 13,
      }),
    ),
  );
  ws.columns = base.concat(missionCols);

  const pub = (r) => (r ? (r.published ? "✓" : "ซ่อน") : "");
  R.ranking[tier].forEach((t) => {
    const row = {
      rank: t.rank,
      id: t.id,
      name: t.name,
      inst: t.institution,
      r1: t.r1 ? t.r1.score : null,
      r1t: t.r1 ? t.r1.timeText : "",
      r1j: t.r1 ? t.r1.judge : "",
      r1p: pub(t.r1),
      r2: t.r2 ? t.r2.score : null,
      r2t: t.r2 ? t.r2.timeText : "",
      r2j: t.r2 ? t.r2.judge : "",
      r2p: pub(t.r2),
      best: t.best,
      bestt: t.bestTimeText,
      pct: t.best !== null && max > 0 ? t.best / max : null,
    };
    [1, 2].forEach((rd) => {
      const r = t["r" + rd];
      crit.forEach((c) => {
        row["r" + rd + "m" + c.mission] = r ? (r.missions[c.mission] !== undefined ? r.missions[c.mission] : 0) : null;
      });
    });
    ws.addRow(row);
  });

  styleHeader(ws.getRow(1), 70);
  // หัวคอลัมน์รอบ 2 สีต่างจากรอบ 1 ให้อ่านง่าย
  missionCols.forEach((mc, i) => {
    const cell = ws.getRow(1).getCell(base.length + 1 + i);
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: i < crit.length ? "FF334155" : "FF475569" },
    };
  });
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: ws.columns.length } };
  ws.eachRow((row, i) => {
    if (i === 1) return;
    row.alignment = { vertical: "top" };
    ["rank", "r1", "r1t", "r1p", "r2", "r2t", "r2p", "best", "bestt", "pct"].forEach(
      (k) => (row.getCell(k).alignment = { horizontal: "center" }),
    );
    row.getCell("best").font = { bold: true };
    if (row.getCell("rank").value && row.getCell("rank").value <= 3) {
      row.getCell("rank").fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFEF3C7" } };
    }
  });
}

// ---------------------------------------------------------------------------
// 4. สถิติภารกิจ
// ---------------------------------------------------------------------------
function sheetMissions(wb, R) {
  const ws = wb.addWorksheet("สถิติภารกิจ", { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = [
    { header: "รุ่น", key: "tier", width: 13 },
    { header: "ภารกิจ", key: "m", width: 8 },
    { header: "ชื่อภารกิจ", key: "name", width: 50 },
    { header: "คะแนนเต็ม", key: "max", width: 10 },
    { header: "จำนวนรอบที่บันทึก", key: "rounds", width: 12 },
    { header: "คะแนนเฉลี่ย", key: "avg", width: 11 },
    { header: "เฉลี่ย % ของเต็ม", key: "avgPct", width: 12, style: { numFmt: "0.0%" } },
    { header: "ได้คะแนนเต็ม (ครั้ง)", key: "full", width: 12 },
    { header: "% ที่ได้เต็ม", key: "fullPct", width: 11, style: { numFmt: "0.0%" } },
  ];
  R.tiers.forEach((tier) =>
    R.missionStats[tier].forEach((m) =>
      ws.addRow({
        tier: R.tierLabel[tier],
        m: m.mission,
        name: m.name,
        max: m.max,
        rounds: m.rounds,
        avg: m.avg,
        avgPct: pct(m.avgPct),
        full: m.fullCount,
        fullPct: pct(m.fullPct),
      }),
    ),
  );
  styleHeader(ws.getRow(1), 34);
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: ws.columns.length } };
  ws.eachRow((row, i) => {
    if (i > 1) row.alignment = { vertical: "top", wrapText: true };
  });
}

// ---------------------------------------------------------------------------
// 5. สรุปตามโรงเรียน
// ---------------------------------------------------------------------------
function sheetInstitutions(wb, R) {
  const ws = wb.addWorksheet("สรุปตามโรงเรียน", { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = [
    { header: "โรงเรียน / สังกัด", key: "name", width: 40 },
    { header: "จำนวนทีม", key: "teams", width: 10 },
    { header: "Beginner", key: "b", width: 10 },
    { header: "Intermediate", key: "i", width: 12 },
    { header: "Advance", key: "a", width: 10 },
    { header: "จำนวนนักเรียน", key: "students", width: 12 },
    { header: "อันดับดีที่สุด", key: "rank", width: 12 },
    { header: "รุ่น", key: "rt", width: 13 },
    { header: "ทีมที่ได้อันดับนั้น", key: "team", width: 24 },
  ];
  R.institutions.forEach((it) =>
    ws.addRow({
      name: it.name,
      teams: it.teams,
      b: it.tiers.beginner,
      i: it.tiers.intermediate,
      a: it.tiers.advance,
      students: it.students,
      rank: it.bestRank,
      rt: it.bestRankTier,
      team: it.bestScoreTeam,
    }),
  );
  styleHeader(ws.getRow(1), 30);
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: ws.columns.length } };
}

// ---------------------------------------------------------------------------
// 6. การสมัครรายวัน
// ---------------------------------------------------------------------------
function sheetRegistrations(wb, R) {
  const ws = wb.addWorksheet("การสมัครรายวัน", { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = [
    { header: "วันที่", key: "date", width: 14, style: { numFmt: "dd/mm/yyyy" } },
    { header: "Beginner", key: "beginner", width: 10 },
    { header: "Intermediate", key: "intermediate", width: 12 },
    { header: "Advance", key: "advance", width: 10 },
    { header: "รวมวันนั้น", key: "total", width: 11 },
    { header: "สะสม", key: "cumulative", width: 10 },
  ];
  R.registrationsByDay.forEach((d) => {
    const p = d.date.split("-").map(Number);
    ws.addRow(Object.assign({}, d, { date: new Date(Date.UTC(p[0], p[1] - 1, p[2])) }));
  });
  styleHeader(ws.getRow(1), 26);
}

async function buildExcel(R) {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Robo Challenge League";
  wb.created = R.generatedAt;
  sheetOverview(wb, R);
  sheetTeams(wb, R);
  R.tiers.forEach((t) => sheetTierScores(wb, R, t));
  sheetMissions(wb, R);
  sheetInstitutions(wb, R);
  sheetRegistrations(wb, R);
  return wb;
}

module.exports = { buildExcel };
