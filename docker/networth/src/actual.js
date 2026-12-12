// Reads accounts and transactions from Actual via the official API package.
// The API keeps a local copy of the budget in DATA_DIR and syncs it with the
// server; nothing here ever writes to the budget.
import api from '@actual-app/api';
import { slimTransaction } from './transactions.js';

let ready = null;

async function connect(env) {
  await api.init({
    dataDir: env.DATA_DIR,
    serverURL: env.ACTUAL_SERVER_URL,
    password: env.ACTUAL_PASSWORD,
  });
  await api.downloadBudget(
    env.ACTUAL_SYNC_ID,
    env.ACTUAL_ENCRYPTION_PASSWORD ? { password: env.ACTUAL_ENCRYPTION_PASSWORD } : undefined,
  );
}

export async function loadAccounts(env, today) {
  if (!ready) {
    ready = connect(env).catch((err) => {
      ready = null; // retry the full connect next time
      throw err;
    });
    await ready;
  } else {
    await ready;
    await api.sync();
  }

  const accounts = await api.getAccounts();
  const payees = new Map((await api.getPayees()).map((p) => [p.id, p]));
  const categories = new Map((await api.getCategories()).map((c) => [c.id, c.name]));
  const result = [];
  for (const account of accounts) {
    // getTransactions returns split parents with their children nested, so
    // summing the top-level amounts gives the true balance.
    const transactions = await api.getTransactions(account.id, '1900-01-01', today);
    result.push({
      id: account.id,
      name: account.name,
      closed: account.closed,
      transactions: transactions.map((t) => slimTransaction(t, payees, categories)),
    });
  }
  return result;
}

/** Budget categories with their notes. Call after loadAccounts, which syncs. */
export async function loadCategories() {
  const result = [];
  for (const group of await api.getCategoryGroups()) {
    for (const c of group.categories ?? []) {
      const note = await api.getNote(c.id);
      result.push({ id: c.id, name: c.name, group: group.name, note: note?.note ?? '' });
    }
  }
  return result;
}

export async function shutdown() {
  if (ready) await api.shutdown();
}
