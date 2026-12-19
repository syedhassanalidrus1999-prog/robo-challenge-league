// ข้อมูลการ์ดรุ่นการแข่งขันบนหน้าแรก (รูปสนาม / รุ่นอายุ / ประเภทหุ่นยนต์ / คะแนนรวม)
// แอดมินแก้ได้ที่ /board/settings — เก็บในตาราง settings เป็น key: tier_<tier>_<field>
// ถ้ายังไม่ได้ตั้งค่า (หรือเว้นว่าง) จะใช้ค่าเริ่มต้นด้านล่าง

const TIER_KEYS = ["beginner", "intermediate", "advance"];
const TIER_FIELDS = ["img", "age", "robot", "score"];

const TIER_DEFAULTS = {
  beginner: {
    img: "/images/beginner home.png",
    age: "ไม่เกิน 9 ปี",
    robot: "Botzees",
    score: "210",
  },
  intermediate: {
    img: "/images/intermediate home.png",
    age: "ไม่เกิน 12 ปี",
    robot: "ไม่จำกัดประเภทหุ่นยนต์",
    score: "180",
  },
  advance: {
    img: "/images/advance home.png",
    age: "ไม่เกิน 18 ปี",
    robot: "ไม่จำกัดประเภทหุ่นยนต์",
    score: "180",
  },
};

function settingKey(tier, field) {
  return "tier_" + tier + "_" + field;
}

// settings: object { key: value } จากตาราง settings
// คืนค่า { beginner: { img, age, robot, score }, ... }
function buildTierInfo(settings) {
  const s = settings || {};
  const out = {};
  for (const t of TIER_KEYS) {
    out[t] = {};
    for (const f of TIER_FIELDS) {
      const v = s[settingKey(t, f)];
      out[t][f] = v != null && String(v).trim() !== "" ? v : TIER_DEFAULTS[t][f];
    }
  }
  return out;
}

module.exports = {
  TIER_KEYS,
  TIER_FIELDS,
  TIER_DEFAULTS,
  settingKey,
  buildTierInfo,
};
