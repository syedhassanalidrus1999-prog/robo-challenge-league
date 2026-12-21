// Competition rounds ("seasons"): close the current round by copying its data into an archive and
// emptying the live tables, so the next round starts clean while the old one stays viewable.
//
// Archive rows are stored as JSONB (one row per original row), so later column changes in the
// live tables never break old archives.
const { query, getClient } = require("../config/database");

// live tables that hold one round's data, in delete order (children before teams)
const ROUND_TABLES = ["scores", "coupons", "team_coupons", "survey_responses", "payments", "preorders", "teams"];

// what the admin sees for each table
const TABLE_LABEL = {
  teams: "ทีมที่สมัคร",
  scores: "คะแนน",
  payments: "สลิปชำระเงิน",
  preorders: "คำสั่งซื้อ Pre-order",
  coupons: "คูปองอาหาร (รายคน)",
  team_coupons: "คูปองอาหาร (รายทีม)",
  survey_responses: "แบบประเมิน",
};

// settings that only make sense for one round: cleared (or switched off) when a round closes
const ROUND_SETTINGS_OFF = { survey_open: "0", promo_active: "0" };

let ready = null;
function ensureSeasonTables() {
  if (!ready) {
    ready = (async () => {
      await query(`
        CREATE TABLE IF NOT EXISTS season_archive (
          label      VARCHAR(60) PRIMARY KEY,
          closed_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          closed_by  VARCHAR(120),
          counts     JSONB NOT NULL DEFAULT '{}'::jsonb,
          summary    JSONB NOT NULL DEFAULT '{}'::jsonb,
          purged_at  TIMESTAMPTZ
        )`);
      await query(`
        CREATE TABLE IF NOT EXISTS season_archive_rows (
          id      BIGSERIAL PRIMARY KEY,
          season  VARCHAR(60) NOT NULL REFERENCES season_archive(label) ON DELETE CASCADE,
          tbl     VARCHAR(40) NOT NULL,
          data    JSONB NOT NULL
        )`);
      await query("CREATE INDEX IF NOT EXISTS season_archive_rows_season_tbl ON season_archive_rows (season, tbl)");
    })().catch((e) => {
      ready = null;
      throw e;
    });
  }
  return ready;
}

// which of the round tables exist in this database (an older DB may lack some)
async function existingTables(db = { query }) {
  const r = await db.query(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name = ANY($1)",
    [ROUND_TABLES],
  );
  const have = new Set(r.rows.map((x) => x.table_name));
  return ROUND_TABLES.filter((t) => have.has(t));
}

// row counts of the current (live) round
async function currentCounts() {
  const tables = await existingTables();
  const counts = {};
  for (const t of tables) counts[t] = (await query(`SELECT COUNT(*)::int AS n FROM ${t}`)).rows[0].n;
  return counts;
}

// things still open in the current round, shown as a warning before closing
async function openItems() {
  const one = async (sql) => {
    try {
      return (await query(sql)).rows[0].n;
    } catch (e) {
      return 0;
    }
  };
  return {
    teamsPending: await one("SELECT COUNT(*)::int AS n FROM teams WHERE status = 'pending'"),
    paymentsPending: await one("SELECT COUNT(*)::int AS n FROM payments WHERE status = 'pending'"),
    preordersOpen: await one(
      "SELECT COUNT(*)::int AS n FROM preorders WHERE COALESCE(status,'pending') IN ('pending','confirmed')",
    ),
  };
}

// a short summary kept with the archive (survives a later personal-data purge)
async function buildSummary(db) {
  const s = {};
  const r1 = await db.query(
    "SELECT tier::text AS tier, status::text AS status, COUNT(*)::int AS n FROM teams GROUP BY tier, status",
  );
  s.teams = r1.rows;
  try {
    const r2 = await db.query(
      "SELECT COALESCE(SUM(amount),0)::numeric AS total, COUNT(*)::int AS n FROM payments WHERE status = 'approved'",
    );
    s.paymentsApproved = { total: Number(r2.rows[0].total), n: r2.rows[0].n };
  } catch (e) {}
  try {
    const r3 = await db.query(
      "SELECT COALESCE(SUM(total_price),0)::numeric AS total, COUNT(*)::int AS n FROM preorders WHERE COALESCE(status,'') <> 'cancelled'",
    );
    s.preorders = { total: Number(r3.rows[0].total), n: r3.rows[0].n };
  } catch (e) {}
  const r4 = await db.query("SELECT MIN(created_at) AS first, MAX(created_at) AS last FROM teams");
  s.firstTeamAt = r4.rows[0].first;
  s.lastTeamAt = r4.rows[0].last;
  return s;
}

function cleanLabel(v) {
  return String(v || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
}

// close the round: archive every round table, then empty them — all in one transaction
async function closeSeason(label, closedBy, opts = {}) {
  label = cleanLabel(label);
  if (!label) throw new Error("ต้องตั้งชื่อรอบ");
  await ensureSeasonTables();
  const db = await getClient();
  try {
    await db.query("BEGIN");
    const tables = await existingTables(db);
    // block other writes to these tables while we copy and clear them
    await db.query(`LOCK TABLE ${tables.join(", ")} IN SHARE ROW EXCLUSIVE MODE`);
    const dup = await db.query("SELECT 1 FROM season_archive WHERE label = $1", [label]);
    if (dup.rows.length) throw new Error("มีรอบชื่อ “" + label + "” อยู่แล้ว กรุณาใช้ชื่ออื่น");

    const summary = await buildSummary(db);
    await db.query("INSERT INTO season_archive (label, closed_by, summary) VALUES ($1, $2, $3)", [label, closedBy || null, summary]);
    const counts = {};
    for (const t of tables) {
      const r = await db.query(
        `INSERT INTO season_archive_rows (season, tbl, data) SELECT $1, $2, to_jsonb(x) FROM ${t} x`,
        [label, t],
      );
      counts[t] = r.rowCount;
    }
    if (!counts.teams && !counts.preorders && !counts.payments) throw new Error("รอบนี้ยังไม่มีข้อมูลให้ปิด");

    for (const t of tables) await db.query(`DELETE FROM ${t}`);
    await db.query("UPDATE season_archive SET counts = $2 WHERE label = $1", [label, counts]);

    if (opts.resetSettings) {
      for (const [k, v] of Object.entries(ROUND_SETTINGS_OFF)) {
        await db.query("INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = $2", [k, v]);
      }
      // dates of the old round: cleared so the site doesn't show last year's dates as "open"
      await db.query(
        "DELETE FROM settings WHERE key IN ('registration_open_date','registration_close_date','event_date','event_date_end','promo_end_date','coupon_days')",
      );
    }
    await db.query("COMMIT");
    try {
      require("./event-info").clearEventInfoCache();
    } catch (e) {}
    return { label, counts };
  } catch (e) {
    await db.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    db.release();
  }
}

async function listSeasons() {
  await ensureSeasonTables();
  return (await query("SELECT * FROM season_archive ORDER BY closed_at DESC")).rows;
}

async function getSeason(label) {
  await ensureSeasonTables();
  return (await query("SELECT * FROM season_archive WHERE label = $1", [label])).rows[0] || null;
}

async function seasonRows(label, tbl) {
  const r = await query("SELECT data FROM season_archive_rows WHERE season = $1 AND tbl = $2 ORDER BY id", [label, tbl]);
  return r.rows.map((x) => x.data);
}

// every row of the current round (for a backup download before closing)
async function currentBackup() {
  const tables = await existingTables();
  const out = {};
  for (const t of tables) out[t] = (await query(`SELECT * FROM ${t}`)).rows;
  return out;
}

async function archivedBackup(label) {
  const r = await query("SELECT tbl, data FROM season_archive_rows WHERE season = $1 ORDER BY tbl, id", [label]);
  const out = {};
  r.rows.forEach((x) => (out[x.tbl] = out[x.tbl] || []).push(x.data));
  return out;
}

// personal-data fields removed by "purge" (contact details, birth dates, addresses, tax ids).
// Team names, institutions, student names and scores stay, so results remain on record.
const PII_FIELDS = {
  teams: ["phone", "coach_email", "student_1_dob", "student_2_dob", "student_3_dob", "members", "note"],
  preorders: ["contact_name", "phone", "email", "address", "district", "zipcode", "receipt_name", "receipt_address", "receipt_zipcode", "receipt_tax_id", "tracking_no", "note"],
  payments: ["slip_public_id", "slip_format", "reject_reason"],
  survey_responses: ["phone", "respondent_name", "suggestion"],
  coupons: ["holder_name"],
};

async function purgeSeasonPII(label) {
  await ensureSeasonTables();
  const db = await getClient();
  try {
    await db.query("BEGIN");
    for (const [tbl, fields] of Object.entries(PII_FIELDS)) {
      await db.query("UPDATE season_archive_rows SET data = data - $3::text[] WHERE season = $1 AND tbl = $2", [label, tbl, fields]);
    }
    await db.query("UPDATE season_archive SET purged_at = NOW() WHERE label = $1", [label]);
    await db.query("COMMIT");
  } catch (e) {
    await db.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    db.release();
  }
}

module.exports = {
  ROUND_TABLES,
  TABLE_LABEL,
  PII_FIELDS,
  ensureSeasonTables,
  currentCounts,
  openItems,
  closeSeason,
  listSeasons,
  getSeason,
  seasonRows,
  currentBackup,
  archivedBackup,
  purgeSeasonPII,
  cleanLabel,
};
