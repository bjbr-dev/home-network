// Reads accounts and transactions from Actual via the official API package.
// The API keeps a local copy of the budget in DATA_DIR and syncs it with the
// server; nothing here ever writes to the budget.
import api from '@actual-app/api';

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
  const payees = new Map((await api.getPayees()).map((p) => [p.id, p.name]));
  const result = [];
  for (const account of accounts) {
    // getTransactions returns split parents with their children nested, so
    // summing the top-level amounts gives the true balance.
    const transactions = await api.getTransactions(account.id, '1900-01-01', today);
    result.push({
      name: account.name,
      closed: account.closed,
      transactions: transactions.map((t) => ({ date: t.date, amount: t.amount, payee: payees.get(t.payee) ?? '' })),
    });
  }
  return result;
}

export async function shutdown() {
  if (ready) await api.shutdown();
}
