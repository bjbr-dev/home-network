// The mortgage month by month: what really happened, then what the plan
// expects. Pure calculations, amounts in pence (the plan itself is in pounds).
//
// For every month: balance before + interest - payment - overpayment = balance
import { monthOf } from './networth.js';
import { flatten, norm } from './returns.js';

const MAX_MONTHS = 720; // a stop for the projection, well past any term
// A payment this much over the required one includes an overpayment. Smaller
// differences are rounding, or the odd days in a first payment.
const EXTRA = 0.1;
// Differences under this are pennies from rounding, not money owed.
const SLACK = 100;

// Stamp duty in England for a main home: the rate on the part of the price
// above each figure, in pounds. From 1 April 2025.
const STAMP_DUTY = [[125_000, 0.02], [250_000, 0.05], [925_000, 0.10], [1_500_000, 0.12]];

const sum = (items) => items.reduce((s, t) => s + t.amount, 0);

export function addMonths(month, n) {
  const [y, m] = month.split('-').map(Number);
  const total = y * 12 + (m - 1) + n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
}
export function monthsBetween(from, to) {
  const [a, b] = [from, to].map((x) => x.split('-').map(Number));
  return (b[0] - a[0]) * 12 + b[1] - a[1];
}

/** The level monthly payment that clears `balance` in `months`. `rate` is a yearly %. */
export function levelPayment(balance, rate, months) {
  const r = rate / 1200;
  const n = Math.max(1, months);
  return Math.round(r === 0 ? balance / n : (balance * r) / (1 - (1 + r) ** -n));
}

/** Stamp duty on a main home in England that replaces the last one, in pence. */
export function stampDuty(price) {
  return Math.round(STAMP_DUTY.reduce((tax, [from, rate], i) => {
    const to = (STAMP_DUTY[i + 1]?.[0] ?? Infinity) * 100;
    return tax + Math.max(0, Math.min(price, to) - from * 100) * rate;
  }, 0));
}

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/**
 * A plan with only what it should hold, or an error saying what's wrong:
 *   rates:        { "YYYY-MM": % } from that month until the next one listed
 *   overpayments: { "YYYY-MM": pounds } for that month only
 *   monthly:      pounds overpaid in every other month
 *   move:         { month, newPrice, salePrice, savings, costs, rate, years }
 * Blanks in `move` are null, and buildMortgage fills them in.
 */
export function cleanPlan(input) {
  const number = (value, what, max) => {
    if (typeof value !== 'number' || !(value >= 0 && value <= max)) throw new Error(`${what} must be from 0 to ${max}`);
    return value;
  };
  const byMonth = (map, what, max) => {
    const entries = Object.entries(map ?? {});
    if (entries.length > MAX_MONTHS) throw new Error(`Too many entries for ${what}`);
    return Object.fromEntries(entries.sort(([a], [b]) => a.localeCompare(b)).map(([month, value]) => {
      if (!MONTH.test(month)) throw new Error(`${month} isn't a month`);
      return [month, number(value, what, max)];
    }));
  };
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('The plan is missing');
  const move = input.move ?? {};
  if (move.month != null && !MONTH.test(move.month)) throw new Error(`${move.month} isn't a month`);
  const optional = (key, what, max) => (move[key] == null ? null : number(move[key], what, max));
  return {
    rates: byMonth(input.rates, 'Interest rate', 25),
    overpayments: byMonth(input.overpayments, 'Overpayment', 10_000_000),
    monthly: number(input.monthly ?? 0, 'Monthly overpayment', 1_000_000),
    move: {
      month: move.month ?? null,
      newPrice: optional('newPrice', 'New home price', 100_000_000),
      salePrice: optional('salePrice', 'Sale price', 100_000_000),
      savings: optional('savings', 'Savings added', 100_000_000),
      costs: optional('costs', 'Other costs', 10_000_000),
      rate: optional('rate', 'New interest rate', 25),
      years: optional('years', 'New term', 50),
    },
  };
}

/** The sums for a move: what the sale leaves, and so what has to be borrowed. */
function planMove(move, { owed, homeValue, rate, monthsLeft }) {
  const pence = (pounds) => Math.round((pounds ?? 0) * 100);
  const salePrice = move.salePrice === null ? homeValue : pence(move.salePrice);
  const newPrice = pence(move.newPrice);
  const savings = pence(move.savings);
  const costs = pence(move.costs);
  const duty = stampDuty(newPrice);
  const deposit = salePrice - owed + savings - duty - costs;
  const loan = Math.max(0, newPrice - deposit);
  const newRate = move.rate ?? rate;
  const months = move.years ? Math.round(move.years * 12) : Math.max(12, monthsLeft);
  return {
    month: move.month, salePrice, owed, savings, duty, costs, deposit, newPrice, loan,
    leftOver: Math.max(0, deposit - newPrice),
    loanToValue: newPrice > 0 ? loan / newPrice : 0,
    rate: newRate, months,
    payment: loan > 0 ? levelPayment(loan, newRate, months) : 0,
  };
}

/** What was paid and charged each month, by month. */
function actualMonths(transactions, interestPayees) {
  const months = new Map();
  for (const t of transactions) {
    if (norm(t.payee) === 'starting balance') continue;
    const m = months.get(monthOf(t.date)) ?? { interest: 0, paid: 0 };
    if (interestPayees.has(norm(t.payee))) m.interest -= t.amount;
    else m.paid += t.amount;
    months.set(monthOf(t.date), m);
  }
  return months;
}

/**
 * Every month from the first payment until it's paid off. The payment is
 * worked out again whenever the rate changes, over what's left of the term.
 * An overpayment leaves it alone, so the mortgage is paid off sooner.
 */
function project({ borrowed, actual, first, current, config, plan, homeValue }) {
  const rateChanges = Object.entries(plan.rates);
  const moving = plan.move.month && plan.move.newPrice && plan.move.month > current ? plan.move : null;
  let move = null;
  let end = addMonths(first, config.termYears * 12); // the month after the last payment
  let balance = borrowed;
  let rate = config.startRate;
  let payment = levelPayment(balance, rate, config.termYears * 12);
  let totalInterest = 0;
  let totalPrincipal = 0;
  const rows = [];

  for (let month = first, i = 0; i < MAX_MONTHS && (balance > 0 || month <= current || (moving && !move)); month = addMonths(month, 1), i += 1) {
    const planned = rateChanges.findLast(([from]) => from <= month && (!move || from > move.month))?.[1];
    const nextRate = planned ?? move?.rate ?? config.startRate;
    if (nextRate !== rate) {
      rate = nextRate;
      payment = levelPayment(balance, rate, monthsBetween(month, end));
    }

    const real = month <= current ? (actual.get(month) ?? { interest: 0, paid: 0 }) : null;
    const past = month < current;
    const before = balance;
    // This month may be part done, so fill in whatever hasn't happened yet.
    const interest = past || real?.interest ? real.interest : Math.round((before * rate) / 1200);
    // The last payment of the term clears the pennies left by rounding.
    const last = !past && monthsBetween(month, end) <= 1;
    const required = last ? before + interest : Math.min(payment, before + interest);
    let paid;
    let overpaid;
    if (real) {
      const extra = real.paid - required;
      overpaid = extra > required * EXTRA ? extra : 0;
      paid = real.paid - overpaid;
    }
    if (!past) {
      const wanted = Math.round((plan.overpayments[month] ?? plan.monthly) * 100);
      // Payments can be a penny or two out, if they're split between people.
      if (!real || paid < required - SLACK) paid = required;
      overpaid = Math.min(Math.max(overpaid ?? 0, wanted), Math.max(0, before + interest - paid));
    }
    balance = before + interest - paid - overpaid;
    totalInterest += interest;
    totalPrincipal += paid + overpaid - interest;
    const row = { month, past, rate, payment: paid, overpaid, interest, principal: paid + overpaid - interest, balance, totalInterest, totalPrincipal };
    rows.push(row);

    // The sale pays off the old mortgage after that month's payment.
    if (moving && month === moving.month) {
      move = planMove(moving, { owed: balance, homeValue, rate, monthsLeft: monthsBetween(month, end) - 1 });
      balance = move.loan;
      rate = move.rate;
      payment = move.payment;
      end = addMonths(month, move.months + 1);
      row.balance = balance;
      row.moved = true;
    }
  }
  return { rows, move };
}

/** How much can be overpaid each calendar year of the fix without a charge. */
function allowances(rows, config, borrowed) {
  if (!config.freeOverpayment || !config.fixedUntil) return [];
  const years = new Map();
  rows.forEach((r, i) => {
    if (r.month >= config.fixedUntil) return;
    const year = r.month.slice(0, 4);
    if (!years.has(year)) {
      const start = i === 0 ? borrowed : rows[i - 1].balance;
      years.set(year, { year, limit: Math.round((start * config.freeOverpayment) / 100), used: 0 });
    }
    years.get(year).used += r.overpaid;
  });
  return [...years.values()].map((y) => ({ ...y, over: y.used > y.limit + SLACK }));
}

/**
 * accounts:   [{ id, name, closed, transactions }], from slimTransaction
 * fullConfig: the whole of categories.json. `mortgage` has the terms, and
 *             `returns.property` says which accounts to read (see the README)
 * savedPlan:  from cleanPlan, or null to use the one in the config
 * today:      "YYYY-MM-DD"
 *
 * Returns null when the mortgage account is missing or has no payments.
 */
export function buildMortgage(accounts, fullConfig, savedPlan, today) {
  const config = fullConfig.mortgage;
  const property = fullConfig.returns?.property;
  const find = (name) => accounts.find((a) => norm(a.name) === norm(name));
  const account = property?.mortgage && find(property.mortgage);
  if (!config || !account) return null;

  const transactions = flatten(account.transactions, today);
  const borrowed = -sum(transactions.filter((t) => norm(t.payee) === 'starting balance'));
  const actual = actualMonths(transactions, new Set((property.interestPayees ?? []).map(norm)));
  if (borrowed <= 0 || actual.size === 0) return null;

  const plan = savedPlan ?? cleanPlan(config.plan ?? {});
  const home = property.home && find(property.home);
  const homeValue = home ? sum(flatten(home.transactions, today)) : 0;
  const current = monthOf(today);
  const first = [...actual.keys()].sort()[0];
  const shared = { borrowed, actual, first, current, config, homeValue };
  const { rows, move } = project({ ...shared, plan });

  // The same plan without moving, and with or without more overpayments, so
  // the saving isn't muddled up with a bigger loan.
  const noMove = { ...plan, move: cleanPlan({}).move };
  const staying = move ? project({ ...shared, plan: noMove }).rows : rows;
  const without = project({ ...shared, plan: { ...noMove, overpayments: {}, monthly: 0 } }).rows;

  const soFar = rows.findLast((r) => r.past) ?? null;
  const afterFix = config.fixedUntil ? staying.find((r) => r.month === config.fixedUntil && r.month > current) : null;
  return {
    plan,
    current,
    borrowed,
    owed: -sum(transactions),
    homeValue,
    interestSoFar: [...actual.values()].reduce((s, m) => s + m.interest, 0),
    principalSoFar: borrowed + sum(transactions),
    fixedUntil: config.fixedUntil ?? null,
    freeOverpayment: config.freeOverpayment ?? null,
    payment: (rows.find((r) => r.month === current) ?? soFar)?.payment ?? 0,
    afterFix: afterFix ? { month: afterFix.month, rate: afterFix.rate, payment: afterFix.payment } : null,
    paidOff: rows.at(-1).balance <= 0 ? rows.at(-1).month : null,
    totalInterest: rows.at(-1).totalInterest,
    saved: {
      interest: without.at(-1).totalInterest - staying.at(-1).totalInterest,
      months: monthsBetween(staying.at(-1).month, without.at(-1).month),
    },
    allowances: allowances(rows, config, borrowed),
    move,
    rows,
  };
}
