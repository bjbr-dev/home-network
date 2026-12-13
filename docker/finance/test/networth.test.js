import { test } from 'node:test';
import assert from 'node:assert/strict';
import { monthRange, monthEndBalances, categorise, buildReport, OTHER } from '../src/networth.js';

test('monthRange spans year boundaries inclusively', () => {
  assert.deepEqual(monthRange('2025-11', '2026-02'), ['2025-11', '2025-12', '2026-01', '2026-02']);
  assert.deepEqual(monthRange('2026-03', '2026-03'), ['2026-03']);
});

test('monthEndBalances carries balances forward and ignores future entries', () => {
  const tx = [
    { date: '2024-12-15', amount: 500 }, // before the range
    { date: '2025-01-01', amount: 1000 },
    { date: '2025-01-31', amount: -200 },
    { date: '2025-03-10', amount: 50 },
    { date: '2025-04-01', amount: 9999 }, // after "today"
  ];
  const out = monthEndBalances(tx, ['2025-01', '2025-02', '2025-03'], '2025-03-20');
  assert.deepEqual(out, [1300, 1300, 1350]);
});

test('categorise matches case-insensitively and reports unmapped', () => {
  const config = { categories: [{ name: 'Cash', accounts: ['Monzo '] }], exclude: ['Joint'] };
  const { byAccount, unmapped } = categorise(['monzo', 'Joint', 'Mystery'], config);
  assert.equal(byAccount.get('monzo'), 'Cash');
  assert.equal(byAccount.get('Joint'), null);
  assert.equal(byAccount.get('Mystery'), OTHER);
  assert.deepEqual(unmapped, ['Mystery']);
});

const config = {
  fireLabel: 'FIRE number',
  categories: [
    { name: 'Property', accounts: ['House', 'Mortgage'] },
    { name: 'Pension', accounts: ['Pension'], fire: true },
    { name: 'Cash', accounts: ['Bank'], fire: true },
    { name: 'Cash ISA', accounts: ['Old ISA'], fire: true },
  ],
  exclude: ['Shared'],
};

function monthly(start, months, amountFor) {
  const tx = [];
  for (const m of monthRange(start, months)) tx.push({ date: `${m}-01`, amount: amountFor(m) });
  return tx;
}

test('buildReport totals by category and computes changes', () => {
  const accounts = [
    { name: 'House', transactions: [{ date: '2024-01-01', amount: 300_000_00 }] },
    { name: 'Mortgage', transactions: [{ date: '2024-01-01', amount: -200_000_00 }] },
    { name: 'Pension', transactions: monthly('2024-01', '2025-02', () => 1_000_00) },
    { name: 'Bank', transactions: [{ date: '2024-01-05', amount: 5_000_00 }] },
    { name: 'Old ISA', transactions: [] },
    { name: 'Shared', transactions: [{ date: '2023-01-01', amount: 1_000_000_00 }] },
    { name: 'Dormant', transactions: [{ date: '2024-02-01', amount: 100 }, { date: '2024-02-02', amount: -100 }] },
  ];
  const r = buildReport(accounts, config, '2025-02-14');

  // Starts at the first included transaction, not the excluded account's.
  assert.equal(r.months[0], '2024-01');
  assert.equal(r.months.at(-1), '2025-02');

  // Empty categories are hidden but keep their colour slot.
  assert.deepEqual(r.categories, ['Property', 'Pension', 'Cash']);
  assert.deepEqual(r.categoryOrder, ['Property', 'Pension', 'Cash', 'Cash ISA']);

  // An unmapped account that nets to zero every month end is ignored.
  assert.deepEqual(r.unmapped, []);

  const first = r.rows[0];
  assert.equal(first.byCategory.Property, 100_000_00);
  assert.equal(first.total, 100_000_00 + 1_000_00 + 5_000_00);
  assert.equal(first.fire, 1_000_00 + 5_000_00);
  assert.equal(first.change, null);

  const second = r.rows[1];
  assert.equal(second.change, 1_000_00);
  assert.equal(second.changePct, 1_000_00 / first.total);

  const last = r.rows.at(-1); // 2025-02, 13 months later
  assert.equal(last.annualChange, 12 * 1_000_00);
  assert.equal(last.byCategory.Pension, 14 * 1_000_00);
  assert.equal(r.rows[11].annualChange, null);
});

test('buildReport puts unmapped accounts with money in Other', () => {
  const accounts = [
    { name: 'Bank', transactions: [{ date: '2025-01-01', amount: 100 }] },
    { name: 'New broker', transactions: [{ date: '2025-01-02', amount: 250 }] },
  ];
  const r = buildReport(accounts, config, '2025-01-31');
  assert.deepEqual(r.unmapped, ['New broker']);
  assert.deepEqual(r.categories, ['Cash', OTHER]);
  assert.equal(r.rows[0].byCategory[OTHER], 250);
});

test('buildReport keeps uncounted categories out of every total', () => {
  const accounts = [
    { name: 'Bank', transactions: [{ date: '2025-01-01', amount: 90_000_00 }, { date: '2025-02-01', amount: 100 }] },
    { name: 'RSUs', transactions: [{ date: '2025-01-01', amount: 50_000_00 }, { date: '2025-02-01', amount: 7_00 }] },
  ];
  const unvested = { name: 'Unvested', accounts: ['RSUs'], counted: false, fire: true };
  // Listed first, to check it doesn't take another category's colour slot.
  const withUnvested = { ...config, categories: [unvested, ...config.categories] };
  const r = buildReport(accounts, withUnvested, '2025-02-28');
  const without = buildReport(accounts.slice(0, 1), config, '2025-02-28');

  assert.deepEqual(r.uncounted, ['Unvested']);
  assert.deepEqual(r.rows.map((row) => row.uncounted.Unvested), [50_000_00, 50_007_00]);
  assert.deepEqual(r.accounts.find((a) => a.name === 'RSUs').category, 'Unvested');
  assert.deepEqual(r.unmapped, []);

  const strip = ({ uncounted, ...row }) => row;
  assert.deepEqual(r.rows.map(strip), without.rows.map(strip));
  for (const key of ['categories', 'categoryOrder', 'fireCategories', 'milestones']) {
    assert.deepEqual(r[key], without[key]);
  }
});

test('buildReport copes with no data', () => {
  const r = buildReport([{ name: 'Bank', transactions: [] }], config, '2025-01-31');
  assert.deepEqual(r.rows, []);
});

import { buildEvents, findMilestones } from '../src/networth.js';

test('buildEvents keys events to months in range and sorts them', () => {
  const months = ['2024-01', '2024-02', '2024-03'];
  const events = [
    { date: '2024-03-15', label: 'Later' },
    { date: '2024-01', label: 'Earlier' },
    { date: '2019-05', label: 'Before history' },
    { date: '2024-02' }, // no label
  ];
  assert.deepEqual(buildEvents(events, months), [
    { month: '2024-01', label: 'Earlier' },
    { month: '2024-03', label: 'Later' },
  ]);
  assert.deepEqual(buildEvents(undefined, months), []);
});

test('findMilestones marks the first month each £100k is reached', () => {
  const rows = [
    { month: '2024-01', total: 164_000_00 }, // starting point isn't a milestone
    { month: '2024-02', total: 199_000_00 },
    { month: '2024-03', total: 201_000_00 }, // £200k
    { month: '2024-04', total: 195_000_00 }, // dip...
    { month: '2024-05', total: 205_000_00 }, // ...recovery isn't repeated
    { month: '2024-06', total: 420_000_00 }, // jump past £300k and £400k: one, for £400k
  ];
  assert.deepEqual(findMilestones(rows, 100_000), [
    { month: '2024-03', amount: 200_000_00 },
    { month: '2024-06', amount: 400_000_00 },
  ]);
  assert.deepEqual(findMilestones(rows, 0), []);
  // A custom value picks a different series, e.g. the FIRE total.
  const fire = rows.map((r) => ({ ...r, fire: r.total / 2 }));
  assert.deepEqual(findMilestones(fire, 100_000, (r) => r.fire), [
    { month: '2024-03', amount: 100_000_00 },
    { month: '2024-06', amount: 200_000_00 },
  ]);
});
