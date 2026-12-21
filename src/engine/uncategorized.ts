import type { BankDatabase } from "../db/database.js";
import { buildEntityScope } from "./entities.js";
import { computeRefundAttribution } from "./refunds.js";

// Keep the queue, paginated results and all counters on the same definition.
// Bind a single JSON array so a large history cannot exceed SQLite's parameter limit.
export const UNCATEGORIZED_LINE = `t.category IS NULL AND t.amount <> 0 AND t.is_internal_transfer = 0
  AND t.transaction_id NOT IN (SELECT value FROM json_each(?))`;

export function reviewRefundIds(
  db: BankDatabase,
  options: { entity?: string; dateFrom?: string; dateTo?: string } = {}
): string {
  const scope = buildEntityScope(db, options.entity);
  // Limit attribution to the period containing possible unclassified refunds.
  // Apply merchant/account filters afterwards so earlier debits and refunds
  // can still consume each other, even across a month or account boundary.
  const range = db.get<{ first: string | null; last: string | null }>(
    `SELECT MIN(t.booking_date) AS first, MAX(t.booking_date) AS last
     FROM transactions t JOIN accounts a ON a.id=t.account_id JOIN entities e ON e.id=a.entity_id
     WHERE a.hidden=0 AND t.status='booked' AND t.amount>0 AND t.amount_base IS NOT NULL
       AND t.is_internal_transfer=0 AND t.is_person_transfer=0 AND t.category IS NULL
       AND t.merchant_key IS NOT NULL AND t.merchant_key<>''
       AND t.booking_date BETWEEN ? AND ?${scope.sql ? " AND " + scope.sql : ""}`,
    [options.dateFrom || "0001-01-01", options.dateTo || "9999-12-31", ...scope.params]
  );
  if (!range?.first || !range.last) return "[]";
  const refunds = computeRefundAttribution(db, {
    entity: options.entity,
    dateFrom: range.first,
    dateTo: range.last,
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
