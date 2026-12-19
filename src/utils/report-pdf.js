// ============================================================================
// รายงานสรุป → PDF (A4 แนวตั้ง) ด้วย pdfkit + ฟอนต์ Sarabun
//
// pdfkit ตัดบรรทัดภาษาไทยกลางคำ (ภาษาไทยไม่มีช่องว่างระหว่างคำ) จึงตัดคำเอง
// ด้วย Intl.Segmenter แล้ววาดทีละบรรทัดแบบ lineBreak: false
//
// ไม่ใส่เบอร์โทร / อีเมล / วันเกิด — PDF มักถูกส่งต่อให้คนนอก (ข้อมูลครบอยู่ใน Excel)
// ============================================================================

const path = require("path");
const PDFDocument = require("pdfkit");

const FONT_R = path.join(__dirname, "../fonts/Sarabun-Regular.ttf");
const FONT_B = path.join(__dirname, "../fonts/Sarabun-Bold.ttf");

const C = {
  ink: "#0F172A",
  text: "#1E293B",
  muted: "#64748B",
  line: "#E2E8F0",
  zebra: "#F8FAFC",
  head: "#1E293B",
  gold: "#FEF3C7",
  track: "#EEF2F6",
  tier: { beginner: "#16A34A", intermediate: "#2563EB", advance: "#EA580C" },
};

const M = 40; // page margin
const LH = 1.32; // line height factor

const wordSeg = new Intl.Segmenter("th", { granularity: "word" });
const graphemeSeg = new Intl.Segmenter("th", { granularity: "grapheme" });

// ตัดข้อความเป็นบรรทัดตามคำ (ไทย + อังกฤษ) ให้กว้างไม่เกิน width
function wrapLines(doc, text, width) {
  const out = [];
  String(text === null || text === undefined ? "" : text)
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, "") // ฟอนต์ไม่มี glyph → จะเป็นกล่อง
    .split("\n")
    .forEach(function (para) {
      let line = "";
      const pushPiece = function (piece) {
        if (doc.widthOfString(line + piece) <= width) {
          line += piece;
          return;
        }
        // ไม่พอ → ขึ้นบรรทัดใหม่
        if (line) {
          out.push(line.replace(/\s+$/, ""));
          line = "";
          piece = piece.replace(/^\s+/, "");
          if (doc.widthOfString(piece) <= width) {
            line = piece;
            return;
          }
        }
        // คำเดียวยาวเกินบรรทัด → ตัดตามตัวอักษร (ไม่แยกสระ/วรรณยุกต์ออกจากพยัญชนะ)
        Array.from(graphemeSeg.segment(piece), (g) => g.segment).forEach(function (g) {
          if (line && doc.widthOfString(line + g) > width) {
            out.push(line);
            line = "";
          }
          line += g;
        });
      };
      Array.from(wordSeg.segment(para), (s) => s.segment).forEach(pushPiece);
      out.push(line.replace(/\s+$/, ""));
    });
  return out;
}

function fmt(n, digits) {
  if (n === null || n === undefined || n === "") return "—";
  const v = Number(n);
  if (!Number.isFinite(v)) return String(n);
  return v.toLocaleString("th-TH", { maximumFractionDigits: digits === undefined ? 2 : digits });
}

function createDoc(R) {
  const doc = new PDFDocument({
    size: "A4",
    margins: { top: M, bottom: M + 14, left: M, right: M },
    bufferPages: true,
    info: {
      Title: "รายงานสรุป ROBO CHALLENGE LEAGUE",
      Author: "Robo Challenge League",
      CreationDate: R.generatedAt,
    },
  });
  doc.registerFont("R", FONT_R);
  doc.registerFont("B", FONT_B);
  doc.font("R");
  return doc;
}

const contentWidth = (doc) => doc.page.width - doc.page.margins.left - doc.page.margins.right;
const bottomLimit = (doc) => doc.page.height - doc.page.margins.bottom;

function ensureSpace(doc, h) {
  if (doc.y + h > bottomLimit(doc)) doc.addPage();
}

// วาดข้อความหลายบรรทัดที่ (x, y) คืนความสูงที่ใช้
function drawText(doc, text, x, y, width, opts) {
  opts = opts || {};
  doc.font(opts.bold ? "B" : "R").fontSize(opts.size || 10).fillColor(opts.color || C.text);
  const lines = wrapLines(doc, text, width);
  const lh = (opts.size || 10) * LH;
  lines.forEach(function (ln, i) {
    let dx = 0;
    if (opts.align === "right") dx = width - doc.widthOfString(ln);
    else if (opts.align === "center") dx = (width - doc.widthOfString(ln)) / 2;
    doc.text(ln, x + Math.max(0, dx), y + i * lh, { lineBreak: false });
  });
  return lines.length * lh;
}

function heading(doc, text, opts) {
  opts = opts || {};
  ensureSpace(doc, 60);
  const y = doc.y;
  if (opts.color) {
    doc.rect(M, y + 3, 4, 18).fill(opts.color);
  }
  const h = drawText(doc, text, M + (opts.color ? 10 : 0), y, contentWidth(doc), { bold: true, size: 15, color: C.ink });
  doc.y = y + h + 6;
}

function paragraph(doc, text, opts) {
  opts = opts || {};
  const size = opts.size || 9.5;
  doc.font("R").fontSize(size);
  const h = wrapLines(doc, text, contentWidth(doc)).length * size * LH;
  ensureSpace(doc, h);
  drawText(doc, text, M, doc.y, contentWidth(doc), { size, color: opts.color || C.muted });
  doc.y += h + (opts.gap === undefined ? 8 : opts.gap);
}

// ตาราง: columns [{ header, width (สัดส่วน), align }], rows [[...]]
// rowStyle(i, row) → { fill, bold }
function table(doc, columns, rows, opts) {
  opts = opts || {};
  const size = opts.size || 8.5;
  const pad = 4;
  const total = columns.reduce((a, c) => a + c.width, 0);
  const W = contentWidth(doc);
  const widths = columns.map((c) => (c.width / total) * W);
  const lh = size * LH;

  function rowHeight(cells, bold) {
    doc.font(bold ? "B" : "R").fontSize(size);
    let maxLines = 1;
    cells.forEach(function (v, i) {
      const n = wrapLines(doc, v, widths[i] - pad * 2).length;
      if (n > maxLines) maxLines = n;
    });
    return maxLines * lh + pad * 2;
  }

  function drawRow(cells, y, h, style) {
    let x = M;
    if (style.fill) doc.rect(M, y, W, h).fill(style.fill);
    cells.forEach(function (v, i) {
      drawText(doc, v, x + pad, y + pad, widths[i] - pad * 2, {
        size,
        bold: style.bold,
        color: style.color || C.text,
        align: columns[i].align,
      });
      x += widths[i];
    });
    doc.moveTo(M, y + h).lineTo(M + W, y + h).lineWidth(0.5).strokeColor(C.line).stroke();
  }

  function drawHeader() {
    const cells = columns.map((c) => c.header);
    const h = rowHeight(cells, true);
    ensureSpace(doc, h + lh * 2 + pad * 2);
    drawRow(cells, doc.y, h, { fill: opts.headFill || C.head, bold: true, color: "#FFFFFF" });
    doc.y += h;
  }

  drawHeader();
  rows.forEach(function (cells, i) {
    const style = (opts.rowStyle && opts.rowStyle(i, cells)) || {};
    if (!style.fill && i % 2 === 1) style.fill = C.zebra;
    const h = rowHeight(cells, style.bold);
    if (doc.y + h > bottomLimit(doc)) {
      doc.addPage();
      drawHeader();
    }
    drawRow(cells, doc.y, h, style);
    doc.y += h;
  });
  if (!rows.length) {
    drawText(doc, opts.empty || "ไม่มีข้อมูล", M + pad, doc.y + pad, W, { size, color: C.muted });
    doc.y += lh + pad * 2;
  }
  doc.y += 12;
}

// การ์ดตัวเลขสำคัญ (KPI) หนึ่งแถว
function kpiRow(doc, items) {
  const W = contentWidth(doc);
  const gap = 10;
  const w = (W - gap * (items.length - 1)) / items.length;
  const h = 54;
  ensureSpace(doc, h + 10);
  const y = doc.y;
  items.forEach(function (it, i) {
    const x = M + i * (w + gap);
    doc.roundedRect(x, y, w, h, 6).lineWidth(0.8).strokeColor(C.line).stroke();
    drawText(doc, it.label, x + 10, y + 8, w - 20, { size: 8.5, color: C.muted });
    drawText(doc, it.value, x + 10, y + 22, w - 20, { size: 18, bold: true, color: C.ink });
  });
  doc.y = y + h + 14;
}

// แถบแนวนอน: rows [{ label, value (0–100), text }]
function barList(doc, rows, color, opts) {
  opts = opts || {};
  const W = contentWidth(doc);
  const labelW = W * 0.5;
  const valueW = 64;
  const barW = W - labelW - valueW - 12;
  const size = 8.5;
  rows.forEach(function (r) {
    doc.font("R").fontSize(size);
    const lines = wrapLines(doc, r.label, labelW - 6);
    const h = Math.max(lines.length * size * LH, 12) + 6;
    ensureSpace(doc, h);
    const y = doc.y;
    drawText(doc, r.label, M, y, labelW - 6, { size, color: C.text });
    const bx = M + labelW;
    const by = y + 2;
    doc.rect(bx, by, barW, 9).fill(C.track);
    const v = Math.max(0, Math.min(100, Number(r.value) || 0));
    if (v > 0) doc.rect(bx, by, (barW * v) / 100, 9).fill(color);
    drawText(doc, r.text, bx + barW + 8, y, valueW, { size, bold: true, color: C.ink, align: "right" });
    doc.y = y + h;
  });
  doc.y += 6;
}

function footer(doc, R) {
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const oldBottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    const y = doc.page.height - M + 6;
    doc.font("R").fontSize(8).fillColor(C.muted);
    doc.text("ROBO CHALLENGE LEAGUE · รายงานสรุป · ข้อมูล ณ " + R.generatedText, M, y, { lineBreak: false });
    const pg = "หน้า " + (i + 1) + " / " + range.count;
    doc.text(pg, doc.page.width - M - doc.widthOfString(pg), y, { lineBreak: false });
    doc.page.margins.bottom = oldBottom;
  }
}

function buildPdf(R) {
  const doc = createDoc(R);
  const T = R.totals;

  // ---------------- หน้าปก / ภาพรวม ----------------
  drawText(doc, "รายงานสรุปการแข่งขัน", M, doc.y, contentWidth(doc), { bold: true, size: 22, color: C.ink });
  doc.y += 30;
  drawText(doc, "ROBO CHALLENGE LEAGUE", M, doc.y, contentWidth(doc), { bold: true, size: 13, color: "#2563EB" });
  doc.y += 20;
  paragraph(doc, "ข้อมูล ณ " + R.generatedText, { gap: 14 });

  kpiRow(doc, [
    { label: "ทีมที่สมัคร", value: fmt(T.teams) },
    { label: "นักเรียน", value: fmt(T.students) },
    { label: "โรงเรียน / สังกัด", value: fmt(T.institutions) },
    { label: "ทีมที่มีคะแนนแล้ว", value: fmt(T.scoredTeams) + " / " + fmt(T.teams) },
  ]);

  heading(doc, "ภาพรวมแยกรุ่น");
  const cols = R.overview.concat([T]);
  const ov = (label, fn) => [label].concat(cols.map(fn));
  table(
    doc,
    [{ header: "รายการ", width: 2.2 }].concat(cols.map((o) => ({ header: o.label, width: 1, align: "center" }))),
    [
      ov("จำนวนทีม", (o) => fmt(o.teams)),
      ov("อนุมัติแล้ว / รอพิจารณา / ไม่อนุมัติ", (o) => o.approved + " / " + o.pending + " / " + o.rejected),
      ov("นักเรียน (เช็คอินแล้ว)", (o) => fmt(o.students) + " (" + fmt(o.checkedIn) + ")"),
      ov("โรงเรียน / สังกัด", (o) => fmt(o.institutions)),
      ov("ทีมที่มีคะแนนแล้ว", (o) => fmt(o.scoredTeams)),
      ov("บันทึกรอบ 1 / รอบ 2", (o) => o.round1 + " / " + o.round2),
      ov("คะแนนเต็ม", (o) => fmt(o.maxScore)),
      ov("คะแนนสูงสุด", (o) => fmt(o.best)),
      ov("คะแนนเฉลี่ย", (o) => fmt(o.avg)),
      ov("คะแนนต่ำสุด", (o) => fmt(o.low)),
    ],
  );

  heading(doc, "อันดับ 1–3 ของแต่ละรุ่น");
  const topRows = [];
  R.overview.forEach(function (o) {
    if (!o.top3.length) topRows.push([o.label, "—", "ยังไม่มีคะแนน", "", "", ""]);
    o.top3.forEach((t) =>
      topRows.push([o.label, String(t.rank), t.name, t.institution, fmt(t.best), t.bestTimeText || "—"]),
    );
  });
  table(
    doc,
    [
      { header: "รุ่น", width: 1.1 },
      { header: "อันดับ", width: 0.6, align: "center" },
      { header: "ทีม", width: 1.8 },
      { header: "สังกัด", width: 2.4 },
      { header: "คะแนน", width: 0.8, align: "center" },
      { header: "เวลา", width: 0.9, align: "center" },
    ],
    topRows,
    { rowStyle: (i, r) => (r[1] === "1" ? { fill: C.gold, bold: true } : null) },
  );

  // ---------------- ผลคะแนนแยกรุ่น ----------------
  R.tiers.forEach(function (tier) {
    const o = R.overview.find((x) => x.tier === tier);
    const color = C.tier[tier];
    doc.addPage();
    heading(doc, "ผลคะแนน รุ่น " + R.tierLabel[tier], { color });
    paragraph(
      doc,
      o.teams + " ทีม · มีคะแนนแล้ว " + o.scoredTeams + " ทีม · คะแนนเต็ม " + fmt(o.maxScore) +
        " · สูงสุด " + fmt(o.best) + " · เฉลี่ย " + fmt(o.avg) +
        " — เรียงตามคะแนนที่ดีที่สุดของ 2 รอบ ถ้าเท่ากันใช้เวลาที่น้อยกว่า",
    );
    table(
      doc,
      [
        { header: "อันดับ", width: 0.55, align: "center" },
        { header: "ทีม", width: 1.7 },
        { header: "สังกัด", width: 2.2 },
        { header: "รอบ 1", width: 0.65, align: "center" },
        { header: "รอบ 2", width: 0.65, align: "center" },
        { header: "ดีที่สุด", width: 0.7, align: "center" },
        { header: "เวลา", width: 0.85, align: "center" },
      ],
      R.ranking[tier].map((t) => [
        t.rank === null ? "—" : String(t.rank),
        t.name,
        t.institution,
        t.r1 ? fmt(t.r1.score) : "—",
        t.r2 ? fmt(t.r2.score) : "—",
        t.best === null ? "—" : fmt(t.best),
        t.bestTimeText || "—",
      ]),
      {
        empty: "ยังไม่มีทีมในรุ่นนี้",
        rowStyle: (i, r) => (r[0] !== "—" && Number(r[0]) <= 3 ? { fill: C.gold, bold: Number(r[0]) === 1 } : null),
      },
    );

    const ms = R.missionStats[tier];
    if (ms.length && ms[0].rounds) {
      heading(doc, "ผลแต่ละภารกิจ · รุ่น " + R.tierLabel[tier], { color });
      paragraph(
        doc,
        "คะแนนเฉลี่ยเทียบกับคะแนนเต็มของภารกิจ (คิดจากทุกรอบที่บันทึก " + ms[0].rounds +
          " รอบ) — แถบสั้น = ภารกิจที่ทีมส่วนใหญ่ทำได้ยาก",
      );
      barList(
        doc,
        ms.map((m) => ({
          label: m.mission + ". " + m.name + " (เต็ม " + fmt(m.max) + ")",
          value: m.avgPct,
          text: fmt(m.avgPct, 0) + "%",
        })),
        color,
      );
    }
  });

  // ---------------- รายชื่อทีม ----------------
  doc.addPage();
  heading(doc, "รายชื่อทีมที่สมัคร");
  paragraph(doc, "ไม่รวมเบอร์โทร อีเมล และวันเกิด — ข้อมูลครบอยู่ในไฟล์ Excel (สำหรับผู้ดูแลระบบ)");
  table(
    doc,
    [
      { header: "รหัส", width: 0.75 },
      { header: "ทีม", width: 1.35 },
      { header: "รุ่น", width: 1.1 },
      { header: "สังกัด", width: 1.75 },
      { header: "นักเรียน", width: 2.3 },
      { header: "ครูผู้ควบคุมทีม", width: 1.5 },
      { header: "สถานะ", width: 0.9 },
    ],
    R.teams.map((t) => [
      t.id,
      t.name,
      t.tierLabel,
      t.institution,
      t.students.map((s) => s.name).join("\n"),
      t.coach,
      t.statusLabel,
    ]),
    { size: 8 },
  );

  // ---------------- โรงเรียน ----------------
  heading(doc, "สรุปตามโรงเรียน / สังกัด");
  table(
    doc,
    [
      { header: "โรงเรียน / สังกัด", width: 3 },
      { header: "ทีม", width: 0.6, align: "center" },
      { header: "B / I / A", width: 0.9, align: "center" },
      { header: "นักเรียน", width: 0.8, align: "center" },
      { header: "อันดับดีที่สุด", width: 1.6 },
    ],
    R.institutions.map((it) => [
      it.name,
      String(it.teams),
      it.tiers.beginner + " / " + it.tiers.intermediate + " / " + it.tiers.advance,
      String(it.students),
      it.bestRank === null ? "—" : "อันดับ " + it.bestRank + " " + it.bestRankTier,
    ]),
  );

  footer(doc, R);
  return doc;
}

module.exports = { buildPdf };
