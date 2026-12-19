// วิดีโอ YouTube ในส่วน "เกี่ยวกับเรา" ของหน้าแรก
// แอดมินแก้ได้ที่ /board/settings — เก็บใน settings key "about_videos" เป็น JSON
//   [{ id: "<YouTube video id>", title: "..." }, ...]  ตัวแรก = วิดีโอหลัก

const SETTING_KEY = "about_videos";
const MAX_VIDEOS = 8;

const DEFAULT_VIDEOS = [{ id: "UUzdcdVtMcw", title: "มารู้จัก ROBO Challenge League" }];

const ID_RE = /^[A-Za-z0-9_-]{11}$/;

// รับได้ทั้งลิงก์ watch / youtu.be / embed / shorts / live หรือ id ตรง ๆ
// คืน id 11 ตัว หรือ null ถ้าไม่ใช่ลิงก์ YouTube
function parseYouTubeId(input) {
  const raw = String(input || "").trim();
  if (!raw) return null;
  if (ID_RE.test(raw)) return raw;
  let u;
  try {
    u = new URL(/^https?:\/\//i.test(raw) ? raw : "https://" + raw);
  } catch (e) {
    return null;
  }
  const host = u.hostname.replace(/^www\.|^m\./, "").toLowerCase();
  let id = null;
  if (host === "youtu.be") {
    id = u.pathname.split("/")[1];
  } else if (host === "youtube.com" || host === "youtube-nocookie.com" || host === "music.youtube.com") {
    if (u.pathname === "/watch") id = u.searchParams.get("v");
    else {
      const m = u.pathname.match(/^\/(embed|shorts|live|v)\/([^/?#]+)/);
      if (m) id = m[2];
    }
  }
  return id && ID_RE.test(id) ? id : null;
}

function cleanTitle(t) {
  return String(t || "")
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, "")
    .trim()
    .slice(0, 120);
}

// อ่านจาก settings → รายการวิดีโอที่ถูกต้อง (ไม่เคยตั้งค่า = ชุดเริ่มต้น)
function getAboutVideos(settings) {
  const raw = settings && settings[SETTING_KEY];
  if (raw === undefined || raw === null || raw === "") return DEFAULT_VIDEOS.slice();
  try {
    const list = JSON.parse(raw);
    if (!Array.isArray(list)) return DEFAULT_VIDEOS.slice();
    return list
      .filter((v) => v && ID_RE.test(v.id))
      .slice(0, MAX_VIDEOS)
      .map((v) => ({ id: v.id, title: cleanTitle(v.title) }));
  } catch (e) {
    return DEFAULT_VIDEOS.slice();
  }
}

module.exports = { SETTING_KEY, MAX_VIDEOS, DEFAULT_VIDEOS, parseYouTubeId, cleanTitle, getAboutVideos };
