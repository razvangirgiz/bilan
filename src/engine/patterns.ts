import { transferNameKey } from "./merchants.js";
import type { BankDatabase } from "../db/database.js";
import type { FxRateService } from "../fx/rates.js";
import { redactSensitivePatterns, UNTRUSTED_BANK_DATA_WARNING } from "../security/sanitize.js";
import {
  formatLocalDate,
  formatLocalMonth,
  isValidIsoDate,
  lastDayOfMonth,
  listCompleteCalendarMonths,
} from "../utils/dates.js";
import { resolveAlertByDedupKey, upsertFinancialAlert } from "./alerts.js";
import { buildEntityScope, DEFAULT_ENTITY_ID } from "./entities.js";
import { computeRefundAttribution } from "./refunds.js";

const EUR_FALLBACK_RATES: Record<string, number> = {
  EUR: 1,
  RON: 4.98,
  GBP: 0.85,
  USD: 1.08,
  CHF: 0.95,
  HUF: 395,
  PLN: 4.3,
  BGN: 1.96,
  CZK: 25.2,
  SEK: 11.4,
  NOK: 11.7,
  DKK: 7.46,
};

const FIXED_NON_ONEOFF_CATEGORIES = new Set([
  "housing",
  "rent",
  "utilities & telecom",
  "taxes & fees",
  "payroll & dividends",
  "insurance",
  "childcare",
]);

function round2(n: number): number {
  return Number(n.toFixed(2));
}

function median(nums: number[]): number {
  if (nums.length === 0) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function eurToBaseAmount(
  fx: FxRateService | null,
  eurAmount: number,
  baseCurrency: string,
  dateIso: string
): number {
  const ccy = baseCurrency.toUpperCase();
  if (ccy === "EUR") return round2(eurAmount);
  if (fx) {
    const conv = fx.tryConvert(eurAmount, "EUR", ccy, dateIso);
    if (conv.amount !== null) return round2(conv.amount);
  }
  const rate = EUR_FALLBACK_RATES[ccy] ?? 1;
  return round2(eurAmount * rate);
}

export interface OneOffPaymentItem {
  transactionId: string;
  bookingDate: string;
  month: string;
  merchant: string;
  category: string;
  amountBase: number;
  reason: "user_marked" | "statistical_outlier";
}

export interface CategoryPatternItem {
  category: string;
  baselineMonthlyBase: number;
  baselineMonthsUsed: number;
  latestMonth: string | null;
  latestMonthBase: number;
  previousMonthBase: number;
  vsPreviousMonthPct: number | null;
  vsBaselinePct: number | null;
  drifting: boolean;
  driftConsecutiveMonths: number;
  monthly: Array<{
    month: string;
    spentBase: number;
    vsBaselinePct: number | null;
  }>;
  currentPartialMonth?: {
    month: string;
    spentBase: number;
  };
}

export interface IncomeSourcePatternItem {
  source: string;
  sourceKey: string;
  baselineMonthlyBase: number;
  latestMonthBase: number;
  vsBaselinePct: number | null;
  dropped: boolean;
  monthly: Array<{
    month: string;
    incomeBase: number;
  }>;
}

export interface SpendingPatternsReport {
  securityNotice: string;
  baseCurrency: string;
  entityScope: string;
  asOfDate: string;
  requestedMonths: number;
  completeMonthsAnalyzed: string[];
  thresholds: {
    oneOffFloorBase: number;
    driftMinExcessBase: number;
    driftPctThreshold: number;
  };
  categories: CategoryPatternItem[];
  driftingCategories: CategoryPatternItem[];
  oneOffPayments: OneOffPaymentItem[];
  incomeSources: IncomeSourcePatternItem[];
  incomeDrops: IncomeSourcePatternItem[];
}

interface LineRecord {
  transaction_id: string;
  account_id: string;
  is_person_transfer: number;
  entity_id: string;
  booking_date: string;
  month: string;
  amount: number;
  amount_base: number;
  category: string;
  cleaned_merchant: string | null;
  merchant_key: string | null;
  merchant_name: string | null;
  description: string | null;
  is_one_off: number;
  is_non_cashflow_inflow: number;
}

/**
 * Computes spending patterns per category & income baselines per source with:
 *   - EUR-anchored dynamic currency thresholds (`150 EUR` one-off floor, `15 EUR` drift excess floor)
 *   - `months + 2` complete calendar months so anti-self-dilution baseline keeps a full `months` window
 *   - Cross-month refund netting via M1 `computeRefundAttribution`
 *   - One-off isolation (excluding subscriptions & debts)
 *   - 2-consecutive-month `> 20%` drift detection & auto-resolution on recovery
 * Strictly read-only when `persistAlerts` is false/omitted!
 */
export function getSpendingPatterns(
  db: BankDatabase,
  fx: FxRateService | null,
  baseCurrency: string,
  options: {
    months?: number;
    entity?: string;
    asOfDate?: string;
    persistAlerts?: boolean;
  } = {}
): SpendingPatternsReport {
  const months = Math.min(Math.max(Math.round(options.months ?? 6), 2), 24);
  const asOfDate =
    options.asOfDate && isValidIsoDate(options.asOfDate) ? options.asOfDate : formatLocalDate();
  const scope = buildEntityScope(db, options.entity);
  const scopeClause = scope.sql ? ` AND ${scope.sql}` : "";
  const persistAlerts = options.persistAlerts === true;

  const oneOffFloorBase = eurToBaseAmount(fx, 150, baseCurrency, asOfDate);
  const driftMinExcessBase = eurToBaseAmount(fx, 15, baseCurrency, asOfDate);

  // Fetch `months + 2` trailing COMPLETE calendar months strictly before `asOfDate`'s month
  const allCandidateMonths = listCompleteCalendarMonths(months + 2, asOfDate);
  const currentMonth = asOfDate.slice(0, 7);

  // The full reporting window is useful for income and one-offs. Category
  // comparisons below use the intersection of the contributing accounts.
  const history = db.all<{ account_id: string; first_date: string }>(
    `SELECT t.account_id, MIN(t.booking_date) AS first_date
     FROM transactions t
     JOIN accounts a ON a.id = t.account_id
     JOIN entities e ON e.id = a.entity_id
     WHERE a.hidden = 0 AND t.status = 'booked' AND t.amount <> 0
       AND t.booking_date <= ?${scopeClause}
     GROUP BY t.account_id ORDER BY first_date`,
    [asOfDate, ...scope.params]
  );
  const firstDate = new Map(history.map(row => [row.account_id, row.first_date]));
  const earliestYm = history[0]?.first_date.slice(0, 7);
  const availableCompleteMonths = earliestYm
    ? allCandidateMonths.filter((m) => m >= earliestYm)
    : [];

  const displayMonths = availableCompleteMonths.slice(-months);
  const windowStart =
    availableCompleteMonths.length > 0 ? `${availableCompleteMonths[0]}-01` : `${currentMonth}-01`;
  const windowEnd =
    availableCompleteMonths.length > 0
      ? lastDayOfMonth(availableCompleteMonths[availableCompleteMonths.length - 1])
      : asOfDate;

  // Compute cross-month refund attribution covering the full complete-month window
  const refunds =
    availableCompleteMonths.length > 0
      ? computeRefundAttribution(db, {
          dateFrom: windowStart,
          dateTo: windowEnd,
          entity: options.entity,
        })
      : {
          refundTransactionIds: new Set<string>(),
          matches: [],
          offsetByMonthCategory: new Map<string, number>(),
          offsetByMonth: new Map<string, number>(),
          totalUnmatchedRefundBase: 0,
        };

  // Track debits fully offset by matched refunds so they aren't falsely isolated as one-offs
  const refundedDebitTotals = new Map<string, number>();
  for (const m of refunds.matches) {
    if (m.matchedDebitId) {
      refundedDebitTotals.set(
        m.matchedDebitId,
        (refundedDebitTotals.get(m.matchedDebitId) ?? 0) + m.amountBase
      );
    }
  }

  // Subscription & debt transaction IDs are NEVER isolated as one-offs
  const recurringLinkedTxIds = new Set<string>();
  const subLinkRows = db.all<{ transaction_id: string }>(
    `SELECT transaction_id FROM subscription_transactions`
  );
  for (const r of subLinkRows) recurringLinkedTxIds.add(r.transaction_id);
  const debtLinkRows = db.all<{ transaction_id: string }>(
    `SELECT transaction_id FROM debt_payments`
  );
  for (const r of debtLinkRows) recurringLinkedTxIds.add(r.transaction_id);

  // Load debit lines over the complete-month window
  const debitLines: LineRecord[] =
    availableCompleteMonths.length > 0
      ? db.all<LineRecord>(
          `SELECT t.transaction_id, t.account_id, t.is_person_transfer, a.entity_id, t.booking_date, substr(t.booking_date, 1, 7) AS month,
                  t.amount, t.amount_base,
                  COALESCE(t.category, CASE WHEN t.is_person_transfer = 1 THEN 'Transfers to people' ELSE 'Uncategorized' END) AS category,
                  t.cleaned_merchant, t.merchant_key, t.merchant_name, t.description,
                  t.is_one_off, t.is_non_cashflow_inflow
           FROM v_transaction_lines t
           JOIN accounts a ON a.id = t.account_id
           JOIN entities e ON e.id = a.entity_id
           WHERE a.hidden = 0
             AND t.status = 'booked'
             AND t.is_internal_transfer = 0
             AND t.amount < 0
             AND t.amount_base IS NOT NULL
             AND t.booking_date >= ? AND t.booking_date <= ?${scopeClause}
           ORDER BY t.booking_date ASC`,
          [windowStart, windowEnd, ...scope.params]
        )
      : [];

  // Load current partial month debit totals (display only — NEVER triggers drift!)
  const partialRows = db.all<{ category: string; spent_base: number }>(
    `SELECT COALESCE(t.category, CASE WHEN t.is_person_transfer = 1 THEN 'Transfers to people' ELSE 'Uncategorized' END) AS category,
            COALESCE(SUM(ABS(t.amount_base)), 0) AS spent_base
     FROM v_transaction_lines t
     JOIN accounts a ON a.id = t.account_id
     JOIN entities e ON e.id = a.entity_id
     WHERE a.hidden = 0
       AND t.status = 'booked'
       AND t.is_internal_transfer = 0
       AND t.amount < 0
       AND t.amount_base IS NOT NULL
       AND t.booking_date >= ? AND t.booking_date <= ?${scopeClause}
     GROUP BY 1`,
    [`${currentMonth}-01`, asOfDate, ...scope.params]
  );
  const partialByCat = new Map<string, number>();
  for (const pr of partialRows) {
    partialByCat.set(pr.category.toLowerCase(), round2(pr.spent_base));
  }

  // Group debit line amounts per category to identify statistical one-offs
  const debitsByCategory = new Map<string, LineRecord[]>();
  const categoryLabels = new Map<string, string>();
  for (const line of debitLines) {
    const key = line.category.trim().toLowerCase();
    if (!categoryLabels.has(key)) categoryLabels.set(key, line.category.trim());
    const list = debitsByCategory.get(key) ?? [];
    list.push(line);
    debitsByCategory.set(key, list);
  }

  const oneOffPayments: OneOffPaymentItem[] = [];
  const oneOffLineKeys = new Set<string>();

  for (const [catKey, lines] of debitsByCategory.entries()) {
    const label = categoryLabels.get(catKey) ?? catKey;
    const isFixedCat = FIXED_NON_ONEOFF_CATEGORIES.has(catKey);
    const nonMarkedAmounts = lines
      .filter((l) => l.is_one_off === 0 && !recurringLinkedTxIds.has(l.transaction_id))
      .map((l) => Math.abs(l.amount_base));
    const catMedianTx = median(nonMarkedAmounts);

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const absBase = Math.abs(line.amount_base);
      const lineKey = `${line.transaction_id}||${catKey}||${i}`;

      // Skip fully refunded purchases (they net to 0 anyway)
      const refundedAmt = refundedDebitTotals.get(line.transaction_id) ?? 0;
      if (refundedAmt >= absBase * 0.9) continue;

      if (recurringLinkedTxIds.has(line.transaction_id)) continue;

      if (line.is_one_off === 1) {
        oneOffLineKeys.add(lineKey);
        oneOffPayments.push({
          transactionId: line.transaction_id,
          bookingDate: line.booking_date,
          month: line.month,
          merchant:
            redactSensitivePatterns(line.cleaned_merchant ?? line.merchant_name ?? line.description) ??
            "Unknown",
          category: label,
          amountBase: round2(absBase),
          reason: "user_marked",
        });
        continue;
      }

      if (isFixedCat || absBase < oneOffFloorBase) continue;

      const isOutlier =
        lines.length >= 3
          ? absBase >= Math.max(oneOffFloorBase, catMedianTx * 3.0)
          : absBase >= oneOffFloorBase * 3.0;

      if (isOutlier) {
        oneOffLineKeys.add(lineKey);
        oneOffPayments.push({
          transactionId: line.transaction_id,
          bookingDate: line.booking_date,
          month: line.month,
          merchant:
            redactSensitivePatterns(line.cleaned_merchant ?? line.merchant_name ?? line.description) ??
            "Unknown",
          category: label,
          amountBase: round2(absBase),
          reason: "statistical_outlier",
        });
      }
    }
  }

  // Build monthly net totals per category (excluding one-offs, netting cross-month refunds)
  const categories: CategoryPatternItem[] = [];
  const scopeAlertKey = scope.entityId ?? scope.filter;
  const alertEntityId = scope.entityId ?? DEFAULT_ENTITY_ID;

  for (const [catKey, lines] of debitsByCategory.entries()) {
    const label = categoryLabels.get(catKey) ?? catKey;
    const rawMonthTotals = new Map<string, number>();
    let commonFrom = windowStart;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (oneOffLineKeys.has(`${line.transaction_id}||${catKey}||${i}`)) continue;
      const start = firstDate.get(line.account_id);
      // A newer account's first month can be a short import (e.g. 3 days).
      if (start && start.slice(0, 7) !== earliestYm && start > commonFrom) commonFrom = start;
      rawMonthTotals.set(line.month, (rawMonthTotals.get(line.month) ?? 0) + Math.abs(line.amount_base));
    }

    // Net refunds attributed to each month & category
    const netMonthTotals = new Map<string, number>();
    for (const m of availableCompleteMonths) {
      const raw = rawMonthTotals.get(m) ?? 0;
      const refundOffset = refunds.offsetByMonthCategory.get(`${m}||${catKey}`) ?? 0;
      netMonthTotals.set(m, round2(Math.max(0, raw - refundOffset)));
    }

    // Skip categories whose net spend across the entire window is 0 (e.g. fully refunded Zara!)
    const totalNetAll = availableCompleteMonths.reduce((s, m) => s + (netMonthTotals.get(m) ?? 0), 0);
    if (totalNetAll <= 0.005) {
      if (persistAlerts) {
        resolveAlertByDedupKey(db, `pattern:drift:${scopeAlertKey}:${catKey}`, alertEntityId);
      }
      continue;
    }

    const coveredMonths = availableCompleteMonths.filter(month => month + "-01" >= commonFrom);
    // Anti-self-dilution baseline:
    // If >= 3 complete months exist, baseline uses up to `months` complete months strictly BEFORE the last 2 complete months!
    // Otherwise uses all available complete months.
    const canEvaluateDrift = coveredMonths.length >= 3;
    const baselineMonths = canEvaluateDrift
      ? coveredMonths.slice(0, coveredMonths.length - 2).slice(-months)
      : coveredMonths;

    const baselineSum = baselineMonths.reduce((s, m) => s + (netMonthTotals.get(m) ?? 0), 0);
    const baselineMonthlyBase =
      baselineMonths.length > 0 ? round2(baselineSum / baselineMonths.length) : 0;

    // A partial import is still real spending even if no baseline exists.
    const latestMonth = availableCompleteMonths.at(-1) ?? null;
    const prevMonth =
      coveredMonths.length >= 2
        ? coveredMonths[coveredMonths.length - 2]
        : null;

    const latestMonthBase = latestMonth ? (netMonthTotals.get(latestMonth) ?? 0) : 0;
    const previousMonthBase = prevMonth ? (netMonthTotals.get(prevMonth) ?? 0) : 0;

    const exceedsDrift = (val: number): boolean =>
      baselineMonthlyBase > 0 &&
      val > baselineMonthlyBase * 1.2 &&
      val - baselineMonthlyBase >= driftMinExcessBase;

    let driftConsecutive = 0;
    if (canEvaluateDrift && latestMonth && prevMonth) {
      for (let i = coveredMonths.length - 1; i >= 0; i--) {
        const val = netMonthTotals.get(coveredMonths[i]) ?? 0;
        if (exceedsDrift(val)) driftConsecutive++;
        else break;
      }
    }
    const drifting = canEvaluateDrift && driftConsecutive >= 2;

    const vsPreviousMonthPct =
      prevMonth && previousMonthBase > 0
        ? round2(((latestMonthBase - previousMonthBase) / previousMonthBase) * 100)
        : null;
    const vsBaselinePct =
      baselineMonthlyBase > 0
        ? round2(((latestMonthBase - baselineMonthlyBase) / baselineMonthlyBase) * 100)
        : null;

    const visibleMonths = coveredMonths.length ? coveredMonths : availableCompleteMonths.slice(-1);
    const monthlySeries = visibleMonths.slice(-months).map((m) => {
      const spent = netMonthTotals.get(m) ?? 0;
      return {
        month: m,
        spentBase: spent,
        vsBaselinePct:
          baselineMonthlyBase > 0
            ? round2(((spent - baselineMonthlyBase) / baselineMonthlyBase) * 100)
            : null,
      };
    });

    const partialSpent = partialByCat.get(catKey);
    categories.push({
      category: label,
      baselineMonthlyBase,
      baselineMonthsUsed: baselineMonths.length,
      latestMonth,
      latestMonthBase,
      previousMonthBase,
      vsPreviousMonthPct,
      vsBaselinePct,
      drifting,
      driftConsecutiveMonths: driftConsecutive,
      monthly: monthlySeries,
      ...(partialSpent !== undefined
        ? { currentPartialMonth: { month: currentMonth, spentBase: partialSpent } }
        : {}),
    });

    if (persistAlerts) {
      const dedupKey = `pattern:drift:${scopeAlertKey}:${catKey}`;
      if (drifting) {
        upsertFinancialAlert(db, {
          entityId: alertEntityId,
          kind: "category_drift",
          severity: "warning",
          title: `Spending drift in ${label}`,
          message: `${label} ran >20% above its ${baselineMonthlyBase.toFixed(2)} ${baseCurrency}/mo baseline for ${driftConsecutive} consecutive months (latest: ${latestMonthBase.toFixed(2)} ${baseCurrency}, ${vsBaselinePct !== null ? `+${vsBaselinePct}%` : ""}).`,
          relatedType: "category",
          relatedId: catKey,
          dedupKey,
          metadata: {
            category: label,
            baselineMonthlyBase,
            latestMonthBase,
            previousMonthBase,
            driftConsecutiveMonths: driftConsecutive,
          },
        });
      } else {
        resolveAlertByDedupKey(db, dedupKey, alertEntityId);
      }
    }
  }

  categories.sort((a, b) => b.baselineMonthlyBase - a.baselineMonthlyBase);

  // ---------------------------------------------------------------------------
  // Income tracking per source (strictly excludes refunds & non-cashflow inflows!)
  // ---------------------------------------------------------------------------
  const creditLines: LineRecord[] =
    availableCompleteMonths.length > 0
      ? db.all<LineRecord>(
          `SELECT t.transaction_id, t.account_id, t.is_person_transfer, a.entity_id, t.booking_date, substr(t.booking_date, 1, 7) AS month,
                  t.amount, t.amount_base,
                  COALESCE(t.category, '') AS category,
                  t.cleaned_merchant, t.merchant_key, t.merchant_name, t.description,
                  t.is_one_off, t.is_non_cashflow_inflow
           FROM v_transaction_lines t
           JOIN accounts a ON a.id = t.account_id
           JOIN entities e ON e.id = a.entity_id
           WHERE a.hidden = 0
             AND t.status = 'booked'
             AND t.is_internal_transfer = 0
             AND t.is_non_cashflow_inflow = 0
             AND (t.is_person_transfer = 0 OR LOWER(TRIM(COALESCE(t.category, ''))) NOT IN ('', 'transfers to people'))
             AND t.is_one_off = 0
             AND t.amount > 0
             AND t.amount_base IS NOT NULL
             AND t.booking_date >= ? AND t.booking_date <= ?${scopeClause}
           ORDER BY t.booking_date ASC`,
          [windowStart, windowEnd, ...scope.params]
        )
      : [];

  const incomeBySource = new Map<
    string,
    { label: string; byMonth: Map<string, number> }
  >();

  // Compare only like-for-like person transfers within the same entity.
  // Keep the original ledger amounts intact, including expense sharing.
  const personKey = (line: LineRecord) => {
    if (!line.is_person_transfer || /^(income|salary|payroll)$/i.test(line.category)) return null;
    const name = transferNameKey(line.merchant_name, line.description);
    return name ? JSON.stringify([line.entity_id, name]) : null;
  };
  const flows = new Map<string, { incoming: number; outgoing: number }>();
  for (const line of [...debitLines, ...creditLines]) {
    const key = personKey(line);
    if (!key || refunds.refundTransactionIds.has(line.transaction_id)) continue;
    const flow = flows.get(key) ?? { incoming: 0, outgoing: 0 };
    if (line.amount > 0) flow.incoming += line.amount_base;
    else flow.outgoing -= line.amount_base;
    flows.set(key, flow);
  }

  for (const line of creditLines) {
    if (refunds.refundTransactionIds.has(line.transaction_id)) continue;
    const flow = flows.get(personKey(line) ?? "");
    if (flow && flow.outgoing >= flow.incoming * 0.8 && flow.outgoing <= flow.incoming * 1.25) continue;
    if (/\b(?:reimbursement|expense split)\b/i.test(line.description ?? "") &&
        !/^(income|salary|payroll)$/i.test(line.category)) continue;

    const srcKey = (line.merchant_key?.trim() || line.category.trim().toLowerCase() || "income").toLowerCase();
    const srcLabel =
      redactSensitivePatterns(line.cleaned_merchant ?? line.merchant_name ?? line.category) ||
      "Income";
    const entry = incomeBySource.get(srcKey) ?? { label: srcLabel, byMonth: new Map<string, number>() };
    entry.byMonth.set(line.month, round2((entry.byMonth.get(line.month) ?? 0) + line.amount_base));
    incomeBySource.set(srcKey, entry);
  }

  const incomeSources: IncomeSourcePatternItem[] = [];
  const latestCompleteMonth =
    availableCompleteMonths.length > 0
      ? availableCompleteMonths[availableCompleteMonths.length - 1]
      : null;

  for (const [srcKey, data] of incomeBySource.entries()) {
    const priorMonths =
      availableCompleteMonths.length >= 2
        ? availableCompleteMonths.slice(0, availableCompleteMonths.length - 1).slice(-months)
        : availableCompleteMonths;

    // Count how many prior months this source paid to identify recurring income sources
    const priorActiveMonths = priorMonths.filter((m) => (data.byMonth.get(m) ?? 0) > 0);
    const baselineSum = priorMonths.reduce((s, m) => s + (data.byMonth.get(m) ?? 0), 0);
    // For recurring sources (>= 2 prior months), average over prior months where active or full prior window
    const baselineMonthlyBase =
      priorMonths.length > 0 ? round2(baselineSum / priorMonths.length) : 0;

    const latestMonthBase = latestCompleteMonth
      ? (data.byMonth.get(latestCompleteMonth) ?? 0)
      : 0;

    const vsBaselinePct =
      baselineMonthlyBase > 0
        ? round2(((latestMonthBase - baselineMonthlyBase) / baselineMonthlyBase) * 100)
        : null;

    // Flag income drop when a recurring source (>= 2 prior active months) drops >20% below baseline
    // and the drop exceeds driftMinExcessBase
    const isRecurringSource = priorActiveMonths.length >= 2;
    const dropped =
      isRecurringSource &&
      latestCompleteMonth !== null &&
      baselineMonthlyBase > 0 &&
      latestMonthBase < baselineMonthlyBase * 0.8 &&
      baselineMonthlyBase - latestMonthBase >= driftMinExcessBase;

    incomeSources.push({
      source: data.label,
      sourceKey: srcKey,
      baselineMonthlyBase,
      latestMonthBase,
      vsBaselinePct,
      dropped,
      monthly: displayMonths.map((m) => ({
        month: m,
        incomeBase: data.byMonth.get(m) ?? 0,
      })),
    });

    if (persistAlerts) {
      const dedupKey = `pattern:income_drop:${scopeAlertKey}:${srcKey}`;
      if (dropped) {
        upsertFinancialAlert(db, {
          entityId: alertEntityId,
          kind: "income_drop",
          severity: "warning",
          title: `Income drop: ${data.label}`,
          message: `${data.label} dropped to ${latestMonthBase.toFixed(2)} ${baseCurrency} in ${latestCompleteMonth} vs ${baselineMonthlyBase.toFixed(2)} ${baseCurrency}/mo baseline (${vsBaselinePct}%).`,
          relatedType: "income_source",
          relatedId: srcKey,
          dedupKey,
          metadata: {
            source: data.label,
            baselineMonthlyBase,
            latestMonthBase,
            month: latestCompleteMonth,
          },
        });
      } else {
        resolveAlertByDedupKey(db, dedupKey, alertEntityId);
      }
    }
  }

  // A reclassified source/category disappears from the loops above.
  // Resolve only the alerts generated by this exact report scope.
  if (persistAlerts) {
    for (const row of db.all<{dedup_key: string; kind: string; related_id: string}>(
      `SELECT dedup_key, kind, related_id FROM financial_alerts
       WHERE entity_id=? AND status='open' AND (
         (kind='income_drop' AND dedup_key=? || related_id) OR
         (kind='category_drift' AND dedup_key=? || related_id))`,
      [alertEntityId, `pattern:income_drop:${scopeAlertKey}:`, `pattern:drift:${scopeAlertKey}:`]
    )) {
      if (!(row.kind === "income_drop" ? incomeBySource : debitsByCategory).has(row.related_id)) {
        resolveAlertByDedupKey(db, row.dedup_key, alertEntityId);
      }
    }
  }

  incomeSources.sort((a, b) => b.baselineMonthlyBase - a.baselineMonthlyBase);

  return {
    securityNotice: UNTRUSTED_BANK_DATA_WARNING,
    baseCurrency,
    entityScope: scope.label,
    asOfDate,
    requestedMonths: months,
    completeMonthsAnalyzed: displayMonths,
    thresholds: {
      oneOffFloorBase,
      driftMinExcessBase,
      driftPctThreshold: 20,
    },
    categories,
    driftingCategories: categories.filter((c) => c.drifting),
    oneOffPayments: oneOffPayments.sort((a, b) => b.amountBase - a.amountBase),
    incomeSources,
    incomeDrops: incomeSources.filter((i) => i.dropped),
  };
}

// Re-export helper so callers don't duplicate month formatting
export { formatLocalMonth };
