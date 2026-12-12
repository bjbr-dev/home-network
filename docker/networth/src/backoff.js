// Actual locks out logins after too many failures, and every page load would
// otherwise retry a login that's bound to fail. After a rejected login, wait
// a few minutes before contacting Actual again.

/**
 * Did Actual reject the login (rather than being unreachable)? Network
 * errors don't count, so the page recovers as soon as Actual is back.
 */
export function isLoginRejected(err) {
  return /invalid-password|too[- ]many[- ]requests/i.test(`${err?.code ?? ''} ${err?.message ?? ''}`);
}

/**
 * Wrap `load` so that after a rejected login, calls fail straight away with
 * the same error until `minutes` have passed. Any other error passes through.
 */
export function withLoginBackoff(load, { minutes = 5, now = () => new Date() } = {}) {
  let blocked = null; // { until, error }

  return async (...args) => {
    if (blocked && now() < blocked.until) throw blocked.error;
    blocked = null;
    try {
      return await load(...args);
    } catch (err) {
      if (!isLoginRejected(err)) throw err;
      const until = new Date(now().getTime() + minutes * 60_000);
      const time = until.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
      const error = new Error(
        `${err.message}. Not trying again until ${time}, to avoid being locked out. Restart networth to retry sooner.`,
        { cause: err },
      );
      blocked = { until, error };
      throw error;
    }
  };
}
