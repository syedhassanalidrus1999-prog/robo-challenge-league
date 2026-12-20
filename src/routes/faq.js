// ============================================================================
// คำถามที่พบบ่อย (FAQ) บนหน้าแรก — ต่อจากส่วนประเภทการแข่งขัน ก่อนโลโก้ผู้สนับสนุน
//   หลังบ้าน: /board/faq (admin) — เพิ่ม / แก้ / ซ่อน / เรียงลำดับ / ลบ
//   หน้าแรก:  getPublicFaq() ถูกเรียกจาก routes/public.js · ไม่มีคำถามที่เปิดแสดง = ซ่อนทั้งส่วน
// ตาราง faq_items สร้างอัตโนมัติ และใส่คำถามชุดแรกให้ครั้งเดียว (จากค่าสมัคร / รุ่นอายุในหลังบ้าน ณ ตอนนั้น)
// ============================================================================

const express = require("express");
const { query } = require("../config/database");
const { requireLogin, requireAdmin } = require("../middleware/auth");
const { buildTierInfo } = require("../utils/tier-info");

const router = express.Router();

const Q_MAX = 300;
const A_MAX = 3000;

function defaultFaq(settings) {
  const s = settings || {};
  const fee = parseFloat(s.registration_fee);
  const feeText = (Number.isFinite(fee) && fee > 0 ? fee : 2000).toLocaleString("en-US");
  const t = buildTierInfo(s);
  const robot = (r) => (/หุ่นยนต์/.test(r) ? r : "หุ่นยนต์ " + r);
  return [
    {
      q: "ใครสมัครแข่งขันได้บ้าง?",
      a:
        "นักเรียนที่มีอายุตามรุ่นที่สมัคร แบ่งเป็น 3 รุ่น\n" +
        "• Beginner — อายุ" + t.beginner.age + " (" + robot(t.beginner.robot) + ")\n" +
        "• Intermediate — อายุ" + t.intermediate.age + " (" + robot(t.intermediate.robot) + ")\n" +
        "• Advance — อายุ" + t.advance.age + " (" + robot(t.advance.robot) + ")",
    },
    {
      q: "สมัครแข่งขันอย่างไร?",
      a:
        "กดปุ่ม \"สมัคร / เข้าสู่ระบบ\" ที่มุมขวาบน เข้าสู่ระบบด้วย Google, LINE หรืออีเมล " +
        "จากนั้นไปที่เมนู COMPETITION → สมัครแข่งขัน แล้วกรอกข้อมูลทีมให้ครบ",
    },
    {
      q: "ค่าสมัครเท่าไร และชำระเงินอย่างไร?",
      a:
        "ค่าสมัครทีมละ " + feeText + " บาท ชำระโดยโอนเข้าบัญชีธนาคารที่แสดงในหน้าบัญชีของฉัน " +
        "แล้วแนบสลิปการโอนในระบบ ทีมงานจะตรวจสลิปและยืนยันการชำระเงินให้",
    },
    {
      q: "ดูสถานะการสมัครได้ที่ไหน?",
      a: "เข้าสู่ระบบแล้วกดชื่อบัญชีที่มุมขวาบน (บัญชีของฉัน) จะเห็นสถานะทีม สถานะการชำระเงิน และคำสั่งซื้อทั้งหมด",
    },
    {
      q: "แก้ไขข้อมูลทีมหลังสมัครได้ไหม?",
      a: "แก้ไขได้ในหน้าบัญชีของฉัน จนกว่าทีมงานจะอนุมัติทีม หลังอนุมัติแล้วหากต้องการแก้ไข กรุณาติดต่อทีมงาน",
    },
    {
      q: "ดูกติกาการแข่งขันได้ที่ไหน?",
      a: "กติกาและเอกสารฉบับเต็มอยู่ที่เมนู DOCUMENT (เอกสาร) ดาวน์โหลดได้ทันที",
    },
    {
      q: "สั่งซื้อสนามภารกิจไว้ฝึกซ้อมได้ไหม?",
      a: "ได้ ที่เมนู PRE-ORDER MISSION ต้องเข้าสู่ระบบก่อนสั่งซื้อ และติดตามคำสั่งซื้อได้ในหน้าบัญชีของฉัน",
    },
    {
      q: "รับเกียรติบัตรได้อย่างไร?",
      a: "หลังจบการแข่งขัน ดาวน์โหลดเกียรติบัตรได้ที่เมนู CERTIFICATE",
    },
  ];
}

async function ensureTable() {
  await query(
    `CREATE TABLE IF NOT EXISTS faq_items (
      id SERIAL PRIMARY KEY,
      question VARCHAR(${Q_MAX}) NOT NULL,
      answer TEXT NOT NULL,
      is_published BOOLEAN NOT NULL DEFAULT TRUE,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    [],
  );
  // ใส่ชุดแรกครั้งเดียว (จำไว้ใน settings — แอดมินลบหมดแล้วจะไม่กลับมาอีก)
  const seeded = await query("SELECT 1 FROM settings WHERE key = 'faq_seeded'", []);
  if (!seeded.rows.length) {
    const existing = await query("SELECT COUNT(*)::int AS n FROM faq_items", []);
    if (existing.rows[0].n === 0) {
      const sr = await query("SELECT key, value FROM settings", []);
      const settings = {};
      sr.rows.forEach((r) => (settings[r.key] = r.value));
      const items = defaultFaq(settings);
      for (let i = 0; i < items.length; i++) {
        await query("INSERT INTO faq_items (question, answer, sort_order) VALUES ($1, $2, $3)", [items[i].q, items[i].a, i + 1]);
      }
    }
    await query("INSERT INTO settings (key, value) VALUES ('faq_seeded', '1') ON CONFLICT (key) DO NOTHING", []);
  }
}

const ready = ensureTable().catch((err) => {
  console.error("[faq] สร้างตาราง faq_items ไม่ได้:", err.message);
});

// สำหรับหน้าแรก: [{ id, question, answer }] เฉพาะที่เปิดแสดง
async function getPublicFaq() {
  try {
    await ready;
    const r = await query(
      "SELECT id, question, answer FROM faq_items WHERE is_published ORDER BY sort_order, id",
      [],
    );
    return r.rows;
  } catch (err) {
    console.error("[faq] โหลดคำถามไม่ได้:", err.message);
    return [];
  }
}

function clean(body) {
  return {
    question: String(body.question || "").trim().slice(0, Q_MAX),
    answer: String(body.answer || "").replace(/\r\n/g, "\n").trim().slice(0, A_MAX),
    published: body.is_published === "on" || body.is_published === "1",
  };
}

async function getItem(id) {
  const n = parseInt(id, 10);
  if (!Number.isInteger(n)) return null;
  const r = await query("SELECT * FROM faq_items WHERE id = $1", [n]);
  return r.rows[0] || null;
}

// ============================================================================
// ROUTES (mount ที่ /board/faq)
// ============================================================================

router.use(requireLogin, requireAdmin);

router.get("/", async (req, res) => {
  try {
    await ready;
    const r = await query("SELECT * FROM faq_items ORDER BY sort_order, id", []);
    res.render("board/faq", {
      title: "คำถามที่พบบ่อย (FAQ)",
      pageTitle: "<span>คำถาม</span>ที่พบบ่อย (FAQ)",
      tierSelector: false,
      activeTier: "",
      items: r.rows,
      qMax: Q_MAX,
      aMax: A_MAX,
    });
  } catch (err) {
    console.error(err);
    req.flash("error", "โหลดคำถามที่พบบ่อยไม่ได้");
    res.redirect("/board");
  }
});

router.post("/", async (req, res) => {
  const v = clean(req.body);
  if (!v.question || !v.answer) {
    req.flash("error", "กรุณาใส่ทั้งคำถามและคำตอบ");
    return res.redirect("/board/faq#add");
  }
  try {
    const r = await query(
      `INSERT INTO faq_items (question, answer, is_published, sort_order)
       VALUES ($1, $2, TRUE, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM faq_items)) RETURNING id`,
      [v.question, v.answer],
    );
    req.flash("success", "เพิ่มคำถามแล้ว");
    res.redirect("/board/faq#faq-" + r.rows[0].id);
  } catch (err) {
    console.error("[faq] add:", err);
    req.flash("error", "เพิ่มคำถามไม่สำเร็จ");
    res.redirect("/board/faq");
  }
});

router.post("/:id/update", async (req, res) => {
  try {
    const it = await getItem(req.params.id);
    if (!it) return res.redirect("/board/faq");
    const v = clean(req.body);
    if (!v.question || !v.answer) {
      req.flash("error", "กรุณาใส่ทั้งคำถามและคำตอบ");
      return res.redirect("/board/faq#faq-" + it.id);
    }
    await query("UPDATE faq_items SET question = $1, answer = $2, is_published = $3 WHERE id = $4", [v.question, v.answer, v.published, it.id]);
    req.flash("success", "บันทึกคำถามแล้ว");
    res.redirect("/board/faq#faq-" + it.id);
  } catch (err) {
    console.error("[faq] update:", err);
    req.flash("error", "บันทึกคำถามไม่สำเร็จ");
    res.redirect("/board/faq");
  }
});

router.post("/:id/move", async (req, res) => {
  try {
    const it = await getItem(req.params.id);
    if (!it) return res.redirect("/board/faq");
    const r = await query("SELECT id FROM faq_items ORDER BY sort_order, id", []);
    const list = r.rows;
    const i = list.findIndex((x) => x.id === it.id);
    const j = req.body.dir === "up" ? i - 1 : i + 1;
    if (i >= 0 && j >= 0 && j < list.length) {
      [list[i], list[j]] = [list[j], list[i]];
      for (let k = 0; k < list.length; k++) {
        await query("UPDATE faq_items SET sort_order = $1 WHERE id = $2", [k + 1, list[k].id]);
      }
    }
    res.redirect("/board/faq#faq-" + it.id);
  } catch (err) {
    console.error("[faq] move:", err);
    req.flash("error", "เรียงลำดับไม่สำเร็จ");
    res.redirect("/board/faq");
  }
});

router.post("/:id/delete", async (req, res) => {
  try {
    const it = await getItem(req.params.id);
    if (!it) return res.redirect("/board/faq");
    await query("DELETE FROM faq_items WHERE id = $1", [it.id]);
    req.flash("success", "ลบคำถามแล้ว");
    res.redirect("/board/faq");
  } catch (err) {
    console.error("[faq] delete:", err);
    req.flash("error", "ลบคำถามไม่สำเร็จ");
    res.redirect("/board/faq");
  }
});

module.exports = { router, getPublicFaq, defaultFaq };
