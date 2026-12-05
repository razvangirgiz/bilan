import type { BankDatabase } from "../db/database.js";
import { addDaysIso, calendarDaysBetween } from "../utils/dates.js";
import { buildEntityScope } from "./entities.js";

/**
 * Categories that represent real income, transfers, or balance adjustments (never refunds).
 */
export const NON_REFUND_CATEGORIES = new Set([
  "income",
  "salary",
  "payroll & dividends",
  "cash received (non-income)",
  "cash balance adjustment",
  "internal transfer",
  "transfers to people",
]);

export interface RefundMatch {
  refundTransactionId: string;
  refundDate: string;
  amountBase: number;
  attributedMonth: string; // YYYY-MM (matched debit's month when matched; else refund's month)
  attributedCategory: string;
  matchedDebitId: string | null;
}

export interface RefundAttributionResult {
  refundTransactionIds: Set<string>;
  matches: RefundMatch[];
  /** Key: `${month}||${category.toLowerCase()}`, value: positive base amount to subtract from spend */
  offsetByMonthCategory: Map<string, number>;
  /** Key: `${month}`, value: total positive base refund amount attributed to that month */
  offsetByMonth: Map<string, number>;
  /** Total unmatched refund amount in window (useful for multi-month surplus without premature monthly clamp) */
  totalUnmatchedRefundBase: number;
}

interface LineRow {
  transaction_id: string;
  entity_id: string;
  booking_date: string;
  amount: number;
  amount_base: number;
  merchant_key: string | null;
  category: string | null;
  is_person_transfer: number;
}

/**
 * Identifies retail/merchant refunds and attributes each matched refund back to the
 * original debit's month & category (solving cross-month refunds like May 30 purchase
 * returned June 3), while excluding all refunds from Income Tracking.
 */
export function computeRefundAttribution(
  db: BankDatabase,
  options: {
    dateFrom: string;
    dateTo: string;
    entity?: string;
    lookbackDaysForOriginalDebit?: number;
  }
): RefundAttributionResult {
  const scope = buildEntityScope(db, options.entity);
  const scopeClause = scope.sql ? ` AND ${scope.sql}` : "";
  const lookbackDays = options.lookbackDaysForOriginalDebit ?? 45;
  const debitWindowStart = addDaysIso(options.dateFrom, -lookbackDays);
  const creditWindowEnd = addDaysIso(options.dateTo, lookbackDays);

  // Fetch debits starting 45 days before windowStart to match early-window refunds
  const debits = db.all<LineRow>(
    `SELECT t.transaction_id, a.entity_id, t.booking_date, t.amount, t.amount_base,
            t.merchant_key, t.category, t.is_person_transfer
     FROM v_transaction_lines t
     JOIN accounts a ON a.id = t.account_id
     JOIN entities e ON e.id = a.entity_id
     WHERE a.hidden = 0
       AND t.status != 'pending'
       AND t.is_internal_transfer = 0
       AND t.amount < 0
       AND t.amount_base IS NOT NULL
       AND t.booking_date >= ? AND t.booking_date <= ?${scopeClause}
     ORDER BY t.booking_date ASC`,
    [debitWindowStart, options.dateTo, ...scope.params]
  );

  // Fetch credits up to 45 days AFTER dateTo so cross-month returns (e.g. May 30 -> June 3)
  // are still caught when evaluating May!
  const credits = db.all<LineRow>(
    `SELECT t.transaction_id, a.entity_id, t.booking_date, t.amount, t.amount_base,
            t.merchant_key, t.category, t.is_person_transfer
     FROM v_transaction_lines t
     JOIN accounts a ON a.id = t.account_id
     JOIN entities e ON e.id = a.entity_id
     WHERE a.hidden = 0
       AND t.status != 'pending'
       AND t.is_internal_transfer = 0
       AND t.is_non_cashflow_inflow = 0
       AND t.amount > 0
       AND t.amount_base IS NOT NULL
       AND t.booking_date >= ? AND t.booking_date <= ?${scopeClause}
     ORDER BY t.booking_date ASC`,
    [options.dateFrom, creditWindowEnd, ...scope.params]
  );

  // Track remaining un-refunded debit amount per transaction_id (supports partial refunds!)
  const remainingDebitBase = new Map<string, number>();
  for (const d of debits) {
    remainingDebitBase.set(
      d.transaction_id,
      (remainingDebitBase.get(d.transaction_id) ?? 0) + Math.abs(d.amount_base)
    );
  }

  const refundTransactionIds = new Set<string>();
  const matches: RefundMatch[] = [];
  const offsetByMonthCategory = new Map<string, number>();
  const offsetByMonth = new Map<string, number>();
  let totalUnmatchedRefundBase = 0;

  for (const c of credits) {
    const catLower = (c.category ?? "").trim().toLowerCase();
    const isExplicitNonRefund = catLower !== "" && NON_REFUND_CATEGORIES.has(catLower);
    const creditBase = Math.abs(c.amount_base);
    if (creditBase <= 0) continue;

    // Rule 1: Try matching a prior debit within 45 days (same entity + non-empty non-person merchant_key)
    let matchedDebit: LineRow | null = null;
    if (!isExplicitNonRefund && c.merchant_key && c.is_person_transfer === 0) {
      let bestScore = Number.POSITIVE_INFINITY;
      for (const d of debits) {
        if (d.entity_id !== c.entity_id) continue;
        if (d.merchant_key !== c.merchant_key) continue;
        const dayDiff = calendarDaysBetween(d.booking_date, c.booking_date);
        if (dayDiff < 0 || dayDiff > lookbackDays) continue;
        const avail = remainingDebitBase.get(d.transaction_id) ?? 0;
        if (avail <= 0.01) continue;
        if (creditBase > avail * 1.05) continue;

        // Prefer exact amount match, then closest prior date
        const relDiff = Math.abs(avail - creditBase) / Math.max(1, avail);
        const score = relDiff * 100 + dayDiff * 0.2;
        if (score < bestScore) {
          bestScore = score;
          matchedDebit = d;
        }
      }
    }

    if (matchedDebit) {
      const prevAvail = remainingDebitBase.get(matchedDebit.transaction_id) ?? 0;
      remainingDebitBase.set(
        matchedDebit.transaction_id,
        Math.max(0, Number((prevAvail - creditBase).toFixed(2)))
      );

      // Only record offset if matched debit falls within [dateFrom, dateTo] OR credit is in [dateFrom, dateTo]
      const attributedMonth = matchedDebit.booking_date.slice(0, 7);
      const attributedCategory = matchedDebit.category ?? "Uncategorized";
      if (c.booking_date <= options.dateTo) {
        refundTransactionIds.add(c.transaction_id);
      }
      if (matchedDebit.booking_date >= options.dateFrom && matchedDebit.booking_date <= options.dateTo) {
        matches.push({
          refundTransactionId: c.transaction_id,
          refundDate: c.booking_date,
          amountBase: creditBase,
          attributedMonth,
          attributedCategory,
          matchedDebitId: matchedDebit.transaction_id,
        });
        const mcKey = `${attributedMonth}||${attributedCategory.toLowerCase()}`;
        offsetByMonthCategory.set(
          mcKey,
          Number(((offsetByMonthCategory.get(mcKey) ?? 0) + creditBase).toFixed(2))
        );
        offsetByMonth.set(
          attributedMonth,
          Number(((offsetByMonth.get(attributedMonth) ?? 0) + creditBase).toFixed(2))
        );
      }
      continue;
    }

    // Rule 2: Unmatched credit explicitly categorized into a spending category (not Income/Cash non-income)
    if (
      c.booking_date <= options.dateTo &&
      catLower !== "" &&
      !NON_REFUND_CATEGORIES.has(catLower)
    ) {
      refundTransactionIds.add(c.transaction_id);
      const attributedMonth = c.booking_date.slice(0, 7);
      const attributedCategory = c.category!;
      matches.push({
        refundTransactionId: c.transaction_id,
        refundDate: c.booking_date,
        amountBase: creditBase,
        attributedMonth,
        attributedCategory,
        matchedDebitId: null,
      });
      const mcKey = `${attributedMonth}||${attributedCategory.toLowerCase()}`;
      offsetByMonthCategory.set(
        mcKey,
        Number(((offsetByMonthCategory.get(mcKey) ?? 0) + creditBase).toFixed(2))
      );
      offsetByMonth.set(
        attributedMonth,
        Number(((offsetByMonth.get(attributedMonth) ?? 0) + creditBase).toFixed(2))
      );
      totalUnmatchedRefundBase = Number((totalUnmatchedRefundBase + creditBase).toFixed(2));
    }
  }

  return {
    refundTransactionIds,
    matches,
    offsetByMonthCategory,
    offsetByMonth,
    totalUnmatchedRefundBase,
  };
}
