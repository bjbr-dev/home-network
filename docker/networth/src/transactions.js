// Cuts an Actual transaction down to what the reports need.

/**
 * payees is a Map of id -> { name, transfer_acct }. `transferTo` is the id of
 * the account on the other side of a transfer, from the payee: some split
 * transfers have lost their link to the matching transaction, but the payee
 * still says where the money went.
 *
 * categories is an optional Map of id -> name, for reports that check them.
 *
 * A split keeps its own total, with its `parts` alongside. Parts that don't
 * add up to the total are left off, so nothing is counted wrongly.
 */
export function slimTransaction(t, payees, categories = new Map()) {
  const payee = payees.get(t.payee);
  const slim = {
    date: t.date,
    amount: t.amount,
    payee: payee?.name ?? '',
    notes: t.notes ?? '',
    transferTo: payee?.transfer_acct ?? null,
  };
  if (categories.has(t.category)) {
    slim.category = categories.get(t.category);
    slim.categoryId = t.category; // names can repeat between groups
  }
  const parts = t.is_parent ? (t.subtransactions ?? []) : [];
  if (parts.length > 0 && parts.reduce((s, p) => s + p.amount, 0) === t.amount) {
    slim.parts = parts.map((p) => slimTransaction({ ...p, date: t.date }, payees, categories));
  }
  return slim;
}
