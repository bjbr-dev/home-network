// The Mortgage tab: what's been paid, what's expected, and a plan to edit.
// app.js passes in its helpers; the axes and tooltip are the Returns tab's.
// Every figure is worked out by src/mortgage.js: an edit sends it the new plan.
import { addHover, frame, headRow, labelMonths, legendItem, tipRow } from './returns.js';

const NEXT_MONTHS = 36;
const LINES = [
  ['balance', 'Loan balance', 'var(--s1)'],
  ['totalPrincipal', 'Total principal paid', 'var(--s3)'],
  ['totalInterest', 'Total interest paid', 'var(--s2)'],
];
const COLUMNS = ['Month', 'Interest rate', 'Payment', 'Overpayment', 'Interest', 'Principal', 'Balance', 'Total interest', 'Total principal'];

const exact = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' });
const pounds = (pence) => exact.format(pence / 100);
const plain = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 2 });

let latest = null; // { data, view, h }, for the handlers below
let saving = Promise.resolve();

export function renderMortgage(data, view, h) {
  latest = { data, view, h };
  renderSummary(data, h);
  h.$('mortgage-legend').replaceChildren(...LINES.map(([, name, colour]) => legendItem(name, colour, h)));
  renderChart(data, h);
  renderRegular(data, h);
  renderAllowances(data, h);
  renderMove(data, h);
  renderTable(data, view, h);
}

/* ---------- Saving ---------- */

/** Saves a change to the plan. One at a time, so each builds on the last. */
function save(change) {
  saving = saving.then(async () => {
    const { $ } = latest.h;
    const plan = structuredClone(latest.data.plan);
    change(plan);
    try {
      const res = await fetch('/api/mortgage-plan', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(plan),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? res.statusText);
      $('mortgage-error').hidden = true;
      latest.data = body;
      latest.h.update(body);
    } catch (err) {
      $('mortgage-error').textContent = `Couldn't save that change: ${err.message}`;
      $('mortgage-error').hidden = false;
    }
  });
}

/**
 * A number box. `onValue` gets the number, or null when it's cleared. Setting
 * it never touches the box being typed in.
 */
function numberInput(label, onValue, { el }, cls = '') {
  const input = el('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', class: `num ${cls}`, 'aria-label': label });
  input.addEventListener('change', () => {
    const text = input.value.replace(/[£,%\s]/g, '');
    const value = text === '' ? null : Number(text);
    const bad = value !== null && !(value >= 0);
    input.setAttribute('aria-invalid', String(bad));
    if (!bad) onValue(value);
  });
  return input;
}
function fill(input, value, placeholder) {
  input.classList.toggle('set', value != null);
  input.placeholder = placeholder;
  if (input === document.activeElement) return;
  input.value = value == null ? '' : plain.format(value);
  input.setAttribute('aria-invalid', 'false');
}

/* ---------- Summary and chart ---------- */

const years = (months) => {
  const y = Math.floor(months / 12);
  const m = months % 12;
  return [y && `${y} year${y === 1 ? '' : 's'}`, m && `${m} month${m === 1 ? '' : 's'}`].filter(Boolean).join(' ');
};

function renderSummary(data, h) {
  const { $, money, monthLabel } = h;
  $('mortgage-owed').textContent = money(data.owed);
  $('mortgage-owed-sub').textContent = data.homeValue > 0
    ? `${Math.round((data.owed / data.homeValue) * 100)}% of the home's ${money(data.homeValue)} value` : '\u00a0';
  $('mortgage-principal').textContent = money(data.principalSoFar);
  $('mortgage-principal-sub').textContent = `Of ${money(data.borrowed)} borrowed`;
  $('mortgage-interest').textContent = money(data.interestSoFar);
  $('mortgage-interest-sub').textContent = `${money(data.totalInterest)} by the end`;
  $('mortgage-payment').textContent = money(data.payment);
  $('mortgage-payment-sub').textContent = data.afterFix
    ? `${money(data.afterFix.payment)} from ${monthLabel(data.afterFix.month)}, at ${plain.format(data.afterFix.rate)}%` : '\u00a0';
  $('mortgage-end').textContent = data.paidOff ? monthLabel(data.paidOff) : '—';
  $('mortgage-end-sub').textContent = data.move ? 'Including the move' : '\u00a0';
  const { interest, months } = data.saved;
  $('mortgage-saved').textContent = interest > 0 ? money(interest) : '—';
  let saved = 'No overpayments planned';
  if (interest > 0) saved = months > 0 ? `Interest, and ${years(months)} sooner` : 'In interest';
  if (interest > 0 && data.move) saved += ', if you stayed';
  $('mortgage-saved-sub').textContent = saved;
}

function renderChart(data, h) {
  const { el, svg, money, monthLabel } = h;
  const { rows } = data;
  const f = frame(rows.length, rows.flatMap((r) => LINES.map(([key]) => r[key])), h, 'mortgage');
  labelMonths(f, rows);
  const now = rows.findIndex((r) => r.month === data.current);

  // Each label has its own line, as the months can be close together.
  const marker = (i, text, line) => {
    if (i < 0) return;
    // On the side with more room, so the words never leave the chart.
    const left = i > rows.length / 2;
    f.chart.append(svg('line', { x1: f.x(i), x2: f.x(i), y1: f.m.top, y2: f.m.top + f.plotH, stroke: 'var(--axis)', 'stroke-dasharray': '3 3' }));
    const label = svg('text', { x: f.x(i) + (left ? -5 : 5), y: f.m.top + 10 + 16 * line, 'text-anchor': left ? 'end' : 'start' });
    label.textContent = text;
    f.chart.append(label);
  };
  marker(now, 'Now', 0);
  marker(rows.findIndex((r) => r.month > data.current && r.month === data.fixedUntil), 'Fix ends', 1);
  marker(rows.findIndex((r) => r.moved), 'Move', 2);

  for (const [key, , colour] of LINES) {
    f.chart.append(svg('polyline', {
      points: rows.map((r, i) => `${f.x(i)},${f.y(r[key])}`).join(' '),
      fill: 'none', stroke: colour, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round',
    }));
  }
  const cross = svg('line', { y1: f.m.top, y2: f.m.top + f.plotH, stroke: 'var(--ink-2)', 'stroke-width': 1, visibility: 'hidden' });
  f.chart.append(cross);
  addHover(f, rows.length, h, (i) => {
    const r = rows[i];
    cross.setAttribute('x1', f.x(i));
    cross.setAttribute('x2', f.x(i));
    cross.setAttribute('visibility', 'visible');
    return [
      el('div', { class: 'tip-title' }, `${monthLabel(r.month, 'long')}${r.month > data.current ? ', expected' : ''}`),
      ...LINES.map(([key, name, colour]) => tipRow(name, money(r[key]), colour, h)),
      el('div', { class: 'muted' }, `${plain.format(r.rate)}%, paying ${money(r.payment)}${r.overpaid > 0 ? ` + ${money(r.overpaid)}` : ''}`),
    ];
  }, () => cross.setAttribute('visibility', 'hidden'));
}

/* ---------- Plan ---------- */

/** Builds a labelled box once, then returns the same one each time. */
function field(parent, key, text, make, { el }) {
  let control = parent.querySelector(`[data-key="${key}"]`);
  if (!control) {
    control = make();
    control.dataset.key = key;
    const label = el('label', {}, text);
    label.append(control);
    parent.append(label);
  }
  return control;
}

function renderRegular(data, h) {
  const parent = h.$('mortgage-regular');
  const input = field(parent, 'monthly', 'Overpay every month', () =>
    numberInput('Overpay every month, in pounds', (v) => save((p) => { p.monthly = v ?? 0; }), h), h);
  fill(input, data.plan.monthly || null, '£0');
}

function renderAllowances(data, h) {
  const { $, el, money } = h;
  const now = data.current.slice(0, 4);
  $('mortgage-allowances').replaceChildren(...data.allowances.filter((a) => a.year >= now).map((a) => {
    const what = `${a.year}: ${money(a.used)} of the ${money(a.limit)} you can overpay without a charge`;
    return el('p', { class: a.over ? 'error' : 'muted' },
      a.over ? `${what}. That's ${money(a.used - a.limit)} too much while the rate is fixed.` : `${what}.`);
  }));
}

function renderMove(data, h) {
  const { $, el, money, monthLabel } = h;
  const parent = $('mortgage-move');
  const { plan, move } = data;

  const select = field(parent, 'month', 'When', () => {
    const s = el('select', { 'aria-label': 'Month of the move' });
    s.addEventListener('change', () => save((p) => { p.move.month = s.value || null; }));
    return s;
  }, h);
  const months = [];
  const [y, m] = data.current.split('-').map(Number);
  for (let i = 1; i <= 120; i += 1) {
    const n = y * 12 + m - 1 + i;
    months.push(`${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`);
  }
  // A month that has been and gone still has to show, or it couldn't be changed.
  if (plan.move.month && !months.includes(plan.move.month)) months.unshift(plan.move.month);
  if (select.options.length !== months.length + 1 || select.options[1].value !== months[0]) {
    select.replaceChildren(el('option', { value: '' }, 'Not moving'), ...months.map((x) => el('option', { value: x }, monthLabel(x, 'long'))));
  }
  select.value = plan.move.month ?? '';

  const input = (key, text, placeholder) => fill(
    field(parent, key, text, () => numberInput(text, (v) => save((p) => { p.move[key] = v; }), h), h),
    plan.move[key], placeholder,
  );
  const at = data.rows.find((r) => r.month === plan.move.month);
  input('newPrice', 'New home price', 'Needed');
  input('salePrice', 'Sale price of this home', money(data.homeValue));
  input('savings', 'Savings to add', '£0');
  input('costs', 'Fees and moving costs', '£0');
  input('rate', 'New interest rate (%)', at ? plain.format(move?.rate ?? at.rate) : 'Same as before');
  input('years', 'New term (years)', move ? plain.format(Math.round((move.months / 12) * 10) / 10) : 'What\u2019s left');

  const table = $('mortgage-move-table');
  table.hidden = !move;
  if (!move) return;
  const tbody = el('tbody');
  const add = (name, value, total) => {
    const tr = el('tr');
    const attrs = total ? { class: 'total' } : {};
    tr.append(el('td', attrs, name), el('td', attrs, value));
    tbody.append(tr);
  };
  add('Sale price', money(move.salePrice));
  add(`Mortgage owed in ${monthLabel(move.month)}`, money(-move.owed));
  add('Savings added', money(move.savings));
  add('Stamp duty', money(-move.duty));
  add('Fees and moving costs', money(-move.costs));
  add('Left for the new home', money(move.deposit), true);
  add('New home price', money(move.newPrice));
  if (move.leftOver > 0) {
    add('Left over, with no mortgage', money(move.leftOver), true);
  } else {
    add('New mortgage', `${money(move.loan)} (${Math.round(move.loanToValue * 100)}% of the price)`, true);
    add(`New payment at ${plain.format(move.rate)}% over ${years(move.months)}`, `${money(move.payment)} a month`, true);
  }
  table.replaceChildren(tbody);
}

/* ---------- Table ---------- */

let drawn = { key: '', rows: [] };

/** A row's cells, with the function that fills them in. */
function makeRow(first, h) {
  const { el } = h;
  const tr = el('tr');
  const cells = COLUMNS.map(() => el('td'));
  tr.append(...cells);
  let rate = null;
  let over = null;
  if (!first.past) {
    const { month } = first;
    const name = h.monthLabel(month, 'long');
    const set = (key) => (v) => save((p) => {
      if (v === null) delete p[key][month];
      else p[key][month] = v;
    });
    rate = numberInput(`Interest rate from ${name}, in %`, set('rates'), h, 'rate');
    over = numberInput(`Overpayment in ${name}, in pounds`, set('overpayments'), h);
    cells[1].append(rate);
    cells[3].append(over);
  }
  return {
    tr,
    month: first.month,
    update(r, plan) {
      tr.classList.toggle('year-start', r.month.endsWith('-01'));
      cells[0].textContent = `${h.monthLabel(r.month)}${r.moved ? ' · move' : ''}`;
      if (rate) {
        fill(rate, plan.rates[r.month], plain.format(r.rate));
        fill(over, plan.overpayments[r.month], plain.format(r.overpaid / 100));
      } else {
        cells[1].textContent = `${plain.format(r.rate)}%`;
        cells[3].textContent = r.overpaid ? pounds(r.overpaid) : '—';
      }
      cells[2].textContent = pounds(r.payment);
      cells[4].textContent = pounds(r.interest);
      cells[5].textContent = pounds(r.principal);
      cells[6].textContent = pounds(r.balance);
      cells[7].textContent = pounds(r.totalInterest);
      cells[8].textContent = pounds(r.totalPrincipal);
      cells[6].className = 'total';
    },
  };
}

/**
 * Rows are kept and filled in again after each edit, rather than redrawn, so
 * tabbing from box to box works while the last change is still saving.
 */
function renderTable(data, view, h) {
  const { $, el } = h;
  let rows = data.rows.filter((r) => !r.past);
  if (view.mortgage === 'past') rows = data.rows.filter((r) => r.past).reverse();
  else if (view.mortgage !== 'all') rows = rows.slice(0, NEXT_MONTHS);

  const table = $('mortgage-table');
  const key = `${view.mortgage}:${rows[0]?.month}`;
  if (drawn.key !== key) {
    table.replaceChildren(headRow(COLUMNS, h), el('tbody'));
    drawn = { key, rows: [] };
  }
  const tbody = table.tBodies[0];
  while (drawn.rows.length > rows.length) drawn.rows.pop().tr.remove();
  rows.forEach((r, i) => {
    if (!drawn.rows[i]) {
      drawn.rows[i] = makeRow(r, h);
      tbody.append(drawn.rows[i].tr);
    }
    drawn.rows[i].update(r, data.plan);
  });
}
