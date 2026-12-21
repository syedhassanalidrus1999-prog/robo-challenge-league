const https = require("https");
const querystring = require("querystring");
const express = require("express");
const router = express.Router();
const { query } = require("../config/database");
const { buildTierInfo } = require("../utils/tier-info");
const { getPublicBrands } = require("./brands");
const { getPublicGallery } = require("./gallery");
const { getPublicFaq } = require("./faq");
const { getAboutVideos } = require("../utils/about-videos");
const { getEventPhase, parseLocal } = require("../utils/event-phase");
const { getTopWinners, getPublicRanking } = require("../utils/winners");
const { requireAccount } = require("../middleware/account");
const { ensureAccountTables } = require("../utils/accounts");


// ─── Default prices (fallback) ────────────────────────────────────────────────
var DEFAULT_PRICES = {
  full: 3450,
  mat: 2850,
  field: 625,
  mission: 600,
};
var DEFAULT_DISCOUNTS = {
  full: 0,
  mat: 0,
  field: 0,
  mission: 0,
};
var DEFAULT_SOLDOUT = {
  full: false,
  mat: false,
  field: false,
  mission: false,
};

// ─── buildTiers ───────────────────────────────────────────────────────────────
// prices: { 'full': 3450, 'mat': 2850, 'field': 625, 'mission': 600 }
// discounts: { 'full': 20, 'mat': 10, 'field': 0, 'mission': 0 }
function buildTiers(prices, discounts, soldOut, en) {
  prices = prices || DEFAULT_PRICES;
  discounts = discounts || DEFAULT_DISCOUNTS;
  soldOut = soldOut || DEFAULT_SOLDOUT;

  function makeItem(tierKey, type, name, desc, hasDetail) {
    var key = tierKey + "-" + type;
    var price = prices[type] || 0;
    var pct = discounts[type] || 0;
    var promoPrice = pct > 0 ? Math.round(price * (1 - pct / 100)) : price;
    return {
      key: key,
      name: name,
      desc: desc,
      price: price,
      priceFormatted: price.toLocaleString(),
      discountPct: pct,
      promoPrice: promoPrice,
      promoPriceFormatted: promoPrice.toLocaleString(),
      hasDiscount: pct > 0,
      hasDetail: hasDetail,
      soldOut: soldOut[type] || false,
    };
  }

  var tierKeys = ["beginner", "intermediate", "advance"];
  var tierMeta = {
    beginner: {
      label: "Beginner",
      emoji: "🌱",
      bg: "#F0FDF4",
      color: "#15803D",
      accent: "#16A34A",
    },
    intermediate: {
      label: "Intermediate",
      emoji: "🔥",
      bg: "#EFF6FF",
      color: "#1D4ED8",
      accent: "#2563EB",
    },
    advance: {
      label: "Advance",
      emoji: "🚀",
      bg: "#FFF7ED",
      color: "#C2410C",
      accent: "#EA580C",
    },
  };
  var itemDefs = [
    {
      type: "full",
      name: (l) => (en ? "Field set " : "เซตสนาม ") + l,
      desc: en ? "Vinyl field 236x114 cm + full set of mission parts" : "สนามไวนิล 236x114 ซม. + ชิ้นส่วนภารกิจครบชุด",
      hasDetail: true,
    },
    {
      type: "mat",
      name: (l) => (en ? "Field mat only " : "สนามอย่างเดียว ") + l,
      desc: en ? "Vinyl field 236x114 cm, mission parts not included" : "สนามไวนิล 236x114 ซม. ไม่รวมชิ้นส่วนภารกิจ",
      hasDetail: true,
    },
    {
      type: "field",
      name: (l) => (en ? "Field file " : "ไฟล์สนาม ") + l,
      desc: en ? "A file to print yourself, sent by email" : "ไฟล์สำหรับพิมพ์เอง ส่งทางอีเมล",
      hasDetail: true,
    },
    {
      type: "mission",
      name: (l) => (en ? "Mission parts " : "ชิ้นส่วนภารกิจ ") + l,
      desc: en ? "Mission equipment set (field not included)" : "ชุดอุปกรณ์ภารกิจ (ไม่รวมสนาม)",
      hasDetail: false,
    },
  ];

  return tierKeys.map(function (tk) {
    var meta = tierMeta[tk];
    return {
      key: tk,
      label: meta.label,
      emoji: meta.emoji,
      bg: meta.bg,
      color: meta.color,
      accent: meta.accent,
      items: itemDefs.map(function (d) {
        return makeItem(tk, d.type, d.name(meta.label), d.desc, d.hasDetail);
      }),
    };
  });
}

// ─── getPromoSettings ─────────────────────────────────────────────────────────
async function getPromoSettings() {
  try {
    const settingsResult = await query("SELECT * FROM settings", []);
    const settings = {};
    settingsResult.rows.forEach(function (r) {
      settings[r.key] = r.value;
    });

    var promoActive = settings.promo_active === "1";
    var promoEndDate = settings.promo_end_date || null;
    if (promoEndDate && new Date(promoEndDate) < new Date())
      promoActive = false;

    // Per-item prices from settings (fallback to defaults)
    var prices = {
      full: parseInt(settings.price_full) || DEFAULT_PRICES.full,
      mat: parseInt(settings.price_mat) || DEFAULT_PRICES.mat,
      field: parseInt(settings.price_field) || DEFAULT_PRICES.field,
      mission: parseInt(settings.price_mission) || DEFAULT_PRICES.mission,
    };

    // Per-item discounts from settings (fallback to global promo_percent)
    var globalPct = parseInt(settings.promo_percent) || 0;
    var discounts = promoActive
      ? {
          full:
            parseInt(settings.discount_full) >= 0
              ? parseInt(settings.discount_full)
              : globalPct,
          mat:
            parseInt(settings.discount_mat) >= 0
              ? parseInt(settings.discount_mat)
              : globalPct,
          field:
            parseInt(settings.discount_field) >= 0
              ? parseInt(settings.discount_field)
              : globalPct,
          mission:
            parseInt(settings.discount_mission) >= 0
              ? parseInt(settings.discount_mission)
              : globalPct,
        }
      : { full: 0, mat: 0, field: 0, mission: 0 };

          var soldOut = {
            full: settings.soldout_full === "1",
            mat: settings.soldout_mat === "1",
            field: settings.soldout_field === "1",
            mission: settings.soldout_mission === "1",
          };

    // Max discount for banner
    var maxDiscount = promoActive
      ? Math.max(
          discounts.full,
          discounts.mat,
          discounts.field,
          discounts.mission,
        )
      : 0;

    return {
      promoActive,
      promoEndDate,
      prices,
      discounts,
      soldOut,
      maxDiscount,
      settings,
    };
  } catch (err) {
    console.error(err);
        return {
          promoActive: false,
          promoEndDate: null,
          prices: DEFAULT_PRICES,
          discounts: DEFAULT_DISCOUNTS,
          soldOut: DEFAULT_SOLDOUT,
          maxDiscount: 0,
          settings: {},
        };
  }
}

// ─── GET / ───────────────────────────────────────────────────────────────────
router.get("/", async (req, res) => {
  try {
    const [teamsAll, scoresAll, settingsResult, brands, gallery, faq] = await Promise.all([
      query("SELECT COUNT(*) as cnt FROM teams WHERE status = 'approved'", []),
      query("SELECT COUNT(DISTINCT team_id) as cnt FROM scores", []),
      query("SELECT * FROM settings", []),
      getPublicBrands(),
      getPublicGallery(req.lang === "en"), // ไม่ throw — โหลดไม่ได้ = []
      getPublicFaq(req.lang === "en"), // ไม่ throw — โหลดไม่ได้ = []
    ]);
    const settings = {};
    settingsResult.rows.forEach(function (r) {
      settings[r.key] = r.value;
    });
    const phase = getEventPhase(settings);
    let winners = null;
    if (phase === "done") {
      try {
        winners = await getTopWinners();
      } catch (e) {
        console.error(e); // ไม่มีผู้ชนะก็แสดงหน้าแรกได้ตามปกติ
      }
    }
    return res.render("public/index", {
      layout: false, // the page is a full HTML document (its own <html lang>, <title>, styles)
      title: "หน้าหลัก",
      phase,
      winners,
      teamCount: parseInt(teamsAll.rows[0].cnt),
      scoredCount: parseInt(scoresAll.rows[0].cnt),
      eventDate: settings.event_date || null,
      eventDateEnd: settings.event_date_end || null,
      eventDateLabel: settings.event_date_label || null,
      eventDateLabelEn: settings.event_date_label_en || null,
      registrationOpenDate: settings.registration_open_date || null,
      registrationCloseDate: settings.registration_close_date || null,
      tierInfo: buildTierInfo(settings),
      brands,
      gallery,
      faq,
      aboutVideos: getAboutVideos(settings),
    });
  } catch (err) {
    console.error(err);
    return res.render("public/index", {
      layout: false, // the page is a full HTML document (its own <html lang>, <title>, styles)
      title: "หน้าหลัก",
      phase: "open",
      winners: null,
      teamCount: 0,
      scoredCount: 0,
      eventDate: null,
      eventDateEnd: null,
      eventDateLabel: null,
      registrationOpenDate: null,
      registrationCloseDate: null,
      tierInfo: buildTierInfo({}),
      aboutVideos: getAboutVideos({}),
      brands: await getPublicBrands(), // ไม่ throw — ถ้าโหลดไม่ได้จะคืนโลโก้ชุดเริ่มต้น
      gallery: await getPublicGallery(req.lang === "en"),
      faq: await getPublicFaq(req.lang === "en"),
    });
  }
});

// ─── Register page helper ─────────────────────────────────────────────────────
// ทุกหน้าของ /register ใช้ข้อมูลชุดเดียวกัน: ข้อมูลรุ่นจากหลังบ้าน + สถานะการรับสมัคร
// regState: open | upcoming | closed (ตามวันเปิด-ปิดรับสมัคร หรือปิดเองด้วย registration_open = "false")
function thaiDateLabel(value, withTime, en) {
  var d = parseLocal(value);
  if (!d) return null;
  var opts = { day: "numeric", month: "short", year: "2-digit", timeZone: "Asia/Bangkok" };
  if (withTime && /T\d{2}:\d{2}/.test(String(value))) {
    opts.hour = "2-digit";
    opts.minute = "2-digit";
  }
  return d.toLocaleString(en ? "en-GB" : "th-TH", opts) + (opts.hour && !en ? " น." : "");
}

async function renderRegister(res, data) {
  var settings = {};
  try {
    var result = await query("SELECT key, value FROM settings", []);
    result.rows.forEach(function (r) {
      settings[r.key] = r.value;
    });
  } catch (err) {
    console.error("Register settings error:", err);
  }

  var phase = getEventPhase(settings);
  var regState =
    settings.registration_open === "false"
      ? "closed"
      : phase === "open" || phase === "upcoming"
        ? phase
        : "closed";

  return res.render(
    "register/index",
    Object.assign(
      {
        layout: false,
        title: "สมัครแข่งขัน",
        success: false,
        teamId: null,
        teamName: null,
        tier: null,
        formData: {},
        errorMsg: null,
      },
      data,
      {
        tierInfo: buildTierInfo(settings),
        regState: regState,
        registrationOpen: regState === "open",
        regOpenLabel: thaiDateLabel(settings.registration_open_date, true, res.locals.lang === "en"),
        regCloseLabel: thaiDateLabel(settings.registration_close_date, true, res.locals.lang === "en"),
        eventDate: settings.event_date || null,
        regFee: parseFloat(settings.registration_fee) || 2000,
      },
    ),
  );
}

// ─── GET /register ────────────────────────────────────────────────────────────
router.get("/register", function (req, res) {
  return renderRegister(res, {});
});

// ─── GET /register/:tier ──────────────────────────────────────────────────────
// filling in the form needs login (an applicant account) → the team is linked to the account automatically
router.get("/register/:tier", requireAccount, function (req, res) {
  var validTiers = ["beginner", "intermediate", "advance"];
  var tier = req.params.tier;
  if (!validTiers.includes(tier)) return res.redirect("/register");
  return renderRegister(res, {
    tier: tier,
    formData: { phone: req.account.phone || "", coach_email: req.account.email || "" },
  });
});

// ─── POST /register ───────────────────────────────────────────────────────────
router.post("/register", requireAccount, async (req, res) => {
  const {
    tier,
    name,
    institution,
    phone,
    coach,
    coach_email,
    student_1,
    student_1_dob,
    student_2,
    student_2_dob,
    student_3,
    student_3_dob,
  } = req.body;

  if (!tier || !name || !institution || !phone) {
    return renderRegister(res, {
      success: false,
      teamId: null,
      teamName: null,
      tier: tier || null,
      formData: req.body,
      errorMsg: req.tt("กรุณากรอกข้อมูลให้ครบถ้วน", "Please fill in every required field."),
    });
  }
  try {
    const countResult = await query(
      "SELECT MAX(CAST(SUBSTRING(id FROM 2 FOR 3) AS INT)) as maxnum FROM teams WHERE tier = $1",
      [tier],
    );
    const num = (parseInt(countResult.rows[0].maxnum) || 0) + 1;
    const prefix =
      tier === "beginner" ? "B" : tier === "intermediate" ? "I" : "A";
    const id = "T" + String(num).padStart(3, "0") + "_" + prefix;
    await query(
      `INSERT INTO teams (id, name, institution, phone, coach, coach_email, tier, student_1, student_1_dob, student_2, student_2_dob, student_3, student_3_dob, status, account_id)
   VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      [
        id,
        name.trim(),
        institution.trim(),
        phone.trim(),
        coach ? coach.trim() : null,
        coach_email ? coach_email.trim() : null,
        tier,
        student_1 ? student_1.trim() : null,
        student_1_dob || null,
        student_2 ? student_2.trim() : null,
        student_2_dob || null,
        student_3 ? student_3.trim() : null,
        student_3_dob || null,
        "pending",
        req.account.id,
      ],
    );
    // หลัง await query INSERT teams ...
    await sendLineNotify(
      `\n🤖 มีทีมสมัครใหม่!\n` +
        `รุ่น: ${tier}\n` +
        `ชื่อทีม: ${name}\n` +
        `สถาบัน: ${institution}\n` +
        `เบอร์: ${phone}`,
    ).catch((err) => console.error("LINE Notify error:", err));

    return renderRegister(res, {
      success: true,
      teamId: id,
      teamName: name,
      tier,
      formData: req.body,
      errorMsg: null,
    });
  } catch (err) {
    console.error(err);
    // เพิ่ม check unique constraint
    var errorMsg = req.tt("เกิดข้อผิดพลาด กรุณาลองใหม่อีกครั้ง", "Something went wrong. Please try again.");
    if (err.constraint === "unique_team_name_institution_tier") {
      errorMsg = req.tt("ชื่อทีมนี้ได้สมัครในรุ่นนี้ไปแล้ว กรุณาตรวจสอบข้อมูลอีกครั้ง", "A team with this name is already registered in this category. Please check your details.");
    }
    return renderRegister(res, {
      success: false,
      teamId: null,
      teamName: null,
      tier: tier || null,
      formData: req.body,
      errorMsg,
    });
  }
});

// ─── GET /competition ─────────────────────────────────────────────────────────
router.get("/competition", async (req, res) => {
  const view = req.query.view || "board";
  const activeTier = req.query.tier || "beginner";
  const timeStr = new Date().toLocaleTimeString(req.lang === "en" ? "en-GB" : "th-TH", { timeZone: "Asia/Bangkok" });

  // จำนวนทีมที่อนุมัติแล้วของแต่ละรุ่น (แสดงบนแท็บ) — ถ้าโหลดไม่ได้ก็แค่ไม่แสดงตัวเลข
  let tierCounts = {};
  try {
    const c = await query(
      "SELECT tier, COUNT(*)::int AS n FROM teams WHERE status = 'approved' GROUP BY tier",
      [],
    );
    c.rows.forEach(function (r) {
      tierCounts[r.tier] = r.n;
    });
  } catch (err) {
    console.error("Tier counts error:", err);
  }

  try {
    if (view === "teams") {
      // ดึงเฉพาะคอลัมน์ที่แสดงบนหน้า (ไม่ส่งเบอร์โทร / อีเมล / วันเกิด เข้า view)
      const result = await query(
        `SELECT id, name, institution, tier,
            (CASE WHEN COALESCE(TRIM(student_1), '') <> '' THEN 1 ELSE 0 END
           + CASE WHEN COALESCE(TRIM(student_2), '') <> '' THEN 1 ELSE 0 END
           + CASE WHEN COALESCE(TRIM(student_3), '') <> '' THEN 1 ELSE 0 END) AS members
         FROM teams
         WHERE status = 'approved' AND tier = $1
         ORDER BY created_at ASC`,
        [activeTier],
      );
      return res.render("public/competition", {
        layout: false,
        title: "การแข่งขัน",
        view,
        activeTier,
        timeStr,
        tierCounts,
        teams: result.rows,
        ranked: null,
        maxScore: 0,
      });
    } else {
      const [ranked, maxScoreResult] = await Promise.all([
        getPublicRanking(activeTier), // กติกาเดียวกับหลังบ้าน / เกียรติบัตร (utils/winners.js)
        query("SELECT SUM(COALESCE(max_score, 0) * COALESCE(max_pieces, 1)) as total FROM criteria WHERE tier = $1", [ // คะแนนเต็มจริง (คิดจำนวนชิ้นด้วย) — ตรงกับ getMaxScore ใน certificate.js
          activeTier,
        ]),
      ]);
      return res.render("public/competition", {
        layout: false,
        title: "การแข่งขัน",
        view,
        activeTier,
        timeStr,
        tierCounts,
        teams: null,
        ranked: ranked,
        maxScore: parseFloat(maxScoreResult.rows[0].total) || 0,
      });
    }
  } catch (err) {
    console.error(err);
    return res.render("public/competition", {
      layout: false,
      title: "การแข่งขัน",
      view,
      activeTier,
      timeStr,
      tierCounts,
      teams: [],
      ranked: [],
      maxScore: 0,
    });
  }
});

// ─── GET /docs ────────────────────────────────────────────────────────────────
// privacy policy (PDPA) — also the URL given to Google / LINE for the sign-in consent screen
router.get("/privacy", (req, res) => {
  res.render("public/privacy", { layout: false });
});

router.get("/docs", async (req, res) => {
  var EN = req.lang === "en"; // middleware/lang.js
  // ไฟล์เดิมใน public/docs — ลบ object นี้ได้เมื่ออัปโหลดครบผ่านหลังบ้านแล้ว
  var FALLBACK = {
    project: "/docs/โครงการROBO CHALLENGE LEAGUE 2026.pdf",
    invitation: "/docs/หนังสือเชิญแข่งขันหุ่นยนต์RCL2026.pdf",
    general_rules: "/docs/กติกาทั่วไป 2026.pdf",
    rules_beginner: "/docs/กติกา Beginner 2026.pdf",
    rules_intermediate: "/docs/กติกา Intermediate 2026.pdf",
  };

  var rows = {};
  try {
    const result = await query("SELECT * FROM competition_documents", []);
    result.rows.forEach(function (r) {
      rows[r.doc_key] = r;
    });
  } catch (err) {
    console.error(err);
  }

  // ขนาดไฟล์ / วันที่อัปเดต — ให้ผู้ใช้รู้ว่าเป็นไฟล์ล่าสุดและใหญ่แค่ไหนก่อนโหลด
  function fileSize(bytes) {
    var n = Number(bytes);
    if (!n) return null;
    return n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB";
  }
  function thaiDate(d) {
    if (!d) return null;
    var dt = new Date(d);
    if (isNaN(dt)) return null;
    return dt.toLocaleDateString(EN ? "en-GB" : "th-TH", { day: "numeric", month: "short", year: EN ? "numeric" : "2-digit", timeZone: "Asia/Bangkok" });
  }

  // titles / descriptions typed in /board/documents are Thai → in English use a fixed name for each document key
  function makeDoc(key, fbTitle, fbDesc, icon, color, accent, enTitle, enDesc) {
    var row = rows[key];
    var fileTitle = (row && row.title) || fbTitle; // the PDF keeps its Thai name when downloaded
    var title = EN ? enTitle : fileTitle;
    var url = null;
    if (row && row.file_url) {
      var fname = fileTitle.replace(/[\\/:*?"<>|]/g, "").trim() + ".pdf";
      url = "/docs/file/" + key + "/" + encodeURIComponent(fname);
    } else if (FALLBACK[key]) {
      url = FALLBACK[key];
    }
    return {
      key: key,
      title: title,
      desc: EN ? enDesc : (row && row.description) || fbDesc,
      url: url,
      icon: icon,
      color: color,
      accent: accent,
      size: row && row.file_url ? fileSize(row.file_size) : null,
      updated: row && row.file_url ? thaiDate(row.updated_at) : null,
      mustRead: key === "general_rules",
    };
  }

  var generalDocs = [
    makeDoc("project", "เอกสารโครงการ", "รายละเอียดโครงการ Robo Challenge League 2026", "ti-file-description", "red", "#ef4444",
      "Project document", "Details of the Robo Challenge League 2026 project"),
    makeDoc("invitation", "จดหมายเชิญเข้าร่วมการแข่งขัน", "จดหมายเชิญอย่างเป็นทางการสำหรับสถาบันการศึกษา", "ti-mail", "blue", "#2563eb",
      "Invitation letter", "The official invitation for schools and institutions"),
    makeDoc("general_rules", "กติกาทั่วไป", "กฎ กติกา และเกณฑ์การให้คะแนนสำหรับการแข่งขันทุกรุ่น", "ti-book", "yellow", "#f59e0b",
      "General rules", "Rules and scoring that apply to every category"),
  ];

  var tierMeta = [
    { tier: "beginner", label: "Beginner", color: "green", accent: "#22c55e" },
    { tier: "intermediate", label: "Intermediate", color: "blue", accent: "#3b82f6" },
    { tier: "advance", label: "Advance", color: "orange", accent: "#ef4444" },
  ];

  var tierDocs = tierMeta.map(function (t) {
    return {
      tier: t.tier,
      docs: [
        makeDoc("rules_" + t.tier, "กติกาการแข่งขัน — " + t.label, "กฎ กติกา และเกณฑ์การให้คะแนน รุ่น " + t.label, "ti-clipboard-list", t.color, t.accent,
          "Competition rules — " + t.label, "Rules and scoring for the " + t.label + " category"),
        makeDoc("build_" + t.tier, "วิธีต่อตัวภารกิจ — " + t.label, "คู่มือการประกอบชิ้นส่วนภารกิจ รุ่น " + t.label, "ti-puzzle", t.color, t.accent,
          "Mission build guide — " + t.label, "How to assemble the " + t.label + " mission pieces"),
      ],
    };
  });

  return res.render("public/docs", {
    layout: false, // the page is a full HTML document (its own <html lang>, <title>, styles)
    title: "เอกสาร",
    generalDocs: generalDocs,
    tierDocs: tierDocs,
  });
});

// ─── GET /preorder ────────────────────────────────────────────────────────────
router.get("/preorder", async (req, res) => {
  const promo = await getPromoSettings();
  const tiers = buildTiers(promo.prices, promo.discounts, promo.soldOut, req.lang === "en");
  // logged in → prefill the buyer's details from the account
  let formData = {};
  if (req.session.account) {
    try {
      await ensureAccountTables();
      const a = (await query("SELECT display_name, phone, email FROM accounts WHERE id = $1", [req.session.account.id])).rows[0];
      if (a) formData = { contact_name: a.display_name || "", phone: a.phone || "", email: a.email || "" };
    } catch (e) {
      console.error("preorder prefill:", e.message);
    }
  }
  return res.render("preorder/index", {
    layout: false,
    success: false,
    errorMsg: null,
    orderId: null,
    formData,
    promoActive: promo.promoActive,
    promoEndDate: promo.promoEndDate,
    maxDiscount: promo.maxDiscount,
    tiers,
  });
});

// ─── POST /preorder ───────────────────────────────────────────────────────────
router.post("/preorder", requireAccount, async (req, res) => {
  const promo = await getPromoSettings();
    const tiers = buildTiers(promo.prices, promo.discounts, promo.soldOut, req.lang === "en");

  const {
    school_name,
    contact_name,
    phone,
    email,
    address,
    district,
    province,
    zipcode,
    note,
    items_json,
    shipping_method,
    receipt,
    receipt_name,
    receipt_address,
    receipt_zipcode,
    receipt_tax_id,
  } = req.body;

  var renderData = {
    layout: false,
    success: false,
    errorMsg: null,
    orderId: null,
    formData: req.body,
    promoActive: promo.promoActive,
    promoEndDate: promo.promoEndDate,
    maxDiscount: promo.maxDiscount,
    tiers,
  };

  if (!school_name || !contact_name || !phone || !items_json) {
    renderData.errorMsg = req.tt("กรุณากรอกข้อมูลให้ครบถ้วน", "Please fill in every required field.");
    return res.render("preorder/index", renderData);
  }

  // Build price lookup from tiers (single source of truth)
  var PRICES_ORIG = {};
  var PRICES_FINAL = {};
  tiers.forEach(function (tier) {
    tier.items.forEach(function (item) {
      PRICES_ORIG[item.key] = item.price;
      PRICES_FINAL[item.key] = item.promoPrice;
    });
  });

   var items = {};
   try {
     items = JSON.parse(items_json);
   } catch (e) {
     items = {};
   }

   var SOLDOUT = {};
   var NAMES = {};
   tiers.forEach(function (tier) {
     tier.items.forEach(function (item) {
       SOLDOUT[item.key] = item.soldOut;
       NAMES[item.key] = item.name;
     });
   });
   var soldOutPicked = Object.keys(items).filter(function (k) {
     return SOLDOUT[k];
   });
   if (soldOutPicked.length) {
     renderData.errorMsg =
       req.tt("สินค้าต่อไปนี้หมดแล้ว: ", "These items are sold out: ") +
       soldOutPicked
         .map(function (k) {
           return NAMES[k];
         })
         .join(", ") +
       req.tt(" กรุณานำออกจากรายการ", ". Please remove them from your order.");
     return res.render("preorder/index", renderData);
   }

  var totalPrice = 0;
  var shippingFee = shipping_method === "delivery" ? 100 : 0;

  Object.keys(items).forEach(function (k) {
    var finalPrice = promo.promoActive
      ? PRICES_FINAL[k] || 0
      : PRICES_ORIG[k] || 0;
    totalPrice += finalPrice * (parseInt(items[k]) || 1);
  });

  totalPrice += shippingFee;

  try {
    const inserted = await query(
      `INSERT INTO preorders (school_name, contact_name, phone, email, address, district, province, zipcode, note, items_json, total_price, shipping_method, receipt, receipt_name, receipt_address, receipt_zipcode, receipt_tax_id, account_id)
 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING id`,
      [
        school_name.trim(),
        contact_name.trim(),
        phone.trim(),
        email ? email.trim() : null,
        address ? address.trim() : null,
        district ? district.trim() : null,
        province ? province.trim() : null,
        zipcode ? zipcode.trim() : null,
        note ? note.trim() : null,
        items_json,
        totalPrice,
        shipping_method || "pickup", // ← เพิ่มตรงนี้
        receipt || "no",
        receipt_name ? receipt_name.trim() : null,
        receipt_address ? receipt_address.trim() : null,
        receipt_zipcode ? receipt_zipcode.trim() : null,
        receipt_tax_id ? receipt_tax_id.trim() : null,
        req.account.id,
      ],
    );
    const insertedId = inserted.rows[0].id;
    // หลัง await query INSERT preorders ...
    const itemsParsed = JSON.parse(items_json || "{}");
    const itemsList = Object.entries(itemsParsed)
      .map(([k, v]) => `  - ${k} x${v}`)
      .join("\n");

    await sendLineNotify(
      `\n🛒 มี Pre-order ใหม่!\n` +
        `โรงเรียน: ${school_name}\n` +
        `ผู้ติดต่อ: ${contact_name} (${phone})\n` +
        `สินค้า:\n${itemsList}\n` +
        `ยอดรวม: ${totalPrice.toLocaleString()} บาท`,
    ).catch((err) => console.error("LINE Notify error:", err));
    const orderId = insertedId; // id from RETURNING (the old way picked the newest row — wrong when 2 people order at once)
    return res.render("preorder/index", {
      layout: false,
      success: true,
      orderId: orderId,
      errorMsg: null,
      formData: {},
      promoActive: promo.promoActive,
      promoEndDate: promo.promoEndDate,
      maxDiscount: promo.maxDiscount,
      tiers,
    });
  } catch (err) {
    console.error(err);
    renderData.errorMsg = "เกิดข้อผิดพลาด กรุณาลองใหม่อีกครั้ง";
    return res.render("preorder/index", renderData);
  }
});

async function sendLineNotify(message) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({
      to: process.env.LINE_USER_ID,
      messages: [{ type: "text", text: message }],
    });
    const options = {
      hostname: "api.line.me",
      path: "/v2/bot/message/push",
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + process.env.LINE_CHANNEL_TOKEN,
        "Content-Length": Buffer.byteLength(body),
      },
    };
    const req = https.request(options, resolve);
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}

module.exports = router;
