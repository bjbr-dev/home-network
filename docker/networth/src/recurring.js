// What each recurring cost comes to a year, and how its price has changed.
// Pure calculations, amounts in pence and positive for money spent.
//
// A budget category counts when its note in Actual has #recurring. The
// category is tagged, not the payee, so it carries on through a change of
// provider.

const DAY = 86_400_000;
// A bill paid monthly or so adds up over this many days. Short of 365, so a
// payment that came a little early isn't a thirteenth.
const YEAR_SPAN = 345;
// That would lose three weeks of something paid more often than monthly, where
// an early payment matters less, so those get exactly 52 weeks.
const OFTEN = 13;
const OFTEN_SPAN = 364;
// Paid in this many months of the year or fewer, it's a renewal.
const RENEWAL_MONTHS = 3;
// Payments this close together, such as a deposit and the rest, or a refund,
// are one renewal.
const SAME_RENEWAL = 60;
// Renewals this far apart are yearly, so each one is a year's cost, even when
// it's paid some weeks early. Further than the second, a year was missed.
const YEARLY_GAP = [270, 456];
// A regular bill not paid for this long is winding down: only what was paid
// in the past year still counts. Once it has ended, it shows its last full cost.
const QUIET_DAYS = 100;
const ENDED_DAYS = { renewal: 456, regular: 365 };

const dayNumber = (date) => Date.parse(date) / DAY;
const daysBetween = (a, b) => dayNumber(b) - dayNumber(a);
const monthOf = (date) => date.slice(0, 7);
const sum = (list) => list.reduce((s, p) => s + p.amount, 0);
const monthsIn = (list) => new Set(list.map((p) => monthOf(p.date))).size;
const hasTag = (note, tag) => new RegExp(`#${tag}\\b`, 'i').test(note ?? '');

/**
 * Payments split into years, newest first. The newest counts back from
 * `end`, and each one before it from its own last payment.
 */
function intoYears(payments, end) {
  const years = [];
  let rest = payments;
  let last = dayNumber(end);
  while (rest.length > 0) {
    const start = (span) => rest.findIndex((p) => dayNumber(p.date) > last - span);
    let first = start(YEAR_SPAN);
    if (first < 0) break;
    if (new Set(rest.slice(first).map((p) => p.date)).size > OFTEN) first = start(OFTEN_SPAN);
    years.push(rest.slice(first));
    rest = rest.slice(0, first);
    if (rest.length > 0) last = dayNumber(rest.at(-1).date);
  }
  return years;
}

/** Payments grouped into renewals, oldest first. */
function intoRenewals(payments) {
  const renewals = [];
  for (const p of payments) {
    const current = renewals.at(-1);
    if (current && daysBetween(current[0].date, p.date) <= SAME_RENEWAL) current.push(p);
    else renewals.push([p]);
  }
  return renewals;
}

/** Who was paid, biggest first. Names differing only in case or spacing are one. */
function payeesOf(payments) {
  const totals = new Map();
  for (const p of payments) {
    const key = p.payee.trim().toLowerCase();
    const entry = totals.get(key) ?? { name: p.payee.trim(), amount: 0 };
    entry.amount += p.amount;
    totals.set(key, entry);
  }
  return [...totals.values()].filter((p) => p.name).sort((a, b) => b.amount - a.amount);
}

/**
 * Who is paid now, and who was before if they were replaced. Two payees used
 * side by side aren't a change, and nor is a bank's new spelling of the same
 * one ("ACME", "Acme Insurance Ltd"), so they're matched on their first word.
 */
function providerOf(payments) {
  const wordOf = (p) => p.payee.trim().toLowerCase().match(/[\p{L}\p{N}]+/u)?.[0] ?? '';
  const spans = new Map();
  for (const p of payments) {
    const span = spans.get(wordOf(p)) ?? { first: p.date };
    spans.set(wordOf(p), { ...span, name: p.payee.trim(), last: p.date });
  }
  const now = spans.get(wordOf(payments.at(-1)));
  const before = [...spans.values()].filter((x) => x.name && x.last < now.first).sort((a, b) => (a.last < b.last ? 1 : -1))[0];
  return { now: now.name, before: before?.name ?? null, until: before ? monthOf(before.last) : null };
}

function nextMonth(month) {
  const [y, m] = month.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

function buildCost(category, payments, today) {
  const base = { name: category.name, group: category.group, optional: hasTag(category.note, 'optional') };
  if (payments.length === 0) return { ...base, kind: 'unpaid', ended: true, yearly: 0, previous: null, bars: [] };

  const last = payments.at(-1).date;
  const quiet = daysBetween(last, today);
  const kind = monthsIn(intoYears(payments, last)[0]) <= RENEWAL_MONTHS ? 'renewal' : 'regular';
  const ended = quiet > ENDED_DAYS[kind];
  const renewals = kind === 'renewal' ? intoRenewals(payments) : [];
  const [shortest, longest] = YEARLY_GAP;
  const gap = renewals.length > 1 ? daysBetween(renewals.at(-2)[0].date, renewals.at(-1)[0].date) : null;
  const isYearly = kind === 'renewal' && (gap === null || gap >= shortest);

  let latest;
  let before;
  if (isYearly) {
    latest = renewals.at(-1);
    before = gap !== null && gap <= longest ? renewals.at(-2) : null;
  } else {
    [latest = [], before = null] = intoYears(payments, kind === 'regular' && quiet > QUIET_DAYS && !ended ? today : last);
    // A part-year, or one from before a long break, isn't a fair comparison.
    if (before && (monthsIn(before) < monthsIn(latest) * 0.8 || daysBetween(before.at(-1).date, latest[0].date) > QUIET_DAYS * 2)) before = null;
  }
  const previous = before ? sum(before) : null;

  const bars = [];
  if (kind === 'renewal') {
    for (const list of renewals) bars.push({ month: monthOf(list[0].date), amount: sum(list), payees: payeesOf(list) });
  } else {
    for (let m = monthOf(payments[0].date); m <= monthOf(today); m = nextMonth(m)) {
      const list = payments.filter((p) => monthOf(p.date) === m);
      bars.push({ month: m, amount: sum(list), payees: payeesOf(list) });
    }
  }
  return {
    ...base,
    kind,
    ended,
    yearly: sum(latest),
    previous: previous > 0 ? previous : null, // nothing to compare with a year of refunds
    last,
    provider: providerOf(payments),
    nextMonth: isYearly ? `${Number(last.slice(0, 4)) + 1}-${last.slice(5, 7)}` : null,
    bars,
  };
}

/**
 * accounts:   [{ transactions }] from slimTransaction, with categories. Every
 *             account counts, as only a tagged category's spending is used.
 * categories: [{ id, name, group, note }]
 * today:      "YYYY-MM-DD"
 *
 * Returns null when no category is tagged.
 */
export function buildRecurring(accounts, categories, today) {
  const tagged = categories.filter((c) => hasTag(c.note, 'recurring'));
  if (tagged.length === 0) return null;

  const payments = new Map(tagged.map((c) => [c.id, []]));
  for (const account of accounts) {
    for (const t of account.transactions.flatMap((x) => x.parts ?? [x])) {
      if (t.date > today || t.amount === 0) continue;
      payments.get(t.categoryId)?.push({ date: t.date, amount: -t.amount, payee: t.payee });
    }
  }
  const costs = tagged
    .map((c) => buildCost(c, payments.get(c.id).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)), today))
    .sort((a, b) => a.ended - b.ended || b.yearly - a.yearly);

  const current = costs.filter((c) => !c.ended);
  const compared = current.filter((c) => c.previous !== null);
  const total = (list, key) => list.reduce((s, c) => s + c[key], 0);
  return {
    month: monthOf(today),
    costs,
    yearly: total(current, 'yearly'),
    optional: total(current.filter((c) => c.optional), 'yearly'),
    // Only over costs with a full year to compare, so a new one isn't a rise.
    change: compared.length > 0 ? total(compared, 'yearly') - total(compared, 'previous') : null,
    previous: total(compared, 'previous'),
  };
}
