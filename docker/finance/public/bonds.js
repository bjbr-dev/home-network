// The Premium Bonds tab: prizes won against average luck. app.js passes in its
// helpers, so there's one copy of each.

export function renderBonds(data, view, h) {
  const { $, el, money, signedMoney, monthLabel } = h;
  const rate = new Intl.NumberFormat('en-GB', { style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const whole = new Intl.NumberFormat('en-GB', { style: 'percent', maximumFractionDigits: 0 });
  const luck = (won, expected) => (expected > 0 ? whole.format(won / expected) : '—');

  if (data.draws.length === 0) {
    $('bonds-luck').textContent = '—';
    $('bonds-luck-delta').textContent = 'No draws yet';
    return;
  }

  $('bonds-luck').textContent = luck(data.won, data.expected);
  const diff = data.won - data.expected;
  h.setDelta($('bonds-luck-delta'), diff,
    diff === 0 ? 'Exactly average' : `${money(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'} than average`);
  $('bonds-won').textContent = money(data.won);
  $('bonds-won-sub').textContent = `${money(data.expected)} would be average`;
  $('bonds-rate').textContent = rate.format(data.actualRate);
  $('bonds-rate-sub').textContent = `Prize rate averaged ${rate.format(data.averageRate)}`;
  $('bonds-lucky').textContent = `${data.luckyDraws} of ${data.draws.length}`;
  $('bonds-lucky-sub').textContent = 'draws beat the average';
  $('bonds-next').textContent = money(data.next.eligible);
  $('bonds-next-sub').textContent = `${monthLabel(data.next.month)} draw${data.next.rate ? ` at ${data.next.rate.toFixed(2)}%` : ''}`;

  const running = view.bonds === 'running';
  $('bonds-title').textContent = running ? 'Prizes so far' : 'Prizes in each draw';
  renderChart(data.draws, running, h);

  const head = el('tr');
  for (const t of ['Draw', 'In the draw', 'Prize rate', 'Average prize', 'Won', 'Difference', 'Luck so far']) {
    head.append(el('th', { scope: 'col' }, t));
  }
  const thead = el('thead');
  thead.append(head);
  const tbody = el('tbody');
  for (const d of [...data.draws].reverse()) {
    const tr = el('tr');
    const gap = el('td');
    const gapText = el('span');
    h.setDelta(gapText, d.won - d.expected, signedMoney(d.won - d.expected));
    gap.append(gapText);
    tr.append(
      el('td', {}, monthLabel(d.month)), el('td', {}, money(d.eligible)), el('td', {}, `${d.rate.toFixed(2)}%`),
      el('td', {}, money(d.expected)), el('td', { class: 'total' }, money(d.won)),
      gap, el('td', {}, luck(d.totalWon, d.totalExpected)),
    );
    tbody.append(tr);
  }
  $('bonds-table').replaceChildren(thead, tbody);
}

function renderChart(draws, running, h) {
  const { $, el, svg, money, monthLabel } = h;
  const chart = $('bonds-chart');
  const tip = $('bonds-tip');
  const width = Math.max(320, chart.parentElement.clientWidth);
  const height = 300;
  const m = { top: 12, right: 8, bottom: 28, left: 64 };
  const plotW = width - m.left - m.right;
  const plotH = height - m.top - m.bottom;
  const slot = plotW / draws.length;
  const xCenter = (i) => m.left + slot * i + slot / 2;
  const won = (d) => (running ? d.totalWon : d.won);
  const expected = (d) => (running ? d.totalExpected : d.expected);

  const maxV = Math.max(1, ...draws.map((d) => Math.max(won(d), expected(d))));
  const step = h.niceStep(maxV, 5);
  const top = Math.ceil(maxV / step - 1e-9) * step;
  const y = (v) => m.top + plotH - (v / top) * plotH;

  chart.replaceChildren();
  chart.setAttribute('viewBox', `0 0 ${width} ${height}`);
  for (let v = 0; v <= top + step / 2; v += step) {
    chart.append(svg('line', { x1: m.left, x2: width - m.right, y1: y(v), y2: y(v), stroke: v === 0 ? 'var(--axis)' : 'var(--grid)' }));
    const label = svg('text', { x: m.left - 8, y: y(v) + 4, 'text-anchor': 'end' });
    label.textContent = money(v);
    chart.append(label);
  }
  draws.forEach((d, i) => {
    if (!d.month.endsWith('-01')) return;
    const t = svg('text', { x: xCenter(i), y: height - 8, 'text-anchor': 'middle' });
    t.textContent = d.month.slice(0, 4);
    chart.append(t);
  });

  const line = (value, stroke) => svg('polyline', {
    points: draws.map((d, i) => `${xCenter(i)},${y(value(d))}`).join(' '),
    fill: 'none', stroke, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round',
  });
  const marks = svg('g');
  if (running) {
    marks.append(line(won, 'var(--s1)'));
  } else {
    const barW = Math.max(1, Math.min(24, slot - 2));
    draws.forEach((d, i) => {
      const barH = y(0) - y(won(d));
      if (barH <= 0) return;
      const r = Math.min(4, barW / 2, barH);
      marks.append(svg('path', {
        d: `M${xCenter(i) - barW / 2},${y(0)} v${-(barH - r)} q0,-${r} ${r},-${r} h${barW - 2 * r} q${r},0 ${r},${r} v${barH - r} z`,
        fill: 'var(--s1)', 'data-i': i,
      }));
    });
  }
  chart.append(marks, line(expected, 'var(--ink-2)'));

  const cross = svg('line', { y1: m.top, y2: m.top + plotH, stroke: 'var(--ink-2)', 'stroke-width': 1, visibility: 'hidden' });
  chart.append(cross);
  const hits = svg('g');
  draws.forEach((d, i) => {
    const hit = svg('rect', { x: m.left + slot * i, y: m.top, width: slot, height: plotH, fill: 'transparent' });
    hit.addEventListener('pointerenter', () => {
      if (running) {
        cross.setAttribute('x1', xCenter(i));
        cross.setAttribute('x2', xCenter(i));
        cross.setAttribute('visibility', 'visible');
      } else {
        for (const bar of marks.children) bar.style.opacity = Number(bar.dataset.i) === i ? '1' : '0.45';
      }
      tip.replaceChildren(el('div', { class: 'tip-title' }, monthLabel(d.month, 'long')));
      for (const [name, value, colour] of [['Won', won(d), '--s1'], ['Average luck', expected(d), '--ink-2']]) {
        const row = el('div', { class: 'tip-row' });
        const key = el('span', { class: 'line' });
        key.style.background = `var(${colour})`;
        row.append(key, el('span', {}, name), el('strong', {}, money(value)));
        tip.append(row);
      }
      tip.append(el('div', { class: 'muted' }, `${money(d.eligible)} in the draw at ${d.rate.toFixed(2)}%`));
      h.placeTip(tip, chart, xCenter(i), m.top);
    });
    hits.append(hit);
  });
  hits.addEventListener('pointerleave', () => {
    tip.style.display = 'none';
    cross.setAttribute('visibility', 'hidden');
    for (const bar of marks.children) bar.style.opacity = '1';
  });
  chart.append(hits);
}
