require('dotenv').config()
const express = require('express')
const expressLayouts = require('express-ejs-layouts')
const session = require('express-session')
const flash = require('connect-flash')
const methodOverride = require('method-override')
const path = require('path')
const app = express()
const { formatTime } = require("./utils/time");
app.locals.formatTime = formatTime;


// ── View engine ──────────────────────────────
app.set('view engine', 'ejs')
app.set('views', path.join(__dirname, 'views'))
app.use(expressLayouts)
app.set('layout', 'layouts/main')

// ── Static files ─────────────────────────────
app.use(express.static(path.join(__dirname, 'public')))

// ── Body parser ──────────────────────────────
app.use(express.urlencoded({ extended: true }))
app.use(express.json())

// ── Method override (PUT/DELETE from forms) ──
app.use(methodOverride('_method'))

// ── Session ──────────────────────────────────
// Store sessions in PostgreSQL (table "user_sessions" is created automatically) → restarts don't log anyone out
// Default cookie lasts 8 hours (staff); applicant accounts get 30 days on login (utils/accounts.js)
const PgSession = require("connect-pg-simple")(session)
const IS_PROD = process.env.NODE_ENV === "production"
if (IS_PROD) app.set("trust proxy", 1) // behind Railway's proxy → secure cookies / req.protocol work correctly
if (IS_PROD && !process.env.SESSION_SECRET) console.warn("⚠️  SESSION_SECRET is not set — set it before going live")
app.use(
  session({
    store: new PgSession({
      pool: require("./config/database").pool,
      tableName: "user_sessions",
      createTableIfMissing: true,
      pruneSessionInterval: 60 * 60,
    }),
    name: "rcl.sid",
    secret: process.env.SESSION_SECRET || "dev-secret",
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: {
      httpOnly: true,
      sameSite: "lax",
      secure: IS_PROD,
      maxAge: 1000 * 60 * 60 * 8,
    },
  }),
);

// ── Flash messages ───────────────────────────
app.use(flash())

// ── Global locals (ใช้ใน EJS ได้ทุกหน้า) ───
app.use((req, res, next) => {
  res.locals.user = req.session.user || null
  res.locals.success = req.flash('success')
  res.locals.error = req.flash('error')
  res.locals.currentPath = req.path
  next()
})

// งานที่รอแอดมิน (ทีมรออนุมัติ / สลิปรอตรวจ / Pre-order รอยืนยัน) → ตัวเลขบนเมนูหลังบ้าน
app.use(require("./middleware/admin-counts").adminCountsLocals);

// ข้อมูลงาน (วัน / สถานที่) สำหรับ footer กลางของหน้าสาธารณะ — แคช 60 วินาที
app.use(require("./utils/event-info").footerEventLocals);
app.use(require("./middleware/lang").langLocals); // Thai / English (?lang=en, remembered in a cookie)

// Applicant accounts: res.locals.account for the topbar on every page
app.use(require("./middleware/account").accountLocals);

const { userSync, viewerGuard } = require("./middleware/viewer");
app.use(userSync);
app.use(viewerGuard);                            


// ── Routes ───────────────────────────────────
app.use("/board/announce", require("./routes/announce"));
const survey = require("./routes/survey");
app.use("/survey", survey.publicRouter);
app.use("/board/users", require("./routes/users"));
app.use("/board/survey", survey.adminRouter);
app.use("/board/brands", require("./routes/brands").router);
app.use("/board/gallery", require("./routes/gallery").router);
app.use("/board/faq", require("./routes/faq").router);
app.use("/board/reports", require("./routes/reports"));
app.use("/board/overview", require("./routes/overview")); // admin landing page
app.use("/board/seasons", require("./routes/seasons")); // close a round / start a new one
app.use("/account", require("./routes/account"));
app.use("/my", require("./routes/my"));
app.use("/board/payments", require("./routes/payments-admin"));
require("./utils/slip-storage").devSlipRoute(app, (req, res, next) => (req.session.user || req.session.account ? next() : res.sendStatus(403)));
app.use('/', require('./routes/public'))
app.use('/auth', require('./routes/auth'))
app.use('/teams', require('./routes/teams'))
app.use('/scores', require('./routes/scores'))
app.use("/board/cert-export", require("./routes/certificate-export"));
app.use('/board', require('./routes/board'))
app.use("/certificate", require("./routes/certificate"));
app.use(require("./routes/documents"));
const coupons = require("./routes/coupons");
app.use("/coupons", coupons.staffRouter);
app.use("/board/coupons", coupons.adminRouter);
app.use("/board/badges", require("./routes/badges"));
const screen = require("./routes/screen");
app.use("/screen", screen.router);
app.use("/timer", screen.legacyTimer);
app.use("/board/judges", require("./routes/judges"));
// ── 404 ──────────────────────────────────────
app.use((req, res) => {
  res.status(404).render('404', { layout: 'layouts/public', title: 'ไม่พบหน้านี้' })
})

// ── Error handler ────────────────────────────
app.use((err, req, res, next) => {
  console.error(err.stack)
  res.status(500).render('500', { layout: 'layouts/public', title: 'เกิดข้อผิดพลาด' })
})

// ── Start ────────────────────────────────────
const PORT = process.env.PORT || 3000
app.listen(PORT, () => {
  console.log(`🤖 Robo Challenge League running on http://localhost:${PORT}`)
})


module.exports = app
