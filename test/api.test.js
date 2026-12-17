'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../src/db');
const { createApp } = require('../src/app');
const { makeNotifier, formatAlert } = require('../src/notify');

const policy = (over = {}) => ({
  policy_number: 'HO-1001', client_name: 'Maria Lopez', carrier: 'Allstate', line: 'home',
  premium_annual: 1840, effective_date: '2026-01-10', expiration_date: '2027-01-10', ...over,
});

async function withServer(fn, opts = {}) {
  const sent = [];
  const app = createApp(openDb(':memory:'), {
    today: () => '2026-12-17', notify: async (alerts) => { sent.push(...alerts); }, ...opts,
  });
  const server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, body) => {
    const res = await fetch(base + path, {
      method, headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  try { await fn(call, sent); } finally { server.close(); }
}

test('create, list, filter and fetch policies', () => withServer(async (call) => {
  const created = await call('POST', '/api/policies', policy());
  assert.equal(created.status, 201);
  await call('POST', '/api/policies', policy({ policy_number: 'AU-2', line: 'auto', client_name: 'Ana Rossi' }));
  assert.equal((await call('GET', '/api/policies')).body.length, 2);
  assert.equal((await call('GET', '/api/policies?line=auto')).body[0].client_name, 'Ana Rossi');
  assert.equal((await call('GET', '/api/policies?q=maria')).body.length, 1);
  assert.equal((await call('GET', `/api/policies/${created.body.id}`)).body.policy_number, 'HO-1001');
}));

test('validation and bad input return clear errors', () => withServer(async (call) => {
  const bad = await call('POST', '/api/policies', { line: 'boat' });
  assert.equal(bad.status, 422);
  assert.ok(bad.body.fields.line);
  assert.equal((await call('GET', '/api/policies?status=nope')).status, 400);
  assert.equal((await call('GET', '/api/policies/abc')).status, 400);
  assert.equal((await call('GET', '/api/policies/999')).status, 404);
  assert.equal((await call('POST', '/api/policies', '{not json')).status, 400);
}));

test('renewals, alerts and renew flow', () => withServer(async (call, sent) => {
  const { body: p } = await call('POST', '/api/policies', policy());
  const renewals = await call('GET', '/api/renewals?days=30');
  assert.equal(renewals.body[0].days_left, 24);
  const run = await call('POST', '/api/alerts/run');
  assert.equal(run.body.created, 1);
  assert.equal(sent.length, 1);
  assert.equal((await call('POST', '/api/alerts/run')).body.created, 0);
  assert.equal((await call('GET', '/api/alerts')).body.length, 1);
  const renewed = await call('POST', `/api/policies/${p.id}/renew`, { premium_annual: 1900 });
  assert.equal(renewed.status, 201);
  assert.equal(renewed.body.expiration_date, '2028-01-10');
  const summary = await call('GET', '/api/summary');
  assert.equal(summary.body.active_premium, 1900);
  assert.equal(summary.body.retention_rate, 100);
}));

test('status updates', () => withServer(async (call) => {
  const { body: p } = await call('POST', '/api/policies', policy());
  assert.equal((await call('PATCH', `/api/policies/${p.id}`, { status: 'cancelled' })).body.status, 'cancelled');
  assert.equal((await call('PATCH', `/api/policies/${p.id}`, { status: 'gone' })).status, 422);
}));

test('notifier posts to the webhook and formats alerts', async () => {
  const calls = [];
  const fetchImpl = async (url, opts) => { calls.push([url, JSON.parse(opts.body)]); return { ok: true }; };
  const alert = { days_left: 7, client_name: 'Maria Lopez', policy_number: 'HO-1001',
    premium_annual: 1840, expiration_date: '2026-12-24' };
  await makeNotifier('https://hooks.example/x', fetchImpl)([alert]);
  assert.equal(calls[0][0], 'https://hooks.example/x');
  assert.match(formatAlert(alert), /Renewal in 7 days: Maria Lopez · policy HO-1001 · \$1,840\/yr/);
  const failing = makeNotifier('https://hooks.example/x', async () => ({ ok: false, status: 500 }));
  await assert.rejects(failing([alert]), /HTTP 500/);
});
