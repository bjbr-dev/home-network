import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { buildReport } from './networth.js';
import { buildPremiumBonds } from './premiumBonds.js';
import { buildReturns } from './returns.js';
import { buildIncome } from './income.js';
import { buildRecurring } from './recurring.js';

const PUBLIC_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/bonds.js': ['bonds.js', 'text/javascript; charset=utf-8'],
  '/income.js': ['income.js', 'text/javascript; charset=utf-8'],
  '/recurring.js': ['recurring.js', 'text/javascript; charset=utf-8'],
  '/returns.js': ['returns.js', 'text/javascript; charset=utf-8'],
};

/** Local date as YYYY-MM-DD (honours the container's TZ). */
export function localDate(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * loadAccounts(today) -> accounts, loadConfig() -> config, and optionally
 * loadCategories() -> budget categories with their notes. All are injected
 * so tests and previews can run without an Actual server. bondRates is the
 * Premium Bonds prize rate history, used when the config has premiumBonds.
 */
export function createApp({ loadAccounts, loadConfig, loadCategories = async () => [], bondRates = [], cacheMinutes = 10, now = () => new Date() }) {
  let cached = null; // { at, report }
  let inFlight = null;

  async function getReport(force) {
    const fresh = cached && now() - cached.at < cacheMinutes * 60_000;
    if (fresh && !force) return cached.report;
    // One refresh at a time: the Actual API isn't safe to call concurrently.
    if (!inFlight) {
      inFlight = (async () => {
        const today = localDate(now());
        const [accounts, config] = await Promise.all([loadAccounts(today), loadConfig()]);
        const categories = await loadCategories();
        const report = {
          ...buildReport(accounts, config, today),
          premiumBonds: config.premiumBonds ? buildPremiumBonds(accounts, config.premiumBonds, bondRates, today) : null,
          returns: config.returns ? buildReturns(accounts, config, today) : null,
          // It reads the investments the way the returns block describes them.
          income: config.income && config.returns ? buildIncome(accounts, config, today) : null,
          recurring: buildRecurring(accounts, categories, today),
          updatedAt: now().toISOString(),
        };
        cached = { at: now(), report };
        return report;
      })().finally(() => {
        inFlight = null;
      });
    }
    return inFlight;
  }

  return createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    try {
      if (req.method !== 'GET') {
        res.writeHead(405).end();
      } else if (url.pathname === '/api/networth') {
        const report = await getReport(url.searchParams.has('refresh'));
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        res.end(JSON.stringify(report));
      } else if (url.pathname === '/healthz') {
        res.writeHead(200, { 'content-type': 'text/plain' }).end('ok');
      } else if (STATIC[url.pathname]) {
        const [file, type] = STATIC[url.pathname];
        res.writeHead(200, { 'content-type': type, 'cache-control': 'no-cache' });
        res.end(await readFile(join(PUBLIC_DIR, file)));
      } else {
        res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
      }
    } catch (err) {
      console.error(err);
      res.writeHead(502, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: String(err.message ?? err) }));
    }
  });
}
