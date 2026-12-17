'use strict';
// Sends new renewal alerts to a webhook (Slack, Teams, Zapier, email service).
// Without ALERT_WEBHOOK_URL, alerts are printed to the console instead.

const money = (n) => `$${Number(n).toLocaleString('en-US')}`;

function formatAlert(a) {
  return `Renewal in ${a.days_left} days: ${a.client_name} · policy ${a.policy_number} · ` +
    `${money(a.premium_annual)}/yr · expires ${a.expiration_date}`;
}

function makeNotifier(url = process.env.ALERT_WEBHOOK_URL, fetchImpl = globalThis.fetch) {
  return async function notify(alerts) {
    const text = alerts.map(formatAlert).join('\n');
    if (!url) {
      console.log(text);
      return { delivered: false };
    }
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, alerts }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Alert webhook returned HTTP ${res.status}`);
    return { delivered: true };
  };
}

module.exports = { makeNotifier, formatAlert };
