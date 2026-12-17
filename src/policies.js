'use strict';
// Business logic: policy validation, queries, portfolio summary and renewal alerts.

const LINES = ['auto', 'home', 'renters', 'life', 'health', 'commercial', 'umbrella'];
const STATUSES = ['active', 'renewed', 'lapsed', 'cancelled'];
const ALERT_WINDOWS = [60, 30, 7];
const DAY = 86_400_000;

const isoDate = (d) => d.toISOString().slice(0, 10);
const parseDate = (s) => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || isoDate(d) !== s ? null : d;
};
const daysBetween = (from, to) => Math.round((parseDate(to) - parseDate(from)) / DAY);

function validatePolicy(input) {
  const errors = {};
  const p = {
    policy_number: String(input.policy_number ?? '').trim().toUpperCase(),
    client_name: String(input.client_name ?? '').trim(),
    client_email: String(input.client_email ?? '').trim().toLowerCase() || null,
    client_phone: String(input.client_phone ?? '').trim() || null,
    carrier: String(input.carrier ?? '').trim(),
    line: String(input.line ?? '').trim().toLowerCase(),
    premium_annual: Number(input.premium_annual),
    effective_date: String(input.effective_date ?? ''),
    expiration_date: String(input.expiration_date ?? ''),
  };
  if (!/^[A-Z0-9-]{4,30}$/.test(p.policy_number)) errors.policy_number = 'Use 4-30 letters, numbers or dashes.';
  if (!p.client_name) errors.client_name = 'Required.';
  if (p.client_email && !/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(p.client_email)) errors.client_email = 'Invalid email.';
  if (!p.carrier) errors.carrier = 'Required.';
  if (!LINES.includes(p.line)) errors.line = `Must be one of: ${LINES.join(', ')}.`;
  if (!Number.isFinite(p.premium_annual) || p.premium_annual < 0 || p.premium_annual > 10_000_000) {
    errors.premium_annual = 'Enter a premium between 0 and 10,000,000.';
  } else {
    p.premium_annual = Math.round(p.premium_annual);
  }
  if (!parseDate(p.effective_date)) errors.effective_date = 'Use YYYY-MM-DD.';
  if (!parseDate(p.expiration_date)) errors.expiration_date = 'Use YYYY-MM-DD.';
  else if (parseDate(p.effective_date) && p.expiration_date <= p.effective_date) {
    errors.expiration_date = 'Must be after the effective date.';
  }
  return { policy: p, errors };
}

function createPolicy(db, input, renewedFromId = null) {
  const { policy: p, errors } = validatePolicy(input);
  if (Object.keys(errors).length) return { errors };
  if (db.prepare('SELECT 1 FROM policies WHERE policy_number = ?').get(p.policy_number)) {
    return { errors: { policy_number: 'A policy with this number already exists.' } };
  }
  let client = db.prepare('SELECT id FROM clients WHERE name = ? AND IFNULL(email, \'\') = IFNULL(?, \'\')')
    .get(p.client_name, p.client_email);
  if (!client) {
    const r = db.prepare('INSERT INTO clients (name, email, phone) VALUES (?, ?, ?)')
      .run(p.client_name, p.client_email, p.client_phone);
    client = { id: Number(r.lastInsertRowid) };
  }
  const r = db.prepare(`INSERT INTO policies
      (policy_number, client_id, carrier, line, premium_annual, effective_date, expiration_date, renewed_from_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(p.policy_number, client.id, p.carrier, p.line, p.premium_annual,
      p.effective_date, p.expiration_date, renewedFromId);
  return { policy: getPolicy(db, Number(r.lastInsertRowid)) };
}

const SELECT = `SELECT p.*, c.name AS client_name, c.email AS client_email, c.phone AS client_phone
                FROM policies p JOIN clients c ON c.id = p.client_id`;

function getPolicy(db, id) {
  return db.prepare(`${SELECT} WHERE p.id = ?`).get(id) ?? null;
}

function listPolicies(db, { status, line, q, limit = 200 } = {}) {
  const where = [];
  const args = [];
  if (status) { where.push('p.status = ?'); args.push(status); }
  if (line) { where.push('p.line = ?'); args.push(line); }
  if (q) {
    where.push('(p.policy_number LIKE ? OR c.name LIKE ? OR p.carrier LIKE ?)');
    const like = `%${q}%`;
    args.push(like, like, like);
  }
  const sql = `${SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
               ORDER BY p.expiration_date ASC LIMIT ?`;
  return db.prepare(sql).all(...args, Math.min(Number(limit) || 200, 1000));
}

function upcomingRenewals(db, today, days = 90) {
  const end = isoDate(new Date(parseDate(today).getTime() + days * DAY));
  return db.prepare(`${SELECT} WHERE p.status = 'active' AND p.expiration_date <= ?
                     ORDER BY p.expiration_date ASC`).all(end)
    .map((p) => {
      const daysLeft = daysBetween(today, p.expiration_date);
      const bucket = daysLeft < 0 ? 'overdue' : daysLeft <= 30 ? '0-30' : daysLeft <= 60 ? '31-60' : '61-90';
      return { ...p, days_left: daysLeft, bucket };
    });
}

/**
 * Create alerts for policies entering a 60/30/7-day window. Idempotent: the
 * UNIQUE(policy_id, window_days) constraint means running it twice a day,
 * or after a missed day, never double-alerts.
 */
function generateRenewalAlerts(db, today) {
  const created = [];
  const insert = db.prepare('INSERT OR IGNORE INTO renewal_alerts (policy_id, window_days) VALUES (?, ?)');
  for (const p of upcomingRenewals(db, today, Math.max(...ALERT_WINDOWS))) {
    if (p.days_left < 0) continue;
    const window = ALERT_WINDOWS.filter((w) => p.days_left <= w).sort((a, b) => a - b)[0];
    const r = insert.run(p.id, window);
    if (r.changes) created.push({ policy_id: p.id, policy_number: p.policy_number,
      client_name: p.client_name, window_days: window, days_left: p.days_left,
      expiration_date: p.expiration_date, premium_annual: p.premium_annual });
  }
  return created;
}

function listAlerts(db, limit = 100) {
  return db.prepare(`SELECT a.*, p.policy_number, p.expiration_date, p.premium_annual, c.name AS client_name
                     FROM renewal_alerts a JOIN policies p ON p.id = a.policy_id
                     JOIN clients c ON c.id = p.client_id ORDER BY a.id DESC LIMIT ?`).all(limit);
}

function setStatus(db, id, status) {
  if (!STATUSES.includes(status)) return { errors: { status: `Must be one of: ${STATUSES.join(', ')}.` } };
  const r = db.prepare('UPDATE policies SET status = ? WHERE id = ?').run(status, id);
  return r.changes ? { policy: getPolicy(db, id) } : { notFound: true };
}

/** Renew: mark the old term renewed and create the next one-year term. */
function renewPolicy(db, id, { premium_annual, policy_number } = {}) {
  const old = getPolicy(db, id);
  if (!old) return { notFound: true };
  if (old.status !== 'active') return { errors: { status: 'Only active policies can be renewed.' } };
  const start = parseDate(old.expiration_date);
  const end = new Date(start);
  end.setUTCFullYear(end.getUTCFullYear() + 1);
  db.exec('BEGIN');
  try {
    const result = createPolicy(db, {
      policy_number: policy_number || `${old.policy_number}-R${isoDate(start).slice(0, 4)}`,
      client_name: old.client_name, client_email: old.client_email, client_phone: old.client_phone,
      carrier: old.carrier, line: old.line,
      premium_annual: premium_annual ?? old.premium_annual,
      effective_date: isoDate(start), expiration_date: isoDate(end),
    }, old.id);
    if (result.errors) { db.exec('ROLLBACK'); return result; }
    db.prepare("UPDATE policies SET status = 'renewed' WHERE id = ?").run(old.id);
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function summary(db, today) {
  const totals = db.prepare(`SELECT COUNT(*) AS active_policies,
                                    COALESCE(SUM(premium_annual), 0) AS active_premium,
                                    COUNT(DISTINCT client_id) AS clients
                             FROM policies WHERE status = 'active'`).get();
  const byLine = db.prepare(`SELECT line, COUNT(*) AS policies, SUM(premium_annual) AS premium
                             FROM policies WHERE status = 'active' GROUP BY line ORDER BY premium DESC`).all();
  const byCarrier = db.prepare(`SELECT carrier, COUNT(*) AS policies, SUM(premium_annual) AS premium
                                FROM policies WHERE status = 'active' GROUP BY carrier ORDER BY premium DESC`).all();
  // Retention: of terms that reached expiration, how many renewed (vs lapsed/cancelled)?
  const closed = db.prepare(`SELECT SUM(status = 'renewed') AS renewed,
                                    SUM(status IN ('lapsed','cancelled')) AS lost
                             FROM policies WHERE status <> 'active'`).get();
  const renewed = Number(closed.renewed || 0);
  const lost = Number(closed.lost || 0);
  const renewals = upcomingRenewals(db, today, 90);
  const buckets = { overdue: 0, '0-30': 0, '31-60': 0, '61-90': 0 };
  for (const r of renewals) buckets[r.bucket] += 1;
  return {
    as_of: today,
    ...totals,
    premium_up_for_renewal_90d: renewals.filter((r) => r.days_left >= 0)
      .reduce((s, r) => s + r.premium_annual, 0),
    retention_rate: renewed + lost ? Math.round((renewed / (renewed + lost)) * 1000) / 10 : null,
    renewal_buckets: buckets,
    by_line: byLine,
    by_carrier: byCarrier,
  };
}

module.exports = {
  LINES, STATUSES, ALERT_WINDOWS, isoDate, parseDate, validatePolicy, createPolicy, getPolicy,
  listPolicies, upcomingRenewals, generateRenewalAlerts, listAlerts, setStatus, renewPolicy, summary,
};
