import test from 'node:test';
import assert from 'node:assert/strict';
import { buildIncome, grossPay } from '../src/income.js';

const config = {
  categories: [
    { name: 'Pension', accounts: ['Pension'] },
    { name: 'Cash ISAs', accounts: ['Cash ISA'] },
    { name: 'General', accounts: ['GIA', 'Shares'] },
    { name: 'Cash', accounts: ['Bank', 'Savings'] },
    { name: 'Unvested', accounts: ['Unvested'], counted: false },
  ],
  exclude: ['Joint'],
  returns: {
    categories: ['Pension', 'Cash ISAs', 'General'],
    payrollPayees: ['Employer'],
    taxReliefPayees: ['HMRC'],
    cash: { interestPayees: ['Interest'], prizePayees: ['Prizes'] },
  },
  income: {
    pay: { 'Big Co': ['Employer', 'Employer Ltd'], 'Old Co': ['Old Co Ltd'] },
    payMinimum: 300,
    payUntil: { 'Old Co': '2023-06-30' },
    sideWork: { 'Old Co (freelance)': ['Old Co Ltd'] },
    dividends: { Power: ['Power plc'] },
    gains: { Startup: ['Startup Ltd'] },
    shares: { vested: 'Shares', unvested: 'Unvested' },
    interestCategories: ['Cash ISAs'],
    gainsCategories: ['General'],
    labels: { GIA: 'Trading account' },
    categories: ['Income'],
    ignorePayees: ['Tax office'],
  },
};
const tx = (date, pounds, payee, notes = '', extra = {}) =>
  ({ date, amount: Math.round(pounds * 100), payee, notes, transferTo: null, ...extra });
const transfer = (date, pounds, to, notes = '') => tx(date, pounds, to, notes, { transferTo: to });
const account = (name, transactions) => ({ id: name, name, closed: false, transactions });
const build = (accounts, today = '2024-12-31') => buildIncome(accounts, config, today);
const year = (r, y) => r.years.find((x) => x.year === y);
const source = (r, name) => r.sources.find((x) => x.name === name);

test('gross pay is read from the note', () => {
  assert.equal(grossPay('#gross8642.09'), 8642_09);
  assert.equal(grossPay('March pay #gross £8,642.5 thanks'), 8642_50);
  assert.equal(grossPay('#gross 3000'), 3000_00);
  assert.equal(grossPay('gross 3000'), null);
  assert.equal(grossPay(null), null);
});

test('pay counts before tax, or as take-home where the note is missing', () => {
  const r = build([account('Bank', [
    tx('2024-01-25', 2000, 'Employer'),
    tx('2024-04-25', 2100, 'Employer', '#gross3000'),
    tx('2024-05-25', 2100, 'Employer Ltd'),
    tx('2024-06-25', 50, 'Employer'), // expenses
  ])]);
  assert.deepEqual([year(r, '2023/24').total, year(r, '2023/24').tax, year(r, '2023/24').partNet], [2000_00, 0, true]);
  assert.deepEqual([year(r, '2024/25').total, year(r, '2024/25').tax], [5100_00, 900_00]);
  // Months before the first note are history, not something to fix.
  assert.deepEqual(r.missingGross, [{ date: '2024-05-25', source: 'Big Co', amount: 2100_00 }]);
});

test('a returned salary payment cancels the original', () => {
  const r = build([account('Bank', [
    tx('2023-12-25', 2000, 'Employer'), tx('2023-12-28', 2000, 'Employer'), tx('2024-01-02', -2000, 'Employer'),
    tx('2024-01-25', 2000, 'Employer'),
  ])]);
  assert.deepEqual(r.months.slice(0, 2).map((m) => m.total), [2000_00, 2000_00]);
  assert.equal(r.all.byType.pay, 4000_00);
});

test('an old employer becomes side work, at any amount, after leaving', () => {
  const r = build([account('Bank', [
    tx('2023-06-25', 2000, 'Old Co Ltd'), tx('2023-06-26', 20, 'Old Co Ltd'), tx('2023-09-01', 100, 'Old Co Ltd'),
  ])]);
  assert.deepEqual([r.all.byType.pay, r.all.byType.sideWork], [2000_00, 100_00]);
});

test('pension counts what came through work, not your own payments or tax relief', () => {
  const r = build([account('Pension', [
    tx('2024-01-01', 400, 'Employer', '#contribution'),
    tx('2024-01-01', 1000, 'Employer', '#contribution#bonus'),
    tx('2024-01-02', 800, 'Pension', '#contribution'),
    tx('2024-01-02', 200, 'HMRC', '#contribution'),
    tx('2024-01-31', 50, 'Investment Returns', '#returns'),
  ])]);
  assert.equal(r.all.total, 1400_00);
  assert.equal(r.all.byType.pension, 1400_00);
});

test('shares count when sold, at the value before tax', () => {
  const r = build([
    account('Unvested', [tx('2023-01-01', 5000, 'Share Grant'), transfer('2023-09-15', -1000, 'Shares'),
      tx('2024-02-01', -470, 'Tax'), transfer('2024-02-01', -530, 'Bank')]),
    account('Shares', [transfer('2023-09-15', 1000, 'Unvested'), tx('2023-12-31', 200, 'Investment Returns'),
      tx('2024-05-01', -564, 'Tax'), transfer('2024-05-01', -636, 'Bank')]),
    account('Bank', [transfer('2024-02-01', 530, 'Unvested'), transfer('2024-05-01', 636, 'Shares')]),
  ]);
  assert.deepEqual([year(r, '2023/24').total, year(r, '2023/24').tax], [1000_00, 470_00]);
  assert.deepEqual([year(r, '2024/25').total, year(r, '2024/25').tax], [1200_00, 564_00]);
  assert.equal(r.all.byType.gains, 0);
});

test('shares taxed on vesting and kept count then, and any change is a gain', () => {
  const r = build([
    account('Unvested', [tx('2023-01-01', 5000, 'Share Grant'), tx('2023-09-15', -470, 'Tax'),
      transfer('2023-09-19', -530, 'Shares', 'kept #contribution')]),
    account('Shares', [transfer('2023-09-19', 530, 'Unvested', 'kept #contribution'),
      tx('2023-10-31', 70, 'Investment Returns'), transfer('2023-11-22', -600, 'Bank')]),
  ]);
  assert.deepEqual([r.all.byType.shares, r.all.byType.gains, r.all.tax], [1000_00, 70_00, 470_00]);
});

test('a gain counts only when money is taken out, in proportion', () => {
  const r = build([account('GIA', [
    transfer('2023-05-01', 1000, 'Bank'),
    tx('2023-12-31', 250, 'Investment Returns', '#returns'),
    transfer('2024-05-01', -500, 'Bank'), // 40% of the value, so £400 of the cost
    tx('2024-06-30', 250, 'Investment Returns', '#returns'),
    transfer('2024-06-30', -1000, 'Bank'), // same day as the valuation
  ])]);
  assert.deepEqual(r.years.map((y) => [y.year, y.byType.gains]), [['2024/25', 500_00]]);
  assert.equal(source(r, 'Trading account').total, 500_00);
});

test('savings income counts Cash ISA interest, dividends and prizes, but not joint accounts', () => {
  const r = build([
    account('Savings', [tx('2024-01-01', 3, 'Interest')]),
    account('Cash ISA', [transfer('2023-12-01', 1000, 'Bank'), tx('2024-01-01', 4, 'Interest')]),
    account('Bank', [tx('2024-01-01', 25, 'Prizes'), tx('2024-01-01', 10, 'Power plc', '', { category: 'Income' }),
      tx('2024-01-02', -80, 'Power plc', '', { category: 'Bills' }), tx('2024-01-03', 30, 'Power plc', '', { category: 'Bills' }), tx('2024-01-01', 90, 'Startup Ltd')]),
    account('Joint', [tx('2024-01-01', 100, 'Interest')]),
  ]);
  assert.deepEqual([r.all.byType.savings, r.all.byType.gains], [42_00, 90_00]);
  assert.deepEqual(r.sources.map((s) => s.name), ['Premium Bonds prizes', 'Power dividends', 'Cash ISAs interest', 'Savings interest', 'Startup']);
});

test('gifts and refunds are left out, and a new payee in an income category is listed', () => {
  const r = build([account('Bank', [
    tx('2024-01-25', 2000, 'Employer', '', { category: 'Income' }),
    tx('2024-02-01', 5000, 'Dad', '', { category: 'Gifts' }),
    tx('2024-02-01', 400, 'Tax office', '', { category: 'Income' }),
    tx('2024-02-01', 700, 'New client', '', { category: 'Income' }),
    tx('2024-02-01', 0.01, 'Closed account', '', { category: 'Income' }),
    { ...transfer('2024-02-01', 900, 'GIA'), category: 'Income' },
  ])]);
  assert.equal(r.all.total, 2000_00);
  assert.deepEqual(r.unknown.map((u) => [u.payee, u.account]), [['New client', 'Bank']]);
});

test('every way of splitting the total agrees', () => {
  const r = build([
    account('Bank', [tx('2022-01-25', 2000, 'Employer'), tx('2024-04-25', 2100, 'Employer', '#gross3000')]),
    account('Savings', [tx('2024-12-31', 3, 'Interest')]),
  ]);
  const sum = (list) => list.reduce((s, x) => s + x.total, 0);
  for (const list of [r.years, r.months, r.sources]) assert.equal(sum(list), r.all.total);
});

test('nothing to show gives null', () => assert.equal(build([account('Bank', [])]), null));
