'use strict';
// Loads a realistic sample book of business, with dates relative to today.

const { openDb } = require('../db');
const { createPolicy, setStatus, isoDate } = require('../policies');

const DAY = 86_400_000;
const shift = (days) => isoDate(new Date(Date.now() + days * DAY));

const CLIENTS = [
  ['Maria Lopez', 'maria@example.com', 'home', 'Allstate', 1840],
  ['Maria Lopez', 'maria@example.com', 'auto', 'Allstate', 2260],
  ['James Okafor', 'james@example.com', 'commercial', 'Travelers', 8400],
  ['Ana Rossi', 'ana@example.com', 'renters', 'Lemonade', 240],
  ['David Chen', 'david@example.com', 'life', 'Prudential', 1150],
  ['Sofia Russo', 'sofia@example.com', 'auto', 'Progressive', 1980],
  ['Kevin Brooks', 'kevin@example.com', 'home', 'State Farm', 2410],
  ['Lopez Bakery LLC', 'ops@lopezbakery.com', 'commercial', 'Hartford', 5600],
  ['Priya Patel', 'priya@example.com', 'health', 'Aetna', 6200],
  ['Tom Walsh', 'tom@example.com', 'umbrella', 'Allstate', 390],
  ['Grace Kim', 'grace@example.com', 'auto', 'GEICO', 1720],
  ['Nina Alvarez', 'nina@example.com', 'home', 'Travelers', 2050],
];
const EXPIRES_IN = [5, 18, 26, 41, 55, 72, 88, 120, 160, 210, 300, -3];

function main() {
  const db = openDb();
  CLIENTS.forEach(([name, email, line, carrier, premium], i) => {
    const exp = shift(EXPIRES_IN[i]);
    const eff = isoDate(new Date(new Date(`${exp}T00:00:00Z`).getTime() - 365 * DAY));
    const res = createPolicy(db, {
      policy_number: `${line.slice(0, 2).toUpperCase()}-${10230 + i}`,
      client_name: name, client_email: email, carrier, line, premium_annual: premium,
      effective_date: eff, expiration_date: exp,
    });
    if (res.errors) console.log(`skipped ${name}: ${JSON.stringify(res.errors)}`);
  });
  // A little history so the retention rate has something to measure.
  for (let i = 0; i < 6; i += 1) {
    const res = createPolicy(db, {
      policy_number: `HX-${9000 + i}`, client_name: `Past Client ${i + 1}`, carrier: 'Allstate',
      line: i % 2 ? 'auto' : 'home', premium_annual: 1500 + i * 120,
      effective_date: shift(-400 - i), expiration_date: shift(-35 - i),
    });
    if (res.policy) setStatus(db, res.policy.id, i === 5 ? 'lapsed' : 'renewed');
  }
  console.log('Sample data loaded.');
}

main();
