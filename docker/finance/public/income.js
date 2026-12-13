// The Income tab: earned income by type, before tax. app.js passes in its
// helpers; the axes, tooltip and table pieces are the Returns tab's.
import { addHover, frame, headRow, labelMonths, labelYears, legendItem, longDate, plainCell, tipRow } from './returns.js';

// Colour follows the type's position in src/income.js, never its size.
const colourOf = (data, key) => `var(--s${data.types.findIndex((t) => t.key === key) + 1})`;

export function renderIncome(data, view, h) {
  const { $ } = h;
  const monthly = view.income === 'monthly';
  renderNotices(data, h);
  renderSummary(data, h);
  $('income-title').textContent = `Income before tax, each ${monthly ? 'month' : 'tax year'}`;
  $('income-legend').replaceChildren(...data.types.map((t) => legendItem(t.name, colourOf(data, t.key), h)));
  renderChart(data, monthly, h);
  renderYears(data, h);
  renderSources(data, h);
}

function renderNotices(data, h) {
  const { $, el, money } = h;
  const box = (id, rows, text, line) => {
    $(id).hidden = rows.length === 0;
    const list = el('ul');
    for (const r of rows) list.append(el('li', {}, line(r).filter(Boolean).join(' · ')));
    $(id).replaceChildren(el('div', {}, text), list);
  };
  box('income-missing', data.missingGross,
    'These salary payments have no gross pay, so they count after tax. Add it to the note in Actual, like #gross3000.00.',
    (r) => [longDate(r.date), r.source, money(r.amount)]);
  box('income-unknown', data.unknown,
    'These are in an income category in Actual, but their payee isn\u2019t in categories.json, so they aren\u2019t counted.',
    (r) => [longDate(r.date), r.payee || 'no payee', money(r.amount), r.notes]);
}

function renderSummary(data, h) {
  const { $, money, pct } = h;
  const year = data.years.at(-1);
  const last = data.years.at(-2);
  $('income-year-label').textContent = `${year.year} so far`;
  $('income-year').textContent = money(year.total);
  $('income-year-sub').textContent = year.partNet ? 'Before tax where known' : 'Before tax';
  $('income-tax').textContent = money(year.tax);
  $('income-tax-sub').textContent = year.total > 0 ? `${pct.format(year.tax / year.total).replace('+', '')} of income` : '\u00a0';
  $('income-last-label').textContent = last ? last.year : 'Last tax year';
  $('income-last').textContent = last ? money(last.total) : '—';
  const before = data.years.at(-3);
  $('income-last-sub').textContent = last && before?.total > 0 ? `${pct.format(last.total / before.total - 1)} on ${before.year}` : '\u00a0';
  $('income-all').textContent = money(data.all.total);
  $('income-all-sub').textContent = `Since ${h.monthLabel(data.months[0].month)}`;
}

function renderChart(data, monthly, h) {
  const { el, svg, money, monthLabel } = h;
  const rows = monthly ? data.months : data.years;
  // Positive types stack up from zero, negative ones (a loss, say) down.
  const stacks = rows.map((r) => {
    let up = 0;
    let down = 0;
    const segs = data.types.filter((t) => r.byType[t.key] !== 0).map((t) => {
      const v = r.byType[t.key];
      const from = v > 0 ? up : down;
      if (v > 0) up += v;
      else down += v;
      return { key: t.key, from, to: from + v };
    });
    return { segs, up, down };
  });
  const f = frame(rows.length, stacks.flatMap((s) => [s.up, s.down]), h, 'income');
  if (monthly) labelMonths(f, rows);
  else labelYears(f, rows);

  const barW = Math.max(1, Math.min(monthly ? 24 : 48, f.slot - 2));
  const marks = svg('g');
  stacks.forEach((s, i) => {
    const col = svg('g', { 'data-i': i });
    const lastUp = s.segs.findLast((g) => g.to > g.from);
    const x = f.x(i) - barW / 2;
    for (const seg of s.segs) {
      const top = f.y(Math.max(seg.from, seg.to));
      // A 2px gap between stacked segments, unless that would hide one.
      const full = f.y(Math.min(seg.from, seg.to)) - top;
      const size = full > 3 ? full - 2 : full;
      const r = seg === lastUp ? Math.min(4, barW / 2, size) : 0;
      col.append(svg('path', {
        d: `M${x},${top + r} q0,${-r} ${r},${-r} h${barW - 2 * r} q${r},0 ${r},${r} v${size - r} h${-barW} z`,
        fill: colourOf(data, seg.key),
      }));
    }
    marks.append(col);
  });
  f.chart.append(marks);
  addHover(f, rows.length, h, (i) => {
    for (const g of marks.children) g.style.opacity = Number(g.dataset.i) === i ? '1' : '0.45';
    const r = rows[i];
    const total = tipRow('Total', money(r.total), null, h);
    total.classList.add('tip-total');
    return [
      el('div', { class: 'tip-title' }, monthly ? monthLabel(r.month, 'long') : r.year),
      ...data.types.filter((t) => r.byType[t.key] !== 0).reverse()
        .map((t) => tipRow(t.name, money(r.byType[t.key]), colourOf(data, t.key), h)),
      total,
      ...(r.tax !== 0 ? [el('div', { class: 'muted' }, `${money(r.tax)} tax taken`)] : []),
      ...(r.partNet ? [el('div', { class: 'muted' }, 'Some pay is after tax')] : []),
    ];
  }, () => {
    for (const g of marks.children) g.style.opacity = '1';
  });
}

function renderYears(data, h) {
  const { $, el } = h;
  const tbody = el('tbody');
  const add = (name, s, cls) => {
    const tr = el('tr');
    const attrs = cls ? { class: cls } : {};
    tr.append(
      el('td', attrs, `${name}${s.partNet ? ' *' : ''}`),
      ...data.types.map((t) => plainCell(s.byType[t.key], h, attrs)),
      plainCell(s.total, h, { class: 'total' }),
      plainCell(s.tax, h, attrs),
    );
    tbody.append(tr);
  };
  for (const y of [...data.years].reverse()) add(y.year, y);
  add('All years', data.all, 'total');
  $('income-years').replaceChildren(headRow(['Tax year', ...data.types.map((t) => t.name), 'Total', 'Tax taken'], h), tbody);
  $('income-net-note').hidden = !data.all.partNet;
}

function renderSources(data, h) {
  const { $, el } = h;
  const tbody = el('tbody');
  for (const t of data.types) {
    const sources = data.sources.filter((s) => s.type === t.key);
    if (sources.length === 0) continue;
    const head = el('tr');
    const name = el('td', { class: 'total' });
    const key = el('span', { class: 'key inline' });
    key.style.background = colourOf(data, t.key);
    name.append(key, document.createTextNode(t.name));
    head.append(name, ...data.years.map((y) => plainCell(y.byType[t.key], h, { class: 'total' })), plainCell(data.all.byType[t.key], h, { class: 'total' }));
    tbody.append(head);
    for (const s of sources) {
      const tr = el('tr');
      tr.append(el('td', { class: 'indent' }, s.name), ...s.byYear.map((v) => plainCell(v, h)), plainCell(s.total, h));
      tbody.append(tr);
    }
  }
  $('income-sources').replaceChildren(headRow(['Source', ...data.years.map((y) => y.year), 'All years'], h), tbody);
}
