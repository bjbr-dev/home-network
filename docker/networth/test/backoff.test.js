import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isLoginRejected, withLoginBackoff } from '../src/backoff.js';

const loginError = (code) => Object.assign(new Error(`Authentication failed: ${code}`), { code });

/** A wrapped loader with a controllable clock, result and call count. */
function setup(error) {
  const s = { error, calls: 0, time: Date.parse('2026-01-01T12:00:00Z') };
  s.load = withLoginBackoff(
    async (today) => {
      s.calls += 1;
      if (s.error) throw s.error;
      return `accounts for ${today}`;
    },
    { minutes: 5, now: () => new Date(s.time) },
  );
  return s;
}

test('isLoginRejected covers bad passwords and lockouts, not network errors', () => {
  assert.equal(isLoginRejected(loginError('invalid-password')), true);
  assert.equal(isLoginRejected(loginError('too-many-requests')), true);
  assert.equal(isLoginRejected(loginError('network-failure')), false);
  assert.equal(isLoginRejected(new Error('Budget not found')), false);
});

test('a rejected login is not retried until the wait is over', async () => {
  const s = setup(loginError('invalid-password'));
  await assert.rejects(s.load('today'), /invalid-password.*Not trying again until \d\d:\d\d/);
  s.time += 5 * 60_000 - 1;
  await assert.rejects(s.load('today'), /invalid-password/);
  assert.equal(s.calls, 1);

  s.time += 1;
  s.error = null;
  assert.equal(await s.load('today'), 'accounts for today');
  assert.equal(s.calls, 2);
});

test('a second rejected login starts a new wait', async () => {
  const s = setup(loginError('invalid-password'));
  await assert.rejects(s.load());
  s.time += 5 * 60_000;
  await assert.rejects(s.load());
  s.time += 60_000;
  await assert.rejects(s.load());
  assert.equal(s.calls, 2);
});

test('other errors pass through and are retried straight away', async () => {
  const error = loginError('network-failure');
  const s = setup(error);
  await assert.rejects(s.load(), error);
  s.error = null;
  assert.equal(await s.load('today'), 'accounts for today');
  assert.equal(s.calls, 2);
});
