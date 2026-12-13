import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { createApp } from './app.js';
import { loadAccounts, shutdown } from './actual.js';
import { withLoginBackoff } from './backoff.js';
import { planFile } from './planFile.js';

const env = {
  ACTUAL_SERVER_URL: process.env.ACTUAL_SERVER_URL ?? 'http://actualbudget:5006',
  ACTUAL_PASSWORD: process.env.ACTUAL_PASSWORD,
  ACTUAL_SYNC_ID: process.env.ACTUAL_SYNC_ID,
  ACTUAL_ENCRYPTION_PASSWORD: process.env.ACTUAL_ENCRYPTION_PASSWORD,
  DATA_DIR: process.env.DATA_DIR ?? '/data',
};
const CONFIG_FILE = process.env.CONFIG_FILE ?? '/config/categories.json';
const PLANS_DIR = process.env.PLANS_DIR ?? env.DATA_DIR;
const PORT = Number(process.env.PORT ?? 3000);

for (const key of ['ACTUAL_PASSWORD', 'ACTUAL_SYNC_ID']) {
  if (!env[key]) {
    console.error(`${key} is not set — see docker/finance in the README`);
    process.exit(1);
  }
}

const bondRates = JSON.parse(await readFile(new URL('../data/premium-bond-rates.json', import.meta.url), 'utf8')).rates;

const server = createApp({
  loadAccounts: withLoginBackoff((today) => loadAccounts(env, today)),
  // Re-read on every refresh so mapping edits apply without a restart.
  loadConfig: async () => JSON.parse(await readFile(CONFIG_FILE, 'utf8')),
  bondRates,
  plans: planFile(join(PLANS_DIR, 'mortgage-plan.json')),
  cacheMinutes: Number(process.env.CACHE_MINUTES ?? 10),
});

server.listen(PORT, () => console.log(`finance listening on :${PORT}`));

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, async () => {
    server.close();
    await shutdown().catch(() => {});
    process.exit(0);
  });
}
