// ข้อมูลงานแข่งขันสำหรับ footer กลาง (partials/public-footer.ejs) ทุกหน้าสาธารณะ
// อ่านจากตาราง settings: event_date, event_date_end, event_date_label (สถานที่)
// แคช 60 วินาที — ไม่ต้อง query ทุก request; แอดมินแก้ค่าแล้วจะเห็นผลภายใน 1 นาที
const { query } = require("../config/database");

const TTL_MS = 60 * 1000;
const DEFAULT_YEAR = "2026";
const DEFAULT_THEME = { name: "SMART CITY", tag: "Building the Cities of Tomorrow" };

// the year label is free text set by the admin (usually "2027"); keep it short and plain
function cleanYear(v) {
  const t = String(v || "").replace(/\s+/g, " ").trim().slice(0, 20);
  return t || DEFAULT_YEAR;
}
let cache = null;
let cachedAt = 0;

async function getEventInfo() {
  if (cache && Date.now() - cachedAt < TTL_MS) return cache;
  try {
    const r = await query(
      "SELECT key, value FROM settings WHERE key IN ('event_date', 'event_date_end', 'event_date_label', 'event_date_label_en', 'event_year', 'theme_name', 'theme_tagline')",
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
      year: cleanYear(s.event_year), // the round's year shown across the site ("Robo Challenge League 2026")
      themeName: (s.theme_name || "").trim() || DEFAULT_THEME.name, // yearly theme on the home page
      themeTag: (s.theme_tagline || "").trim() || DEFAULT_THEME.tag,
    };
    cachedAt = Date.now();
  } catch (err) {
    console.error("[event-info] โหลดข้อมูลงานไม่ได้:", err.message);
    // ใช้ค่าเดิมที่เคยโหลดได้ (ถ้ามี) — footer ยังแสดงได้
    if (!cache) return { start: null, end: null, venue: null, venueEn: null, year: DEFAULT_YEAR, themeName: DEFAULT_THEME.name, themeTag: DEFAULT_THEME.tag };
  }
  return cache;
}

// middleware: res.locals.rclYear on every page (round year in titles), and
// res.locals.footerEvent on every page that is not the back office
function footerEventLocals(req, res, next) {
  getEventInfo()
    .then(function (info) {
      res.locals.rclYear = info.year || DEFAULT_YEAR;
      if (!req.path.startsWith("/board")) res.locals.footerEvent = info;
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

module.exports = { getEventInfo, footerEventLocals, clearEventInfoCache, DEFAULT_YEAR, DEFAULT_THEME };
