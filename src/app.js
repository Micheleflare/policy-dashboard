'use strict';
// Express REST API plus the static dashboard.

const express = require('express');
const path = require('node:path');
const P = require('./policies');

function createApp(db, { today = () => P.isoDate(new Date()), notify = null } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '50kb' }));
  app.use(express.static(path.join(__dirname, '..', 'public')));

  const idParam = (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) { res.status(400).json({ error: 'Invalid id' }); return null; }
    return id;
  };

  app.get('/api/summary', (req, res) => res.json(P.summary(db, today())));

  app.get('/api/policies', (req, res) => {
    const { status, line, q, limit } = req.query;
    if (status && !P.STATUSES.includes(status)) return res.status(400).json({ error: 'Invalid status' });
    if (line && !P.LINES.includes(line)) return res.status(400).json({ error: 'Invalid line' });
    res.json(P.listPolicies(db, { status, line, q: q ? String(q).slice(0, 60) : undefined, limit }));
  });

  app.get('/api/policies/:id', (req, res) => {
    const id = idParam(req, res); if (!id) return;
    const policy = P.getPolicy(db, id);
    policy ? res.json(policy) : res.status(404).json({ error: 'Not found' });
  });

  app.post('/api/policies', (req, res) => {
    const result = P.createPolicy(db, req.body || {});
    if (result.errors) return res.status(422).json({ error: 'validation_failed', fields: result.errors });
    res.status(201).json(result.policy);
  });

  app.patch('/api/policies/:id', (req, res) => {
    const id = idParam(req, res); if (!id) return;
    const result = P.setStatus(db, id, (req.body || {}).status);
    if (result.notFound) return res.status(404).json({ error: 'Not found' });
    if (result.errors) return res.status(422).json({ error: 'validation_failed', fields: result.errors });
    res.json(result.policy);
  });

  app.post('/api/policies/:id/renew', (req, res) => {
    const id = idParam(req, res); if (!id) return;
    const result = P.renewPolicy(db, id, req.body || {});
    if (result.notFound) return res.status(404).json({ error: 'Not found' });
    if (result.errors) return res.status(422).json({ error: 'validation_failed', fields: result.errors });
    res.status(201).json(result.policy);
  });

  app.get('/api/renewals', (req, res) => {
    const days = Math.min(Math.max(Number(req.query.days) || 90, 1), 365);
    res.json(P.upcomingRenewals(db, today(), days));
  });

  app.get('/api/alerts', (req, res) => res.json(P.listAlerts(db)));

  app.post('/api/alerts/run', async (req, res, next) => {
    try {
      const created = P.generateRenewalAlerts(db, today());
      if (notify && created.length) await notify(created);
      res.json({ created: created.length, alerts: created });
    } catch (err) { next(err); }
  });

  app.use((req, res) => res.status(404).json({ error: 'Not found' }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON' });
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  });
  return app;
}

module.exports = { createApp };
