// ช่วงของงาน (ใช้กำหนดว่าหน้าแรกแสดงอะไร) — คำนวณจากวันที่ในตาราง settings ที่ตั้งในหลังบ้านอยู่แล้ว
//
//   upcoming : ก่อนเปิดรับสมัคร
//   open     : เปิดรับสมัคร
//   closed   : ปิดรับสมัครแล้ว รอวันแข่ง
//   live     : ระหว่างวันแข่ง
//   done     : แข่งจบแล้ว (แสดงผู้ชนะ / เกียรติบัตร)
//
// วันที่ในหลังบ้านไม่มีเขตเวลา ('2026-11-14' หรือ '2026-11-06T12:00') — ถือเป็นเวลาไทยเสมอ
// เพื่อไม่ให้ผลเพี้ยนเมื่อเซิร์ฟเวอร์ตั้งเวลาเป็น UTC

const TZ = "+07:00";

function parseLocal(value, endOfDay) {
  if (!value) return null;
  const s = String(value).trim();
  let iso;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    iso = s + (endOfDay ? "T23:59:59.999" : "T00:00:00") + TZ;
  } else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(s)) {
    iso = s + TZ;
  } else {
    iso = s; // มีเขตเวลาอยู่แล้ว หรือรูปแบบอื่น
  }
  const d = new Date(iso);
  return isNaN(d.getTime()) ? null : d;
}

function getEventPhase(settings, now) {
  const st = settings || {};
  now = now || new Date();
  const regOpen = parseLocal(st.registration_open_date, false);
  const regClose = parseLocal(st.registration_close_date, false);
  const eventStart = parseLocal(st.event_date, false);
  const eventEnd = parseLocal(st.event_date_end || st.event_date, true);

  if (regOpen && now < regOpen) return "upcoming";
  if (regClose && now < regClose) return "open";
  if (eventStart && now < eventStart) return regClose ? "closed" : "open";
  if (eventStart && eventEnd && now <= eventEnd) return "live";
  if (eventEnd && now > eventEnd) return "done";
  return regClose ? "closed" : "open";
}

module.exports = { getEventPhase, parseLocal };
