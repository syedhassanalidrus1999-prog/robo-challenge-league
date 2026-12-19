// ============================================================================
// รายงานสรุป — /board/reports (admin เท่านั้น: ไฟล์มีเบอร์โทร / อีเมล / วันเกิดนักเรียน)
//   GET /board/reports        แดชบอร์ดบนเว็บ
//   GET /board/reports/excel  ดาวน์โหลด Excel ฉบับเต็ม
//   GET /board/reports/pdf    ดาวน์โหลด PDF (ไม่มีข้อมูลติดต่อส่วนตัว)
// ข้อมูลทั้งหมดมาจาก utils/report-data.js → ตัวเลขทั้ง 3 แบบตรงกัน
// ============================================================================

const express = require("express");
const { requireLogin, requireAdmin } = require("../middleware/auth");
const { buildReport } = require("../utils/report-data");
const { buildExcel } = require("../utils/report-excel");
const { buildPdf } = require("../utils/report-pdf");

const router = express.Router();
router.use(requireLogin, requireAdmin);

function fileStamp(d) {
  const p = (n) => String(n).padStart(2, "0");
  return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + "_" + p(d.getHours()) + p(d.getMinutes());
}

function sendAttachment(res, ascii, thai, type) {
  res.setHeader("Content-Type", type);
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(thai)}`,
  );
}

// ข้อมูลสำหรับกราฟฝั่ง browser — เฉพาะที่ต้องใช้ ไม่มีข้อมูลติดต่อ / วันเกิด
function chartPayload(R) {
  return {
    tiers: R.tiers,
    tierLabel: R.tierLabel,
    overview: R.overview.map((o) => ({
      tier: o.tier,
      label: o.label,
      teams: o.teams,
      maxScore: o.maxScore,
      avg: o.avg,
    })),
    scores: R.tiers.reduce((acc, t) => {
      acc[t] = R.ranking[t]
        .filter((x) => x.rank !== null)
        .map((x) => ({ rank: x.rank, name: x.name, institution: x.institution, best: x.best, time: x.bestTimeText }));
      return acc;
    }, {}),
    missions: R.missionStats,
    registrations: R.registrationsByDay,
  };
}

router.get("/", async (req, res) => {
  try {
    const R = await buildReport();
    res.render("board/reports", {
      title: "รายงานสรุป",
      pageTitle: "<span>รายงาน</span>สรุป",
      tierSelector: false,
      activeTier: "",
      R,
      // ฝังใน <script type="application/json"> — กัน </script> ในชื่อทีม
      chartJson: JSON.stringify(chartPayload(R)).replace(/</g, "\\u003c"),
    });
  } catch (err) {
    console.error("[reports] dashboard:", err);
    req.flash("error", "โหลดรายงานไม่สำเร็จ");
    res.redirect("/board");
  }
});

router.get("/excel", async (req, res) => {
  try {
    const R = await buildReport();
    const wb = await buildExcel(R);
    const stamp = fileStamp(R.generatedAt);
    sendAttachment(
      res,
      `RCL_Report_${stamp}.xlsx`,
      `RCL_รายงานสรุป_${stamp}.xlsx`,
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error("[reports] excel:", err);
    if (!res.headersSent) {
      req.flash("error", "สร้างไฟล์ Excel ไม่สำเร็จ");
      res.redirect("/board/reports");
    } else {
      res.end();
    }
  }
});

router.get("/pdf", async (req, res) => {
  let R;
  try {
    R = await buildReport();
  } catch (err) {
    console.error("[reports] pdf data:", err);
    req.flash("error", "สร้างไฟล์ PDF ไม่สำเร็จ");
    return res.redirect("/board/reports");
  }
  try {
    // สร้างให้เสร็จในหน่วยความจำก่อน — ถ้าพังกลางทางจะไม่ส่งไฟล์ครึ่ง ๆ ให้ผู้ใช้
    const doc = buildPdf(R);
    const chunks = [];
    doc.on("data", (c) => chunks.push(c));
    const done = new Promise((resolve, reject) => {
      doc.on("end", resolve);
      doc.on("error", reject);
    });
    doc.end();
    await done;
    const stamp = fileStamp(R.generatedAt);
    sendAttachment(res, `RCL_Report_${stamp}.pdf`, `RCL_รายงานสรุป_${stamp}.pdf`, "application/pdf");
    res.send(Buffer.concat(chunks));
  } catch (err) {
    console.error("[reports] pdf:", err);
    req.flash("error", "สร้างไฟล์ PDF ไม่สำเร็จ");
    res.redirect("/board/reports");
  }
});

module.exports = router;
module.exports.chartPayload = chartPayload;
