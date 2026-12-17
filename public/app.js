'use strict';

const LINES = ['auto', 'home', 'renters', 'life', 'health', 'commercial', 'umbrella'];
const $ = (id) => document.getElementById(id);
const money = (n) => '$' + Number(n || 0).toLocaleString('en-US');
const fmtDate = (s) => new Date(s + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

// Build table cells with textContent only: data never becomes HTML.
function row(cells) {
  const tr = document.createElement('tr');
  for (const c of cells) {
    const td = document.createElement('td');
    if (c instanceof Node) td.append(c);
    else td.textContent = c ?? '';
    if (typeof c === 'string' && c.startsWith('$')) td.className = 'num';
    tr.append(td);
  }
  return tr;
}
function pill(text, cls) {
  const s = document.createElement('span');
  s.className = `pill ${cls}`;
  s.textContent = text;
  return s;
}
function emptyRow(tbody, cols, text) {
  const tr = document.createElement('tr');
  const td = document.createElement('td');
  td.colSpan = cols; td.className = 'empty'; td.textContent = text;
  tr.append(td); tbody.replaceChildren(tr);
}
function toast(msg) {
  const t = $('toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, 5000);
}
async function api(path, opts) {
  const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...opts });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
  return body;
}

async function loadSummary() {
  const s = await api('/api/summary');
  $('asof').textContent = 'As of ' + fmtDate(s.as_of);
  $('k-premium').textContent = money(s.active_premium);
  $('k-policies').textContent = s.active_policies;
  $('k-clients').textContent = s.clients;
  $('k-renew').textContent = money(s.premium_up_for_renewal_90d);
  $('k-retention').textContent = s.retention_rate == null ? '—' : s.retention_rate + '%';

  const labels = { overdue: 'Overdue', '0-30': '0–30 days', '31-60': '31–60 days', '61-90': '61–90 days' };
  $('buckets').replaceChildren(...Object.entries(labels).map(([k, label]) => {
    const d = document.createElement('div');
    d.className = 'bucket ' + (k === 'overdue' ? 'b-over' : k === '0-30' ? 'b-soon' : '');
    const n = document.createElement('span'); n.textContent = s.renewal_buckets[k];
    d.append(n, label);
    return d;
  }));

  const max = Math.max(1, ...s.by_line.map((l) => l.premium));
  $('by-line').replaceChildren(...s.by_line.map((l) => {
    const d = document.createElement('div'); d.className = 'bar-row';
    const name = document.createElement('span'); name.className = 'bar-label'; name.textContent = l.line;
    const track = document.createElement('div'); track.className = 'bar-track';
    const fill = document.createElement('div'); fill.className = 'bar-fill';
    fill.style.width = (l.premium / max) * 100 + '%';
    track.append(fill);
    const val = document.createElement('span'); val.className = 'bar-val'; val.textContent = money(l.premium);
    d.append(name, track, val);
    return d;
  }));
}

async function renew(p) {
  const input = prompt(`Renew ${p.policy_number} for ${p.client_name}.\nNew annual premium:`, p.premium_annual);
  if (input === null) return;
  try {
    const np = await api(`/api/policies/${p.id}/renew`, {
      method: 'POST', body: JSON.stringify({ premium_annual: Number(String(input).replace(/[$,]/g, '')) }),
    });
    toast(`Renewed: new policy ${np.policy_number} through ${fmtDate(np.expiration_date)}`);
    refresh();
  } catch (e) { toast('Could not renew: ' + e.message); }
}

async function loadRenewals() {
  const list = await api('/api/renewals?days=90');
  const tbody = $('renewals');
  if (!list.length) return emptyRow(tbody, 8, 'No renewals due in the next 90 days.');
  tbody.replaceChildren(...list.map((p) => {
    const btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'small'; btn.textContent = 'Renew';
    btn.addEventListener('click', () => renew(p));
    const days = p.days_left < 0 ? pill(`${-p.days_left} overdue`, 'over')
      : pill(`${p.days_left} days`, p.days_left <= 30 ? 'soon' : 'ok');
    return row([fmtDate(p.expiration_date), p.client_name, p.policy_number, p.line, p.carrier,
      money(p.premium_annual), days, btn]);
  }));
}

async function loadPolicies() {
  const params = new URLSearchParams(new FormData($('filters')));
  for (const [k, v] of [...params]) if (!v) params.delete(k);
  const list = await api('/api/policies?' + params);
  const tbody = $('policies');
  if (!list.length) return emptyRow(tbody, 8, 'No policies match.');
  tbody.replaceChildren(...list.map((p) => row([p.policy_number, p.client_name, p.line, p.carrier,
    money(p.premium_annual), fmtDate(p.effective_date), fmtDate(p.expiration_date), pill(p.status, p.status)])));
}

function refresh() {
  return Promise.all([loadSummary(), loadRenewals(), loadPolicies()])
    .catch((e) => toast('Could not load data: ' + e.message));
}

for (const l of LINES) $('line').append(new Option(l, l));
let debounce;
$('filters').addEventListener('input', () => { clearTimeout(debounce); debounce = setTimeout(loadPolicies, 200); });
$('filters').addEventListener('submit', (e) => e.preventDefault());
$('run-alerts').addEventListener('click', async () => {
  try {
    const r = await api('/api/alerts/run', { method: 'POST' });
    toast(r.created ? `Created ${r.created} renewal alert(s).` : 'No new alerts: everyone due has already been flagged.');
  } catch (e) { toast('Alert run failed: ' + e.message); }
});
refresh();
