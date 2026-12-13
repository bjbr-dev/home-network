import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { addMonths, buildPremiumBonds, rateFor } from '../src/premiumBonds.js';

const rates = [{ from: '2024-01', rate: 3 }, { from: '2024-09', rate: 6 }];
const config = { accounts: ['Bonds'], prizePayees: ['NS&I Winnings'] };
const bonds = (transactions) => [{ name: 'Bonds', transactions }];
const eligible = (r) => Object.fromEntries(r.draws.map((d) => [d.month, d.eligible]));

test('addMonths crosses year ends both ways', () => {
  assert.equal(addMonths('2026-11', 2), '2027-01');
  assert.equal(addMonths('2026-01', -1), '2025-12');
});

test('rateFor picks the latest rate already in force', () => {
  assert.equal(rateFor('2024-08', rates).rate, 3);
  assert.equal(rateFor('2024-09', rates).rate, 6);
  assert.equal(rateFor('2023-12', rates), null);
});

test('deposits wait a whole month, reinvested prizes enter the next draw', () => {
  const r = buildPremiumBonds(bonds([
    { date: '2024-06-01', amount: 1200_00, payee: 'Transfer' }, // August
    { date: '2024-06-30', amount: 800_00, payee: 'Transfer' }, // August
    { date: '2024-08-02', amount: 25_00, payee: 'NS&I Winnings' }, // September
    { date: '2024-09-03', amount: -1000_00, payee: 'Transfer' }, // gone from October
  ]), config, rates, '2024-10-15');
  assert.deepEqual(eligible(r), { '2024-08': 2000_00, '2024-09': 2025_00, '2024-10': 1025_00 });
  assert.equal(r.draws[0].expected, 5_00); // £2,000 at 3% / 12
  assert.equal(r.draws[0].won, 25_00);
  assert.equal(r.draws[1].expected, Math.round(2025_00 * 0.06 / 12));
  assert.equal(r.luckyDraws, 1);
  assert.equal(r.next.month, '2024-11');
});

test('a starting balance counts straight away', () => {
  const r = buildPremiumBonds(bonds([{ date: '2024-01-01', amount: 100_00, payee: 'Starting Balance' }]), config, rates, '2024-01-31');
  assert.deepEqual(eligible(r), { '2024-01': 100_00 });
});

test('receivedDates moves a deposit that reached NS&I after the month end', () => {
  const tx = [{ date: '2024-06-30', amount: 500_00, payee: 'Transfer' }];
  const r = buildPremiumBonds(bonds(tx), { ...config, receivedDates: { '2024-06-30': '2024-07-01' } }, rates, '2024-09-30');
  assert.deepEqual(eligible(r), { '2024-09': 500_00 });
});

test('prizes paid to another account count, but do not add Bonds', () => {
  const r = buildPremiumBonds([
    ...bonds([{ date: '2024-01-01', amount: 1200_00, payee: 'Starting Balance' }]),
    { name: 'Bank', transactions: [
      { date: '2024-02-07', amount: 6_00, payee: 'nsi other' },
      { date: '2024-02-07', amount: 6_00, payee: ' ns&i winnings ' },
    ] },
  ], config, rates, '2024-02-29');
  assert.deepEqual(eligible(r), { '2024-01': 1200_00, '2024-02': 1200_00 });
  assert.equal(r.won, 6_00);
  assert.equal(r.expected, 6_00);
  assert.equal(r.luck, 1);
  assert.ok(Math.abs(r.actualRate - 0.03) < 1e-12);
});

test('this month waits for its results before it counts', () => {
  const start = { date: '2024-01-01', amount: 100_00, payee: 'Starting Balance' };
  const prize = { date: '2024-03-04', amount: 25_00, payee: 'NS&I Winnings' };
  const last = (tx, today) => buildPremiumBonds(bonds(tx), config, rates, today).draws.at(-1).month;
  assert.equal(last([start], '2024-03-05'), '2024-02');
  assert.equal(last([start], '2024-03-10'), '2024-03');
  assert.equal(last([start, prize], '2024-03-05'), '2024-03');
});

test('from limits the draws shown, and no Bonds gives null', () => {
  const tx = [{ date: '2024-01-01', amount: 100_00, payee: 'Starting Balance' }];
  assert.equal(buildPremiumBonds(bonds(tx), { ...config, from: '2024-03' }, rates, '2024-04-30').draws.length, 2);
  assert.equal(buildPremiumBonds([{ name: 'Bank', transactions: tx }], config, rates, '2024-04-30'), null);
});

test('the rates file is in date order with sensible values', async () => {
  const file = JSON.parse(await readFile(new URL('../data/premium-bond-rates.json', import.meta.url), 'utf8'));
  file.rates.forEach((r, i) => {
    assert.match(r.from, /^\d{4}-(0[1-9]|1[0-2])$/);
    assert.ok(r.rate > 0 && r.rate < 20);
    if (i) assert.ok(r.from > file.rates[i - 1].from);
  });
});
