// The Returns tab: money put in against what it earned. app.js passes in its
// helpers, so there's one copy of each.

const ALL = 'All investments';

// Why a year has no percentage, from src/returns.js.
const WHY = {
  short: 'Held for less than 3 months of the tax year',
  uneven: 'Most of the money was only there for a small part of the year',
  unvalued: 'Little or none of it was valued that tax year',
  poundsOnly: 'Shown in pounds only',
  underYear: 'Held for less than a year',
  neverValued: 'Little or none of it has been valued',
  noRate: 'No single rate fits its payments',
};

const FLOW_COLUMNS = [
  ['own', 'Paid in or out'],
  ['payroll', 'Through payroll'],
  ['bonus', 'Bonuses'],
  ['taxRelief', 'Tax relief'],
  ['vest', 'Shares vested'],
  ['tax', 'Share tax'],
  ['moved', 'Moved'],
  ['unknown', 'Unclassified'],
];
const MONEY_IN = ['own', 'payroll', 'bonus', 'taxRelief', 'vest', 'tax', 'unknown'];

const moneyIn = (s) => MONEY_IN.reduce((t, k) => t + s[k], 0);
export const longDate = (date) =>
  new Date(`${date}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

export function renderReturns(data, view, h) {
  const { $, el, signedMoney } = h;
  const groups = [data.total, data.withoutProperty, ...data.categories].filter(Boolean);
  const scope = groups.find((g) => g.name === view.returnsScope) ?? data.total;
  // Colour follows the category, as everywhere else.
  const colour = scope === data.total || scope === data.withoutProperty ? 'var(--s1)' : h.colour(scope.name);

  $('returns-scopes').replaceChildren(...groups.map((g) => {
    const b = el('button', { type: 'button', 'aria-pressed': String(g === scope) }, g.name);
    b.addEventListener('click', () => {
      h.setView('returnsScope', g.name);
      // The buttons were just redrawn, so put keyboard focus back.
      $('returns-scopes').querySelector('[aria-pressed="true"]').focus();
    });
    return b;
  }));

  const unknown = $('returns-unknown');
  unknown.hidden = data.unknown.length === 0;
  if (data.unknown.length > 0) {
    const list = el('ul');
    for (const u of data.unknown) {
      list.append(el('li', {}, [longDate(u.date), u.account, signedMoney(u.amount), u.payee || 'no payee', u.notes].filter(Boolean).join(' · ')));
    }
    unknown.replaceChildren(
      el('div', {}, 'These transactions have no tag or payee that says what they are, so they count as money in or out, not as returns. Tag them in Actual.'),
      list,
    );
  }

  renderSummary(data, scope, h);
  const yearly = view.returns === 'yearly';
  $('returns-title').textContent = `${scope.name}: ${yearly ? 'money put in and returns each tax year' : 'value against money put in'}`;
  // In the order the marks appear.
  $('returns-legend').replaceChildren(...(yearly
    ? [legendItem('Money put in', 'var(--other)', h), legendItem('Returns', colour, h)]
    : [legendItem('Value', colour, h), legendItem('Money put in (the gap is the return)', 'var(--ink-2)', h)]));
  if (yearly) renderYears(scope, colour, h);
  else renderRunning(scope, colour, h);

  renderYearTable(data, scope, h);
  renderAccountTable(data, h);
  renderMatrix(data, h);
  renderAllowance(data.allowance, h);
  renderProperty(scope.name === data.propertyCategory ? data.property : null, h);
  renderCash(data.cash, h);
}

// With a home, the charges include its mortgage interest.
const hasHome = (data, s) => Boolean(data.propertyCategory) && (s === data.total || s.name === data.propertyCategory);

function renderSummary(data, s, h) {
  const { $, money, signedMoney, pct } = h;
  const year = s.years.at(-1);
  const putIn = s.value - s.returns;
  $('returns-total').textContent = signedMoney(s.returns);
  h.setDelta($('returns-total-sub'), 0, `To ${longDate(data.asOf)}, after ${hasHome(data, s) ? 'costs' : 'charges'}`);
  $('returns-value').textContent = money(s.value);
  $('returns-putin').textContent = money(putIn);
  let putInNote = '\u00a0'; // keeps the figures lined up
  if (putIn < 0) putInNote = 'More has come out than went in';
  else if (s.opening) putInNote = `Including ${money(s.opening)} at the start`;
  $('returns-putin-sub').textContent = putInNote;
  $('returns-year-label').textContent = `${year.year} so far`;
  $('returns-year').textContent = year.pct === null ? signedMoney(year.returns) : pct.format(year.pct);
  $('returns-year-sub').textContent = year.pct === null ? (WHY[year.why] ?? 'Nothing held') : signedMoney(year.returns);
  $('returns-rate').textContent = s.perYear.pct === null ? '—' : pct.format(s.perYear.pct);
  let rateNote = 'Since the start';
  if (s.perYear.pct === null) rateNote = WHY[s.perYear.why] ?? 'Nothing held';
  else if (s.perYear.estimated) rateNote = 'Since the start, part estimated';
  $('returns-rate-sub').textContent = rateNote;
  $('returns-charges-label').textContent = hasHome(data, s) ? 'Costs' : 'Charges';
  $('returns-charges').textContent = s.charges ? money(-s.charges) : '—';
  let costs = 'None recorded';
  if (s.charges) costs = hasHome(data, s) ? 'Including mortgage interest' : 'Already taken off the returns';
  $('returns-charges-sub').textContent = costs;
}

export function legendItem(text, colour, { el }) {
  const li = el('li');
  const key = el('span', { class: 'key' });
  key.style.background = colour;
  li.append(key, document.createTextNode(text));
  return li;
}

/* ---------- Charts ---------- */

/**
 * Axes shared by this tab's charts and the Income tab's, drawn in the
 * `${name}-chart` svg. The scale covers zero and goes below it if needed.
 */
export function frame(count, values, h, name = 'returns') {
  const { $, svg, money } = h;
  const chart = $(`${name}-chart`);
  const width = Math.max(320, chart.parentElement.clientWidth);
  const height = 320;
  const m = { top: 12, right: 8, bottom: 28, left: 72 };
  const plotH = height - m.top - m.bottom;
  const slot = (width - m.left - m.right) / count;
  const max = Math.max(1, ...values);
  const min = Math.min(0, ...values);
  const step = h.niceStep(max - min, 5);
  const top = Math.ceil(max / step - 1e-9) * step;
  const bottom = Math.floor(min / step + 1e-9) * step;
  const y = (v) => m.top + ((top - v) / (top - bottom)) * plotH;
  const x = (i) => m.left + slot * i + slot / 2;

  chart.replaceChildren();
  chart.setAttribute('viewBox', `0 0 ${width} ${height}`);
  const ticks = Math.round((top - bottom) / step);
  for (let i = 0; i <= ticks; i += 1) {
    const v = bottom + i * step;
    const zero = Math.abs(v) < step / 2;
    chart.append(svg('line', { x1: m.left, x2: width - m.right, y1: y(v), y2: y(v), stroke: zero ? 'var(--axis)' : 'var(--grid)' }));
    const label = svg('text', { x: m.left - 8, y: y(v) + 4, 'text-anchor': 'end' });
    label.textContent = money(zero ? 0 : v);
    chart.append(label);
  }
  const xLabel = (i, text) => {
    const t = svg('text', { x: x(i), y: height - 8, 'text-anchor': 'middle' });
    t.textContent = text;
    chart.append(t);
  };
  return { chart, tip: $(`${name}-tip`), m, plotH, slot, x, y, xLabel };
}

/** A label each January, or fewer when there isn't room for every year. */
export function labelMonths(f, rows) {
  const every = Math.ceil(44 / (f.slot * 12));
  rows.forEach((r, i) => {
    if (r.month.endsWith('-01') && Number(r.month.slice(0, 4)) % every === 0) f.xLabel(i, r.month.slice(0, 4));
  });
}

/** On a narrow screen, "25/26" and only as many as fit, always with the latest. */
export function labelYears(f, rows) {
  const full = f.slot >= 52;
  const every = full ? 1 : Math.ceil(38 / f.slot);
  rows.forEach((r, i) => {
    if ((rows.length - 1 - i) % every === 0) f.xLabel(i, full ? r.year : r.year.slice(2));
  });
}

/** A hover target per slot. enter(i) returns the tooltip's contents. */
export function addHover(f, count, h, enter, leave) {
  const { svg } = h;
  const { tip } = f;
  tip.style.display = 'none';
  const hits = svg('g');
  for (let i = 0; i < count; i += 1) {
    const hit = svg('rect', { x: f.m.left + f.slot * i, y: f.m.top, width: f.slot, height: f.plotH, fill: 'transparent' });
    hit.addEventListener('pointerenter', () => {
      tip.replaceChildren(...enter(i));
      h.placeTip(tip, f.chart, f.x(i), f.m.top);
    });
    hits.append(hit);
  }
  hits.addEventListener('pointerleave', () => {
    tip.style.display = 'none';
    leave();
  });
  f.chart.append(hits);
}

export function tipRow(name, text, colour, { el }) {
  const row = el('div', { class: 'tip-row' });
  const key = el('span', { class: 'line' });
  if (colour) key.style.background = colour;
  row.append(key, el('span', {}, name), el('strong', {}, text));
  return row;
}

function renderRunning(scope, colour, h) {
  const { el, svg, money, signedMoney, monthLabel } = h;
  const rows = scope.series.slice(Math.max(0, scope.series.findIndex((r) => r.value !== 0)));
  const f = frame(rows.length, rows.flatMap((r) => [r.value, r.putIn]), h);
  labelMonths(f, rows);
  const line = (key, stroke) => svg('polyline', {
    points: rows.map((r, i) => `${f.x(i)},${f.y(r[key])}`).join(' '),
    fill: 'none', stroke, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round',
  });
  const cross = svg('line', { y1: f.m.top, y2: f.m.top + f.plotH, stroke: 'var(--ink-2)', 'stroke-width': 1, visibility: 'hidden' });
  f.chart.append(line('putIn', 'var(--ink-2)'), line('value', colour), cross);
  addHover(f, rows.length, h, (i) => {
    cross.setAttribute('x1', f.x(i));
    cross.setAttribute('x2', f.x(i));
    cross.setAttribute('visibility', 'visible');
    const r = rows[i];
    const gain = tipRow('Returns', signedMoney(r.value - r.putIn), null, h);
    gain.classList.add('tip-total');
    return [
      el('div', { class: 'tip-title' }, monthLabel(r.month, 'long')),
      tipRow('Value', money(r.value), colour, h),
      tipRow('Money put in', money(r.putIn), 'var(--ink-2)', h),
      gain,
    ];
  }, () => cross.setAttribute('visibility', 'hidden'));
}

function renderYears(scope, colour, h) {
  const { el, svg, signedMoney, pct } = h;
  const rows = scope.years.filter((y) => y.held).map((y) => ({ ...y, putIn: moneyIn(y) + y.moved }));
  const f = frame(rows.length, rows.flatMap((r) => [r.returns, r.putIn]), h);
  const barW = Math.max(2, Math.min(24, f.slot / 2 - 4));
  const marks = svg('g');
  // Rounded at the data end only; `dir` is -1 for bars below zero.
  const bar = (x, v, fill, i) => {
    const size = Math.abs(f.y(0) - f.y(v));
    if (size === 0) return;
    const r = Math.min(4, barW / 2, size);
    const dir = v > 0 ? 1 : -1;
    marks.append(svg('path', {
      d: `M${x},${f.y(0)} v${-dir * (size - r)} q0,${-dir * r} ${r},${-dir * r} h${barW - 2 * r} q${r},0 ${r},${dir * r} v${dir * (size - r)} z`,
      fill, 'data-i': i,
    }));
  };
  labelYears(f, rows);
  rows.forEach((r, i) => {
    bar(f.x(i) - barW - 1, r.putIn, 'var(--other)', i);
    bar(f.x(i) + 1, r.returns, colour, i);
  });
  f.chart.append(marks);
  addHover(f, rows.length, h, (i) => {
    for (const b of marks.children) b.style.opacity = Number(b.dataset.i) === i ? '1' : '0.45';
    const r = rows[i];
    return [
      el('div', { class: 'tip-title' }, String(r.year)),
      tipRow('Money put in', signedMoney(r.putIn), 'var(--other)', h),
      tipRow('Returns', signedMoney(r.returns), colour, h),
      el('div', { class: 'muted' }, r.pct === null ? (WHY[r.why] ?? '') : `${pct.format(r.pct)} return${r.estimated ? ', part estimated' : ''}`),
    ];
  }, () => {
    for (const b of marks.children) b.style.opacity = '1';
  });
}

/* ---------- Tables ---------- */

export function headRow(titles, { el }) {
  const thead = el('thead');
  const tr = el('tr');
  for (const t of titles) tr.append(el('th', { scope: 'col' }, t));
  thead.append(tr);
  return thead;
}

/** A figure coloured by its sign; zero is a dash. */
function signedCell(value, h, attrs = {}) {
  const td = h.el('td', attrs);
  const span = h.el('span');
  h.setDelta(span, value, value === 0 ? '—' : h.signedMoney(value));
  td.append(span);
  return td;
}
export const plainCell = (value, { el, money }, attrs = {}) => el('td', attrs, value === 0 ? '—' : money(value));

// Years are tax years, like "2025/26".
const yearName = (y) => `${y.year}${y.estimated ? ' (est.)' : ''}`;

function pctCell(y, { el, pct }) {
  if (y.pct !== null) return el('td', {}, pct.format(y.pct));
  return el('td', { class: 'muted', title: WHY[y.why] ?? '' }, '—');
}

function rateCell(s, { el, pct }) {
  const { pct: rate, why, estimated } = s.perYear;
  if (rate === null) return el('td', { class: 'muted', title: WHY[why] ?? '' }, '—');
  return el('td', { class: 'total' }, `${pct.format(rate)} a year${estimated ? ' (est.)' : ''}`);
}

function renderYearTable(data, scope, h) {
  const { $, el } = h;
  const years = scope.years.filter((y) => y.held);
  const columns = FLOW_COLUMNS.filter(([key]) => years.some((y) => y[key] !== 0));
  const charges = years.some((y) => y.charges !== 0);
  $('returns-years-title').textContent = `${scope.name}, by tax year`;

  const cells = (s) => [
    ...columns.map(([key]) => plainCell(s[key], h)),
    signedCell(s.returns, h, { class: 'total' }),
    ...(charges ? [plainCell(s.charges, h)] : []),
  ];
  const tbody = el('tbody');
  for (const y of [...years].reverse()) {
    const tr = el('tr');
    tr.append(el('td', {}, yearName(y)), ...cells(y), pctCell(y, h));
    tbody.append(tr);
  }
  const total = el('tr');
  total.append(el('td', { class: 'total' }, 'All years'), ...cells(scope), rateCell(scope, h));
  tbody.append(total);
  const titles = ['Tax year', ...columns.map(([, t]) => t), 'Returns', ...(charges ? [hasHome(data, scope) ? 'Of which costs' : 'Of which charges'] : []), 'Return'];
  $('returns-years').replaceChildren(headRow(titles, h), tbody);
}

/** Calls row(summary, isGroup) for the total, with and without property, then each category and its accounts. */
function eachRow(data, row) {
  row(data.total, true);
  if (data.withoutProperty) row(data.withoutProperty, true);
  for (const c of data.categories) {
    row(c, true);
    for (const a of data.accounts.filter((x) => x.category === c.name).sort((x, y) => y.value - x.value)) row(a, false);
  }
}

function nameCell(s, isGroup, data, h) {
  const td = h.el('td', { class: isGroup ? 'total' : 'indent' });
  if (isGroup && s !== data.total && s !== data.withoutProperty) {
    const key = h.el('span', { class: 'key inline' });
    key.style.background = h.colour(s.name);
    td.append(key);
  }
  const closed = s.closed && !s.name.endsWith('(closed)') ? ' (closed)' : '';
  td.append(document.createTextNode(`${s.name}${closed}${s.note ? ' *' : ''}`));
  return td;
}

function renderAccountTable(data, h) {
  const { $, el } = h;
  const tbody = el('tbody');
  eachRow(data, (s, isGroup) => {
    const tr = el('tr');
    tr.append(
      nameCell(s, isGroup, data, h),
      plainCell(s.opening, h), plainCell(moneyIn(s), h), plainCell(s.moved, h),
      signedCell(s.returns, h, isGroup ? { class: 'total' } : {}),
      plainCell(s.charges, h), plainCell(s.value, h, isGroup ? { class: 'total' } : {}),
    );
    tbody.append(tr);
  });
  $('returns-accounts').replaceChildren(
    headRow(['Account', 'Starting value', 'Money in or out', 'Moved', 'Returns', data.propertyCategory ? 'Of which costs' : 'Of which charges', 'Value'], h),
    tbody,
  );
  $('returns-notes').replaceChildren(...data.accounts.filter((a) => a.note)
    .map((a) => el('p', { class: 'muted' }, `* ${a.name}: ${a.note}`)));
}

function renderMatrix(data, h) {
  const { $, el, pct, signedMoney } = h;
  const tbody = el('tbody');
  eachRow(data, (s, isGroup) => {
    const tr = el('tr');
    tr.append(nameCell(s, isGroup, data, h));
    for (const y of s.years) {
      const td = el('td', isGroup ? { class: 'total' } : {});
      if (y.held) {
        const main = el('div');
        if (y.pct === null) {
          main.textContent = '—';
          td.title = WHY[y.why] ?? '';
        } else {
          h.setDelta(main, y.pct, `${pct.format(y.pct)}${y.estimated ? ' est.' : ''}`);
        }
        td.append(main, el('div', { class: 'sub' }, signedMoney(y.returns)));
      }
      tr.append(td);
    }
    const rate = el('td', isGroup ? { class: 'total' } : {});
    const { pct: perYear, why, estimated } = s.perYear;
    if (perYear === null) {
      rate.textContent = '—';
      rate.title = WHY[why] ?? '';
    } else {
      const span = el('span');
      h.setDelta(span, perYear, `${pct.format(perYear)}${estimated ? ' est.' : ''}`);
      rate.append(span);
    }
    tr.append(rate);
    tbody.append(tr);
  });
  $('returns-matrix').replaceChildren(headRow(['Account', ...data.years.map(String), 'Per year since start'], h), tbody);
}

function renderAllowance(allowance, h) {
  const { $, el, money } = h;
  $('returns-allowance').hidden = !allowance;
  if (!allowance) return;
  $('returns-allowance-title').textContent = `${allowance.name} allowance`;
  const tbody = el('tbody');
  for (const y of [...allowance.years].reverse()) {
    const tr = el('tr');
    const left = el('td');
    if (y.left < 0) left.append(el('span', { class: 'delta down' }, `${money(-y.left)} over`));
    else left.textContent = money(y.left);
    tr.append(el('td', {}, y.year), ...y.byCategory.map((v) => plainCell(v, h)), el('td', { class: 'total' }, money(y.used)), left);
    tbody.append(tr);
  }
  $('returns-allowance-table').replaceChildren(
    headRow(['Tax year', ...allowance.categories, `Used of ${money(allowance.limit)}`, 'Left'], h), tbody,
  );
}

function renderProperty(property, h) {
  const { $, el, money, signedMoney, pct } = h;
  $('returns-property').hidden = !property;
  if (!property) return;
  $('returns-property-title').textContent = property.name;
  $('returns-property-growth').textContent = signedMoney(property.growth);
  $('returns-property-growth-sub').textContent =
    `${property.price > 0 ? `${pct.format(property.growth / property.price)} since it was bought for ${money(property.price)}` : ''}`;
  const tbody = el('tbody');
  for (const [name, value, cls] of [
    ['Deposit', property.deposit], ['Mortgage payments', property.payments],
    ['Mortgage interest', property.interest], ['Growth in value', property.growth],
    ['Equity', property.equity, 'total'],
  ]) {
    const tr = el('tr');
    tr.append(el('td', cls ? { class: cls } : {}, name), el('td', cls ? { class: cls } : {}, money(value)));
    tbody.append(tr);
  }
  $('returns-property-table').replaceChildren(tbody);
  $('returns-property-note').textContent = `Equity is ${money(property.value)} less ${money(property.owed)} still owed. Returns are the growth less the mortgage interest. Repairs, insurance and the rent you save aren't counted.`;
}

function renderCash(cash, h) {
  const { $, el } = h;
  const years = (cash ?? []).filter((y) => y.interest !== 0 || y.prizes !== 0);
  $('returns-cash').hidden = years.length === 0;
  if (years.length === 0) return;
  const total = (key) => years.reduce((s, y) => s + y[key], 0);
  const tbody = el('tbody');
  const add = (name, interest, prizes, cls) => {
    const tr = el('tr');
    const attrs = cls ? { class: cls } : {};
    tr.append(el('td', attrs, name), plainCell(interest, h, attrs), plainCell(prizes, h, attrs), plainCell(interest + prizes, h, { class: 'total' }));
    tbody.append(tr);
  };
  for (const y of [...years].reverse()) add(String(y.year), y.interest, y.prizes);
  add('All years', total('interest'), total('prizes'), 'total');
  $('returns-cash-table').replaceChildren(headRow(['Tax year', 'Savings interest', 'Premium Bonds prizes', 'Total'], h), tbody);
}
