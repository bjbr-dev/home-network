// Renders the report from /api/report. No dependencies.
import { renderBonds } from './bonds.js';
import { renderReturns } from './returns.js';
import { renderIncome } from './income.js';
import { renderMortgage } from './mortgage.js';

const SLOTS = ['--s1', '--s2', '--s3', '--s4', '--s5', '--s6', '--s7', '--s8'];
const DARK_LABEL_SLOTS = new Set(['--s4']); // yellow fill takes near-black text
const SVG_NS = 'http://www.w3.org/2000/svg';
const $ = (id) => document.getElementById(id);

const gbp = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', maximumFractionDigits: 0 });
const gbpCompact = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', notation: 'compact', maximumFractionDigits: 1 });
const pct = new Intl.NumberFormat('en-GB', { style: 'percent', maximumFractionDigits: 1, signDisplay: 'exceptZero' });
const share = new Intl.NumberFormat('en-GB', { style: 'percent', maximumFractionDigits: 1 });
const money = (pence) => gbp.format(pence / 100);
const signedMoney = (pence) => (pence > 0 ? '+' : '') + money(pence);
const monthLabel = (m, style = 'short') =>
  new Date(`${m}-01T00:00:00`).toLocaleDateString('en-GB', { month: style, year: 'numeric' });

// View settings, remembered per browser.
const DEFAULTS = { range: '36', scope: 'all', mode: 'value', chart: 'bars', events: 'on', milestones: 'off', tab: 'worth', bonds: 'draws', returns: 'running', returnsScope: 'All investments', income: 'yearly', mortgage: 'next' };
const view = Object.fromEntries(Object.entries(DEFAULTS).map(([k, v]) => [k, stored(k) ?? v]));

let report = null;

function stored(key) {
  try { return localStorage.getItem(`finance:${key}`); } catch { return null; }
}
function store(key, value) {
  try { localStorage.setItem(`finance:${key}`, value); } catch { /* ignore */ }
}

function el(tag, attrs = {}, text) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text !== undefined) node.textContent = text;
  return node;
}
function svg(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

// Colour follows the category's position in the config, never its rank, so
// filters never repaint anything. "Other" is always grey.
function colourVar(category) {
  if (category === 'Other' || report.uncounted.includes(category)) return '--other';
  const i = report.categoryOrder.indexOf(category);
  return SLOTS[i % SLOTS.length];
}
const colour = (category) => `var(${colourVar(category)})`;

function setDelta(node, value, text) {
  node.textContent = text;
  node.className = `delta ${value > 0 ? 'up' : value < 0 ? 'down' : ''}`;
}

/** Categories shown but left out of every total, e.g. unvested shares. */
function shownUncounted() {
  return view.scope === 'all' ? report.uncounted : [];
}

function uncountedLegendItem(category) {
  const li = el('li');
  li.append(el('span', { class: 'dash' }), document.createTextNode(`${category} (not counted)`));
  return li;
}

function legendItem(category) {
  const li = el('li');
  const key = el('span', { class: 'key' });
  key.style.background = colour(category);
  li.append(key, document.createTextNode(category));
  return li;
}

/** Categories in view, per the All accounts / FIRE filter. */
function scopedCategories() {
  if (view.scope === 'fire') return report.categories.filter((c) => report.fireCategories.includes(c));
  return report.categories;
}

/**
 * Rows for the selected range and scope, with totals and changes worked out
 * over just the categories in view (so FIRE-only shows FIRE growth).
 */
function scopedRows() {
  const cats = scopedCategories();
  const all = report.rows.map((r) => {
    const total = cats.reduce((s, c) => s + r.byCategory[c], 0);
    return { month: r.month, byCategory: r.byCategory, uncounted: r.uncounted, total };
  });
  all.forEach((row, i) => {
    const prev = all[i - 1];
    row.change = prev ? row.total - prev.total : null;
    row.changePct = prev && prev.total !== 0 ? row.change / Math.abs(prev.total) : null;
    const yearAgo = all[i - 12];
    row.annualChange = yearAgo ? row.total - yearAgo.total : null;
    row.annualChangePct = yearAgo && yearAgo.total !== 0 ? row.annualChange / Math.abs(yearAgo.total) : null;
  });
  const range = Number(view.range);
  return range > 0 ? all.slice(-range) : all;
}

/** A category's plotted value: pence, or its share of the scoped total. */
function plotted(row, c) {
  if (view.mode !== 'percent') return row.byCategory[c];
  return row.total > 0 ? row.byCategory[c] / row.total : 0;
}
const fmtPlotted = (v) => (view.mode === 'percent' ? share.format(v) : money(v));

/**
 * Events and milestones keyed by month. Milestones follow the scope, so the
 * FIRE view marks when the FIRE total passed each step.
 */
function annotationsByMonth({ events = true, milestones = true } = {}) {
  const map = new Map();
  const add = (month, item) => map.set(month, [...(map.get(month) ?? []), item]);
  if (events) for (const e of report.events ?? []) add(e.month, { kind: 'event', label: e.label });
  if (milestones) {
    for (const m of report.milestones?.[view.scope] ?? []) {
      add(m.month, { kind: 'milestone', label: gbpCompact.format(m.amount / 100) });
    }
  }
  return map;
}

function renderSummary() {
  const rows = report.rows;
  const last = rows[rows.length - 1];
  $('total').textContent = money(last.total);
  setDelta($('total-delta'), last.change,
    last.change === null ? '' : `${signedMoney(last.change)} (${pct.format(last.changePct ?? 0)}) since last month`);

  if (last.annualChange === null) {
    $('annual').textContent = '—';
    $('annual-delta').textContent = 'Needs 12 months of history';
  } else {
    $('annual').textContent = signedMoney(last.annualChange);
    setDelta($('annual-delta'), last.annualChange, pct.format(last.annualChangePct));
  }
  $('fire-label').textContent = report.fireLabel;
  $('fire').textContent = money(last.fire);
  $('scope-fire').textContent = report.fireLabel.replace(/ number$/i, '') || 'FIRE';

  // Today's composition as a segmented bar (positive categories only).
  const parts = report.categories
    .map((c) => ({ c, v: last.byCategory[c] }))
    .filter((p) => p.v > 0);
  const whole = parts.reduce((s, p) => s + p.v, 0);
  const bar = $('segbar');
  const legend = $('segbar-legend');
  bar.replaceChildren();
  legend.replaceChildren();
  bar.setAttribute('aria-label', parts.map((p) => `${p.c} ${money(p.v)}`).join(', '));
  for (const p of parts) {
    const s = p.v / whole;
    const block = el('div', { title: `${p.c}: ${money(p.v)} (${Math.round(s * 100)}%)` });
    block.style.flex = `${p.v} 1 0`;
    block.style.background = colour(p.c);
    if (DARK_LABEL_SLOTS.has(colourVar(p.c))) block.style.color = '#0b0b0b';
    if (s >= 0.07) block.textContent = `${Math.round(s * 100)}%`;
    bar.append(block);
    legend.append(legendItem(p.c));
  }
}

function niceStep(span, targetTicks) {
  const raw = span / targetTicks;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  return (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
}

/**
 * Lay labels out in rows above the plot. Each label's line drops from the
 * label down through any rows below it, so a label may only go where:
 *  - it doesn't overlap another label in the same row,
 *  - no line from a label higher up passes through it, and
 *  - its own line won't pass through a label lower down.
 * A label with no such spot is left off; the tooltip and table still carry
 * it. Returns the number of rows used.
 */
function placeLabels(chart, items, plotRight, maxRows = 4) {
  const placed = []; // { row, left, right, x }
  const PAD = 6;
  for (const item of items) {
    const text = svg('text', { class: item.kind === 'event' ? 'event-label' : 'milestone-label' });
    text.textContent = item.label;
    chart.append(text);
    const w = text.getComputedTextLength();
    // Text sits to the right of its line, or to the left near the right edge.
    const anchorEnd = item.x + 4 + w > plotRight;
    const left = anchorEnd ? item.x - 4 - w : item.x + 4;
    const right = left + w;
    const fits = (row) => placed.every((p) => {
      if (p.row === row) return right + PAD < p.left || left - PAD > p.right;
      if (p.row < row) return p.x < left - PAD || p.x > right + PAD; // their line crosses this row
      return item.x < p.left - PAD || item.x > p.right + PAD; // our line crosses their row
    });
    let row = 0;
    while (row < maxRows && !fits(row)) row += 1;
    if (row === maxRows) {
      text.remove();
      item.row = null;
      continue;
    }
    placed.push({ row, left, right, x: item.x });
    item.row = row;
    item.text = text;
    text.setAttribute('x', anchorEnd ? item.x - 4 : item.x + 4);
    text.setAttribute('text-anchor', anchorEnd ? 'end' : 'start');
  }
  return placed.length ? Math.max(...placed.map((p) => p.row)) + 1 : 0;
}

function renderChart() {
  const rows = scopedRows();
  const cats = scopedCategories();
  const notes = annotationsByMonth({ events: view.events === 'on', milestones: view.milestones === 'on' });
  const chart = $('chart');
  const width = Math.max(320, chart.parentElement.clientWidth);
  const percent = view.mode === 'percent';
  $('chart-title').textContent = `${view.scope === 'fire' ? report.fireLabel.replace(/ number$/i, '') + ' categories' : 'By category'}, ${percent ? 'share of total' : 'month end'}`;
  // A share of the total means nothing for something outside the total.
  const uncounted = percent ? [] : shownUncounted();
  $('legend').replaceChildren(...cats.map(legendItem), ...uncounted.map(uncountedLegendItem));

  chart.replaceChildren();
  const m = { top: 12, right: 8, bottom: 28, left: 64 };
  const plotW = width - m.left - m.right;
  const slot = plotW / rows.length;
  const xCenter = (i) => m.left + slot * i + slot / 2;

  // Event labels first: how many rows they need sets the top margin.
  const items = [];
  rows.forEach((r, i) => {
    for (const n of notes.get(r.month) ?? []) items.push({ ...n, x: xCenter(i), i });
  });
  // Events take label space before milestones.
  items.sort((a, b) => (a.kind === b.kind ? a.i - b.i : a.kind === 'event' ? -1 : 1));
  const labelRows = placeLabels(chart, items, width - m.right);
  const LINE_H = 16;
  m.top = 12 + labelRows * LINE_H;
  const height = 340 + labelRows * LINE_H;
  const plotH = height - m.top - m.bottom;
  chart.setAttribute('viewBox', `0 0 ${width} ${height}`);
  for (const item of items) {
    if (item.text) item.text.setAttribute('y', 12 + item.row * LINE_H);
  }

  // Positive categories stack up from zero, negative ones stack down.
  const stacks = rows.map((r) => {
    let up = 0;
    let down = 0;
    const segs = [];
    for (const c of cats) {
      const v = plotted(r, c);
      if (v > 0) { segs.push({ c, from: up, to: up + v }); up += v; }
      else if (v < 0) { segs.push({ c, from: down, to: down + v }); down += v; }
      else segs.push({ c, from: up, to: up });
    }
    // Uncounted categories sit on top of the stack, as dashed lines.
    let above = up;
    const dashed = uncounted.map((c) => ({ value: r.uncounted[c], top: (above += Math.max(0, r.uncounted[c])) }));
    return { row: r, segs, up, down, dashed, above };
  });
  const maxV = Math.max(0, ...stacks.map((s) => s.above));
  const minV = Math.min(0, ...stacks.map((s) => s.down));
  const step = percent ? 0.25 : niceStep((maxV - minV) || 1, 5);
  // The small epsilon stops 1.0000000002 (float rounding) adding an empty tick.
  const top = Math.max(percent ? 1 : 0, Math.ceil(maxV / step - 1e-9) * step);
  const bottom = Math.floor(minV / step + 1e-9) * step;
  const y = (v) => m.top + plotH - ((v - bottom) / (top - bottom || 1)) * plotH;

  // Gridlines and y ticks.
  const grid = svg('g');
  for (let v = bottom; v <= top + step / 2; v += step) {
    grid.append(svg('line', { x1: m.left, x2: width - m.right, y1: y(v), y2: y(v), stroke: Math.abs(v) < 1e-9 ? 'var(--axis)' : 'var(--grid)', 'stroke-width': 1 }));
    const label = svg('text', { x: m.left - 8, y: y(v) + 4, 'text-anchor': 'end' });
    label.textContent = percent ? share.format(v) : gbpCompact.format(v / 100);
    grid.append(label);
  }
  chart.append(grid);

  // X labels: years at January (or every other year when cramped).
  const everyYears = slot * 12 < 48 ? 2 : 1;
  rows.forEach((r, i) => {
    const [yr, mo] = r.month.split('-').map(Number);
    if (mo === 1 && yr % everyYears === 0) {
      const t = svg('text', { x: xCenter(i), y: height - 8, 'text-anchor': 'middle' });
      t.textContent = String(yr);
      chart.append(t);
    }
  });

  // Event reference lines sit behind the data.
  const refs = svg('g');
  for (const item of items) {
    refs.append(svg('line', {
      x1: item.x, x2: item.x, y1: item.text ? 12 + item.row * LINE_H + 5 : m.top, y2: m.top + plotH,
      stroke: 'var(--ink-2)', 'stroke-width': item.kind === 'event' ? 1.5 : 1,
      'stroke-dasharray': item.kind === 'event' ? '6 4' : '2 3', opacity: item.kind === 'event' ? 0.7 : 0.5,
    }));
  }

  const marks = svg('g');
  if (view.chart === 'lines') {
    chart.append(refs);
    drawLines(marks, stacks, cats, xCenter, y);
  } else {
    drawBars(marks, stacks, slot, m, y);
    chart.append(refs);
  }
  chart.append(marks);
  uncounted.forEach((c, ci) => chart.append(drawDashed(stacks, ci, xCenter, y)));

  // Crosshair + one hit target per month, the full slot wide.
  const cross = svg('line', { y1: m.top, y2: m.top + plotH, stroke: 'var(--ink-2)', 'stroke-width': 1, visibility: 'hidden' });
  chart.append(cross);
  const hits = svg('g');
  stacks.forEach((s, i) => {
    const hit = svg('rect', { x: m.left + slot * i, y: m.top, width: slot, height: plotH, fill: 'transparent' });
    hit.addEventListener('pointerenter', () => {
      if (view.chart === 'lines') {
        cross.setAttribute('x1', xCenter(i));
        cross.setAttribute('x2', xCenter(i));
        cross.setAttribute('visibility', 'visible');
      } else {
        for (const g of marks.children) g.style.opacity = Number(g.dataset.i) === i ? '1' : '0.45';
      }
      showTip(s.row, cats, notes.get(s.row.month) ?? [], xCenter(i), m);
    });
    hits.append(hit);
  });
  hits.addEventListener('pointerleave', () => {
    $('tip').style.display = 'none';
    cross.setAttribute('visibility', 'hidden');
    for (const g of marks.children) g.style.opacity = '1';
  });
  chart.append(hits);
}

function drawBars(group, stacks, slot, m, y) {
  const barW = Math.max(1, Math.min(24, slot - 2));
  stacks.forEach((s, i) => {
    const x = m.left + slot * i + (slot - barW) / 2;
    const col = svg('g', { 'data-i': i });
    const positives = s.segs.filter((g) => g.to > g.from);
    const negatives = s.segs.filter((g) => g.to < g.from);
    const draw = (seg, roundTop, roundBottom) => {
      const y1 = y(Math.max(seg.from, seg.to));
      const y2 = y(Math.min(seg.from, seg.to));
      // 2px surface gap between stacked segments.
      const h = Math.max(0, y2 - y1 - 2);
      if (h <= 0) return;
      const yTop = seg.to > seg.from ? y1 : y1 + 2;
      const r = Math.min(4, barW / 2, h);
      const rt = roundTop ? r : 0;
      const rb = roundBottom ? r : 0;
      const d = `M${x},${yTop + rt} q0,-${rt} ${rt},-${rt} h${barW - 2 * rt} q${rt},0 ${rt},${rt}`
        + ` v${h - rt - rb} q0,${rb} -${rb},${rb} h-${barW - 2 * rb} q-${rb},0 -${rb},-${rb} z`;
      col.append(svg('path', { d, fill: colour(seg.c) }));
    };
    positives.forEach((seg, j) => draw(seg, j === positives.length - 1, false));
    negatives.forEach((seg, j) => draw(seg, false, j === negatives.length - 1));
    group.append(col);
  });
}

// Stacked lines, like Excel's: each category's band is a light wash with a
// 2px line along its top edge.
function drawLines(group, stacks, cats, xCenter, y) {
  cats.forEach((c, ci) => {
    const pts = stacks.map((s, i) => ({ x: xCenter(i), from: s.segs[ci].from, to: s.segs[ci].to }));
    if (pts.every((p) => p.from === p.to)) return;
    const top = pts.map((p) => `${p.x},${y(p.to)}`);
    const base = [...pts].reverse().map((p) => `${p.x},${y(p.from)}`);
    group.append(svg('polygon', { points: [...top, ...base].join(' '), fill: colour(c), 'fill-opacity': 0.18 }));
    // Only draw the edge where the category holds something, so an empty
    // category's line doesn't sit on top of the one below it.
    const has = pts.map((p) => p.from !== p.to);
    let run = [];
    const flush = () => {
      if (run.length > 1) {
        group.append(svg('polyline', {
          points: run.join(' '), fill: 'none', stroke: colour(c), 'stroke-width': 2,
          'stroke-linejoin': 'round', 'stroke-linecap': 'round',
        }));
      }
      run = [];
    };
    pts.forEach((p, i) => {
      // Include the neighbours of a non-empty point so the line rises from,
      // and falls back to, the band below.
      if (has[i] || has[i - 1] || has[i + 1]) run.push(top[i]);
      else flush();
    });
    flush();
  });
}

/** Dashed line for one uncounted category, only where it holds something. */
function drawDashed(stacks, ci, xCenter, y) {
  const group = svg('g');
  let run = [];
  const flush = () => {
    if (run.length > 1) {
      group.append(svg('polyline', {
        points: run.join(' '), fill: 'none', stroke: 'var(--other)', 'stroke-width': 2,
        'stroke-dasharray': '5 4', 'stroke-linejoin': 'round',
      }));
    }
    run = [];
  };
  stacks.forEach((s, i) => {
    if (s.dashed[ci].value !== 0) run.push(`${xCenter(i)},${y(s.dashed[ci].top)}`);
    else flush();
  });
  flush();
  return group;
}

function showTip(row, cats, notes, x, m) {
  const tip = $('tip');
  tip.replaceChildren(el('div', { class: 'tip-title' }, monthLabel(row.month, 'long')));
  for (const c of [...cats].reverse()) {
    const v = row.byCategory[c];
    if (v === 0) continue;
    const r = el('div', { class: 'tip-row' });
    const key = el('span', { class: 'line' });
    key.style.background = colour(c);
    const value = view.mode === 'percent' ? `${share.format(plotted(row, c))} · ${gbpCompact.format(v / 100)}` : money(v);
    r.append(key, el('span', {}, c), el('strong', {}, value));
    tip.append(r);
  }
  const total = el('div', { class: 'tip-row tip-total' });
  total.append(el('span'), el('span', {}, view.scope === 'fire' ? report.fireLabel : 'Total'), el('strong', {}, money(row.total)));
  tip.append(total);
  if (row.change !== null) tip.append(el('div', { class: 'muted' }, `${signedMoney(row.change)} on the month`));
  for (const c of shownUncounted()) {
    if (row.uncounted[c] === 0) continue;
    const r = el('div', { class: 'tip-row muted' });
    r.append(el('span', { class: 'dash' }), el('span', {}, `${c} (not counted)`), el('span', {}, money(row.uncounted[c])));
    tip.append(r);
  }
  for (const n of notes) tip.append(el('div', { class: 'tip-event' }, n.kind === 'milestone' ? `Passed ${n.label}` : n.label));

  placeTip(tip, $('chart'), x, m.top);
}

/** Show a tooltip beside x, flipping to the left near the chart's edge. */
function placeTip(tip, chart, x, top) {
  const scale = chart.clientWidth / chart.viewBox.baseVal.width;
  tip.style.display = 'block';
  const xPx = x * scale;
  const left = xPx + 16 + tip.offsetWidth > chart.clientWidth ? xPx - 16 - tip.offsetWidth : xPx + 16;
  tip.style.left = `${Math.max(0, left)}px`;
  tip.style.top = `${top * scale}px`;
}

// Table sort: which column and which way. Months start newest first.
const tableSort = { key: stored('sortKey') ?? 'month', dir: stored('sortDir') ?? 'desc' };

/** A £ figure with its % change underneath, small and grey. */
function stackedCell(amount, percent) {
  const td = el('td');
  if (amount === null) return td;
  td.append(el('div', {}, signedMoney(amount)));
  if (percent !== null) td.append(el('div', { class: 'sub' }, pct.format(percent)));
  return td;
}

function renderTable() {
  const rows = scopedRows();
  const cats = scopedCategories();
  const notes = annotationsByMonth();
  const totalLabel = view.scope === 'fire' ? report.fireLabel : 'Total';
  const eventsFor = (r) => (notes.get(r.month) ?? []).map((n) => (n.kind === 'milestone' ? `Passed ${n.label}` : n.label));

  // key: stable sort id; value: what it sorts by; cell: how it renders.
  const columns = [
    { key: 'month', label: 'Month', value: (r) => r.month, cell: (r) => el('td', {}, monthLabel(r.month)) },
    ...cats.map((c) => ({
      key: `cat:${c}`, label: c, value: (r) => plotted(r, c), cell: (r) => el('td', {}, fmtPlotted(plotted(r, c))),
    })),
    { key: 'total', label: totalLabel, value: (r) => r.total, cell: (r) => el('td', { class: 'total' }, money(r.total)) },
    { key: 'change', label: 'Change', value: (r) => r.change, cell: (r) => stackedCell(r.change, r.changePct) },
    { key: 'annual', label: 'Annual change', value: (r) => r.annualChange, cell: (r) => stackedCell(r.annualChange, r.annualChangePct) },
    ...shownUncounted().map((c) => ({
      key: `uncounted:${c}`, label: c, value: (r) => r.uncounted[c],
      cell: (r) => el('td', { class: 'muted' }, r.uncounted[c] === 0 ? '' : money(r.uncounted[c])),
    })),
    { key: 'events', label: 'Events', left: true, cell: (r) => el('td', { class: 'event' }, eventsFor(r).join(' · ')) },
  ];
  // A category that's gone from view falls back to the default sort.
  let sortCol = columns.find((c) => c.key === tableSort.key && c.value);
  if (!sortCol) {
    sortCol = columns[0];
    tableSort.key = 'month';
    tableSort.dir = 'desc';
  }

  const head = el('tr');
  for (const col of columns) {
    const th = el('th', col.left ? { scope: 'col', class: 'left' } : { scope: 'col' });
    if (!col.value) {
      th.textContent = col.label;
    } else {
      const active = col.key === tableSort.key;
      if (active) th.setAttribute('aria-sort', tableSort.dir === 'asc' ? 'ascending' : 'descending');
      const button = el('button', { type: 'button', class: 'sort' });
      button.append(document.createTextNode(col.label));
      if (active) button.append(el('span', { 'aria-hidden': 'true' }, tableSort.dir === 'asc' ? '↑' : '↓'));
      button.addEventListener('click', () => {
        // First click on a new column sorts biggest first (or newest first).
        tableSort.dir = active ? (tableSort.dir === 'asc' ? 'desc' : 'asc') : 'desc';
        tableSort.key = col.key;
        store('sortKey', tableSort.key);
        store('sortDir', tableSort.dir);
        renderTable();
      });
      th.append(button);
    }
    head.append(th);
  }
  const thead = el('thead');
  thead.append(head);

  // Blanks (e.g. no annual change in the first year) always sort last.
  const sign = tableSort.dir === 'asc' ? 1 : -1;
  const sorted = [...rows].sort((a, b) => {
    const va = sortCol.value(a);
    const vb = sortCol.value(b);
    if (va === null && vb === null) return 0;
    if (va === null) return 1;
    if (vb === null) return -1;
    return (va < vb ? -1 : va > vb ? 1 : 0) * sign;
  });

  const tbody = el('tbody');
  for (const r of sorted) {
    const tr = el('tr');
    for (const col of columns) tr.append(col.cell(r));
    tbody.append(tr);
  }
  $('table').replaceChildren(thead, tbody);
}

function renderAccounts() {
  const wrap = $('accounts');
  wrap.replaceChildren();
  for (const c of [...scopedCategories(), ...shownUncounted()]) {
    const accounts = report.accounts.filter((a) => a.category === c && (a.balance !== 0 || !a.closed));
    if (accounts.length === 0) continue;
    const box = el('div');
    const h = el('h3');
    const key = el('span', { class: 'key' });
    key.style.background = colour(c);
    if (report.uncounted.includes(c)) h.append(el('span', { class: 'dash' }), document.createTextNode(`${c} (not counted)`));
    else h.append(key, document.createTextNode(c));
    const t = el('table');
    for (const a of accounts.sort((x, y) => y.balance - x.balance)) {
      const tr = el('tr');
      tr.append(el('td', {}, a.name), el('td', {}, money(a.balance)));
      t.append(tr);
    }
    box.append(h, t);
    wrap.append(box);
  }
}

/** The tab in view. The others only exist when the config sets them up. */
function currentTab() {
  if (view.tab === 'returns' && report?.returns) return 'returns';
  if (view.tab === 'mortgage' && report?.mortgage) return 'mortgage';
  if (view.tab === 'income' && report?.income) return 'income';
  return view.tab === 'bonds' && report?.premiumBonds ? 'bonds' : 'worth';
}

function syncControls() {
  for (const b of document.querySelectorAll('[data-set]')) {
    b.setAttribute('aria-pressed', String(view[b.dataset.set] === b.dataset.value));
  }
  $('show-events').checked = view.events === 'on';
  $('show-milestones').checked = view.milestones === 'on';
}

function renderView() {
  syncControls();
  // Charts measure their width, so show the panel before drawing in it.
  const tab = currentTab();
  $('tabs').hidden = !report.premiumBonds && !report.returns && !report.income && !report.mortgage;
  $('tab-returns').hidden = !report.returns;
  $('tab-mortgage').hidden = !report.mortgage;
  $('tab-income').hidden = !report.income;
  $('tab-bonds').hidden = !report.premiumBonds;
  $('panel-worth').hidden = tab !== 'worth';
  $('panel-returns').hidden = tab !== 'returns';
  $('panel-mortgage').hidden = tab !== 'mortgage';
  $('panel-income').hidden = tab !== 'income';
  $('panel-bonds').hidden = tab !== 'bonds';
  if (tab === 'returns') {
    renderReturns(report.returns, view, {
      $, el, svg, money, signedMoney, pct, monthLabel, setDelta, niceStep, placeTip, colour, setView,
    });
    return;
  }
  if (tab === 'mortgage') {
    renderMortgage(report.mortgage, view, {
      $, el, svg, money, monthLabel, niceStep, placeTip,
      // The server sends back the new figures, worked out from the new plan.
      update: (mortgage) => {
        report.mortgage = mortgage;
        if (currentTab() === 'mortgage') renderView();
      },
    });
    return;
  }
  if (tab === 'income') {
    renderIncome(report.income, view, { $, el, svg, money, pct, monthLabel, niceStep, placeTip });
    return;
  }
  if (tab === 'bonds') {
    renderBonds(report.premiumBonds, view, { $, el, svg, money, signedMoney, monthLabel, setDelta, niceStep, placeTip });
    return;
  }
  renderChart();
  renderTable();
  renderAccounts();
}

function renderAll() {
  if (!report || report.rows.length === 0) return;
  renderSummary();
  renderView();

  const unmapped = $('unmapped');
  unmapped.hidden = report.unmapped.length === 0;
  unmapped.textContent = report.unmapped.length
    ? `Not in any category yet, so counted as Other: ${report.unmapped.join(', ')}. Add them to categories.json.`
    : '';
  $('updated').textContent = `Updated ${new Date(report.updatedAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}`;
}

async function load(force = false) {
  // Nothing to show until the first report arrives; after that, a refresh
  // dims the figures already on the page instead.
  $('spinner').hidden = report !== null;
  if (!report) $('error').hidden = true;
  $('content').classList.add('loading');
  try {
    const res = await fetch(`/api/report${force ? '?refresh' : ''}`);
    const body = await res.json();
    if (!res.ok) throw new Error(body.error ?? res.statusText);
    report = body;
    $('error').hidden = true;
    $('content').hidden = false; // before rendering: the chart measures its width
    renderAll();
  } catch (err) {
    $('error').hidden = false;
    $('error').textContent = `Couldn't load from Actual: ${err.message}`;
  } finally {
    $('spinner').hidden = true;
    $('content').classList.remove('loading');
  }
}

function setView(key, value) {
  view[key] = value;
  store(key, value);
  if (report) renderView();
}

for (const b of document.querySelectorAll('[data-set]')) {
  b.addEventListener('click', () => setView(b.dataset.set, b.dataset.value));
}
for (const key of ['events', 'milestones']) {
  $(`show-${key}`).addEventListener('change', (e) => {
    view[key] = e.target.checked ? 'on' : 'off';
    store(key, view[key]);
    if (report) renderChart();
  });
}
$('refresh').addEventListener('click', () => load(true));
let resizeTimer;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => report && renderView(), 150);
});
syncControls();
load();
