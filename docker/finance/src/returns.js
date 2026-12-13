// Contributions and investment returns, by account, category and year.
// Pure calculations, amounts in pence.
//
// Every transaction is sorted into one kind, so for any account or group:
//   starting value + money put in + moved between accounts + returns = value
// "Moved" is only for accounts sharing a tax allowance, like two ISAs. Money
// going into an ISA from anywhere else is paid in, as it uses the allowance.
import { monthOf, monthRange } from './networth.js';

/** Money in or out, in the order the page shows it. Share tax is negative. */
export const FLOWS = ['own', 'payroll', 'bonus', 'taxRelief', 'vest', 'tax'];

const GROWTH_PAYEES = new Set(['investment returns', 'interest', 'revaluation']);
// A percentage needs at least this long to mean much.
const MIN_DAYS = 90;
// Below this share of the year's peak, most of the money was there for only
// a small part of the year and a yearly percentage exaggerates.
const MIN_AVERAGE_OF_PEAK = 0.4;
// A group needs at least this share of its money in accounts that were valued.
const MIN_VALUED = 0.5;
// A yearly rate needs at least a year, or it scales up a few months' luck.
const MIN_RATE_DAYS = 365;
// Rates to look between: losing nearly everything, up to 100 times a year.
const RATE_STEPS = [-0.99, -0.9, -0.75, -0.5, -0.25, -0.1, 0, 0.1, 0.25, 0.5, 1, 2, 5, 10, 100];

export const norm = (s) => (s ?? '').trim().toLowerCase();
const dayNumber = (date) => Date.parse(date) / 86_400_000;
const sum = (items) => items.reduce((s, x) => s + x.amount, 0);

function monthEnd(month) {
  const [y, m] = month.split('-').map(Number);
  return `${month}-${new Date(Date.UTC(y, m, 0)).getUTCDate()}`;
}

/** The tax year starting on 6 April of `y`: { year: "2025/26", start, end }. */
export function taxYear(y) {
  return { year: `${y}/${String((y + 1) % 100).padStart(2, '0')}`, start: `${y}-04-06`, end: `${y + 1}-04-05` };
}
/** The calendar year that a date's tax year started in. */
export const taxYearStart = (date) => Number(date.slice(0, 4)) - (date.slice(5) < '04-06' ? 1 : 0);
export const within = (date, { start, end }) => date >= start && date <= end;

/** Splits as their parts, and nothing after `until`. */
export const flatten = (transactions, until) =>
  transactions.filter((t) => t.date <= until).flatMap((t) => t.parts ?? [t]);

/**
 * One holding per account in the chosen categories, except that `merge` joins
 * accounts that are really one (an account re-created in Actual, say). A
 * closed account sharing its name with another gets "(closed)" added.
 */
function buildHoldings(accounts, categories, config) {
  const wanted = new Set(config.categories);
  const categoryOf = new Map();
  for (const c of categories) for (const a of c.accounts ?? []) categoryOf.set(norm(a), c.name);
  const mergedName = new Map();
  for (const [name, members] of Object.entries(config.merge ?? {})) {
    for (const m of members) mergedName.set(norm(m), name);
  }

  const holdings = new Map();
  for (const account of accounts) {
    const category = categoryOf.get(norm(account.name));
    if (!wanted.has(category)) continue;
    const merged = mergedName.get(norm(account.name));
    const twin = accounts.some((a) => a !== account && norm(a.name) === norm(account.name));
    const name = merged ?? (twin && account.closed ? `${account.name} (closed)` : account.name);
    const key = merged ?? account.id;
    const holding = holdings.get(key) ?? { name, category, closed: true, accounts: [] };
    holding.closed &&= Boolean(account.closed);
    holding.accounts.push(account);
    holdings.set(key, holding);
  }
  return [...holdings.values()];
}

/**
 * What a transaction in `holding` is: { kind, to? }. A link between accounts
 * beats the tags, because Actual copies a transfer's notes to both sides.
 * Anything no rule covers is 'unknown', never a guess.
 */
function classify(t, holding, ctx) {
  const payee = norm(t.payee);
  const tags = new Set(norm(t.notes).match(/#[a-z]+/g) ?? []);
  if (payee === 'starting balance') return { kind: 'opening' };
  if (t.transferTo) {
    const to = ctx.byAccountId.get(t.transferTo);
    if (to === holding) return { kind: 'internal' };
    if (to) return { kind: 'move', to };
    return { kind: ctx.unvestedIds.has(t.transferTo) ? 'vest' : 'own' };
  }
  // Moves that aren't linked in Actual: a payee from the config, or one named
  // after another holding. Its own name isn't a move (paying into a pension
  // is often recorded under the pension's name).
  const to = ctx.transferPayees.get(payee) ?? ctx.byName.get(payee);
  if (to && to !== holding) return { kind: 'move', to };
  if (tags.has('#transfer')) return { kind: 'unknown' };
  if (tags.has('#charge')) return { kind: 'charge' };
  if (tags.has('#bonus')) return { kind: 'bonus' };
  if (tags.has('#contribution')) {
    if (ctx.taxReliefPayees.has(payee)) return { kind: 'taxRelief' };
    return { kind: ctx.payrollPayees.has(payee) ? 'payroll' : 'own' };
  }
  if (tags.has('#returns') || GROWTH_PAYEES.has(payee)) return { kind: 'growth' };
  if (payee === 'tax') return { kind: 'tax' };
  if (t.amount === 0) return { kind: 'internal' };
  return { kind: 'unknown' };
}

/**
 * The last month end with a valuation. Values are only updated monthly, so
 * later contributions would look like money that hasn't grown.
 */
function lastValuation(items, today) {
  const dates = items
    .filter((x) => x.kind === 'growth' && x.date === monthEnd(monthOf(x.date)))
    .map((x) => x.date);
  return dates.length > 0 ? dates.reduce((a, b) => (a > b ? a : b)) : today;
}

/**
 * One tax year's return as a single Modified Dietz period: returns ÷ the average
 * balance, with each payment weighted by how long it was there. Not
 * annualised. `pct` is null, with the reason in `why`, when it would mislead.
 */
function yearReturn(items, year, asOf, poundsOnly) {
  const yearEnd = year.end < asOf ? year.end : asOf;
  const before = sum(items.filter((x) => x.date < year.start));
  const inYear = items.filter((x) => within(x.date, year));
  const returns = sum(inYear.filter((x) => x.isReturn));
  const held = before !== 0 || inYear.some((x) => x.amount !== 0);
  const result = { year: year.year, returns, pct: null, why: null, held };
  if (!held) return result;

  const byDay = new Map();
  for (const x of inYear) if (x.amount !== 0) byDay.set(x.date, (byDay.get(x.date) ?? 0) + x.amount);
  const days = [...byDay.keys()].sort();
  let balance = before;
  let peak = before;
  for (const d of days) {
    balance += byDay.get(d);
    peak = Math.max(peak, balance);
  }
  const start = before !== 0 ? dayNumber(year.start) - 1 : dayNumber(days[0]);
  const end = balance === 0 && days.length > 0 ? dayNumber(days.at(-1)) : dayNumber(yearEnd);
  const span = end - start;
  const weighted = (x) => (x.amount * (end - dayNumber(x.date))) / span;
  const average = span > 0
    ? before + inYear.filter((x) => !x.isReturn).reduce((s, x) => s + weighted(x), 0)
    : 0;

  // The same average, for only the accounts with a valuation this year.
  const valued = new Set(inYear.filter((x) => x.kind === 'growth').map((x) => x.holding));
  const valuedAverage = span > 0
    ? sum(items.filter((x) => valued.has(x.holding) && x.date < year.start))
      + inYear.filter((x) => valued.has(x.holding) && x.kind !== 'growth' && x.kind !== 'charge').reduce((s, x) => s + weighted(x), 0)
    : 0;

  if (poundsOnly) result.why = 'poundsOnly';
  else if (valued.size === 0 || valuedAverage < average * MIN_VALUED) result.why = 'unvalued';
  else if (span < MIN_DAYS) result.why = 'short';
  else if (average <= 0 || average < peak * MIN_AVERAGE_OF_PEAK) result.why = 'uneven';
  else result.pct = returns / average;
  return result;
}

/**
 * The yearly rate that makes dated flows net to zero, worked out as Excel's
 * XIRR does (365-day years). Money paid in is negative. Null if no rate fits,
 * or more than one does, as none of them is then the answer.
 */
export function xirr(flows) {
  const first = Math.min(...flows.map((x) => dayNumber(x.date)));
  const net = (rate) =>
    flows.reduce((s, x) => s + x.amount / (1 + rate) ** ((dayNumber(x.date) - first) / 365), 0);
  const brackets = [];
  for (let i = 1; i < RATE_STEPS.length; i += 1) {
    if (net(RATE_STEPS[i - 1]) > 0 !== net(RATE_STEPS[i]) > 0) brackets.push([RATE_STEPS[i - 1], RATE_STEPS[i]]);
  }
  if (brackets.length !== 1) return null;
  let [low, high] = brackets[0];
  const lowPositive = net(low) > 0;
  for (let i = 0; i < 60; i += 1) {
    const mid = (low + high) / 2;
    if (net(mid) > 0 === lowPositive) low = mid;
    else high = mid;
  }
  return (low + high) / 2;
}

/**
 * The return per year since the first money went in: { pct, why }. The value
 * at `asOf` counts as if it were all taken out that day.
 */
function rateSinceStart(items, asOf, poundsOnly) {
  const moving = items.filter((x) => x.amount !== 0);
  if (moving.length === 0) return { pct: null, why: null };
  const dates = moving.map((x) => x.date).sort();
  const value = sum(moving);
  const end = value === 0 ? dates.at(-1) : asOf;
  if (poundsOnly) return { pct: null, why: 'poundsOnly' };

  // Pounds × days, for everything and for only the accounts ever valued.
  const valued = new Set(moving.filter((x) => x.kind === 'growth').map((x) => x.holding));
  const size = (list) => list.reduce((s, x) => s + x.amount * (dayNumber(end) - dayNumber(x.date)), 0);
  if (valued.size === 0 || size(moving.filter((x) => valued.has(x.holding))) < size(moving) * MIN_VALUED) {
    return { pct: null, why: 'neverValued' };
  }
  if (dayNumber(end) - dayNumber(dates[0]) < MIN_RATE_DAYS) return { pct: null, why: 'underYear' };
  const flows = moving.filter((x) => !x.isReturn).map((x) => ({ date: x.date, amount: -x.amount }));
  const pct = xirr([...flows, { date: end, amount: value }]);
  return { pct, why: pct === null ? 'noRate' : null };
}

/** Totals, years and month-by-month figures for a set of holdings. */
function summarise(name, holdings, all, { asOf, years, months, config }) {
  const members = new Set(holdings);
  // A move between two members isn't money in or out. If the two sides
  // differ, the holding grew on the way, so what's left over is a return.
  const items = all
    .filter((x) => members.has(x.holding) && x.date <= asOf && x.kind !== 'internal')
    .map((x) => ({
      ...x,
      isReturn: x.kind === 'growth' || x.kind === 'charge' || (x.kind === 'move' && members.has(x.to)),
    }));
  const shared = new Set(config.sharedAllowance ?? []);
  const allowance = (h) => (shared.has(h.category) ? 'shared' : h.category);
  const flowOf = (x) => {
    if (x.kind !== 'move' || x.isReturn) return x.kind;
    return allowance(x.holding) === allowance(x.to) ? 'moved' : 'own';
  };
  const flowsIn = (list) => ({
    ...Object.fromEntries([...FLOWS, 'moved'].map((k) => [k, sum(list.filter((x) => flowOf(x) === k))])),
    unknown: sum(list.filter((x) => x.kind === 'unknown')),
    charges: sum(list.filter((x) => x.kind === 'charge')),
  });
  const poundsOnly = holdings.length === 1 && (config.poundsOnly ?? []).some((n) => norm(n) === norm(name));
  const estimatedIn = (year) => holdings.some((h) => {
    const until = config.estimatedUntil?.[h.name];
    return Boolean(until) && year.start <= monthEnd(until)
      && items.some((x) => x.holding === h && x.date <= year.end);
  });

  return {
    name,
    opening: sum(items.filter((x) => x.kind === 'opening')),
    ...flowsIn(items),
    returns: sum(items.filter((x) => x.isReturn)),
    value: sum(items),
    perYear: {
      ...rateSinceStart(items, asOf, poundsOnly),
      estimated: holdings.some((h) => config.estimatedUntil?.[h.name] && items.some((x) => x.holding === h)),
    },
    years: years.map((year) => ({
      ...yearReturn(items, year, asOf, poundsOnly),
      ...flowsIn(items.filter((x) => within(x.date, year))),
      estimated: estimatedIn(year),
    })),
    series: months.map((month) => {
      const upTo = items.filter((x) => monthOf(x.date) <= month);
      const value = sum(upTo);
      return { month, value, putIn: value - sum(upTo.filter((x) => x.isReturn)) };
    }),
  };
}

/**
 * How much of a yearly allowance was used, from the first tax year with a
 * payment. Counts to today, not the last valuation, as paying in uses it
 * straight away. Taking money out doesn't give any back.
 * config.allowance: { name, limit } in pounds, for the sharedAllowance categories
 */
function buildAllowance(all, config, today) {
  const categories = config.sharedAllowance ?? [];
  const inside = (h) => categories.includes(h.category);
  const payments = all.filter((x) => inside(x.holding) && x.amount > 0
    && (FLOWS.includes(x.kind) || (x.kind === 'move' && !inside(x.to))));
  if (payments.length === 0) return null;
  const limit = config.allowance.limit * 100;
  const years = [];
  for (let y = Math.min(...payments.map((x) => taxYearStart(x.date))); y <= taxYearStart(today); y += 1) {
    const year = taxYear(y);
    const paid = payments.filter((x) => within(x.date, year));
    const used = sum(paid);
    years.push({
      year: year.year,
      byCategory: categories.map((c) => sum(paid.filter((x) => x.holding.category === c))),
      used,
      left: limit - used,
    });
  }
  return { name: config.allowance.name, limit, categories, years };
}

/**
 * How the equity in a home built up: deposit + payments - interest + growth.
 * config: { home, mortgage, interestPayees }
 */
function buildProperty(accounts, config, asOf) {
  const find = (name) => accounts.find((a) => norm(a.name) === norm(name));
  const home = find(config.home);
  const mortgage = config.mortgage ? find(config.mortgage) : null;
  if (!home) return null;
  const interestPayees = new Set((config.interestPayees ?? []).map(norm));
  const homeItems = flatten(home.transactions, asOf).filter((t) => t.amount !== 0);
  const loanItems = mortgage ? flatten(mortgage.transactions, asOf).filter((t) => t.amount !== 0) : [];

  const isGrowth = (t) => GROWTH_PAYEES.has(norm(t.payee));
  const isBought = (t) => ['purchase', 'starting balance'].includes(norm(t.payee));
  const isOpening = (t) => norm(t.payee) === 'starting balance';
  const isInterest = (t) => interestPayees.has(norm(t.payee));
  const isPayment = (t) => !isOpening(t) && !isInterest(t) && t.amount > 0;

  const price = sum(homeItems.filter(isBought));
  const value = sum(homeItems);
  return {
    name: home.name,
    price,
    value,
    growth: sum(homeItems.filter(isGrowth)),
    owed: -sum(loanItems),
    deposit: price + sum(loanItems.filter(isOpening)),
    payments: sum(loanItems.filter(isPayment)),
    interest: sum(loanItems.filter(isInterest)),
    equity: value + sum(loanItems),
    unknown: [
      ...homeItems
        .filter((t) => !isGrowth(t) && !isBought(t))
        .map((t) => ({ ...t, account: home.name })),
      ...loanItems
        .filter((t) => !isOpening(t) && !isInterest(t) && !isPayment(t))
        .map((t) => ({ ...t, account: mortgage.name })),
    ],
  };
}

/**
 * The home and its mortgage as one holding, worth the equity, so it can sit
 * beside the investments: the deposit and mortgage payments are money put in,
 * and mortgage interest is a charge. Kept out of sortTransactions because
 * growth in a home isn't income. Null if there's no home to add, or it's
 * already one of the investments.
 */
function propertyHolding(included, byAccountId, fullConfig, today) {
  const config = fullConfig.returns.property;
  const find = (name) => included.find((a) => norm(a.name) === norm(name));
  const home = config && find(config.home);
  if (!home || byAccountId.has(home.id)) return null;
  const mortgage = config.mortgage ? find(config.mortgage) : null;
  const category = fullConfig.categories.find((c) => (c.accounts ?? []).some((a) => norm(a) === norm(home.name)));
  const holding = {
    name: home.name,
    category: category?.name ?? 'Property',
    closed: Boolean(home.closed),
    accounts: mortgage ? [home, mortgage] : [home],
  };
  const interestPayees = new Set((config.interestPayees ?? []).map(norm));
  const homeItems = flatten(home.transactions, today);
  // A loan taken out to buy the home nets off its price, leaving the deposit.
  // If the home was already owned, the loan is part of the starting value too.
  const bought = homeItems.some((t) => norm(t.payee) === 'purchase');
  const homeKind = (t) => {
    const payee = norm(t.payee);
    if (payee === 'starting balance') return 'opening';
    if (payee === 'purchase') return 'own';
    if (GROWTH_PAYEES.has(payee)) return 'growth';
    return t.amount === 0 ? 'internal' : 'unknown';
  };
  const loanKind = (t) => {
    const payee = norm(t.payee);
    if (payee === 'starting balance') return bought ? 'own' : 'opening';
    if (interestPayees.has(payee)) return 'charge';
    if (t.amount === 0) return 'internal';
    return t.amount > 0 ? 'own' : 'unknown';
  };
  const items = [
    ...homeItems.map((t) => ({ ...t, holding, kind: homeKind(t) })),
    ...(mortgage ? flatten(mortgage.transactions, today).map((t) => ({ ...t, holding, kind: loanKind(t) })) : []),
  ];
  return { holding, items };
}

/**
 * Every transaction in the investments, up to `today`, with what it is. Shared
 * with the Income tab, so both read a transaction the same way.
 */
export function sortTransactions(accounts, fullConfig, today) {
  const config = fullConfig.returns;
  const excluded = new Set((fullConfig.exclude ?? []).map(norm));
  const included = accounts.filter((a) => !excluded.has(norm(a.name)));
  const holdings = buildHoldings(included, fullConfig.categories, config);

  const byAccountId = new Map();
  const byName = new Map();
  for (const h of holdings) {
    byName.set(norm(h.name), h);
    for (const a of h.accounts) {
      byAccountId.set(a.id, h);
      if (!byName.has(norm(a.name))) byName.set(norm(a.name), h);
    }
  }
  const unvested = new Set(
    fullConfig.categories.filter((c) => c.counted === false).flatMap((c) => (c.accounts ?? []).map(norm)),
  );
  const ctx = {
    byAccountId,
    byName,
    unvestedIds: new Set(accounts.filter((a) => unvested.has(norm(a.name))).map((a) => a.id)),
    // A destination that isn't there leaves the payee unmatched, so its
    // transactions are listed as unclassified rather than breaking the page.
    transferPayees: new Map(Object.entries(config.transferPayees ?? {}).map(([payee, to]) => [norm(payee), byName.get(norm(to))])),
    payrollPayees: new Set((config.payrollPayees ?? []).map(norm)),
    taxReliefPayees: new Set((config.taxReliefPayees ?? []).map(norm)),
  };

  const all = holdings.flatMap((holding) => holding.accounts.flatMap((a) =>
    flatten(a.transactions, today).map((t) => ({ ...t, holding, ...classify(t, holding, ctx) }))));
  return { included, holdings, byAccountId, all };
}

/**
 * accounts:   [{ id, name, closed, transactions }], from slimTransaction
 * fullConfig: the whole of categories.json; its `returns` block says what to
 *             include and how to read it (see the README)
 * today:      "YYYY-MM-DD"
 *
 * `total` includes the home, if there is one, and `withoutProperty` is the same
 * without it (null if there isn't). Returns null when none of the categories
 * holds anything.
 */
export function buildReturns(accounts, fullConfig, today) {
  const config = fullConfig.returns;
  const { included, holdings: investments, byAccountId, all: invested } = sortTransactions(accounts, fullConfig, today);
  if (invested.length === 0) return null;

  // Homes are valued less often, so the investments decide the date.
  const asOf = lastValuation(invested, today);
  const home = propertyHolding(included, byAccountId, fullConfig, today);
  const holdings = home ? [...investments, home.holding] : investments;
  const all = home ? [...invested, ...home.items] : invested;
  const firstOf = (list) => list.map((x) => x.date).reduce((a, b) => (a < b ? a : b));
  const growth = all.filter((x) => x.kind === 'growth');
  // Start at the first year with returns: before that there's only a starting value.
  const years = [];
  for (let y = taxYearStart(firstOf(growth.length > 0 ? growth : all)); y <= taxYearStart(asOf); y += 1) years.push(taxYear(y));
  const shared = { asOf, years, months: monthRange(monthOf(firstOf(all)), monthOf(asOf)), config };

  const interestPayees = new Set((config.cash?.interestPayees ?? []).map(norm));
  const prizePayees = new Set((config.cash?.prizePayees ?? []).map(norm));
  const cashItems = included.filter((a) => !byAccountId.has(a.id)).flatMap((a) => flatten(a.transactions, asOf));
  const cashIn = (payees, year) =>
    sum(cashItems.filter((t) => payees.has(norm(t.payee)) && within(t.date, year)));
  const property = config.property ? buildProperty(included, config.property, asOf) : null;

  return {
    asOf,
    years: years.map((y) => y.year),
    total: summarise('All investments', holdings, all, shared),
    withoutProperty: home ? summarise(`All except ${home.holding.category.toLowerCase()}`, investments, all, shared) : null,
    propertyCategory: home?.holding.category ?? null,
    categories: [...new Set([...fullConfig.categories.map((c) => c.name), ...holdings.map((h) => h.category)])]
      .filter((c) => holdings.some((h) => h.category === c))
      .map((c) => summarise(c, holdings.filter((h) => h.category === c), all, shared)),
    accounts: holdings.map((h) => {
      const { series, ...rest } = summarise(h.name, [h], all, shared); // the chart only shows groups
      return { ...rest, category: h.category, closed: h.closed, note: config.notes?.[h.name] ?? null };
    }),
    allowance: config.allowance ? buildAllowance(invested, config, today) : null,
    property,
    cash: config.cash
      ? years.map((year) => ({ year: year.year, interest: cashIn(interestPayees, year), prizes: cashIn(prizePayees, year) }))
      : null,
    unknown: [
      ...invested.filter((x) => x.kind === 'unknown').map((x) => ({ ...x, account: x.holding.name })),
      ...(property?.unknown ?? []),
    ].map(({ date, account, amount, payee, notes }) => ({ date, account, amount, payee, notes })),
  };
}
