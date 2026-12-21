// ============================================================================
// Site language (Thai / English) for the public pages
//   ?lang=en or ?lang=th  → switches and remembers the choice in a cookie (1 year)
//   otherwise             → the cookie, else Thai
//
// View locals:
//   lang          'th' | 'en'
//   isEn          true in English
//   tt(th, en)    picks the text for the current language: tt('หน้าหลัก', 'Home')
//   dateLocale    'th-TH' | 'en-GB' for toLocaleDateString
//   langHref      { th, en }: this page's URL in each language (for the switch)
//   trTier(text)  English for the tier age / robot texts set in /board/settings
//   req.tt        the same picker, for messages built in routes (flash, errors)
//
// Pages translated so far pass i18n: true to the topbar; the switch also shows on
// any page while English is on, so a visitor can always switch back.
// ============================================================================

const LANGS = ["th", "en"];
const COOKIE = "rcl_lang";
const YEAR_MS = 365 * 24 * 60 * 60 * 1000;

function readCookie(req, name) {
  const raw = req.headers.cookie || "";
  for (const part of raw.split(";")) {
    const i = part.indexOf("=");
    if (i > -1 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

// this page's URL with ?lang= set (other query values kept)
function hrefFor(req, lang) {
  const u = new URL(req.originalUrl || "/", "http://x");
  u.searchParams.set("lang", lang);
  return u.pathname + u.search;
}

// tier texts are typed in Thai in /board/settings — translate the usual patterns, keep anything else as typed
function trTier(text) {
  let s = String(text == null ? "" : text).trim();
  if (!s) return s;
  s = s
    .replace(/^ไม่จำกัดประเภทหุ่นยนต์$/, "Any type of robot")
    .replace(/^หุ่นยนต์\s*/, "")
    .replace(/ไม่เกิน\s*(\d+)\s*ปี/, "Up to $1 years old")
    .replace(/(\d+)\s*[-–]\s*(\d+)\s*ปี/, "$1–$2 years old")
    .replace(/(\d+)\s*ปีขึ้นไป/, "$1 years and older")
    .replace(/ไม่จำกัด/, "Any");
  return s;
}

function langLocals(req, res, next) {
  let lang = req.query && LANGS.includes(req.query.lang) ? req.query.lang : null;
  if (lang) {
    res.cookie(COOKIE, lang, { maxAge: YEAR_MS, sameSite: "lax", httpOnly: true, secure: req.secure });
  } else {
    const c = readCookie(req, COOKIE);
    lang = LANGS.includes(c) ? c : "th";
  }
  const isEn = lang === "en";
  res.locals.lang = lang;
  res.locals.isEn = isEn;
  res.locals.tt = (th, en) => (isEn && en != null ? en : th);
  res.locals.dateLocale = isEn ? "en-GB" : "th-TH";
  res.locals.langHref = { th: hrefFor(req, "th"), en: hrefFor(req, "en") };
  res.locals.trTier = isEn ? trTier : (s) => s;
  req.lang = lang;
  req.tt = res.locals.tt; // for flash messages written in routes: req.flash('error', req.tt('...', '...'))
  next();
}

module.exports = { langLocals, trTier, LANGS };
