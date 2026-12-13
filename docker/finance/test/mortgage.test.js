import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addMonths, buildMortgage, cleanPlan, levelPayment, monthsBetween, stampDuty } from '../src/mortgage.js';
import { createApp } from '../src/app.js';
import { planFile } from '../src/planFile.js';

const config = {
  categories: [{ name: 'Property', accounts: ['Home', 'Loan'] }],
  returns: { categories: [], property: { home: 'Home', mortgage: 'Loan', interestPayees: ['Lender Interest'] } },
  mortgage: { startRate: 2, fixedUntil: '2026-01', termYears: 10, freeOverpayment: 10 },
};
const PAYMENT = levelPayment(100_000_00, 2, 120);
const tx = (date, pence, payee) => ({ date, amount: pence, payee, notes: '', transferTo: null });

/** £100,000 borrowed in December 2023, with a payment each month up to `months`. */
function loan(months, extra = []) {
  const transactions = [tx('2023-12-15', -100_000_00, 'Starting Balance')];
  let balance = 100_000_00;
  for (let i = 0; i < months; i += 1) {
    const date = `${addMonths('2024-01', i)}-01`;
    const interest = Math.round((balance * 2) / 1200);
    transactions.push(tx(date, -interest, 'Lender Interest'), tx(date, PAYMENT, 'Bank'));
    balance += interest - PAYMENT;
  }
  return [
    { id: 'l', name: 'Loan', closed: false, transactions: [...transactions, ...extra] },
    { id: 'h', name: 'Home', closed: false, transactions: [tx('2023-12-15', 150_000_00, 'Purchase')] },
  ];
}
const plan = (p = {}) => cleanPlan(p);
const build = (p = {}, { months = 12, today = '2024-12-20', extra = [] } = {}) =>
  buildMortgage(loan(months, extra), config, plan(p), today);
const row = (m, month) => m.rows.find((r) => r.month === month);

test('month sums', () => {
  assert.equal(addMonths('2024-11', 3), '2025-02');
  assert.equal(addMonths('2024-01', -1), '2023-12');
  assert.equal(monthsBetween('2024-11', '2025-02'), 3);
});

test('a level payment clears the loan, with or without interest', () => {
  assert.equal(levelPayment(1200_00, 0, 12), 100_00);
  assert.equal(levelPayment(200_000_00, 6, 360), 1199_10); // a standard worked example
});

test('stamp duty is charged on each part of the price', () => {
  assert.deepEqual(
    [100_000, 125_000, 250_000, 400_000, 1_000_000, 2_000_000].map((p) => stampDuty(p * 100) / 100),
    [0, 0, 2_500, 10_000, 43_750, 153_750],
  );
});

test('every month balances, and the loan is cleared at the end of the term', () => {
  const m = build({ rates: { '2026-01': 5 }, overpayments: { '2025-03': 5000 } });
  let before = m.borrowed;
  for (const r of m.rows) {
    assert.equal(before + r.interest - r.payment - r.overpaid, r.balance, r.month);
    before = r.balance;
  }
  assert.equal(m.rows.at(-1).balance, 0);
  assert.equal(m.paidOff, '2033-12');
  assert.equal(m.rows.at(-1).totalPrincipal, m.borrowed);
});

test('past months are what happened, and later ones follow from the balance', () => {
  const m = build();
  assert.equal(row(m, '2024-11').past, true);
  assert.equal(row(m, '2024-12').past, false);
  assert.equal(row(m, '2024-12').balance, m.owed);
  assert.equal(m.principalSoFar, m.borrowed - m.owed);
  assert.equal(row(m, '2025-01').interest, Math.round((m.owed * 2) / 1200));
});

test('a month that is only part done is filled in, not counted twice', () => {
  const whole = build({}, { today: '2025-01-02', months: 13 });
  const interestOnly = loan(13);
  interestOnly[0].transactions.pop(); // charged, but the payment hasn't gone out
  const part = buildMortgage(interestOnly, config, plan(), '2025-01-02');
  const none = build({}, { today: '2025-01-02', months: 12 });
  assert.equal(row(part, '2025-01').balance, row(whole, '2025-01').balance);
  assert.equal(row(none, '2025-01').balance, row(whole, '2025-01').balance);
});

test('an overpayment already made this month uses up the planned one', () => {
  const extra = [tx('2024-12-10', 1000_00, 'Bank')];
  assert.equal(row(build({}, { extra }), '2024-12').overpaid, 1000_00);
  assert.equal(row(build({ overpayments: { '2024-12': 1500 } }, { extra }), '2024-12').overpaid, 1500_00);
});

test('a rate lasts until the next one, and changes the payment', () => {
  const m = build({ rates: { '2026-01': 5, '2027-01': 3 } });
  assert.deepEqual(['2025-12', '2026-01', '2026-12', '2027-01'].map((x) => row(m, x).rate), [2, 5, 5, 3]);
  assert.equal(row(m, '2025-12').payment, PAYMENT);
  assert.equal(row(m, '2026-01').payment, levelPayment(row(m, '2025-12').balance, 5, 96));
  assert.deepEqual(m.afterFix, { month: '2026-01', rate: 5, payment: row(m, '2026-01').payment });
});

test('overpaying at the same rate pays the loan off sooner and saves interest', () => {
  const m = build({ monthly: 100, overpayments: { '2025-02': 0 } });
  assert.equal(row(m, '2025-01').overpaid, 100_00);
  assert.equal(row(m, '2025-02').overpaid, 0);
  assert.equal(row(m, '2025-02').payment, PAYMENT);
  assert.ok(m.saved.interest > 0 && m.saved.months > 0);
  assert.deepEqual(build().saved, { interest: 0, months: 0 });
});

test('an overpayment stops at what is owed', () => {
  const m = build({ overpayments: { '2025-01': 999_999 } });
  assert.equal(m.paidOff, '2025-01');
  assert.equal(m.rows.at(-1).balance, 0);
});

test('the free allowance is a share of the balance as each year starts, until the fix ends', () => {
  const m = build({ overpayments: { '2025-03': 20_000 } });
  assert.deepEqual(m.allowances.map((a) => a.year), ['2024', '2025']);
  const [, a] = m.allowances;
  assert.equal(a.limit, Math.round(m.owed / 10));
  assert.deepEqual([a.used, a.over], [20_000_00, true]);
});

test('moving home pays off the old loan and starts the new one', () => {
  const m = build({ move: { month: '2026-06', newPrice: 300_000, salePrice: 160_000, savings: 20_000, costs: 5_000, rate: 4, years: 25 } });
  const { move } = m;
  const at = row(m, '2026-06');
  assert.equal(move.duty, 5_000_00);
  assert.equal(move.deposit, 160_000_00 - move.owed + 20_000_00 - 5_000_00 - 5_000_00);
  assert.equal(move.loan, 300_000_00 - move.deposit);
  assert.deepEqual([at.moved, at.balance], [true, move.loan]);
  assert.deepEqual([row(m, '2026-07').rate, row(m, '2026-07').payment], [4, levelPayment(move.loan, 4, 300)]);
  assert.equal(m.paidOff, addMonths('2026-06', 300));
  // The bigger loan isn't mixed into what overpaying saves.
  assert.equal(m.saved.interest, 0);
});

test('a move fills in blanks, and can leave money over', () => {
  const m = build({ move: { month: '2026-06', newPrice: 50_000 } });
  assert.equal(m.move.salePrice, 150_000_00);
  assert.equal(m.move.loan, 0);
  assert.ok(m.move.leftOver > 0);
  assert.equal(m.paidOff, '2026-06');
  assert.equal(build({ move: { month: '2026-06' } }).move, null);
  assert.equal(build({ move: { month: '2026-06', newPrice: 300_000 } }).move.months, 90); // what's left of the term
});

test('a plan is checked before it is used', () => {
  assert.throws(() => cleanPlan({ rates: { 'May 2026': 4 } }), /isn't a month/);
  assert.throws(() => cleanPlan({ rates: { '2026-05': -1 } }), /Interest rate/);
  assert.throws(() => cleanPlan({ overpayments: { '2026-05': '10' } }), /Overpayment/);
  assert.throws(() => cleanPlan(null), /missing/);
  assert.deepEqual(Object.keys(cleanPlan({ extra: 1 })), ['rates', 'overpayments', 'monthly', 'move']);
});

test('there is no mortgage without its settings, account or payments', () => {
  const today = '2024-12-20';
  assert.equal(buildMortgage(loan(12), { ...config, mortgage: undefined }, null, today), null);
  assert.equal(buildMortgage([], config, null, today), null);
  assert.equal(buildMortgage(loan(0), config, null, today), null);
});

test('the page can save a plan, and nothing else can be sent', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'plan-'));
  const path = join(dir, 'new', 'plan.json');
  let loads = 0;
  const server = createApp({
    loadAccounts: async () => { loads += 1; return loan(12); },
    loadConfig: async () => ({ ...config, mortgage: { ...config.mortgage, plan: { monthly: 50 } } }),
    plans: planFile(path),
    now: () => new Date('2024-12-20T12:00:00Z'),
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  t.after(async () => { server.close(); await rm(dir, { recursive: true }); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const put = (body, type = 'application/json') =>
    fetch(`${base}/api/mortgage-plan`, { method: 'PUT', headers: { 'content-type': type }, body });
  const report = async () => (await (await fetch(`${base}/api/report`)).json()).mortgage;

  assert.equal((await report()).plan.monthly, 50); // from the config until one is saved
  assert.equal((await put('{"monthly":75}', 'text/plain')).status, 415);
  assert.equal((await put('nonsense')).status, 400);
  assert.equal((await put('{"monthly":-1}')).status, 400);
  const saved = await put('{"monthly":75}');
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).plan.monthly, 75);
  assert.equal((await report()).plan.monthly, 75);
  assert.equal(JSON.parse(await readFile(path, 'utf8')).monthly, 75);
  assert.equal(loads, 1); // Actual wasn't asked again

  await writeFile(path, '{');
  await assert.rejects(planFile(path).load(), /can't be read/);
});
