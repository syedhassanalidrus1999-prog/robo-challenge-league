// ข้อมูลงานแข่งขันสำหรับ footer กลาง (partials/public-footer.ejs) ทุกหน้าสาธารณะ
// อ่านจากตาราง settings: event_date, event_date_end, event_date_label (สถานที่)
// แคช 60 วินาที — ไม่ต้อง query ทุก request; แอดมินแก้ค่าแล้วจะเห็นผลภายใน 1 นาที
const { query } = require("../config/database");

const TTL_MS = 60 * 1000;
let cache = null;
let cachedAt = 0;

async function getEventInfo() {
  if (cache && Date.now() - cachedAt < TTL_MS) return cache;
  try {
    const r = await query(
      "SELECT key, value FROM settings WHERE key IN ('event_date', 'event_date_end', 'event_date_label', 'event_date_label_en')",
      [],
    );
    const s = {};
    r.rows.forEach(function (row) {
      s[row.key] = row.value;
    });
    cache = {
      start: s.event_date || null,
      end: s.event_date_end || null,
      venue: s.event_date_label || null,
      venueEn: s.event_date_label_en || null, // English name, optional (footer falls back to the Thai one)
    };
    cachedAt = Date.now();
  } catch (err) {
    console.error("[event-info] โหลดข้อมูลงานไม่ได้:", err.message);
    // ใช้ค่าเดิมที่เคยโหลดได้ (ถ้ามี) — footer ยังแสดงได้
    if (!cache) return { start: null, end: null, venue: null, venueEn: null };
  }
  return cache;
}

// middleware: ใส่ res.locals.footerEvent ให้ทุกหน้าที่ไม่ใช่หลังบ้าน
function footerEventLocals(req, res, next) {
  if (req.path.startsWith("/board")) return next();
  getEventInfo()
    .then(function (info) {
      res.locals.footerEvent = info;
    })
    .catch(function () {})
    .then(function () {
      next();
    });
}

// call after the admin saves the event settings, so the footer shows the change at once
function clearEventInfoCache() {
  cache = null;
  cachedAt = 0;
}

module.exports = { getEventInfo, footerEventLocals, clearEventInfoCache };
