// ============================================================================
// รูป HIGHLIGHT การแข่งขัน บนหน้าแรก (ส่วน "บรรยากาศการแข่งขัน" ต่อจาก ABOUT US)
//   หลังบ้าน: /board/gallery (admin) — อัปโหลดทีละหลายรูป / คำบรรยาย / เรียงลำดับ / ลบ
//   หน้าแรก:  getPublicGallery() ถูกเรียกจาก routes/public.js
//   รูปแรกในลำดับ = รูปเด่น (ใหญ่) บนหน้าแรก · ไม่มีรูป = ซ่อนทั้งส่วน
// ตาราง gallery_photos สร้างอัตโนมัติครั้งแรกที่โหลดไฟล์ · รูปเก็บบน Cloudinary
// ============================================================================

const express = require("express");
const multer = require("multer");
const cloudinary = require("../config/cloudinary");
const { query } = require("../config/database");
const { requireLogin, requireAdmin } = require("../middleware/auth");

const router = express.Router();

const MAX_MB = 10;
const MAX_FILES = 20; // ต่อการอัปโหลดหนึ่งครั้ง

async function ensureTable() {
  await query(
    `CREATE TABLE IF NOT EXISTS gallery_photos (
      id SERIAL PRIMARY KEY,
      image_url TEXT NOT NULL,
      public_id TEXT,
      caption VARCHAR(200),
      width INTEGER,
      height INTEGER,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    [],
  );
  await query("ALTER TABLE gallery_photos ADD COLUMN IF NOT EXISTS caption_en VARCHAR(200)", []); // English caption (optional)
}

const ready = ensureTable().catch((err) => {
  console.error("[gallery] สร้างตาราง gallery_photos ไม่ได้:", err.message);
});

// ย่อรูปตอนแสดงผล (Cloudinary แปลงให้เอง: ขนาด / คุณภาพ / webp-avif อัตโนมัติ)
function sized(url, width) {
  const u = String(url || "");
  if (!/res\.cloudinary\.com\/.+\/image\/upload\//.test(u)) return u;
  return u.replace("/image/upload/", "/image/upload/c_limit,w_" + width + ",q_auto,f_auto/");
}

// สำหรับหน้าแรก: [{ id, caption, thumb, full, width, height }]
//   en = true → English caption where there is one, otherwise the Thai caption
async function getPublicGallery(en) {
  try {
    await ready;
    const r = await query(
      "SELECT id, image_url, caption, caption_en, width, height FROM gallery_photos ORDER BY sort_order, id",
      [],
    );
    return r.rows.map((p, i) => ({
      id: p.id,
      caption: (en && p.caption_en) || p.caption || "",
      thumb: sized(p.image_url, i === 0 ? 1400 : 800),
      full: sized(p.image_url, 2000),
      width: p.width,
      height: p.height,
    }));
  } catch (err) {
    console.error("[gallery] โหลดรูปไม่ได้:", err.message);
    return [];
  }
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_MB * 1024 * 1024, files: MAX_FILES },
  fileFilter: function (req, file, cb) {
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.mimetype)) {
      return cb(new Error("ONLY_IMAGE"));
    }
    cb(null, true);
  },
});

function uploadErrorMessage(err) {
  if (err.code === "LIMIT_FILE_SIZE") return "มีไฟล์ใหญ่เกิน " + MAX_MB + "MB";
  if (err.code === "LIMIT_FILE_COUNT") return "อัปโหลดได้ครั้งละไม่เกิน " + MAX_FILES + " รูป";
  if (err.message === "ONLY_IMAGE") return "รองรับเฉพาะไฟล์ PNG / JPG / WEBP";
  return "อัปโหลดรูปไม่สำเร็จ";
}

function handleUpload(field, many) {
  return function (req, res, next) {
    const mw = many ? upload.array(field, MAX_FILES) : upload.single(field);
    mw(req, res, function (err) {
      if (err) {
        req.flash("error", uploadErrorMessage(err));
        return res.redirect("/board/gallery");
      }
      next();
    });
  };
}

function uploadImage(buffer) {
  return new Promise(function (resolve, reject) {
    const stream = cloudinary.uploader.upload_stream(
      // ย่อรูปต้นฉบับที่ใหญ่เกินไว้ที่ 2400px ตั้งแต่ตอนเก็บ (รูปจากกล้อง/มือถือมักใหญ่มาก)
      { resource_type: "image", folder: "robo-league/gallery", transformation: [{ width: 2400, height: 2400, crop: "limit" }] },
      function (err, result) {
        if (err) reject(err);
        else resolve(result);
      },
    );
    stream.end(buffer);
  });
}

async function destroyImage(publicId) {
  if (!publicId) return;
  try {
    await cloudinary.uploader.destroy(publicId, { resource_type: "image" });
  } catch (e) {
    console.error("[gallery] ลบรูปบน Cloudinary ไม่ได้:", e.message);
  }
}

async function getPhoto(id) {
  const n = parseInt(id, 10);
  if (!Number.isInteger(n)) return null;
  const r = await query("SELECT * FROM gallery_photos WHERE id = $1", [n]);
  return r.rows[0] || null;
}

function cleanCaption(v) {
  return String(v || "").trim().slice(0, 200) || null;
}

// ============================================================================
// ROUTES (mount ที่ /board/gallery)
// ============================================================================

router.use(requireLogin, requireAdmin);

router.get("/", async (req, res) => {
  try {
    await ready;
    const r = await query("SELECT * FROM gallery_photos ORDER BY sort_order, id", []);
    res.render("board/gallery", {
      title: "รูป Highlight การแข่งขัน",
      pageTitle: "<span>รูป</span> Highlight การแข่งขัน",
      tierSelector: false,
      activeTier: "",
      photos: r.rows.map((p) => Object.assign({}, p, { thumb: sized(p.image_url, 400) })),
      maxMb: MAX_MB,
      maxFiles: MAX_FILES,
    });
  } catch (err) {
    console.error(err);
    req.flash("error", "โหลดรูป Highlight ไม่ได้");
    res.redirect("/board");
  }
});

// เพิ่มรูป (หลายรูปพร้อมกัน) — ต่อท้ายลำดับ
router.post("/", handleUpload("photos", true), async (req, res) => {
  const files = req.files || [];
  if (!files.length) {
    req.flash("error", "กรุณาเลือกรูปอย่างน้อย 1 รูป");
    return res.redirect("/board/gallery");
  }
  const caption = cleanCaption(req.body.caption);
  const captionEn = cleanCaption(req.body.caption_en);
  let ok = 0;
  const failed = [];
  for (const f of files) {
    try {
      const up = await uploadImage(f.buffer);
      await query(
        `INSERT INTO gallery_photos (image_url, public_id, caption, caption_en, width, height, sort_order)
         VALUES ($1, $2, $3, $4, $5, $6, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM gallery_photos))`,
        [up.secure_url, up.public_id, caption, captionEn, up.width || null, up.height || null],
      );
      ok++;
    } catch (err) {
      console.error("[gallery] add:", err);
      failed.push(f.originalname);
    }
  }
  if (ok) req.flash("success", "เพิ่มรูปแล้ว " + ok + " รูป");
  if (failed.length) req.flash("error", "อัปโหลดไม่สำเร็จ " + failed.length + " รูป: " + failed.join(", ").slice(0, 300));
  res.redirect("/board/gallery");
});

// แก้คำบรรยาย / เปลี่ยนรูป
router.post("/:id/update", handleUpload("photo", false), async (req, res) => {
  try {
    const p = await getPhoto(req.params.id);
    if (!p) {
      req.flash("error", "ไม่พบรูปนี้");
      return res.redirect("/board/gallery");
    }
    let imageUrl = p.image_url, publicId = p.public_id, w = p.width, h = p.height;
    if (req.file) {
      const up = await uploadImage(req.file.buffer);
      imageUrl = up.secure_url;
      publicId = up.public_id;
      w = up.width || null;
      h = up.height || null;
    }
    await query(
      "UPDATE gallery_photos SET caption = $1, caption_en = $2, image_url = $3, public_id = $4, width = $5, height = $6 WHERE id = $7",
      [cleanCaption(req.body.caption), cleanCaption(req.body.caption_en), imageUrl, publicId, w, h, p.id],
    );
    if (req.file) await destroyImage(p.public_id);
    req.flash("success", "บันทึกรูปแล้ว");
    res.redirect("/board/gallery#photo-" + p.id);
  } catch (err) {
    console.error("[gallery] update:", err);
    req.flash("error", "บันทึกรูปไม่สำเร็จ: " + (err.message || err));
    res.redirect("/board/gallery");
  }
});

// เลื่อนลำดับ: dir = up | down | first (ตั้งเป็นรูปเด่น)
router.post("/:id/move", async (req, res) => {
  try {
    const p = await getPhoto(req.params.id);
    if (!p) return res.redirect("/board/gallery");
    const r = await query("SELECT id FROM gallery_photos ORDER BY sort_order, id", []);
    const list = r.rows;
    const i = list.findIndex((x) => x.id === p.id);
    if (req.body.dir === "first") {
      if (i > 0) list.unshift(list.splice(i, 1)[0]);
    } else {
      const j = req.body.dir === "up" ? i - 1 : i + 1;
      if (i >= 0 && j >= 0 && j < list.length) [list[i], list[j]] = [list[j], list[i]];
    }
    for (let k = 0; k < list.length; k++) {
      await query("UPDATE gallery_photos SET sort_order = $1 WHERE id = $2", [k + 1, list[k].id]);
    }
    res.redirect("/board/gallery#photo-" + p.id);
  } catch (err) {
    console.error("[gallery] move:", err);
    req.flash("error", "เรียงลำดับไม่สำเร็จ");
    res.redirect("/board/gallery");
  }
});

router.post("/:id/delete", async (req, res) => {
  try {
    const p = await getPhoto(req.params.id);
    if (!p) return res.redirect("/board/gallery");
    await query("DELETE FROM gallery_photos WHERE id = $1", [p.id]);
    await destroyImage(p.public_id);
    req.flash("success", "ลบรูปแล้ว");
    res.redirect("/board/gallery");
  } catch (err) {
    console.error("[gallery] delete:", err);
    req.flash("error", "ลบรูปไม่สำเร็จ");
    res.redirect("/board/gallery");
  }
});

module.exports = { router, getPublicGallery };
