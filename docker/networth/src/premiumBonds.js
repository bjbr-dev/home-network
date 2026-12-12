// Premium Bonds luck: what was won each draw against what the prize fund rate
// says an average holder would win. Pure calculations, amounts in pence.
import { monthOf, monthRange } from './networth.js';

// Prizes are paid in the first week or so after the draw. Until then, a month
// with no prize yet isn't an unlucky month.
const RESULTS_IN_BY_DAY = 10;

/** "2026-11" + 2 -> "2027-01" */
export function addMonths(month, n) {
  const [y, m] = month.split('-').map(Number);
  const i = y * 12 + (m - 1) + n;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
}

/** The rate entry in force for a draw, or null if it's before the first one. */
export function rateFor(month, rates) {
  return rates.filter((r) => r.from <= month).sort((a, b) => (a.from < b.from ? 1 : -1))[0] ?? null;
}

/**
 * accounts: [{ name, transactions: [{ date, amount, payee }] }]
 * config:   { accounts, prizePayees, from?, receivedDates? }
 *   receivedDates maps a deposit's date in Actual to the date NS&I got it,
 *   for the ones that crossed a month end.
 * rates:    [{ from: "YYYY-MM", rate: percent a year, odds }]
 *
 * NS&I's rules: a deposit must be held for a whole calendar month, so June's
 * enters the August draw; a reinvested prize enters the very next draw.
 * NS&I doesn't say which Bonds go first when some are cashed in. This takes
 * them from the ones already in the draw, from the following month.
 *
 * Returns null when no listed account holds anything.
 */
export function buildPremiumBonds(accounts, config, rates, today) {
  const norm = (s) => (s ?? '').trim().toLowerCase();
  const bondAccounts = new Set(config.accounts.map(norm));
  const prizePayees = new Set(config.prizePayees.map(norm));

  const eligibleChange = new Map(); // draw month -> pence entering or leaving
  const prizes = new Map(); // draw month -> pence won
  for (const account of accounts) {
    const holdsBonds = bondAccounts.has(norm(account.name));
    for (const t of account.transactions) {
      if (t.date > today) continue;
      const isPrize = prizePayees.has(norm(t.payee)) && t.amount > 0;
      if (isPrize) {
        const draw = monthOf(t.date);
        prizes.set(draw, (prizes.get(draw) ?? 0) + t.amount);
      }
      if (!holdsBonds) continue;
      let from;
      if (isPrize || t.amount < 0) from = addMonths(monthOf(t.date), 1);
      else if (norm(t.payee) === 'starting balance') from = monthOf(t.date);
      else from = addMonths(monthOf(config.receivedDates?.[t.date] ?? t.date), 2);
      eligibleChange.set(from, (eligibleChange.get(from) ?? 0) + t.amount);
    }
  }
  if (eligibleChange.size === 0) return null;

  const thisMonth = monthOf(today);
  const start = config.from ?? [...eligibleChange.keys()].sort()[0];
  const eligibleIn = (month) =>
    Math.max(0, [...eligibleChange].reduce((s, [m, v]) => (m <= month ? s + v : s), 0));
  const resultsIn = prizes.has(thisMonth) || Number(today.slice(8)) >= RESULTS_IN_BY_DAY;
  const lastDraw = resultsIn ? thisMonth : addMonths(thisMonth, -1);

  let totalWon = 0;
  let totalExpected = 0;
  let eligibleMonths = 0; // sum of eligible balances, for the average return
  const draws = (start <= lastDraw ? monthRange(start, lastDraw) : []).map((month) => {
    const rate = rateFor(month, rates);
    if (!rate) throw new Error(`No Premium Bonds prize rate for ${month}`);
    const eligible = eligibleIn(month);
    const expected = (eligible * rate.rate) / 100 / 12;
    const won = prizes.get(month) ?? 0;
    totalWon += won;
    totalExpected += expected;
    eligibleMonths += eligible;
    return {
      month,
      eligible,
      rate: rate.rate,
      expected: Math.round(expected),
      won,
      totalWon,
      totalExpected: Math.round(totalExpected),
    };
  });

  const nextDraw = addMonths(lastDraw, 1);
  return {
    draws,
    won: totalWon,
    expected: Math.round(totalExpected),
    luck: totalExpected > 0 ? totalWon / totalExpected : null, // 1 = average
    luckyDraws: draws.filter((d) => d.won > d.expected).length,
    // What the prizes came to as a yearly rate, and what average luck gives.
    actualRate: eligibleMonths > 0 ? (totalWon / eligibleMonths) * 12 : null,
    averageRate: eligibleMonths > 0 ? (totalExpected / eligibleMonths) * 12 : null,
    next: { month: nextDraw, eligible: eligibleIn(nextDraw), rate: rateFor(nextDraw, rates)?.rate ?? null },
  };
}
