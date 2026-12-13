import test from 'node:test';
import assert from 'node:assert/strict';
import { FLOWS, buildReturns, xirr } from '../src/returns.js';
import { slimTransaction } from '../src/transactions.js';

const config = {
  categories: [
    { name: 'Property', accounts: ['Home', 'Mortgage'] },
    { name: 'Pension', accounts: ['Old pension', 'New pension'] },
    { name: 'ISAs', accounts: ['ISA', 'ISA (old)'] },
    { name: 'Cash ISAs', accounts: ['Cash ISA'] },
    { name: 'General', accounts: ['GIA', 'Coins', 'Shares'] },
    { name: 'Cash', accounts: ['Bank', 'Savings'] },
    { name: 'Unvested', accounts: ['Unvested'], counted: false },
  ],
  exclude: ['Joint'],
  returns: {
    categories: ['Pension', 'ISAs', 'Cash ISAs', 'General'],
    sharedAllowance: ['ISAs', 'Cash ISAs'],
    merge: { ISA: ['ISA', 'ISA (old)'] },
    payrollPayees: ['Employer'],
    taxReliefPayees: ['HMRC'],
    transferPayees: { 'Partial Surrender': 'New pension' },
  },
};
const tx = (date, pounds, payee, notes = '', transferTo = null) =>
  ({ date, amount: Math.round(pounds * 100), payee, notes, transferTo });
const fromBank = (date, pounds) => tx(date, pounds, 'Bank', '', 'Bank');
const account = (name, transactions, extra = {}) => ({ id: name, name, closed: false, transactions, ...extra });
const build = (accounts, returns = {}, today = '2024-12-31') =>
  buildReturns(accounts, { ...config, returns: { ...config.returns, ...returns } }, today);
const named = (r, name) => [...r.accounts, ...r.categories, r.total].find((x) => x.name === name);
const year = (r, name, y) => named(r, name).years.find((x) => x.year === y);
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`);

/** starting value + money put in + moved + returns = value, for everything. */
function assertBalances(r) {
  for (const s of [r.total, ...r.categories, ...r.accounts]) {
    const flows = FLOWS.reduce((t, k) => t + s[k], 0) + s.moved + s.unknown;
    assert.equal(s.opening + flows + s.returns, s.value, s.name);
  }
}

test('each kind of money in is kept apart, and charges are negative returns', () => {
  const r = build([account('New pension', [
    tx('2024-01-01', 100, 'Employer', '#contribution'),
    tx('2024-01-02', 50, 'Employer', '#contribution#bonus'),
    tx('2024-01-03', 80, 'New pension', '#contribution'), // its own name isn't a move
    tx('2024-01-03', 20, 'HMRC', '#contribution 20% relief'),
    tx('2024-12-31', 30, 'Investment Returns', '#returns'),
    tx('2024-12-31', -5, 'Admin', '#returns#charge'),
  ])]);
  const p = named(r, 'New pension');
  assert.deepEqual(
    [p.payroll, p.bonus, p.own, p.taxRelief, p.returns, p.charges, p.value],
    [100_00, 50_00, 80_00, 20_00, 25_00, -5_00, 275_00],
  );
  assertBalances(r);
});

test('a starting balance is never new money, whatever its tag', () => {
  const r = build([account('GIA', [
    tx('2023-12-31', 1000, 'Starting Balance', '#contribution'),
    tx('2024-12-31', 100, 'Investment Returns', '#returns'),
  ])]);
  assert.equal(named(r, 'GIA').opening, 1000_00);
  assert.equal(named(r, 'GIA').own, 0);
  assert.deepEqual(r.years, ['2024/25']);
  near(year(r, 'GIA', '2024/25').pct, 0.1);
});

test('unlinked pension moves are not new money, and the difference is a return', () => {
  const r = build([
    account('Old pension', [
      tx('2024-01-01', 1000, 'Employer', '#contribution'),
      tx('2024-06-01', -400, 'Partial Surrender', '#transfer'),
      tx('2024-07-01', -600, 'New pension'),
    ]),
    account('New pension', [
      tx('2024-06-08', 401, 'Old pension', '#transfer'),
      tx('2024-07-01', 602, 'Old pension', '#contribution'), // wrongly tagged as new
    ]),
  ]);
  assert.equal(named(r, 'Old pension').moved, -1000_00);
  assert.equal(named(r, 'New pension').moved, 1003_00);
  const pension = named(r, 'Pension');
  assert.deepEqual([pension.payroll, pension.own, pension.moved, pension.returns], [1000_00, 0, 0, 3_00]);
  assert.deepEqual(r.unknown, []);
  assertBalances(r);
});

test('money into an ISA from another investment is paid in, and nets to zero in the total', () => {
  const r = build([
    account('GIA', [
      tx('2024-01-01', 500, 'Bank', '#contribution', 'Bank'),
      tx('2024-03-01', -200, 'ISA', '#transfer', 'ISA'),
    ]),
    account('ISA', [tx('2024-03-01', 200, 'GIA', '#transfer', 'GIA')]),
    // Actual copies the notes to the paying side; the bank isn't an investment.
    account('Bank', [tx('2024-01-01', -500, 'GIA', '#contribution', 'GIA')]),
  ]);
  assert.deepEqual([named(r, 'General').own, named(r, 'General').moved], [300_00, 0]);
  assert.deepEqual([named(r, 'ISAs').own, named(r, 'ISAs').moved], [200_00, 0]);
  assert.deepEqual([r.total.own, r.total.moved, r.total.returns], [500_00, 0, 0]);
  assertBalances(r);
});

test('a move between ISAs does not use the allowance, so is not paid in', () => {
  const r = build([
    account('Cash ISA', [fromBank('2024-01-01', 100), tx('2024-03-01', -100, 'ISA', '', 'ISA')]),
    account('ISA', [tx('2024-03-01', 100, 'Cash ISA', '', 'Cash ISA')]),
  ]);
  assert.deepEqual([named(r, 'Cash ISAs').own, named(r, 'Cash ISAs').moved], [100_00, -100_00]);
  assert.deepEqual([named(r, 'ISAs').own, named(r, 'ISAs').moved], [0, 100_00]);
  assert.deepEqual([r.total.own, r.total.moved], [100_00, 0]);
  assertBalances(r);
});

test('the ISA allowance counts payments in to today, but not moves or withdrawals', () => {
  const r = build([
    account('GIA', [fromBank('2023-01-01', 500), tx('2024-04-30', 1, 'Investment Returns'), tx('2024-05-01', -30, 'ISA', '', 'ISA')]),
    account('Cash ISA', [fromBank('2023-04-05', 10), fromBank('2023-04-06', 20), tx('2024-05-02', -25, 'ISA', '', 'ISA')]),
    account('ISA', [
      tx('2023-01-01', 1000, 'Starting Balance', '#contribution'),
      tx('2024-05-01', 30, 'GIA', '', 'GIA'),
      tx('2024-05-02', 25, 'Cash ISA', '', 'Cash ISA'),
      fromBank('2024-06-01', -40),
      fromBank('2024-06-20', 5), // after the last valuation
    ]),
  ], { allowance: { name: 'ISA', limit: 50 } }, '2024-06-30');
  assert.equal(r.asOf, '2024-04-30');
  assert.deepEqual(r.allowance, {
    name: 'ISA',
    limit: 50_00,
    categories: ['ISAs', 'Cash ISAs'],
    years: [
      { year: '2022/23', byCategory: [0, 10_00], used: 10_00, left: 40_00 },
      { year: '2023/24', byCategory: [0, 20_00], used: 20_00, left: 30_00 },
      { year: '2024/25', byCategory: [35_00, 0], used: 35_00, left: 15_00 },
    ],
  });
});

test('merged accounts act as one, and a closed namesake stays separate', () => {
  const r = build([
    account('ISA (old)', [fromBank('2024-01-01', 100), tx('2024-02-01', -100, 'ISA', '', 'ISA')], { closed: true }),
    account('ISA', [tx('2024-02-01', 100, 'ISA (old)', '', 'ISA (old)')]),
    account('Coins', [fromBank('2024-01-01', 1)], { id: 'c1', closed: true }),
    account('Coins', [fromBank('2024-01-01', 2)], { id: 'c2' }),
  ]);
  const isa = r.accounts.filter((a) => a.category === 'ISAs');
  assert.equal(isa.length, 1);
  assert.deepEqual([isa[0].own, isa[0].moved, isa[0].closed], [100_00, 0, false]);
  assert.equal(named(r, 'Coins (closed)').value, 1_00);
  assert.equal(named(r, 'Coins').value, 2_00);
});

test('a vest is money in at its value, with tax apart from returns', () => {
  const r = build([
    account('Shares', [
      tx('2024-01-01', 1000, 'Unvested', '', 'Unvested'),
      tx('2024-06-01', 50, 'Investment Returns'),
      tx('2024-06-01', -470, 'Tax'),
      fromBank('2024-06-01', -580),
    ]),
    account('Unvested', [tx('2024-01-01', -1000, 'Shares', '', 'Shares')]),
  ], { poundsOnly: ['Shares'] });
  const s = named(r, 'Shares');
  assert.deepEqual([s.vest, s.tax, s.own, s.returns, s.value], [1000_00, -470_00, -580_00, 50_00, 0]);
  assert.equal(year(r, 'Shares', '2024/25').why, 'poundsOnly');
  assert.ok(!r.accounts.some((a) => a.name === 'Unvested'));
});

test('anything no rule covers is listed, not guessed', () => {
  const r = build([account('GIA', [
    tx('2024-01-01', 10, 'Mystery'),
    tx('2024-01-02', 20, 'Elsewhere', '#transfer'),
  ])]);
  assert.deepEqual(r.unknown.map((u) => [u.account, u.amount]), [['GIA', 10_00], ['GIA', 20_00]]);
  assert.equal(named(r, 'GIA').returns, 0);
  assertBalances(r);
});

test('percentages weight money by how long it was there', () => {
  const r = build([account('GIA', [
    fromBank('2022-12-31', 1000),
    fromBank('2023-07-02', 1000), // 182 of the 270 days since 5 April
    tx('2023-12-31', 150, 'Investment Returns', '#returns'),
  ])], {}, '2023-12-31');
  near(year(r, 'GIA', '2023/24').pct, 150 / (1000 + (1000 * 182) / 270));
});

test('xirr matches the example in the Excel documentation', () => {
  const rate = xirr([
    ['2008-01-01', -10000], ['2008-03-01', 2750], ['2008-10-30', 4250], ['2009-02-15', 3250], ['2009-04-01', 2750],
  ].map(([date, amount]) => ({ date, amount })));
  assert.ok(Math.abs(rate - 0.373362535) < 1e-6, String(rate));
});

test('xirr gives nothing when no rate fits, or two do', () => {
  assert.equal(xirr([{ date: '2023-01-01', amount: -100 }, { date: '2024-01-01', amount: 0 }]), null);
  // Fits both 10% and 20%.
  assert.equal(xirr([['2021-01-01', -10000], ['2022-01-01', 23000], ['2023-01-01', -13200]].map(([date, amount]) => ({ date, amount }))), null);
});

test('the rate since the start is per year, and ignores moves inside a group', () => {
  const r = build([
    account('Old pension', [
      tx('2022-12-31', 1000, 'Employer', '#contribution'),
      tx('2023-12-31', 100, 'Investment Returns', '#returns'),
      tx('2023-12-31', -1100, 'New pension'),
    ]),
    account('New pension', [
      tx('2023-12-31', 1100, 'Old pension'),
      tx('2024-12-30', 110, 'Investment Returns', '#returns'),
      tx('2024-12-31', 0.01, 'Investment Returns', '#returns'),
    ]),
    account('Coins', [
      tx('2024-06-30', 100, 'Bank', '', 'Bank'),
      tx('2024-12-31', 50, 'Investment Returns', '#returns'),
    ]),
    account('GIA', [tx('2022-12-31', 1000, 'Bank', '', 'Bank')]),
  ]);
  const rate = (name) => named(r, name).perYear;
  for (const name of ['Old pension', 'New pension', 'Pension']) {
    assert.ok(Math.abs(rate(name).pct - 0.1) < 1e-3, `${name} ${rate(name).pct}`);
  }
  assert.deepEqual([rate('Coins').pct, rate('Coins').why], [null, 'underYear']);
  assert.deepEqual([rate('GIA').pct, rate('GIA').why], [null, 'neverValued']);
});

test('years are tax years, ending on 5 April', () => {
  const r = build([account('GIA', [
    fromBank('2023-04-30', 1000),
    tx('2024-03-31', 50, 'Investment Returns'),
    fromBank('2024-04-05', 200),
    fromBank('2024-04-06', 300),
    tx('2024-04-30', 10, 'Investment Returns'),
  ])]);
  assert.deepEqual(r.years, ['2023/24', '2024/25']);
  assert.deepEqual(r.total.years.map((y) => [y.own, y.returns]), [[1200_00, 50_00], [300_00, 10_00]]);
});

test('percentages that would mislead are left out, with the reason', () => {
  const grew = tx('2024-12-31', 10, 'Investment Returns');
  const why = (transactions) => year(build([account('GIA', transactions)]), 'GIA', '2024/25').why;
  assert.equal(why([fromBank('2024-11-01', 100), grew]), 'short');
  assert.equal(why([fromBank('2024-01-01', 10), fromBank('2024-12-01', 1000), grew]), 'uneven');

  // Money that was held but not revalued still counts in the group's average.
  const r = build([account('GIA', [fromBank('2024-01-01', 100)]), account('ISA', [fromBank('2024-01-01', 100), grew])]);
  assert.equal(year(r, 'GIA', '2024/25').why, 'unvalued');
  near(year(r, 'ISA', '2024/25').pct, 0.1);
  near(year(r, 'All investments', '2024/25').pct, 0.05);

  // Unless most of the group's money had no valuation.
  const mostlyUnvalued = build([account('GIA', [fromBank('2024-01-01', 900)]), account('ISA', [fromBank('2024-01-01', 100), grew])]);
  assert.equal(year(mostlyUnvalued, 'All investments', '2024/25').why, 'unvalued');
});

test('figures stop at the last month-end valuation', () => {
  const r = build([account('GIA', [
    fromBank('2024-01-01', 100),
    tx('2024-10-31', 10, 'Investment Returns'),
    tx('2024-11-12', 1, 'Interest'), // not a month-end valuation
    fromBank('2024-11-20', 500),
    tx('2025-06-30', 99, 'Investment Returns'), // after today
  ])], {}, '2024-11-25');
  assert.equal(r.asOf, '2024-10-31');
  assert.equal(r.total.value, 110_00);
  assert.deepEqual(r.total.series.at(-1), { month: '2024-10', value: 110_00, putIn: 100_00 });
});

test('estimated years are flagged for the account and its groups', () => {
  const r = build([account('GIA', [
    tx('2022-12-31', 100, 'Starting Balance'),
    tx('2023-12-31', 7, 'Investment Returns'),
    tx('2024-12-31', 7, 'Investment Returns'),
  ])], { estimatedUntil: { GIA: '2023-06' } });
  for (const name of ['GIA', 'General', 'All investments']) {
    assert.deepEqual(named(r, name).years.map((y) => y.estimated), [true, false]);
  }
});

test('home equity is deposit + payments - interest + growth', () => {
  const r = build([
    account('GIA', [tx('2024-12-31', 1, 'Investment Returns')]),
    account('Home', [tx('2024-01-01', 300, 'Purchase'), tx('2024-06-30', 20, 'Investment Returns')]),
    account('Mortgage', [
      tx('2024-01-01', -250, 'Starting Balance'),
      { ...tx('2024-02-01', 10, ''), parts: [fromBank('2024-02-01', 5), fromBank('2024-02-01', 5)] },
      tx('2024-02-01', -4, 'Lender Interest'),
      tx('2024-03-01', -1, ''),
    ]),
  ], { property: { home: 'Home', mortgage: 'Mortgage', interestPayees: ['Lender Interest'] } });
  const { deposit, payments, interest, growth, equity } = r.property;
  assert.deepEqual([deposit, payments, interest, growth, equity], [50_00, 10_00, -4_00, 20_00, 75_00]);
  assert.deepEqual(r.unknown.map((u) => [u.account, u.amount]), [['Mortgage', -1_00]]);
});

const homeAndPension = (homePayee = 'Purchase', extra = {}) => build([
  account('New pension', [
    tx('2023-01-01', 100, 'Employer', '#contribution'),
    tx('2024-12-31', 10, 'Investment Returns'),
    tx('2024-12-31', -2, 'Admin', '#charge'),
  ]),
  account('Home', [tx('2023-01-01', 300, homePayee), tx('2024-06-30', 20, 'Investment Returns')]),
  account('Mortgage', [
    tx('2023-01-01', -250, 'Starting Balance'),
    fromBank('2024-02-01', 10),
    tx('2024-02-01', -4, 'Lender Interest'),
  ]),
], { property: { home: 'Home', mortgage: 'Mortgage', interestPayees: ['Lender Interest'] }, ...extra });

test('a home counts in the total as its equity, with mortgage interest as a cost', () => {
  const r = homeAndPension();
  const home = named(r, 'Home');
  assert.deepEqual([home.own, home.returns, home.charges, home.value], [60_00, 16_00, -4_00, 76_00]);
  assert.equal(home.value, r.property.equity);
  assert.equal(named(r, 'Property').returns, 16_00);
  assert.deepEqual([r.total.returns, r.total.charges, r.total.value], [24_00, -6_00, 184_00]);
  assert.equal(r.propertyCategory, 'Property');
  assertBalances(r);
});

test('the investments are also totalled without the home', () => {
  const { withoutProperty } = homeAndPension();
  assert.equal(withoutProperty.name, 'All except property');
  assert.deepEqual([withoutProperty.returns, withoutProperty.charges, withoutProperty.value], [8_00, -2_00, 108_00]);
  assert.equal(build([account('GIA', [tx('2024-12-31', 1, 'Investment Returns')])]).withoutProperty, null);
});

test('a home already owned at the start is a starting value, not money put in', () => {
  const home = named(homeAndPension('Starting Balance'), 'Home');
  assert.deepEqual([home.opening, home.own, home.returns], [50_00, 10_00, 16_00]);
});

test('a home already listed as an investment is only counted once', () => {
  const r = homeAndPension('Starting Balance', { categories: ['Property', 'Pension'] });
  assert.equal(r.withoutProperty, null);
  assert.equal(r.accounts.filter((a) => a.name === 'Home').length, 1);
});

test('cash interest and prizes count in any account outside the investments', () => {
  const r = build([
    account('GIA', [tx('2024-01-31', 5, 'Interest'), tx('2024-12-31', 1, 'Investment Returns')]),
    account('Savings', [tx('2024-02-01', 3, 'Interest')]),
    account('Bank', [tx('2024-02-01', 25, 'Prizes')]),
    account('Joint', [tx('2024-02-01', 100, 'Interest')]),
  ], { cash: { interestPayees: ['Interest'], prizePayees: ['Prizes'] } });
  assert.deepEqual(r.cash, [
    { year: '2023/24', interest: 3_00, prizes: 25_00 },
    { year: '2024/25', interest: 0, prizes: 0 },
  ]);
});

test('slimTransaction keeps notes, transfers and matching split parts', () => {
  const payees = new Map([
    ['p1', { name: 'Bank', transfer_acct: 'bank-id' }],
    ['p2', { name: 'Shop', transfer_acct: null }],
  ]);
  const split = (amounts) => slimTransaction({
    date: '2024-01-01',
    amount: 10,
    payee: null,
    notes: null,
    is_parent: true,
    subtransactions: amounts.map((amount) => ({ amount, payee: 'p1' })),
  }, payees);
  assert.deepEqual(
    slimTransaction({ date: '2024-01-01', amount: 5, payee: 'p2', notes: '#x' }, payees),
    { date: '2024-01-01', amount: 5, payee: 'Shop', notes: '#x', transferTo: null },
  );
  assert.deepEqual(
    split([4, 6]).parts.map((p) => [p.date, p.amount, p.transferTo]),
    [['2024-01-01', 4, 'bank-id'], ['2024-01-01', 6, 'bank-id']],
  );
  assert.equal(split([4, 5]).parts, undefined);
});
