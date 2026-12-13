// Pure net-worth calculations: no I/O, no Actual dependency, so it can be
// unit-tested with plain data.
//
// Amounts are integers in minor units (pence), as Actual stores them.

/** "2026-03-14" -> "2026-03" */
export function monthOf(date) {
  return date.slice(0, 7);
}

/** Every "YYYY-MM" from `first` to `last` inclusive. */
export function monthRange(first, last) {
  const months = [];
  let [y, m] = first.split('-').map(Number);
  const [ly, lm] = last.split('-').map(Number);
  while (y < ly || (y === ly && m <= lm)) {
    months.push(`${y}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return months;
}

/**
 * Month-end balance of one account for each month in `months`.
 * `transactions` is [{ date: "YYYY-MM-DD", amount }]; anything dated after
 * `today` is ignored so scheduled/future entries don't inflate the figures.
 */
export function monthEndBalances(transactions, months, today) {
  const perMonth = new Map();
  let before = 0; // everything earlier than the first month shown
  const first = months[0];
  for (const t of transactions) {
    if (t.date > today) continue;
    const month = monthOf(t.date);
    if (month < first) {
      before += t.amount;
    } else {
      perMonth.set(month, (perMonth.get(month) ?? 0) + t.amount);
    }
  }
  let running = before;
  return months.map((month) => {
    running += perMonth.get(month) ?? 0;
    return running;
  });
}

export const OTHER = 'Other';

/**
 * Work out which category each account belongs to.
 * Returns { byAccount: Map<accountName, categoryName>, unmapped: [names] }.
 * Excluded accounts map to null. Matching is case-insensitive and trims spaces.
 */
export function categorise(accountNames, config) {
  const norm = (s) => s.trim().toLowerCase();
  const lookup = new Map();
  for (const category of config.categories) {
    for (const account of category.accounts ?? []) {
      lookup.set(norm(account), category.name);
    }
  }
  const excluded = new Set((config.exclude ?? []).map(norm));

  const byAccount = new Map();
  const unmapped = [];
  for (const name of accountNames) {
    if (excluded.has(norm(name))) {
      byAccount.set(name, null);
    } else if (lookup.has(norm(name))) {
      byAccount.set(name, lookup.get(norm(name)));
    } else {
      byAccount.set(name, OTHER);
      unmapped.push(name);
    }
  }
  return { byAccount, unmapped };
}

/**
 * Events from the config ({ date: "YYYY-MM" or "YYYY-MM-DD", label }),
 * keyed to a month and limited to months the report covers.
 */
export function buildEvents(events = [], months) {
  const inRange = new Set(months);
  return events
    .filter((e) => e && typeof e.date === 'string' && e.label)
    .map((e) => ({ month: monthOf(e.date), label: String(e.label) }))
    .filter((e) => inRange.has(e.month))
    .sort((a, b) => a.month.localeCompare(b.month));
}

/**
 * The first month net worth reaches each multiple of `stepPounds`
 * (default every £100k). A jump past several multiples in one month gives
 * one milestone, for the highest. Dips and recoveries don't repeat it.
 */
export function findMilestones(rows, stepPounds, value = (r) => r.total) {
  const step = stepPounds * 100;
  if (!(step > 0)) return [];
  const milestones = [];
  if (rows.length === 0) return milestones;
  // Whatever you already had when the history starts isn't a milestone.
  let best = Math.max(0, Math.floor(value(rows[0]) / step));
  for (const row of rows.slice(1)) {
    const reached = Math.floor(value(row) / step);
    if (reached > best) {
      milestones.push({ month: row.month, amount: reached * step });
      best = reached;
    }
  }
  return milestones;
}

/**
 * Build the full report.
 *
 * accounts: [{ name, closed, transactions: [{ date, amount }] }]
 * config:   { categories: [{ name, accounts, fire?, counted? }], exclude?, fireLabel? }
 * today:    "YYYY-MM-DD"
 *
 * Categories with `counted: false` (e.g. unvested shares) are reported
 * separately in `uncounted`, and never reach a total, change or milestone.
 */
export function buildReport(accounts, config, today) {
  const { byAccount } = categorise(accounts.map((a) => a.name), config);
  const included = accounts.filter((a) => byAccount.get(a.name) !== null);
  const counted = config.categories.filter((c) => c.counted !== false);
  const uncountedNames = config.categories.filter((c) => c.counted === false).map((c) => c.name);

  // Start at the first month any included account has a transaction.
  const dates = included.flatMap((a) => a.transactions.map((t) => t.date)).filter((d) => d <= today);
  if (dates.length === 0) {
    return {
      months: [],
      categories: [],
      uncounted: [],
      categoryOrder: counted.map((c) => c.name),
      fireCategories: [],
      events: [],
      milestones: { all: [], fire: [] },
      rows: [],
      accounts: [],
      unmapped: [],
      fireLabel: config.fireLabel ?? 'FIRE number',
    };
  }
  const firstMonth = monthOf(dates.reduce((a, b) => (a < b ? a : b)));
  const months = monthRange(firstMonth, monthOf(today));

  const accountRows = included.map((a) => ({
    name: a.name,
    category: byAccount.get(a.name),
    closed: Boolean(a.closed),
    balances: monthEndBalances(a.transactions, months, today),
  }));

  // An unmapped account only matters if it ever held money.
  const unmapped = accountRows
    .filter((a) => a.category === OTHER && a.balances.some((b) => b !== 0))
    .map((a) => a.name);
  const live = accountRows.filter((a) => a.category !== OTHER || unmapped.includes(a.name));

  const categoryNames = counted.map((c) => c.name);
  if (unmapped.length > 0) categoryNames.push(OTHER);
  const fireCategories = new Set(counted.filter((c) => c.fire).map((c) => c.name));

  const rows = months.map((month, i) => {
    const byCategory = Object.fromEntries(categoryNames.map((c) => [c, 0]));
    const uncounted = Object.fromEntries(uncountedNames.map((c) => [c, 0]));
    for (const a of live) (a.category in uncounted ? uncounted : byCategory)[a.category] += a.balances[i];
    const total = Object.values(byCategory).reduce((s, v) => s + v, 0);
    const fire = [...fireCategories].reduce((s, c) => s + (byCategory[c] ?? 0), 0);
    return { month, byCategory, uncounted, total, fire };
  });

  // Changes, mirroring the spreadsheet's Monthly Change / Annual Change columns.
  rows.forEach((row, i) => {
    const prev = rows[i - 1];
    row.change = prev ? row.total - prev.total : null;
    row.changePct = prev && prev.total !== 0 ? row.change / Math.abs(prev.total) : null;

    const yearAgo = rows[i - 12];
    row.annualChange = yearAgo ? row.total - yearAgo.total : null;
    row.annualChangePct = yearAgo && yearAgo.total !== 0 ? row.annualChange / Math.abs(yearAgo.total) : null;
  });

  // Drop categories that are zero throughout (e.g. a Cash ISA you no longer hold).
  const categories = categoryNames.filter((c) => rows.some((r) => r.byCategory[c] !== 0));

  return {
    events: buildEvents(config.events, months),
    // Separate sets for the two views, so FIRE-only marks FIRE milestones.
    milestones: {
      all: findMilestones(rows, config.milestoneStep ?? 100_000),
      fire: findMilestones(rows, config.milestoneStep ?? 100_000, (r) => r.fire),
    },
    fireCategories: categories.filter((c) => fireCategories.has(c)),
    months,
    categories,
    uncounted: uncountedNames.filter((c) => rows.some((r) => r.uncounted[c] !== 0)),
    // Full configured order, including empty categories, so colours stay
    // pinned to a category even when others drop out.
    categoryOrder: counted.map((c) => c.name),
    rows,
    accounts: live.map(({ name, category, closed, balances }) => ({
      name,
      category,
      closed,
      balance: balances[balances.length - 1],
    })),
    unmapped,
    fireLabel: config.fireLabel ?? 'FIRE number',
  };
}
