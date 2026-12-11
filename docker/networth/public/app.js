// Renders the net worth report from /api/networth. No dependencies.

const SLOTS = ['--s1', '--s2', '--s3', '--s4', '--s5', '--s6', '--s7', '--s8'];
const DARK_LABEL_SLOTS = new Set(['--s4']); // yellow fill takes near-black text
const SVG_NS = 'http://www.w3.org/2000/svg';
const $ = (id) => document.getElementById(id);

const gbp = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', maximumFractionDigits: 0 });
const gbpCompact = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', notation: 'compact', maximumFractionDigits: 1 });
const pct = new Intl.NumberFormat('en-GB', { style: 'percent', maximumFractionDigits: 1, signDisplay: 'exceptZero' });
const money = (pence) => gbp.format(pence / 100);
const signedMoney = (pence) => (pence > 0 ? '+' : '') + money(pence);
const monthLabel = (m, style = 'short') =>
  new Date(`${m}-01T00:00:00`).toLocaleDateString('en-GB', { month: style, year: 'numeric' });

let report = null;
let range = Number(localStorageGet('range') ?? 36);

function localStorageGet(key) {
  try { return localStorage.getItem(`networth:${key}`); } catch { return null; }
}
function localStorageSet(key, value) {
  try { localStorage.setItem(`networth:${key}`, value); } catch { /* ignore */ }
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
// filtering the range never repaints anything. "Other" is always grey.
function colourVar(category) {
  if (category === 'Other') return '--other';
  const i = report.categoryOrder.indexOf(category);
  return SLOTS[i % SLOTS.length];
}
const colour = (category) => `var(${colourVar(category)})`;

function setDelta(node, value, text) {
  node.textContent = text;
  node.className = `delta ${value > 0 ? 'up' : value < 0 ? 'down' : ''}`;
}

function legendItem(category) {
  const li = el('li');
  const key = el('span', { class: 'key' });
  key.style.background = colour(category);
  li.append(key, document.createTextNode(category));
  return li;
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
    setDelta($('annual-delta'), last.annualChange, `${pct.format(last.annualChangePct)} · avg ${pct.format(last.rollingAvgPct ?? 0)}/month`);
  }
  $('fire-label').textContent = report.fireLabel;
  $('fire').textContent = money(last.fire);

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
    const share = p.v / whole;
    const block = el('div', { title: `${p.c}: ${money(p.v)} (${Math.round(share * 100)}%)` });
    block.style.flex = `${p.v} 1 0`;
    block.style.background = colour(p.c);
    if (DARK_LABEL_SLOTS.has(colourVar(p.c))) block.style.color = '#0b0b0b';
    // Only print the share where it fits comfortably.
    if (share >= 0.07) block.textContent = `${Math.round(share * 100)}%`;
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

function renderChart() {
  const rows = range > 0 ? report.rows.slice(-range) : report.rows;
  const cats = report.categories;
  const chart = $('chart');
  const width = Math.max(320, chart.parentElement.clientWidth);
  const height = 360;
  const m = { top: 12, right: 8, bottom: 28, left: 64 };
  const plotW = width - m.left - m.right;
  const plotH = height - m.top - m.bottom;

  // Positive categories stack up from zero, negative ones stack down.
  const stacks = rows.map((r) => {
    let up = 0;
    let down = 0;
    const segs = [];
    for (const c of cats) {
      const v = r.byCategory[c];
      if (v > 0) { segs.push({ c, from: up, to: up + v }); up += v; }
      else if (v < 0) { segs.push({ c, from: down, to: down + v }); down += v; }
    }
    return { row: r, segs, up, down };
  });
  const maxV = Math.max(0, ...stacks.map((s) => s.up));
  const minV = Math.min(0, ...stacks.map((s) => s.down));
  const step = niceStep((maxV - minV) || 1, 5);
  const top = Math.ceil(maxV / step) * step;
  const bottom = Math.floor(minV / step) * step;
  const y = (v) => m.top + plotH - ((v - bottom) / (top - bottom || 1)) * plotH;

  const slot = plotW / rows.length;
  const barW = Math.max(1, Math.min(24, slot - 2));

  chart.replaceChildren();
  chart.setAttribute('viewBox', `0 0 ${width} ${height}`);

  // Gridlines and y ticks.
  const grid = svg('g');
  for (let v = bottom; v <= top + step / 2; v += step) {
    grid.append(svg('line', { x1: m.left, x2: width - m.right, y1: y(v), y2: y(v), stroke: v === 0 ? 'var(--axis)' : 'var(--grid)', 'stroke-width': 1 }));
    const label = svg('text', { x: m.left - 8, y: y(v) + 4, 'text-anchor': 'end' });
    label.textContent = gbpCompact.format(v / 100);
    grid.append(label);
  }
  chart.append(grid);

  // X labels: years at January (or every other year when cramped).
  const everyYears = slot * 12 < 48 ? 2 : 1;
  rows.forEach((r, i) => {
    const [yr, mo] = r.month.split('-').map(Number);
    if (mo === 1 && yr % everyYears === 0) {
      const t = svg('text', { x: m.left + slot * i + slot / 2, y: height - 8, 'text-anchor': 'middle' });
      t.textContent = String(yr);
      chart.append(t);
    }
  });

  const bars = svg('g');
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
      const top = seg.to > seg.from ? y1 : y1 + 2;
      const r = Math.min(4, barW / 2, h);
      const rt = roundTop ? r : 0;
      const rb = roundBottom ? r : 0;
      const d = `M${x},${top + rt} q0,-${rt} ${rt},-${rt} h${barW - 2 * rt} q${rt},0 ${rt},${rt}`
        + ` v${h - rt - rb} q0,${rb} -${rb},${rb} h-${barW - 2 * rb} q-${rb},0 -${rb},-${rb} z`;
      col.append(svg('path', { d, fill: colour(seg.c) }));
    };
    positives.forEach((seg, j) => draw(seg, j === positives.length - 1, false));
    negatives.forEach((seg, j) => draw(seg, false, j === negatives.length - 1));
    bars.append(col);
  });
  chart.append(bars);

  // One hit target per month, the full slot wide and full height.
  const hits = svg('g');
  stacks.forEach((s, i) => {
    const hit = svg('rect', { x: m.left + slot * i, y: m.top, width: slot, height: plotH, fill: 'transparent' });
    hit.addEventListener('pointerenter', () => showTip(s.row, i, slot, m, bars));
    hits.append(hit);
  });
  hits.addEventListener('pointerleave', () => hideTip(bars));
  chart.append(hits);
}

function showTip(row, i, slot, m, bars) {
  for (const g of bars.children) g.style.opacity = Number(g.dataset.i) === i ? '1' : '0.45';
  const tip = $('tip');
  tip.replaceChildren(el('div', { class: 'tip-title' }, monthLabel(row.month, 'long')));
  for (const c of [...report.categories].reverse()) {
    const v = row.byCategory[c];
    if (v === 0) continue;
    const r = el('div', { class: 'tip-row' });
    const key = el('span', { class: 'line' });
    key.style.background = colour(c);
    r.append(key, el('span', {}, c), el('strong', {}, money(v)));
    tip.append(r);
  }
  const total = el('div', { class: 'tip-row tip-total' });
  total.append(el('span'), el('span', {}, 'Total'), el('strong', {}, money(row.total)));
  tip.append(total);
  if (row.change !== null) {
    tip.append(el('div', { class: 'muted' }, `${signedMoney(row.change)} on the month`));
  }

  const chart = $('chart');
  const scale = chart.clientWidth / chart.viewBox.baseVal.width;
  tip.style.display = 'block';
  const xPx = (m.left + slot * (i + 0.5)) * scale;
  const left = xPx + 16 + tip.offsetWidth > chart.clientWidth ? xPx - 16 - tip.offsetWidth : xPx + 16;
  tip.style.left = `${Math.max(0, left)}px`;
  tip.style.top = `${m.top * scale}px`;
}

function hideTip(bars) {
  $('tip').style.display = 'none';
  for (const g of bars.children) g.style.opacity = '1';
}

function renderTable() {
  const rows = range > 0 ? report.rows.slice(-range) : report.rows;
  const table = $('table');
  table.replaceChildren();
  const head = el('tr');
  const columns = ['Month', ...report.categories, 'Total', 'Change', 'Change %', '12m avg', 'Annual change', 'Annual %', report.fireLabel];
  for (const c of columns) head.append(el('th', { scope: 'col' }, c));
  const thead = el('thead');
  thead.append(head);
  const tbody = el('tbody');
  const fmtPct = (v) => (v === null ? '' : pct.format(v));
  const fmtMoney = (v) => (v === null ? '' : signedMoney(v));
  for (const r of [...rows].reverse()) {
    const tr = el('tr');
    tr.append(el('td', {}, monthLabel(r.month)));
    for (const c of report.categories) tr.append(el('td', {}, money(r.byCategory[c])));
    tr.append(el('td', { class: 'total' }, money(r.total)));
    tr.append(el('td', {}, fmtMoney(r.change)));
    tr.append(el('td', {}, fmtPct(r.changePct)));
    tr.append(el('td', {}, fmtPct(r.rollingAvgPct)));
    tr.append(el('td', {}, fmtMoney(r.annualChange)));
    tr.append(el('td', {}, fmtPct(r.annualChangePct)));
    tr.append(el('td', {}, money(r.fire)));
    tbody.append(tr);
  }
  table.append(thead, tbody);
}

function renderAccounts() {
  const wrap = $('accounts');
  wrap.replaceChildren();
  for (const c of report.categories) {
    const accounts = report.accounts.filter((a) => a.category === c && (a.balance !== 0 || !a.closed));
    if (accounts.length === 0) continue;
    const box = el('div');
    const h = el('h3');
    const key = el('span', { class: 'key' });
    key.style.background = colour(c);
    h.append(key, document.createTextNode(c));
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

function renderAll() {
  if (!report || report.rows.length === 0) return;
  for (const b of document.querySelectorAll('[data-range]')) {
    b.setAttribute('aria-pressed', String(Number(b.dataset.range) === range));
  }
  const legend = $('legend');
  legend.replaceChildren(...report.categories.map(legendItem));
  renderSummary();
  renderChart();
  renderTable();
  renderAccounts();

  const unmapped = $('unmapped');
  unmapped.hidden = report.unmapped.length === 0;
  unmapped.textContent = report.unmapped.length
    ? `Not in any category yet, so counted as Other: ${report.unmapped.join(', ')}. Add them to categories.json.`
    : '';
  $('updated').textContent = `Updated ${new Date(report.updatedAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}`;
}

async function load(force = false) {
  $('content').classList.add('loading');
  try {
    const res = await fetch(`/api/networth${force ? '?refresh' : ''}`);
    const body = await res.json();
    if (!res.ok) throw new Error(body.error ?? res.statusText);
    report = body;
    $('error').hidden = true;
    renderAll();
  } catch (err) {
    $('error').hidden = false;
    $('error').textContent = `Couldn't load from Actual: ${err.message}`;
  } finally {
    $('content').classList.remove('loading');
  }
}

for (const b of document.querySelectorAll('[data-range]')) {
  b.addEventListener('click', () => {
    range = Number(b.dataset.range);
    localStorageSet('range', range);
    renderAll();
  });
}
$('refresh').addEventListener('click', () => load(true));
let resizeTimer;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => report && renderChart(), 150);
});
load();
