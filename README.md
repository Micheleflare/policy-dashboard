# Policy Management Dashboard

![CI](https://github.com/Micheleflare/policy-dashboard/actions/workflows/ci.yml/badge.svg)
![Node](https://img.shields.io/badge/node-22.13%2B-green)
![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)

A dashboard for an insurance agent's book of business: total premium, a renewal pipeline, premium by line of coverage, retention rate, and automated alerts 60, 30 and 7 days before each policy expires. It's built on a Node.js REST API with SQL reporting.

I built it because renewals are where insurance agents win or lose clients. A missed renewal date means a lapsed policy and lost premium, and an agent with hundreds of policies needs the next 90 days in front of them every morning.

![Dashboard screenshot](docs/dashboard.png)

## Features

- **Book-of-business KPIs.** Active premium, policies, clients, premium up for renewal in the next 90 days, and retention rate (renewed vs. lapsed or cancelled terms).
- **Renewal pipeline.** Policies bucketed as overdue, 0–30, 31–60 and 61–90 days, with one-click **Renew**, which closes the old term and opens the next one-year term in a single transaction.
- **Automated renewal alerts.** A daily job flags each policy as it enters the 60-, 30- and 7-day windows and posts to Slack, Teams or any webhook. A database constraint makes alerts idempotent, so a policy is never alerted twice for the same window, even if the job runs twice or skips a day.
- **Search and filters** by client, policy number, carrier, line and status.
- **REST API** for everything the dashboard shows.

## Quick start

Requires Node.js 22.13+ (uses the built-in `node:sqlite`, so there's no database server to install).

```bash
git clone https://github.com/Micheleflare/policy-dashboard.git
cd policy-dashboard
npm install
npm run seed      # sample book of business, dated relative to today
npm start         # http://localhost:3000
```

Run the alert job daily with cron:

```bash
# weekdays at 8am
0 8 * * 1-5  cd /path/to/policy-dashboard && npm run alerts
```

Set `ALERT_WEBHOOK_URL` (see `.env.example`) to post alerts to a Slack or Teams channel. Without it, alerts print to the console.

## API

| Method | Path | Description |
| --- | --- | --- |
| GET | `/api/summary` | KPIs, renewal buckets, premium by line and carrier |
| GET | `/api/policies?q=&line=&status=` | Search and filter policies |
| GET | `/api/policies/:id` | One policy with client details |
| POST | `/api/policies` | Create a policy (validated; returns field errors with 422) |
| PATCH | `/api/policies/:id` | Change status (`active`, `renewed`, `lapsed`, `cancelled`) |
| POST | `/api/policies/:id/renew` | Renew into a new one-year term (optional new `premium_annual`) |
| GET | `/api/renewals?days=90` | Active policies expiring within N days |
| POST | `/api/alerts/run` | Generate and send any new renewal alerts |
| GET | `/api/alerts` | Alert history |

```bash
curl -X POST localhost:3000/api/policies -H "Content-Type: application/json" -d '{
  "policy_number": "HO-1001", "client_name": "Maria Lopez", "carrier": "Allstate",
  "line": "home", "premium_annual": 1840,
  "effective_date": "2026-01-20", "expiration_date": "2027-01-20"}'
```

## Data model

```
clients ──< policies ──< renewal_alerts
              │
              └── renewed_from_id → policies (links each term to the one it renewed)
```

Constraints live in the database itself: valid lines and statuses, non-negative premiums, expiration after effective date, unique policy numbers, and one alert per policy per window.

## Project layout

```
src/
  db.js                 schema and connection (node:sqlite)
  policies.js           validation, SQL queries, renewal logic, KPIs
  app.js                Express REST API
  notify.js             webhook notifier
  jobs/renewal-alerts.js  daily alert job
  jobs/seed.js          sample data
public/                 dashboard (plain HTML, CSS and JavaScript)
test/                   12 tests: business rules and full API round-trips
```

## Tests

```bash
npm test
```

CI runs on Node 22 and 24 for every push.

## Built with

Node.js, Express, SQLite and the Node test runner.

## License

MIT
