import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRecurring } from '../src/recurring.js';

const category = (id, note = '#recurring') => ({ id, name: id, group: 'Bills', note });
const pay = (date, pounds, categoryId, payee = 'Provider') => ({ date, amount: Math.round(pounds * -100), payee, categoryId });
const build = (transactions, categories, today = '2024-12-31') => buildRecurring([{ transactions }], categories, today);
const cost = (r, name) => r.costs.find((c) => c.name === name);
const monthly = (year, pounds, id, months = 12) =>
  Array.from({ length: months }, (_, i) => pay(`${year}-${String(i + 1).padStart(2, '0')}-05`, pounds, id));

test('only categories tagged in their note count', () => {
  const r = build([pay('2024-05-01', 10, 'Phone'), pay('2024-05-01', 99, 'Food')], [category('Phone', 'O2 #Recurring'), category('Food', null), category('Trips', '#recurringish')]);
  assert.deepEqual(r.costs.map((c) => c.name), ['Phone']);
  assert.equal(build([], [category('Food', '')]), null);
});

test('a monthly bill has a bar a month and compares full years', () => {
  const r = build([...monthly(2023, 10, 'Phone'), ...monthly(2024, 12, 'Phone')], [category('Phone')]);
  const phone = cost(r, 'Phone');
  assert.deepEqual([phone.kind, phone.yearly, phone.previous, phone.bars.length], ['regular', 144_00, 120_00, 24]);
  assert.deepEqual([r.yearly, r.change, r.previous], [144_00, 24_00, 120_00]);
});

test('a yearly bill has a bar a renewal, whoever is paid, even when paid early', () => {
  const r = build([
    pay('2022-09-20', 300, 'Car', 'Old Insurer'), pay('2023-09-18', 350, 'Car', 'Old Insurer'), pay('2024-08-10', 320, 'Car', 'New Insurer'),
  ], [category('Car')]);
  const car = cost(r, 'Car');
  assert.deepEqual(car.bars.map((b) => [b.month, b.amount, b.payees[0].name]), [
    ['2022-09', 300_00, 'Old Insurer'], ['2023-09', 350_00, 'Old Insurer'], ['2024-08', 320_00, 'New Insurer'],
  ]);
  assert.deepEqual([car.kind, car.yearly, car.previous, car.nextMonth], ['renewal', 320_00, 350_00, '2025-08']);
});

test('two payments a year add up to the yearly cost, with no single due date', () => {
  const r = build([pay('2023-03-01', 50, 'Boiler'), pay('2023-09-01', 50, 'Boiler'), pay('2024-03-01', 60, 'Boiler'), pay('2024-09-01', 60, 'Boiler')], [category('Boiler')]);
  assert.deepEqual([cost(r, 'Boiler').yearly, cost(r, 'Boiler').previous, cost(r, 'Boiler').nextMonth], [120_00, 100_00, null]);
});

test('something paid weekly counts all 52 weeks', () => {
  const weekly = Array.from({ length: 104 }, (_, i) => pay(new Date(Date.UTC(2023, 0, 6 + i * 7)).toISOString().slice(0, 10), 10, 'Cleaner'));
  const cleaner = cost(build(weekly, [category('Cleaner')]), 'Cleaner');
  assert.deepEqual([cleaner.yearly, cleaner.previous], [520_00, 520_00]);
});

test('a change of provider is noticed, but not two used side by side', () => {
  const provider = (...list) => cost(build(list, [category('Phone')]), 'Phone').provider;
  assert.deepEqual(provider(pay('2023-01-01', 1, 'Phone', 'Old'), pay('2024-01-01', 1, 'Phone', 'New')), { now: 'New', before: 'Old', until: '2023-01' });
  assert.deepEqual(provider(pay('2023-01-01', 1, 'Phone', 'A'), pay('2023-06-01', 1, 'Phone', 'B'), pay('2024-01-01', 1, 'Phone', 'A LTD')), { now: 'A LTD', before: null, until: null });
});

test('a deposit and the rest are one renewal, and a missed year is not compared', () => {
  const r = build([pay('2021-05-01', 90, 'Service'), pay('2024-05-01', 20, 'Service'), pay('2024-05-28', 80, 'Service')], [category('Service')]);
  const service = cost(r, 'Service');
  assert.deepEqual([service.bars.length, service.yearly, service.previous], [2, 100_00, null]);
});

test('a regular bill that stops fades out over a year', () => {
  const r = build(monthly(2024, 10, 'Gym', 6), [category('Gym')], '2025-03-31');
  // June to April 2024 are within a year of March 2025.
  assert.deepEqual([cost(r, 'Gym').yearly, cost(r, 'Gym').ended], [20_00, false]);
  assert.equal(cost(build(monthly(2024, 10, 'Gym', 6), [category('Gym')], '2025-07-01'), 'Gym').ended, true);
});

test('a part-year is not compared with a full one', () => {
  const r = build([...monthly(2023, 10, 'Phone').slice(9), ...monthly(2024, 10, 'Phone')], [category('Phone')]);
  assert.equal(cost(r, 'Phone').previous, null);
  assert.equal(r.change, null);
});

test('costs that stopped are last and leave the totals', () => {
  const r = build([
    ...monthly(2023, 100, 'Gym'), pay('2022-01-01', 80, 'Alarm'), pay('2023-11-01', 20, 'Domain'), ...monthly(2024, 5, 'Music'),
  ], [category('Gym'), category('Alarm'), category('Domain'), category('Music', '#recurring #optional'), category('Never')]);
  assert.deepEqual(r.costs.map((c) => [c.name, c.ended]), [['Music', false], ['Domain', false], ['Gym', true], ['Alarm', true], ['Never', true]]);
  assert.deepEqual([r.yearly, r.optional], [80_00, 60_00]);
});

test('split parts and refunds count, and payees differing by case are one', () => {
  const r = build([
    { date: '2024-05-01', amount: -100_00, payee: 'x', parts: [pay('2024-05-01', 60, 'Water', 'WATERCO'), pay('2024-05-01', 40, 'Other')] },
    pay('2024-05-20', -10, 'Water', ' Waterco'),
  ], [category('Water')]);
  assert.equal(cost(r, 'Water').yearly, 50_00);
  assert.equal(cost(r, 'Water').bars[0].payees.length, 1);
});
