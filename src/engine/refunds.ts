import type { BankDatabase } from "../db/database.js";
import { addDaysIso, calendarDaysBetween } from "../utils/dates.js";
import { buildEntityScope } from "./entities.js";
import { prorateAmountsExact } from "./marking.js";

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

/**
 * Explicit expense/refund categories eligible for Rule 2 (unmatched credit categorized as an expense refund).
 * Custom business revenue categories (e.g. "Professional Services", "Dividends", "Consulting") are intentionally
 * NOT in this set so business income is never silently converted into an expense refund.
 */
const KNOWN_EXPENSE_REFUND_CATEGORIES = new Set([
  "groceries",
  "dining & coffee",
  "transport",
  "housing",
  "utilities & telecom",
  "subscriptions & software",
  "travel",
  "shopping",
  "health",
  "taxes & fees",
  "office & equipment",
  "marketing",
  "refund",
  "refunds",
]);

export interface RefundMatch {
  refundTransactionId: string;
  refundSplitId: number | null;
  entityId: string;
  refundDate: string;
  amountBase: number;
  appliedOffsetBase: number;
  attributedMonth: string; // YYYY-MM (matched debit's month when matched; else refund's month)
  attributedCategory: string;
  matchedDebitId: string | null;
}

export interface RefundAttributionResult {
  /** Transaction IDs (non-split or full-tx) excluded from Income in [dateFrom, dateTo] */
  refundTransactionIds: Set<string>;
  /** Exact line keys `${transactionId}::${splitId ?? ""}` excluded from Income in [dateFrom, dateTo] */
  refundLineKeys: Set<string>;
  /** Key: `${month}`, value: refund credit amount in [dateFrom, dateTo] to remove from Income */
  incomeExcludedByMonth: Map<string, number>;
  /** Key: `${entityId}`, value: refund credit amount in [dateFrom, dateTo] to remove from Income */
  incomeExcludedByEntity: Map<string, number>;
  matches: RefundMatch[];
  /** Key: `${month}||${category.toLowerCase()}`, value: positive base amount to subtract from spend */
  offsetByMonthCategory: Map<string, number>;
  /** Key: `${month}`, value: total positive base refund amount attributed to that month */
  offsetByMonth: Map<string, number>;
  /** Key: `${category.toLowerCase()}`, value: total positive base refund amount attributed to that category in window */
  offsetByCategory: Map<string, number>;
  /** Key: `${entityId}`, value: total positive base refund amount attributed to that entity in window */
  offsetByEntity: Map<string, number>;
  /** Key: `${entityId}||${category.toLowerCase()}`, value: positive base refund offset in window */
  offsetByEntityCategory: Map<string, number>;
  /** Total unmatched refund amount in window */
  totalUnmatchedRefundBase: number;
}

interface LineRow {
  transaction_id: string;
  split_id: number | null;
  entity_id: string;
  booking_date: string;
  amount: number;
  amount_base: number;
  merchant_key: string | null;
  category: string | null;
  is_person_transfer: number;
}

interface GroupedDebit {
  transactionId: string;
  entityId: string;
  bookingDate: string;
  totalRemainingBase: number;
  lines: Array<{
    splitId: number | null;
    category: string;
    remainingBase: number;
  }>;
}

function addToMap(map: Map<string, number>, key: string, delta: number): void {
  if (delta <= 0) return;
  map.set(key, Number(((map.get(key) ?? 0) + delta).toFixed(2)));
}

interface RefundOptions {
  dateFrom: string;
  dateTo: string;
  entity?: string;
  lookbackDaysForOriginalDebit?: number;
  merchantKey?: string;
}

/**
 * Identifies retail/merchant refunds and attributes each matched refund back to the
 * original debit's month & category (solving cross-month refunds like May 30 purchase
 * returned June 3), while excluding all refunds from Income Tracking.
 *
 * Uses symmetric buffered windows so out-of-window purchases and refunds consume each
 * other deterministically without double-counting across adjacent month queries.
 */
export function computeRefundAttribution(
  db: BankDatabase,
  options: RefundOptions
): RefundAttributionResult {
  return db.readOnce(
    ["refunds", options.entity, options.dateFrom, options.dateTo, options.lookbackDaysForOriginalDebit, options.merchantKey],
    () => attributeRefunds(db, options)
  );
}

function attributeRefunds(db: BankDatabase, options: RefundOptions): RefundAttributionResult {
  const scope = buildEntityScope(db, options.entity);
  const scopeClause = scope.sql ? ` AND ${scope.sql}` : "";
  const lookbackDays = options.lookbackDaysForOriginalDebit ?? 45;

  // Symmetric buffered windows:
  // - Credits fetched from [dateFrom - lookback, dateTo + lookback] so pre-window refunds
  //   properly consume their pre-window debits instead of leaving them open to hijack later refunds.
  // - Debits fetched from [dateFrom - 2*lookback, dateTo + lookback] so both pre-window credits
  //   and post-window credits match their true prior debit instead of stealing in-window debits!
  const debitWindowStart = addDaysIso(options.dateFrom, -lookbackDays * 2);
  const creditWindowStart = addDaysIso(options.dateFrom, -lookbackDays);
  const sharedWindowEnd = addDaysIso(options.dateTo, lookbackDays);

  // For one merchant, walk its index first. Without the join order SQLite
  // can choose to visit every transaction in the entire buffered date range.
  const source = options.merchantKey
    ? `(SELECT id FROM transactions WHERE merchant_key = ?) AS chosen
       CROSS JOIN v_transaction_lines t ON t.transaction_id = chosen.id`
    : "v_transaction_lines t";
  const credits = db.all<LineRow>(
    `SELECT t.transaction_id, t.split_id, a.entity_id, t.booking_date, t.amount, t.amount_base,
            t.merchant_key, t.category, t.is_person_transfer
     FROM ${source}
     JOIN accounts a ON a.id = t.account_id
     JOIN entities e ON e.id = a.entity_id
     WHERE a.hidden = 0
       AND t.status != 'pending'
       AND t.is_internal_transfer = 0
       AND t.is_non_cashflow_inflow = 0
       AND t.amount > 0
       AND t.amount_base IS NOT NULL
       AND t.booking_date >= ? AND t.booking_date <= ?${scopeClause}
     ORDER BY t.booking_date ASC, t.transaction_id ASC, COALESCE(t.split_id, 0) ASC`,
    [...(options.merchantKey ? [options.merchantKey] : []), creditWindowStart, sharedWindowEnd, ...scope.params]
  );

  // A debit can only match a non-person credit with the same merchant key.
  // Keep the entire buffered credit window, including credits outside the report.
  const candidateKeys = new Set<string>();
  const canMatchDebit = (c: LineRow) =>
    c.is_person_transfer === 0 && !NON_REFUND_CATEGORIES.has((c.category ?? "").trim().toLowerCase());
  for (const credit of credits) {
    if (credit.merchant_key && canMatchDebit(credit)) candidateKeys.add(credit.merchant_key);
  }
  const debitRows = candidateKeys.size === 0 ? [] : db.all<LineRow>(
    `SELECT t.transaction_id, t.split_id, a.entity_id, t.booking_date, t.amount, t.amount_base,
            t.merchant_key, t.category, t.is_person_transfer
     FROM ${source}
     JOIN accounts a ON a.id = t.account_id
     JOIN entities e ON e.id = a.entity_id
     WHERE a.hidden = 0
       AND t.status != 'pending'
       AND t.is_internal_transfer = 0
       AND t.amount < 0 AND t.is_person_transfer = 0
       ${options.merchantKey ? "" : "AND t.merchant_key IN (SELECT value FROM json_each(?))"}
       AND t.amount_base IS NOT NULL
       AND t.booking_date >= ? AND t.booking_date <= ?${scopeClause}
     ORDER BY t.booking_date ASC, t.transaction_id ASC, COALESCE(t.split_id, 0) ASC`,
    [options.merchantKey || JSON.stringify([...candidateKeys]), debitWindowStart, sharedWindowEnd, ...scope.params]
  );

  // Group split debit lines by parent transaction_id so split refunds prorate accurately
  const debitsById = new Map<string, GroupedDebit>();
  // The review queue can cover years of history. Only inspect candidate
  // purchases from this merchant, preserving the existing tie-break order.
  const debitsByMerchant = new Map<string, GroupedDebit[]>();
  for (const r of debitRows) {
    if (!r.merchant_key || r.is_person_transfer) continue;
    const absBase = Math.abs(r.amount_base);
    if (absBase <= 0) continue;
    let grp = debitsById.get(r.transaction_id);
    if (!grp) {
      grp = {
        transactionId: r.transaction_id,
        entityId: r.entity_id,
        bookingDate: r.booking_date,
        totalRemainingBase: 0,
        lines: [],
      };
      debitsById.set(r.transaction_id, grp);
      const purchases = debitsByMerchant.get(r.merchant_key) ?? [];
      purchases.push(grp);
      debitsByMerchant.set(r.merchant_key, purchases);
    }
    grp.totalRemainingBase = Number((grp.totalRemainingBase + absBase).toFixed(2));
    grp.lines.push({
      splitId: r.split_id,
      category: r.category ?? "Uncategorized",
      remainingBase: absBase,
    });
  }

  const refundTransactionIds = new Set<string>();
  const refundLineKeys = new Set<string>();
  const incomeExcludedByMonth = new Map<string, number>();
  const incomeExcludedByEntity = new Map<string, number>();
  const matches: RefundMatch[] = [];
  const offsetByMonthCategory = new Map<string, number>();
  const offsetByMonth = new Map<string, number>();
  const offsetByCategory = new Map<string, number>();
  const offsetByEntity = new Map<string, number>();
  const offsetByEntityCategory = new Map<string, number>();
  let totalUnmatchedRefundBase = 0;

  const recordIncomeExclusion = (c: LineRow, amountBase: number) => {
    if (c.booking_date >= options.dateFrom && c.booking_date <= options.dateTo) {
      if (c.split_id === null) {
        refundTransactionIds.add(c.transaction_id);
      }
      refundLineKeys.add(`${c.transaction_id}::${c.split_id ?? ""}`);
      addToMap(incomeExcludedByMonth, c.booking_date.slice(0, 7), amountBase);
      addToMap(incomeExcludedByEntity, c.entity_id, amountBase);
    }
  };

  for (const c of credits) {
    const catLower = (c.category ?? "").trim().toLowerCase();
    const creditBase = Math.abs(c.amount_base);
    if (creditBase <= 0) continue;

    // Rule 1: Match a prior debit within `lookbackDays` (same entity + non-empty non-person merchant_key)
    let matchedDebit: GroupedDebit | null = null;
    if (c.merchant_key && canMatchDebit(c)) {
      let bestScore = Number.POSITIVE_INFINITY;
      const earliest = addDaysIso(c.booking_date, -lookbackDays);
      for (const d of debitsByMerchant.get(c.merchant_key) ?? []) {
        if (d.entityId !== c.entity_id || d.bookingDate < earliest) continue;
        if (d.bookingDate > c.booking_date) break;
        const dayDiff = calendarDaysBetween(d.bookingDate, c.booking_date);
        if (dayDiff < 0 || dayDiff > lookbackDays) continue;
        if (d.totalRemainingBase <= 0.01) continue;
        if (creditBase > d.totalRemainingBase * 1.05) continue;

        // Prefer exact match (either against full parent or an individual split line), then closest prior date
        let relDiff = Math.abs(d.totalRemainingBase - creditBase) / Math.max(1, d.totalRemainingBase);
        if (d.lines.length > 1) {
          for (const ln of d.lines) {
            if (ln.remainingBase <= 0.01) continue;
            const lineDiff = Math.abs(ln.remainingBase - creditBase) / Math.max(1, ln.remainingBase);
            if (lineDiff < relDiff) relDiff = lineDiff;
          }
        }
        const score = relDiff * 100 + dayDiff * 0.2;
        if (score < bestScore) {
          bestScore = score;
          matchedDebit = d;
        }
      }
    }

    if (matchedDebit) {
      // Cap applied expense offset at remaining un-refunded debit (prevents negative spend on >100% FX swings)
      const appliedTotal = Number(Math.min(creditBase, matchedDebit.totalRemainingBase).toFixed(2));
      const debitInWindow =
        matchedDebit.bookingDate >= options.dateFrom && matchedDebit.bookingDate <= options.dateTo;
      const attributedMonth = matchedDebit.bookingDate.slice(0, 7);

      recordIncomeExclusion(c, creditBase);

      // Allocate appliedTotal across split lines: exact single-line match if available, else exact cent proration
      const activeLines = matchedDebit.lines.filter((ln) => ln.remainingBase > 0.005);
      const exactLine =
        activeLines.length > 1
          ? activeLines.find(
              (ln) => Math.abs(ln.remainingBase - appliedTotal) <= Math.max(0.02, ln.remainingBase * 0.01)
            )
          : null;

      let allocations: Array<{ line: GroupedDebit["lines"][number]; portion: number }>;
      if (exactLine) {
        const portion = Number(Math.min(exactLine.remainingBase, appliedTotal).toFixed(2));
        allocations = [{ line: exactLine, portion }];
      } else if (activeLines.length === 1) {
        const portion = Number(Math.min(activeLines[0].remainingBase, appliedTotal).toFixed(2));
        allocations = [{ line: activeLines[0], portion }];
      } else {
        const parts = prorateAmountsExact(
          appliedTotal,
          activeLines.map((ln) => ln.remainingBase)
        );
        allocations = activeLines.map((ln, idx) => ({
          line: ln,
          portion: Number(Math.min(ln.remainingBase, Math.abs(parts[idx] ?? 0)).toFixed(2)),
        }));
      }

      let consumed = 0;
      for (const { line, portion } of allocations) {
        if (portion <= 0) continue;
        line.remainingBase = Math.max(0, Number((line.remainingBase - portion).toFixed(2)));
        consumed = Number((consumed + portion).toFixed(2));

        if (debitInWindow) {
          matches.push({
            refundTransactionId: c.transaction_id,
            refundSplitId: c.split_id,
            entityId: matchedDebit.entityId,
            refundDate: c.booking_date,
            amountBase: creditBase,
            appliedOffsetBase: portion,
            attributedMonth,
            attributedCategory: line.category,
            matchedDebitId: matchedDebit.transactionId,
          });
          const catKey = line.category.toLowerCase();
          addToMap(offsetByMonthCategory, `${attributedMonth}||${catKey}`, portion);
          addToMap(offsetByMonth, attributedMonth, portion);
          addToMap(offsetByCategory, catKey, portion);
          addToMap(offsetByEntity, matchedDebit.entityId, portion);
          addToMap(offsetByEntityCategory, `${matchedDebit.entityId}||${catKey}`, portion);
        }
      }

      matchedDebit.totalRemainingBase = Math.max(
        0,
        Number((matchedDebit.totalRemainingBase - consumed).toFixed(2))
      );
      continue;
    }

    // Rule 2: Unmatched credit explicitly categorized into a KNOWN expense/refund category
    // (never misclassifies custom income / business revenue categories as refunds!)
    if (
      c.booking_date >= options.dateFrom &&
      c.booking_date <= options.dateTo &&
      catLower !== "" &&
      KNOWN_EXPENSE_REFUND_CATEGORIES.has(catLower)
    ) {
      recordIncomeExclusion(c, creditBase);
      const attributedMonth = c.booking_date.slice(0, 7);
      const attributedCategory = c.category!;
      matches.push({
        refundTransactionId: c.transaction_id,
        refundSplitId: c.split_id,
        entityId: c.entity_id,
        refundDate: c.booking_date,
        amountBase: creditBase,
        appliedOffsetBase: creditBase,
        attributedMonth,
        attributedCategory,
        matchedDebitId: null,
      });
      addToMap(offsetByMonthCategory, `${attributedMonth}||${catLower}`, creditBase);
      addToMap(offsetByMonth, attributedMonth, creditBase);
      addToMap(offsetByCategory, catLower, creditBase);
      addToMap(offsetByEntity, c.entity_id, creditBase);
      addToMap(offsetByEntityCategory, `${c.entity_id}||${catLower}`, creditBase);
      totalUnmatchedRefundBase = Number((totalUnmatchedRefundBase + creditBase).toFixed(2));
    }
  }

  return {
    refundTransactionIds,
    refundLineKeys,
    incomeExcludedByMonth,
    incomeExcludedByEntity,
    matches,
    offsetByMonthCategory,
    offsetByMonth,
    offsetByCategory,
    offsetByEntity,
    offsetByEntityCategory,
    totalUnmatchedRefundBase,
  };
}
