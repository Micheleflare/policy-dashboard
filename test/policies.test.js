'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../src/db');
const P = require('../src/policies');

const TODAY = '2026-12-17';
const base = (over = {}) => ({
  policy_number: 'HO-1001', client_name: 'Maria Lopez', client_email: 'maria@example.com',
  carrier: 'Allstate', line: 'home', premium_annual: 1840,
  effective_date: '2026-01-20', expiration_date: '2027-01-20', ...over,
});

test('validates required fields, dates and line', () => {
  const { errors } = P.validatePolicy({ policy_number: '!', line: 'boat', premium_annual: -1,
    effective_date: '2026-02-30', expiration_date: 'soon' });
  assert.deepEqual(Object.keys(errors).sort(),
    ['carrier', 'client_name', 'effective_date', 'expiration_date', 'line', 'policy_number', 'premium_annual']);
  assert.ok(P.validatePolicy(base({ expiration_date: '2025-01-01' })).errors.expiration_date);
});

test('creates policies, reuses clients and rejects duplicate numbers', () => {
  const db = openDb(':memory:');
  const a = P.createPolicy(db, base());
  const b = P.createPolicy(db, base({ policy_number: 'AU-2002', line: 'auto' }));
  assert.equal(a.policy.client_id, b.policy.client_id);
  assert.ok(P.createPolicy(db, base()).errors.policy_number);
});

test('buckets upcoming renewals by days left', () => {
  const db = openDb(':memory:');
  P.createPolicy(db, base({ policy_number: 'A-0001', expiration_date: '2026-12-15' }));  // overdue
  P.createPolicy(db, base({ policy_number: 'A-0002', expiration_date: '2027-01-05' }));  // 19 days
  P.createPolicy(db, base({ policy_number: 'A-0003', expiration_date: '2027-02-10' }));  // 55 days
  P.createPolicy(db, base({ policy_number: 'A-0004', expiration_date: '2027-08-01' }));  // out of range
  const r = P.upcomingRenewals(db, TODAY, 90);
  assert.deepEqual(r.map((x) => x.bucket), ['overdue', '0-30', '31-60']);
  assert.equal(r[1].days_left, 19);
});

test('alerts are created once per window and never duplicated', () => {
  const db = openDb(':memory:');
  P.createPolicy(db, base({ policy_number: 'B-0001', expiration_date: '2027-01-10' })); // 24 days -> 30
  P.createPolicy(db, base({ policy_number: 'B-0002', expiration_date: '2026-12-20' })); // 3 days -> 7
  P.createPolicy(db, base({ policy_number: 'B-0003', expiration_date: '2026-12-01' })); // past: none
  const first = P.generateRenewalAlerts(db, TODAY);
  assert.deepEqual(first.map((a) => a.window_days).sort((x, y) => x - y), [7, 30]);
  assert.equal(P.generateRenewalAlerts(db, TODAY).length, 0);
  // Two weeks later the first policy enters the 7-day window: one new alert.
  const later = P.generateRenewalAlerts(db, '2027-01-04');
  assert.deepEqual(later.map((a) => [a.policy_number, a.window_days]), [['B-0001', 7]]);
});

test('renewal closes the old term and opens a one-year term', () => {
  const db = openDb(':memory:');
  const { policy } = P.createPolicy(db, base());
  const { policy: next } = P.renewPolicy(db, policy.id, { premium_annual: 1990 });
  assert.equal(next.effective_date, '2027-01-20');
  assert.equal(next.expiration_date, '2028-01-20');
  assert.equal(next.premium_annual, 1990);
  assert.equal(next.renewed_from_id, policy.id);
  assert.equal(P.getPolicy(db, policy.id).status, 'renewed');
  assert.ok(P.renewPolicy(db, policy.id).errors.status);
});

test('failed renewal rolls back', () => {
  const db = openDb(':memory:');
  const { policy } = P.createPolicy(db, base());
  P.createPolicy(db, base({ policy_number: 'TAKEN-1', line: 'auto' }));
  const res = P.renewPolicy(db, policy.id, { policy_number: 'TAKEN-1' });
  assert.ok(res.errors);
  assert.equal(P.getPolicy(db, policy.id).status, 'active');
});

test('summary totals, retention and breakdowns', () => {
  const db = openDb(':memory:');
  P.createPolicy(db, base({ policy_number: 'S-0001', expiration_date: '2027-01-05' }));
  P.createPolicy(db, base({ policy_number: 'S-0002', line: 'auto', premium_annual: 2000, expiration_date: '2027-08-01' }));
  const old1 = P.createPolicy(db, base({ policy_number: 'S-0003', client_name: 'X',
    effective_date: '2025-01-01', expiration_date: '2026-01-01' })).policy;
  const old2 = P.createPolicy(db, base({ policy_number: 'S-0004', client_name: 'Y',
    effective_date: '2025-01-01', expiration_date: '2026-01-01' })).policy;
  P.setStatus(db, old1.id, 'renewed');
  P.setStatus(db, old2.id, 'lapsed');
  const s = P.summary(db, TODAY);
  assert.equal(s.active_policies, 2);
  assert.equal(s.active_premium, 3840);
  assert.equal(s.premium_up_for_renewal_90d, 1840);
  assert.equal(s.retention_rate, 50);
  assert.equal(s.by_line[0].line, 'auto');
});
