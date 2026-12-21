// ============================================================================
// Counts of work waiting for an admin, shown as badges in the back-office sidebar
//   res.locals.adminCounts = { teams, payments, preorders }
//     teams      teams waiting for approval
//     payments   slips waiting to be checked
//     preorders  pre-orders waiting for confirmation
// Admins only, and only on back-office pages. Cached 30 s so it costs at most
// 3 small queries per 30 s; a failed query just hides the badge.
// ============================================================================
const { query } = require("../config/database");

const TTL_MS = 30 * 1000;
let cache = null;
let cachedAt = 0;

const BACK_OFFICE = /^\/(board|teams|scores|screen\/control|coupons)(\/|$)/;

async function count(sql) {
  try {
    const r = await query(sql, []);
    return r.rows[0] ? Number(r.rows[0].n) || 0 : 0;
  } catch (err) {
    return 0; // table missing (fresh install) → no badge
  }
}

async function getAdminCounts() {
  if (cache && Date.now() - cachedAt < TTL_MS) return cache;
  const [teams, payments, preorders] = await Promise.all([
    count("SELECT COUNT(*)::int n FROM teams WHERE status = 'pending'"),
    count("SELECT COUNT(*)::int n FROM payments WHERE status = 'pending'"),
    count("SELECT COUNT(*)::int n FROM preorders WHERE status = 'pending'"),
  ]);
  cache = { teams, payments, preorders };
  cachedAt = Date.now();
  return cache;
}

// call after an admin action that changes a count (approve a slip, a team…) to refresh at once
function clearAdminCounts() {
  cache = null;
  cachedAt = 0;
}

function adminCountsLocals(req, res, next) {
  const u = req.session && req.session.user;
  if (!u || u.role !== "admin" || !BACK_OFFICE.test(req.path)) return next();
  if (req.method !== "GET") {
    clearAdminCounts(); // an admin action may change a count → fresh numbers on the next page
    return next();
  }
  getAdminCounts()
    .then((c) => {
      res.locals.adminCounts = c;
    })
    .catch(() => {})
    .then(() => next());
}

module.exports = { adminCountsLocals, getAdminCounts, clearAdminCounts };
