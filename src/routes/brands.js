// ============================================================================
// โลโก้ ORGANIZERS / PARTNERS / SPONSORS บนหน้าแรก
//   หลังบ้าน: /board/brands (admin)  — เพิ่ม / แก้ / ลบ / เรียงลำดับ
//   หน้าแรก:  getPublicBrands() ถูกเรียกจาก routes/public.js
// ตาราง brand_logos สร้างอัตโนมัติครั้งแรกที่โหลดไฟล์ และใส่โลโก้ชุดเดิมให้ครั้งเดียว
// ============================================================================

const express = require("express");
const multer = require("multer");
const cloudinary = require("../config/cloudinary");
const { query } = require("../config/database");
const { requireLogin, requireAdmin } = require("../middleware/auth");

const router = express.Router();

const MAX_MB = 5;
const CATEGORIES = [
  { key: "organizer", label: "ORGANIZED BY", th: "ผู้จัดงาน" },
  { key: "partner", label: "OFFICIAL PARTNERS", th: "พันธมิตร" },
  { key: "sponsor", label: "SPONSORS", th: "ผู้สนับสนุน" },
];
const CATEGORY_KEYS = CATEGORIES.map((c) => c.key);

// โลโก้ชุดเดิมของหน้าแรก — ใช้ใส่ตารางครั้งแรก และใช้แสดงถ้าฐานข้อมูลมีปัญหา
const DEFAULT_LOGOS = [
  { category: "organizer", name: "Growth Power", image_url: "/images/growth-power-logo.png" },
  { category: "partner", name: "Islambachak IT Center", image_url: "/images/islambachak-it-center-logo.png" },
  { category: "partner", name: "Islambachak School", image_url: "/images/islambachak-school-logo.png" },
  { category: "partner", name: "RoboChampion", image_url: "/images/robochampion-logo.png" },
  { category: "partner", name: "FTU", image_url: "/images/ftu-logo.png" },
];

// ============================================================================
// TABLE
// ============================================================================

async function ensureTable() {
  await query(
    `CREATE TABLE IF NOT EXISTS brand_logos (
      id SERIAL PRIMARY KEY,
      category VARCHAR(20) NOT NULL CHECK (category IN ('organizer', 'partner', 'sponsor')),
      name VARCHAR(200) NOT NULL,
      image_url TEXT NOT NULL,
      public_id TEXT,
      link_url TEXT,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    [],
  );

  // ใส่โลโก้ชุดเดิมครั้งเดียว (จำไว้ใน settings เพื่อไม่ให้กลับมาอีกเมื่อแอดมินลบหมด)
  const seeded = await query("SELECT 1 FROM settings WHERE key = 'brand_logos_seeded'", []);
  if (!seeded.rows.length) {
    const existing = await query("SELECT COUNT(*)::int AS n FROM brand_logos", []);
    if (existing.rows[0].n === 0) {
      for (let i = 0; i < DEFAULT_LOGOS.length; i++) {
        const l = DEFAULT_LOGOS[i];
        await query(
          "INSERT INTO brand_logos (category, name, image_url, sort_order) VALUES ($1, $2, $3, $4)",
          [l.category, l.name, l.image_url, i + 1],
        );
      }
    }
    await query(
      "INSERT INTO settings (key, value) VALUES ('brand_logos_seeded', '1') ON CONFLICT (key) DO NOTHING",
      [],
    );
  }
  console.log("[brands] ตาราง brand_logos พร้อมใช้งาน");
}

const ready = ensureTable().catch((err) => {
  console.error("[brands] สร้างตาราง brand_logos ไม่ได้:", err.message);
});

// ============================================================================
// HELPERS
// ============================================================================

function groupByCategory(rows) {
  const out = {};
  CATEGORY_KEYS.forEach((k) => (out[k] = []));
  rows.forEach((r) => {
    if (out[r.category]) out[r.category].push(r);
  });
  return out;
}

// สำหรับหน้าแรก: { organizer: [...], partner: [...], sponsor: [...] }
async function getPublicBrands() {
  try {
    await ready;
    const r = await query(
      "SELECT id, category, name, image_url, link_url FROM brand_logos ORDER BY sort_order, id",
      [],
    );
    return groupByCategory(r.rows);
  } catch (err) {
    console.error("[brands] โหลดโลโก้ไม่ได้ — ใช้ชุดเริ่มต้น:", err.message);
    return groupByCategory(DEFAULT_LOGOS);
  }
}

// รับเฉพาะลิงก์ http(s) — กันการใส่ javascript: ฯลฯ
function cleanLink(raw) {
  const v = String(raw || "").trim();
  if (!v) return null;
  if (!/^https?:\/\//i.test(v)) return undefined; // undefined = ไม่ถูกต้อง
  return v.slice(0, 500);
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_MB * 1024 * 1024 },
  fileFilter: function (req, file, cb) {
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.mimetype)) {
      return cb(new Error("ONLY_IMAGE"));
    }
    cb(null, true);
  },
});

function handleUpload(req, res, next) {
  upload.single("logo")(req, res, function (err) {
    if (err) {
      let msg = "อัปโหลดโลโก้ไม่สำเร็จ";
      if (err.code === "LIMIT_FILE_SIZE") msg = "ไฟล์ใหญ่เกิน " + MAX_MB + "MB";
      if (err.message === "ONLY_IMAGE") msg = "รองรับเฉพาะไฟล์ PNG / JPG / WEBP";
      req.flash("error", msg);
      return res.redirect("/board/brands");
    }
    next();
  });
}

function uploadImage(buffer) {
  return new Promise(function (resolve, reject) {
    const stream = cloudinary.uploader.upload_stream(
      { resource_type: "image", folder: "robo-league/brands" },
      function (err, result) {
        if (err) reject(err);
        else resolve(result);
      },
    );
    stream.end(buffer);
  });
}

async function destroyImage(publicId) {
  if (!publicId) return; // รูปชุดเดิมใน /images ไม่ได้อยู่บน Cloudinary
  try {
    await cloudinary.uploader.destroy(publicId, { resource_type: "image" });
  } catch (e) {
    console.error("[brands] ลบรูปบน Cloudinary ไม่ได้:", e.message);
  }
}

async function getLogo(id) {
  const n = parseInt(id, 10);
  if (!Number.isInteger(n)) return null;
  const r = await query("SELECT * FROM brand_logos WHERE id = $1", [n]);
  return r.rows[0] || null;
}

// ============================================================================
// ROUTES (mount ที่ /board/brands)
// ============================================================================

router.use(requireLogin, requireAdmin);

router.get("/", async (req, res) => {
  try {
    await ready;
    const r = await query("SELECT * FROM brand_logos ORDER BY sort_order, id", []);
    res.render("board/brands", {
      title: "โลโก้ผู้จัด / พันธมิตร / ผู้สนับสนุน",
      pageTitle: "<span>โลโก้</span>ผู้จัด / พันธมิตร / ผู้สนับสนุน",
      tierSelector: false,
      activeTier: "",
      categories: CATEGORIES,
      groups: groupByCategory(r.rows),
      maxMb: MAX_MB,
    });
  } catch (err) {
    console.error(err);
    req.flash("error", "โหลดข้อมูลโลโก้ไม่ได้");
    res.redirect("/board");
  }
});

// เพิ่มโลโก้
router.post("/", handleUpload, async (req, res) => {
  const category = req.body.category;
  const name = String(req.body.name || "").trim().slice(0, 200);
  const link = cleanLink(req.body.link_url);

  if (!CATEGORY_KEYS.includes(category)) {
    req.flash("error", "หมวดโลโก้ไม่ถูกต้อง");
    return res.redirect("/board/brands");
  }
  if (!name) {
    req.flash("error", "กรุณาใส่ชื่อหน่วยงาน");
    return res.redirect("/board/brands#cat-" + category);
  }
  if (link === undefined) {
    req.flash("error", "ลิงก์ต้องขึ้นต้นด้วย http:// หรือ https://");
    return res.redirect("/board/brands#cat-" + category);
  }
  if (!req.file) {
    req.flash("error", "กรุณาเลือกไฟล์โลโก้");
    return res.redirect("/board/brands#cat-" + category);
  }

  try {
    const up = await uploadImage(req.file.buffer);
    await query(
      `INSERT INTO brand_logos (category, name, image_url, public_id, link_url, sort_order)
       VALUES ($1, $2, $3, $4, $5,
         (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM brand_logos WHERE category = $1))`,
      [category, name, up.secure_url, up.public_id, link],
    );
    req.flash("success", "เพิ่มโลโก้ " + name + " แล้ว");
  } catch (err) {
    console.error("[brands] add:", err);
    req.flash("error", "เพิ่มโลโก้ไม่สำเร็จ: " + (err.message || err));
  }
  res.redirect("/board/brands#cat-" + category);
});

// แก้ชื่อ / ลิงก์ / เปลี่ยนรูป
router.post("/:id/update", handleUpload, async (req, res) => {
  try {
    const logo = await getLogo(req.params.id);
    if (!logo) {
      req.flash("error", "ไม่พบโลโก้นี้");
      return res.redirect("/board/brands");
    }
    const back = "/board/brands#cat-" + logo.category;
    const name = String(req.body.name || "").trim().slice(0, 200);
    const link = cleanLink(req.body.link_url);
    if (!name) {
      req.flash("error", "กรุณาใส่ชื่อหน่วยงาน");
      return res.redirect(back);
    }
    if (link === undefined) {
      req.flash("error", "ลิงก์ต้องขึ้นต้นด้วย http:// หรือ https://");
      return res.redirect(back);
    }

    let imageUrl = logo.image_url;
    let publicId = logo.public_id;
    if (req.file) {
      const up = await uploadImage(req.file.buffer);
      imageUrl = up.secure_url;
      publicId = up.public_id;
    }

    await query(
      "UPDATE brand_logos SET name = $1, link_url = $2, image_url = $3, public_id = $4 WHERE id = $5",
      [name, link, imageUrl, publicId, logo.id],
    );
    if (req.file) await destroyImage(logo.public_id);

    req.flash("success", "บันทึกโลโก้ " + name + " แล้ว");
    res.redirect(back);
  } catch (err) {
    console.error("[brands] update:", err);
    req.flash("error", "บันทึกโลโก้ไม่สำเร็จ: " + (err.message || err));
    res.redirect("/board/brands");
  }
});

// เลื่อนลำดับ (dir = up | down) ภายในหมวดเดียวกัน
router.post("/:id/move", async (req, res) => {
  try {
    const logo = await getLogo(req.params.id);
    if (!logo) return res.redirect("/board/brands");
    const up = req.body.dir === "up";

    const r = await query(
      "SELECT id, sort_order FROM brand_logos WHERE category = $1 ORDER BY sort_order, id",
      [logo.category],
    );
    const list = r.rows;
    const i = list.findIndex((x) => x.id === logo.id);
    const j = up ? i - 1 : i + 1;
    if (i >= 0 && j >= 0 && j < list.length) {
      [list[i], list[j]] = [list[j], list[i]];
      // เขียนลำดับใหม่ทั้งหมวด (กันกรณี sort_order ซ้ำกัน)
      for (let k = 0; k < list.length; k++) {
        await query("UPDATE brand_logos SET sort_order = $1 WHERE id = $2", [k + 1, list[k].id]);
      }
    }
    res.redirect("/board/brands#cat-" + logo.category);
  } catch (err) {
    console.error("[brands] move:", err);
    req.flash("error", "เรียงลำดับไม่สำเร็จ");
    res.redirect("/board/brands");
  }
});

// ลบ
router.post("/:id/delete", async (req, res) => {
  try {
    const logo = await getLogo(req.params.id);
    if (!logo) return res.redirect("/board/brands");
    await query("DELETE FROM brand_logos WHERE id = $1", [logo.id]);
    await destroyImage(logo.public_id);
    req.flash("success", "ลบโลโก้ " + logo.name + " แล้ว");
    res.redirect("/board/brands#cat-" + logo.category);
  } catch (err) {
    console.error("[brands] delete:", err);
    req.flash("error", "ลบโลโก้ไม่สำเร็จ");
    res.redirect("/board/brands");
  }
});

module.exports = { router, getPublicBrands, DEFAULT_LOGOS };
