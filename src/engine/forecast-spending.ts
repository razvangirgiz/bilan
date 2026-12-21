import type { BankDatabase } from "../db/database.js";
import type { FxRateService } from "../fx/rates.js";
import { daysInYearMonth, lastDayOfMonth, listCompleteCalendarMonths } from "../utils/dates.js";
import { getSpendingPatterns } from "./patterns.js";
import { planningAmount } from "./planning.js";
import { computeRefundAttribution } from "./refunds.js";
import { fixedBillKey } from "./wishlist.js";

interface Expense {
  transaction_id: string;
  account_id: string;
  booking_date: string;
  amount_base: number | null;
  amount: number;
  currency: string;
  base_currency: string | null;
  merchant_key: string | null;
  category: string;
}

// Only observed, complete calendar months contribute to the spending rate.
// Treat an unobserved month and a partial first month as gaps in coverage.
export function variableSpendingHistory(
  db: BankDatabase,
  fx: FxRateService | null,
  base: string,
  ownerId: string,
  asOfDate: string,
  fixedBills: Set<string>
) {
  const entity = "id:" + ownerId;
  const months = listCompleteCalendarMonths(3, asOfDate);
  const from = months[0] + "-01",
    through = lastDayOfMonth(months.at(-1)!);
  const activity = db.all<{ account_id: string; first_date: string; months: string | null }>(
    `SELECT t.account_id,MIN(t.booking_date) first_date,
       GROUP_CONCAT(DISTINCT CASE WHEN t.booking_date>=? THEN substr(t.booking_date,1,7) END) months
     FROM transactions t JOIN accounts a ON a.id=t.account_id
     WHERE a.entity_id=? AND a.hidden=0 AND t.status='booked' AND t.booking_date<=?
     GROUP BY t.account_id`,
    [from, ownerId, through]
  );
  const coverage = new Map<string, string[]>();
  for (const a of activity) {
    const active = new Set(a.months?.split(","));
    const eligible = months.filter((m) => active.has(m) && a.first_date <= m + "-01");
    if (eligible.length) coverage.set(a.account_id, eligible);
  }

  const outliers = new Set(
    getSpendingPatterns(db, fx, base, {
      entity,
      asOfDate,
      months: 6,
      persistAlerts: false,
    }).oneOffPayments.map((p) => p.transactionId)
  );
  const refunds = new Map<string, number>();
  for (const match of computeRefundAttribution(db, { entity, dateFrom: from, dateTo: asOfDate }).matches) {
    if (!match.matchedDebitId || match.refundDate > asOfDate) continue;
    const k = JSON.stringify([match.matchedDebitId, match.attributedCategory.toLowerCase()]);
    refunds.set(k, (refunds.get(k) ?? 0) + match.appliedOffsetBase);
  }
  const lines = db.all<Expense>(
    `SELECT t.transaction_id,t.account_id,t.booking_date,t.amount_base,t.base_currency,t.amount,t.currency,
            t.merchant_key,COALESCE(t.category,'Uncategorized') category
       FROM v_transaction_lines t JOIN accounts a ON a.id=t.account_id
       WHERE a.entity_id=? AND a.hidden=0 AND t.status='booked' AND t.amount<0
       AND t.booking_date BETWEEN ? AND ? AND t.is_internal_transfer=0 AND t.is_one_off=0
       AND t.source<>'cash_opening' AND LOWER(TRIM(COALESCE(t.category,'')))<>'cash balance adjustment'
       AND NOT EXISTS (SELECT 1 FROM subscription_transactions st JOIN subscriptions s ON s.id=st.subscription_id
         WHERE st.transaction_id=t.transaction_id AND s.status IN ('active','trial'))
       AND NOT EXISTS (SELECT 1 FROM debt_payments dp WHERE dp.transaction_id=t.transaction_id)
       ORDER BY t.booking_date,t.transaction_id,t.split_id`,
    [ownerId, from, through]
  );
  const totals = new Map<string, number>();
  const missing = new Set<string>();
  for (const line of lines) {
    const id = line.account_id;
    if (
      !coverage.get(id)?.includes(line.booking_date.slice(0, 7)) ||
      outliers.has(line.transaction_id) ||
      fixedBills.has(fixedBillKey(id, line.category, line.merchant_key))
    )
      continue;
    const amount =
      line.base_currency === base
        ? line.amount_base
        : planningAmount(fx, line.amount, line.currency, base, line.booking_date);
    if (amount === null) {
      missing.add(id);
      continue;
    }
    const key = JSON.stringify([line.transaction_id, line.category.toLowerCase()]);
    const refund = Math.min(-amount, refunds.get(key) ?? 0);
    refunds.set(key, (refunds.get(key) ?? 0) - refund);
    totals.set(id, (totals.get(id) ?? 0) + Math.max(0, -amount - refund));
  }
  const rates = Array.from(coverage, ([accountId, coveredMonths]) => {
    const coveredDays = coveredMonths.reduce(
      (sum, m) => sum + daysInYearMonth(Number(m.slice(0, 4)), Number(m.slice(5))),
      0
    );
    const totalBase = Number((totals.get(accountId) ?? 0).toFixed(2));
    return {
      accountId,
      coveredMonths,
      coveredDays,
      totalBase,
      dailyBase: Number((totalBase / coveredDays).toFixed(2)),
    };
  });
  return { rates, missing };
}
