// Earned income by type, source and tax year: work, interest and capital
// gains. Pure calculations, amounts in pence.
//
// Gifts, refunds and growth that hasn't been sold are not income here.
import { monthOf, monthRange } from './networth.js';
import { flatten, norm, sortTransactions, taxYear, taxYearStart, within } from './returns.js';

/** In the order the page stacks and colours them. */
export const TYPES = [
  { key: 'pay', name: 'Pay' },
  { key: 'pension', name: 'Pension through work' },
  { key: 'shares', name: 'Shares' },
  { key: 'sideWork', name: 'Side work' },
  { key: 'savings', name: 'Interest, dividends and prizes' },
  { key: 'gains', name: 'Capital gains' },
];

/** The payslip's gross pay, from a note like "#gross8642.09", or null. */
export function grossPay(notes) {
  const match = /#gross\s*£?\s*([\d,]+(?:\.\d{1,2})?)/i.exec(notes ?? '');
  return match ? Math.round(Number(match[1].replaceAll(',', '')) * 100) : null;
}

/** { Name: [payees] } as a Map of payee -> name. */
const payeeNames = (groups) =>
  new Map(Object.entries(groups ?? {}).flatMap(([name, payees]) => payees.map((p) => [norm(p), name])));

/**
 * Money that reached a bank account, sorted by payee. An employer's payments
 * are pay until `payUntil`, then whatever else its payee matches. Ones under
 * `payMinimum` are expenses.
 */
function bankIncome(transactions, config, cash) {
  const pay = payeeNames(config.pay);
  const sideWork = payeeNames(config.sideWork);
  const dividends = payeeNames(config.dividends);
  const gains = payeeNames(config.gains);
  const interest = new Set((cash?.interestPayees ?? []).map(norm));
  const prizes = new Set((cash?.prizePayees ?? []).map(norm));
  const ignored = new Set((config.ignorePayees ?? []).map(norm));
  const watched = new Set((config.categories ?? []).map(norm));
  const minimum = (config.payMinimum ?? 0) * 100;

  const items = [];
  const unknown = [];
  for (const t of [...transactions].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))) {
    if (t.transferTo || t.amount === 0) continue;
    const payee = norm(t.payee);
    const add = (type, source, extra) => items.push({ date: t.date, type, source, amount: t.amount, tax: 0, ...extra });
    const employer = pay.get(payee);
    const isIncome = t.amount > 0 && watched.has(norm(t.category));
    if (employer && t.date <= (config.payUntil?.[employer] ?? '9999')) {
      if (Math.abs(t.amount) < minimum) continue;
      // Pay sent by mistake and taken back cancels the original, so the month
      // it was returned in doesn't show as negative.
      const mistake = items.findLastIndex((x) => x.net && x.source === employer && x.amount === -t.amount);
      if (t.amount < 0 && mistake >= 0) {
        items.splice(mistake, 1);
        continue;
      }
      const gross = grossPay(t.notes);
      add('pay', employer, gross === null ? { net: true } : { amount: gross, tax: gross - t.amount });
    } else if (sideWork.has(payee)) add('sideWork', sideWork.get(payee));
    else if (gains.has(payee)) add('gains', gains.get(payee));
    else if (dividends.has(payee)) {
      // A company you hold shares in may also send you bills and refunds.
      if (isIncome) add('savings', `${dividends.get(payee)} dividends`);
    } else if (interest.has(payee)) add('savings', 'Savings interest');
    else if (prizes.has(payee)) add('savings', 'Premium Bonds prizes');
    else if (isIncome && t.amount >= 100 && !ignored.has(payee)) unknown.push(t);
  }
  return { items, unknown };
}

/**
 * Shares from work are taxed as pay when sold, so they count then, at the
 * sale value: the cash received plus the tax withheld. The exception is a
 * vest taxed on the day and kept, whose transfer is tagged #contribution:
 * that counts when it vests, and any change by the time it's sold is a gain.
 */
function shareIncome(accounts, config, today) {
  if (!config.shares) return [];
  const find = (name) => accounts.find((a) => norm(a.name) === norm(name));
  const vested = find(config.shares.vested);
  const unvested = find(config.shares.unvested);
  const source = config.shares.name ?? 'Company shares';
  const list = [unvested, vested].filter(Boolean).flatMap((a) =>
    flatten(a.transactions, today).map((t) => ({ ...t, from: a })));
  const isTax = (t) => norm(t.payee) === 'tax';
  const taxedSale = new Set(list.filter((t) => t.from === vested && isTax(t)).map((t) => t.date));

  const items = [];
  let kept = 0; // the value of shares already taxed when they vested
  for (const t of list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))) {
    const add = (type, amount, tax = 0) => items.push({ date: t.date, type, source, amount, tax });
    const out = -t.amount;
    if (isTax(t)) add('shares', out, out);
    else if (!t.transferTo || out <= 0) continue;
    else if (t.from === unvested && t.transferTo === vested?.id) {
      if (!/#contribution\b/i.test(t.notes)) continue; // counts when sold
      kept += out;
      add('shares', out);
    } else if (t.from === vested && kept > 0 && !taxedSale.has(t.date)) {
      add('gains', out - kept);
      kept = 0;
    } else add('shares', out);
  }
  return items;
}

/**
 * Gains made by taking money out of an investment. The cost is shared out in
 * proportion to the value taken, as the tax rules pool shares. Values are
 * only known monthly, so a gain part-way through a month is an estimate.
 */
function realisedGains(holding, all) {
  const isGrowth = (x) => x.kind === 'growth' || x.kind === 'charge';
  const list = all
    .filter((x) => x.holding === holding && x.kind !== 'internal' && x.amount !== 0)
    .sort((a, b) => (a.date === b.date ? isGrowth(b) - isGrowth(a) : a.date < b.date ? -1 : 1));
  const items = [];
  let cost = 0;
  let value = 0;
  for (const x of list) {
    if (x.amount < 0 && !isGrowth(x) && value > 0) {
      const share = Math.min(1, -x.amount / value);
      const gain = Math.round(-x.amount - cost * share);
      cost -= cost * share;
      items.push({ date: x.date, type: 'gains', source: holding.name, amount: gain, tax: 0 });
    } else if (!isGrowth(x)) cost += x.amount;
    value += x.amount;
  }
  return items;
}

/**
 * accounts, fullConfig, today: as for buildReturns, whose `returns` block
 * says which accounts are investments. The `income` block is in the README.
 */
export function buildIncome(accounts, fullConfig, today) {
  const { income: config, returns } = fullConfig;
  const { included, holdings, byAccountId, all } = sortTransactions(accounts, fullConfig, today);
  const shareAccounts = new Set([config.shares?.vested, config.shares?.unvested].filter(Boolean).map(norm));

  const banks = included.filter((a) => !byAccountId.has(a.id) && !shareAccounts.has(norm(a.name)));
  const bank = bankIncome(
    banks.flatMap((a) => flatten(a.transactions, today).map((t) => ({ ...t, account: a.name }))),
    config,
    returns.cash,
  );
  const inCategories = (list) => holdings.filter((h) => (list ?? []).includes(h.category)
    && !h.accounts.some((a) => shareAccounts.has(norm(a.name))));
  const taxFree = new Set(inCategories(config.interestCategories));
  const items = [
    ...bank.items,
    ...shareIncome(accounts, config, today),
    ...all.filter((x) => x.kind === 'payroll' || x.kind === 'bonus')
      .map((x) => ({ date: x.date, type: 'pension', source: x.payee, amount: x.amount, tax: 0 })),
    ...all.filter((x) => x.kind === 'growth' && taxFree.has(x.holding))
      .map((x) => ({ date: x.date, type: 'savings', source: `${x.holding.category} interest`, amount: x.amount, tax: 0 })),
    ...inCategories(config.gainsCategories).flatMap((h) => realisedGains(h, all)),
  ].map((x) => ({ ...x, source: config.labels?.[x.source] ?? x.source }));
  if (items.length === 0) return null;

  const total = (list) => list.reduce((s, x) => s + x.amount, 0);
  const summary = (list) => ({
    byType: Object.fromEntries(TYPES.map(({ key }) => [key, total(list.filter((x) => x.type === key))])),
    total: total(list),
    tax: list.reduce((s, x) => s + x.tax, 0),
    // Some pay is only known after tax, so the year is understated.
    partNet: list.some((x) => x.net),
  });
  const first = items.map((x) => x.date).reduce((a, b) => (a < b ? a : b));
  const years = [];
  for (let y = taxYearStart(first); y <= taxYearStart(today); y += 1) years.push(taxYear(y));

  // A payslip note is only missed if an earlier one from that job has it.
  const firstGross = new Map();
  for (const x of bank.items) {
    if (x.type !== 'pay' || x.net) continue;
    if (x.date < (firstGross.get(x.source) ?? '9999')) firstGross.set(x.source, x.date);
  }

  return {
    types: TYPES,
    all: summary(items),
    years: years.map((year) => ({ year: year.year, ...summary(items.filter((x) => within(x.date, year))) })),
    months: monthRange(monthOf(first), monthOf(today)).map((month) => ({
      month, ...summary(items.filter((x) => monthOf(x.date) === month)),
    })),
    sources: TYPES.flatMap(({ key }) => {
      const mine = items.filter((x) => x.type === key);
      return [...new Set(mine.map((x) => x.source))].map((source) => {
        const list = mine.filter((x) => x.source === source);
        return { type: key, name: source, total: total(list), byYear: years.map((y) => total(list.filter((x) => within(x.date, y)))) };
      }).sort((a, b) => b.total - a.total);
    }),
    missingGross: bank.items
      .filter((x) => x.net && x.date > (firstGross.get(x.source) ?? '9999'))
      .map(({ date, source, amount }) => ({ date, source, amount })),
    unknown: bank.unknown.map(({ date, account, amount, payee, notes }) => ({ date, account, amount, payee, notes })),
  };
}
