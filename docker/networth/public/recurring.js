// The Recurring tab: a small chart per tagged budget category, each on its
// own scale, so a phone bill is as readable as a mortgage. app.js passes in
// its helpers; the axes, tooltip and table pieces are the Returns tab's.
import { addHover, frame, headRow, labelMonths, tipRow } from './returns.js';

const exact = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' });
/** Pence only where they matter: "£9.50", but "£427" and "£10". */
const price = (pence, money) => (Math.abs(pence) < 100_00 && pence % 100 !== 0 ? exact.format(pence / 100) : money(pence));

const COLOUR = 'var(--s1)'; // one series a chart, so colour carries nothing

/** The months in view: up to now, or up to when an ended cost was last paid. */
function inView(c, data, range) {
  if (range === 0) return c.bars;
  const [y, m] = (c.ended ? c.last.slice(0, 7) : data.month).split('-').map(Number);
  const from = new Date(Date.UTC(y, m - range, 1)).toISOString().slice(0, 7);
  return c.bars.filter((b) => b.month >= from);
}

export function renderRecurring(data, view, h) {
  const { $ } = h;
  const range = Number(view.recurringRange);
  renderSummary(data, h);
  const current = data.costs.filter((c) => !c.ended);
  const ended = data.costs.filter((c) => c.ended);
  renderCards('recurring-current', current, data, range, h);
  $('recurring-ended-section').hidden = ended.length === 0;
  renderCards('recurring-ended', ended, data, range, h);
  renderTable(data, current, h);
}

function renderSummary(data, h) {
  const { $, money, signedMoney, pct } = h;
  $('recurring-month').textContent = money(data.yearly / 12);
  $('recurring-year').textContent = money(data.yearly);
  $('recurring-change').textContent = data.change === null ? '—' : signedMoney(data.change);
  // A cost going up is the bad direction, so the colours swap.
  if (data.change === null) h.setDelta($('recurring-change-sub'), 0, 'Needs two years of payments');
  else h.setDelta($('recurring-change-sub'), -data.change, data.previous > 0 ? pct.format(data.change / data.previous) : '\u00a0');
  $('recurring-optional').textContent = data.optional ? money(data.optional) : '—';
  $('recurring-optional-sub').textContent = data.optional ? `${money(data.optional / 12)} a month` : 'None tagged #optional';
}

/** "£9.50 a month" or "£363 a year", whichever way it's paid. */
function headline(c, money) {
  return c.kind === 'renewal' ? [price(c.yearly, money), 'a year'] : [price(Math.round(c.yearly / 12), money), 'a month'];
}

/** The change on the year before; under 50p is rounding, not a change. */
function changeOf(c) {
  const diff = c.previous === null ? 0 : c.yearly - c.previous;
  return Math.abs(diff) < 50 ? 0 : diff;
}

function changeText(c, { money, pct }) {
  if (c.previous === null) return 'No earlier year to compare';
  const diff = changeOf(c);
  if (diff === 0) return 'Same as the year before';
  const percent = c.previous > 0 ? ` (${pct.format(diff / c.previous)})` : '';
  return `${diff > 0 ? '+' : '-'}${price(Math.abs(diff), money)} a year${percent}`;
}

function renderCards(id, costs, data, range, h) {
  const { $, el, monthLabel } = h;
  const wrap = $(id);
  // Every card goes in first: the charts measure their width.
  wrap.replaceChildren(...costs.map((c, i) => {
    const card = el('section', { class: 'card' });
    const [amount, per] = headline(c, h.money);
    const figure = el('div', { class: 'stat-value' }, amount);
    figure.append(el('span', { class: 'per' }, ` ${per}`));
    const change = el('div');
    if (c.ended) {
      change.className = 'delta muted';
      change.textContent = c.last ? `Last paid ${monthLabel(c.last.slice(0, 7))}` : 'Nothing paid yet';
    } else {
      h.setDelta(change, -changeOf(c), changeText(c, h));
    }
    card.append(el('h2', {}, c.name), el('div', { class: 'stat-label' }, [c.group, c.optional && 'optional'].filter(Boolean).join(' · ')));
    if (c.last) card.append(figure);
    card.append(change);
    if (c.last) {
      const chart = el('div', { class: 'chart-wrap' });
      chart.append(
        h.svg('svg', { id: `${id}-${i}-chart`, role: 'img', 'aria-label': `${c.name}, each ${c.kind === 'renewal' ? 'renewal' : 'month'}` }),
        el('div', { class: 'tip', id: `${id}-${i}-tip` }),
      );
      // An old change of provider, from before the chart starts, is just noise.
      const was = c.provider.before && c.provider.until >= inView(c, data, range)[0]?.month ? `, was ${c.provider.before} until ${monthLabel(c.provider.until)}` : '';
      const next = c.nextMonth && !c.ended ? ` · due around ${monthLabel(c.nextMonth)}` : '';
      card.append(chart, el('div', { class: 'stat-label' }, `${c.provider.now || 'No payee'}${was}${next}`));
    }
    return card;
  }));
  costs.forEach((c, i) => { if (c.last) renderChart(c, inView(c, data, range), `${id}-${i}`, h); });
}

function renderChart(c, bars, name, h) {
  const { el, svg, money, monthLabel } = h;
  const renewal = c.kind === 'renewal';
  const f = frame(bars.length, bars.map((b) => b.amount), h, name, {
    height: 150, left: 52, ticks: 2, minWidth: 220, format: (v, step) => (step % 100 === 0 ? money(v) : exact.format(v / 100)),
  });
  if (renewal) {
    // "Jun 26", or just the year, and only as many as fit.
    const full = f.slot >= 48;
    const every = full ? 1 : Math.ceil(36 / f.slot);
    bars.forEach((b, i) => {
      if ((bars.length - 1 - i) % every !== 0) return;
      const [month, year] = monthLabel(b.month).split(' ');
      f.xLabel(i, full ? `${month} ${year.slice(2)}` : year);
    });
  } else {
    labelMonths(f, bars);
  }
  const barW = Math.max(1, Math.min(24, f.slot - (f.slot > 5 ? 2 : 1)));
  const marks = svg('g');
  bars.forEach((b, i) => {
    const size = Math.abs(f.y(0) - f.y(b.amount));
    const r = Math.min(4, barW / 2, size);
    const dir = b.amount > 0 ? 1 : -1; // a refund drops below the line
    marks.append(svg('path', {
      d: size === 0 ? '' : `M${f.x(i) - barW / 2},${f.y(0)} v${-dir * (size - r)} q0,${-dir * r} ${r},${-dir * r} h${barW - 2 * r} q${r},0 ${r},${dir * r} v${dir * (size - r)} z`,
      fill: COLOUR,
    }));
  });
  f.chart.append(marks);
  addHover(f, bars.length, h, (i) => {
    [...marks.children].forEach((m, j) => { m.style.opacity = j === i ? '1' : '0.45'; });
    const b = bars[i];
    const rows = b.payees.map((p) => tipRow(p.name, price(p.amount, money), COLOUR, h));
    if (b.payees.length !== 1) {
      const total = tipRow('Total', price(b.amount, money), null, h);
      if (rows.length > 0) total.classList.add('tip-total');
      rows.push(total);
    }
    return [el('div', { class: 'tip-title' }, monthLabel(b.month, 'long')), ...rows];
  }, () => {
    for (const m of marks.children) m.style.opacity = '1';
  });
}

function renderTable(data, current, h) {
  const { $, el, money, monthLabel } = h;
  const tbody = el('tbody');
  for (const c of current) {
    const tr = el('tr');
    const change = el('td');
    const span = el('span');
    const diff = changeOf(c);
    h.setDelta(span, -diff, diff === 0 ? '—' : `${diff > 0 ? '+' : '-'}${price(Math.abs(diff), money)}`);
    change.append(span);
    tr.append(
      el('td', {}, c.name), el('td', {}, c.group), el('td', {}, price(Math.round(c.yearly / 12), money)),
      el('td', { class: 'total' }, price(c.yearly, money)), change, el('td', {}, monthLabel(c.last.slice(0, 7))),
    );
    tbody.append(tr);
  }
  const total = el('tr');
  const attrs = { class: 'total' };
  total.append(el('td', attrs, 'Total'), el('td'), el('td', attrs, money(data.yearly / 12)), el('td', attrs, money(data.yearly)),
    el('td', attrs, data.change === null ? '—' : h.signedMoney(data.change)), el('td'));
  tbody.append(total);
  $('recurring-table').replaceChildren(headRow(['Cost', 'Group', 'Per month', 'Per year', 'Change on year before', 'Last paid'], h), tbody);
}
