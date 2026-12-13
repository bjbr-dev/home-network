import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { buildReport } from './networth.js';
import { buildPremiumBonds } from './premiumBonds.js';
import { buildReturns } from './returns.js';
import { buildIncome } from './income.js';
import { buildMortgage, cleanPlan } from './mortgage.js';

const PUBLIC_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/bonds.js': ['bonds.js', 'text/javascript; charset=utf-8'],
  '/income.js': ['income.js', 'text/javascript; charset=utf-8'],
  '/mortgage.js': ['mortgage.js', 'text/javascript; charset=utf-8'],
  '/returns.js': ['returns.js', 'text/javascript; charset=utf-8'],
};

const MAX_BODY = 100_000;

async function readBody(req) {
  let body = '';
  for await (const chunk of req.setEncoding('utf8')) {
    body += chunk;
    if (body.length > MAX_BODY) throw new Error('That plan is too big');
  }
  return body;
}

/** Local date as YYYY-MM-DD (honours the container's TZ). */
export function localDate(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * loadAccounts(today) -> accounts, loadConfig() -> config. Both are injected
 * so tests and previews can run without an Actual server. bondRates is the
 * Premium Bonds prize rate history, used when the config has premiumBonds.
 * plans is { load, save } for the mortgage plan, from planFile.
 */
export function createApp({ loadAccounts, loadConfig, bondRates = [], plans = { load: async () => null }, cacheMinutes = 10, now = () => new Date() }) {
  let cached = null; // { at, today, accounts, config, report }
  let inFlight = null;

  async function getReport(force) {
    const fresh = cached && now() - cached.at < cacheMinutes * 60_000;
    if (fresh && !force) return cached.report;
    // One refresh at a time: the Actual API isn't safe to call concurrently.
    if (!inFlight) {
      inFlight = (async () => {
        const today = localDate(now());
        const [accounts, config, plan] = await Promise.all([loadAccounts(today), loadConfig(), plans.load()]);
        const report = {
          ...buildReport(accounts, config, today),
          premiumBonds: config.premiumBonds ? buildPremiumBonds(accounts, config.premiumBonds, bondRates, today) : null,
          returns: config.returns ? buildReturns(accounts, config, today) : null,
          // It reads the investments the way the returns block describes them.
          income: config.income && config.returns ? buildIncome(accounts, config, today) : null,
          mortgage: buildMortgage(accounts, config, plan, today),
          updatedAt: now().toISOString(),
        };
        cached = { at: now(), today, accounts, config, report };
        return report;
      })().finally(() => {
        inFlight = null;
      });
    }
    return inFlight;
  }

  /** Saves the plan and works the mortgage out again, without asking Actual. */
  async function savePlan(req, res) {
    const reply = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    // Browsers won't let another website send JSON here without permission,
    // which this never gives, so only this page can change the plan.
    if (!req.headers['content-type']?.startsWith('application/json')) return reply(415, { error: 'Send the plan as JSON' });
    let plan;
    try {
      plan = cleanPlan(JSON.parse(await readBody(req)));
    } catch (err) {
      return reply(400, { error: String(err.message) });
    }
    if (!(await getReport(false)).mortgage) return reply(404, { error: 'No mortgage is set up' });
    await plans.save(plan);
    const { accounts, config, today } = cached;
    const mortgage = buildMortgage(accounts, config, plan, today);
    cached.report = { ...cached.report, mortgage };
    return reply(200, mortgage);
  }

  return createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    try {
      if (req.method === 'PUT' && url.pathname === '/api/mortgage-plan') {
        await savePlan(req, res);
      } else if (req.method !== 'GET') {
        res.writeHead(405).end();
      } else if (url.pathname === '/api/report') {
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
