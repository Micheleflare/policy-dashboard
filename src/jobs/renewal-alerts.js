'use strict';
// Daily job: create 60/30/7-day renewal alerts and send them.
// Schedule with cron, e.g.  0 8 * * 1-5  npm run alerts

const { openDb } = require('../db');
const { generateRenewalAlerts, isoDate } = require('../policies');
const { makeNotifier } = require('../notify');

async function main() {
  const db = openDb();
  const alerts = generateRenewalAlerts(db, isoDate(new Date()));
  if (!alerts.length) {
    console.log('No new renewal alerts today.');
    return;
  }
  await makeNotifier()(alerts);
  console.log(`Sent ${alerts.length} renewal alert(s).`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
