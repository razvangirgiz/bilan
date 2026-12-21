import type { BankDatabase } from "../db/database.js";
import { buildEntityScope } from "./entities.js";
import { computeRefundAttribution } from "./refunds.js";

// Keep the queue, paginated results and all counters on the same definition.
// Bind a single JSON array so a large history cannot exceed SQLite's parameter limit.
export const UNCATEGORIZED_LINE = `t.category IS NULL AND t.amount <> 0 AND t.is_internal_transfer = 0
  AND t.transaction_id NOT IN (SELECT value FROM json_each(?))`;

export function reviewRefundIds(
  db: BankDatabase,
  options: { entity?: string; dateFrom?: string; dateTo?: string; transactionId?: string } = {}
): string {
  const scope = buildEntityScope(db, options.entity);
  const candidates = `FROM transactions t JOIN accounts a ON a.id=t.account_id JOIN entities e ON e.id=a.entity_id
     WHERE a.hidden=0 AND t.status='booked' AND t.amount>0 AND t.amount_base IS NOT NULL
       AND t.is_internal_transfer=0 AND t.is_person_transfer=0 AND t.category IS NULL
       AND t.merchant_key IS NOT NULL AND t.merchant_key<>''
       AND t.booking_date BETWEEN ? AND ?${scope.sql ? " AND " + scope.sql : ""}`;
  const params = [options.dateFrom || "0001-01-01", options.dateTo || "9999-12-31", ...scope.params];
  let merchantKey: string | undefined;
  if (options.transactionId) {
    // One payment can only be a refund of a purchase from the same merchant.
    // Keep competing credits and debits on other visible accounts in play.
    merchantKey = db.get<{ merchant_key: string }>(
      `SELECT t.merchant_key ${candidates} AND t.id=?`, [...params, options.transactionId]
    )?.merchant_key;
    if (!merchantKey) return "[]";
  }
  // An indexed walk from either end preserves the same attribution window
  // as MIN/MAX over the entire history, even on a single-payment lookup.
  const range = db.get<{ first: string | null; last: string | null }>(
    `SELECT (SELECT t.booking_date ${candidates} ORDER BY t.booking_date ASC LIMIT 1) AS first,
            (SELECT t.booking_date ${candidates} ORDER BY t.booking_date DESC LIMIT 1) AS last`,
    [...params, ...params]
  );
  if (!range?.first || !range.last) return "[]";
  const refunds = computeRefundAttribution(db, {
    entity: options.entity,
    dateFrom: range.first,
    dateTo: range.last,
    merchantKey,
  });
  return JSON.stringify([...refunds.refundTransactionIds]);
}

export function countUncategorized(db: BankDatabase, entity?: string): number {
  const scope = buildEntityScope(db, entity);
  return (
    db.get<{ cnt: number }>(
      `SELECT COUNT(DISTINCT t.transaction_id) AS cnt
     FROM v_transaction_lines t JOIN accounts a ON a.id=t.account_id JOIN entities e ON e.id=a.entity_id
     WHERE a.hidden=0 AND ${UNCATEGORIZED_LINE}${scope.sql ? " AND " + scope.sql : ""}`,
      [reviewRefundIds(db, { entity }), ...scope.params]
    )?.cnt ?? 0
  );
}
