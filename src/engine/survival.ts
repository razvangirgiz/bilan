import type { SQLInputValue } from "node:sqlite";
import type {
  AccountRow,
  BankDatabase,
  CategoryPriorityRow,
  DebtRow,
  SubscriptionRow,
} from "../db/database.js";
import type { FxRateService } from "../fx/rates.js";
import { UNTRUSTED_BANK_DATA_WARNING } from "../security/sanitize.js";
import {
  formatLocalDate,
  isValidIsoDate,
  lastDayOfMonth,
  listCompleteCalendarMonths,
} from "../utils/dates.js";
import { listDebts } from "./debts.js";
import { buildEntityScope, DEFAULT_ENTITY_ID } from "./entities.js";
import { getSpendingPatterns } from "./patterns.js";
import { computeRefundAttribution } from "./refunds.js";
import { listSubscriptions } from "./subscriptions.js";

export type ExpensePriority = "essential" | "important" | "nice_to_have";

function round2(n: number): number {
  return Number(n.toFixed(2));
}

export function normalizeExpensePriority(raw: string): ExpensePriority {
  const cleaned = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (cleaned === "essential") return "essential";
  if (cleaned === "important") return "important";
  if (cleaned === "nice_to_have") return "nice_to_have";
  throw new Error(
    `Invalid priority '${raw}'. Expected 'essential', 'important', or 'nice_to_have' ('nice to have').`
  );
}

const SUGGESTED_ESSENTIAL_CATS = new Set([
  "housing",
  "rent",
  "groceries",
  "utilities & telecom",
  "bills",
  "health",
  "childcare",
  "insurance",
  "taxes & fees",
]);

const SUGGESTED_IMPORTANT_CATS = new Set([
  "transport",
  "education",
  "subscriptions & software",
  "transfers to people",
]);

const SUGGESTED_ESSENTIAL_MERCHANTS = new Set([
  "vodafone",
  "digi",
  "orange yoxo",
  "hidroelectrica",
  "engie",
  "ppc energie",
  "aws",
  "hetzner",
  "cloudflare",
  "google workspace",
  "github",
  "openai",
  "anthropic",
]);

export function suggestPriorityForItem(
  kind: "subscription" | "debt" | "category",
  name: string,
  category?: string | null
): ExpensePriority {
  if (kind === "debt") return "essential";
  const lowerName = name.trim().toLowerCase();
  const lowerCat = (category ?? "").trim().toLowerCase();

  if (kind === "subscription") {
    if (SUGGESTED_ESSENTIAL_MERCHANTS.has(lowerName) || lowerCat === "utilities & telecom") {
      return "essential";
    }
    if (["netflix", "spotify", "youtube premium", "disney+", "max", "hbo", "skyshowtime", "audible"].includes(lowerName)) {
      return "nice_to_have";
    }
    return "important";
  }

  if (SUGGESTED_ESSENTIAL_CATS.has(lowerName)) return "essential";
  if (SUGGESTED_IMPORTANT_CATS.has(lowerName)) return "important";
  return "nice_to_have";
}

/**
 * Sets expense priority (`essential`, `important`, `nice_to_have`) on:
 *   - `sub_*` -> `subscriptions.priority`
 *   - `debt_*` -> `debts.priority`
 *   - any other string -> `category_priorities` for `entityId`
 */
export function setExpensePriority(
  db: BankDatabase,
  input: {
    id: string;
    priority: string;
    entityId?: string;
  }
) {
  const priority = normalizeExpensePriority(input.priority);
  const target = input.id.trim();
  if (!target) throw new Error("id (subscription ID, debt ID, or category name) is required.");
  const now = db.nowIso();

  if (target.startsWith("sub_")) {
    const sub = db.get<SubscriptionRow>(`SELECT * FROM subscriptions WHERE id = ?`, [target]);
    if (!sub) throw new Error(`Subscription not found: ${target}`);
    db.run(`UPDATE subscriptions SET priority = ?, updated_at = ? WHERE id = ?`, [
      priority,
      now,
      sub.id,
    ]);
    return {
      targetType: "subscription" as const,
      id: sub.id,
      name: sub.merchant_clean,
      entityId: sub.entity_id,
      priority,
    };
  }

  if (target.startsWith("debt_")) {
    const debt = db.get<DebtRow>(`SELECT * FROM debts WHERE id = ?`, [target]);
    if (!debt) throw new Error(`Debt not found: ${target}`);
    db.run(`UPDATE debts SET priority = ?, updated_at = ? WHERE id = ?`, [
      priority,
      now,
      debt.id,
    ]);
    return {
      targetType: "debt" as const,
      id: debt.id,
      name: debt.lender,
      entityId: debt.entity_id,
      priority,
    };
  }

  const entityId = input.entityId ?? DEFAULT_ENTITY_ID;
  const catKey = target.toLowerCase();
  db.run(
    `INSERT INTO category_priorities (entity_id, category_key, category_label, priority, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(entity_id, category_key) DO UPDATE SET
       category_label = excluded.category_label,
       priority = excluded.priority,
       updated_at = excluded.updated_at`,
    [entityId, catKey, target, priority, now]
  );

  return {
    targetType: "category" as const,
    id: target,
    name: target,
    entityId,
    priority,
  };
}

export function computeAvailableBalances(
  db: BankDatabase,
  fx: FxRateService | null,
  baseCurrency: string,
  entity?: string
): {
  liquidAvailableBase: number;
  savingsBase: number;
  totalWithSavingsBase: number;
  cardDebtBase: number | null;
  overdraftBase: number | null;
  netLiquidAfterCardsBase: number | null;
  netLiquidAfterCardsAndOverdraftsBase: number | null;
} {
  const scope = buildEntityScope(db, entity);
  const scopeClause = scope.sql ? ` AND ${scope.sql}` : "";
  const accounts = db.all<AccountRow>(
    `SELECT a.*
     FROM accounts a
     JOIN entities e ON e.id = a.entity_id
     WHERE a.hidden = 0${scopeClause}`,
    scope.params
  );

  let liquid = 0;
  let savings = 0;
  let cards: number | null = 0;
  let overdrafts: number | null = 0;
  const convert = (amount: number, currency: string) => fx
    ? fx.tryConvert(amount, currency, baseCurrency).amount
    : currency.toUpperCase() === baseCurrency.toUpperCase() ? amount : null;

  for (const acc of accounts) {
    const creditLine = acc.account_type === "card" || acc.account_type === "checking";
    // Available credit can remain positive even with a negative ledger
    // balance. Principal is a liability, not a second monthly repayment.
    if (creditLine && acc.balance < 0) {
      const owed = convert(-acc.balance, acc.currency);
      if (acc.account_type === "card") {
        cards = cards === null || owed === null ? null : cards + owed;
      } else {
        overdrafts = overdrafts === null || owed === null ? null : overdrafts + owed;
      }
      continue;
    }
    const available = acc.available_balance ?? acc.balance;
    const nativeBal = creditLine ? Math.min(available, acc.balance) : available;
    if (!Number.isFinite(nativeBal) || nativeBal <= 0) continue;

    const baseBal = convert(nativeBal, acc.currency) ?? 0;

    const isExplicitLiquid = acc.include_in_available_cash === 1;
    const isDefaultLiquid =
      acc.include_in_available_cash === null &&
      (acc.account_type === "checking" ||
        acc.account_type === "pocket" ||
        acc.account_type === "cash");

    if (isExplicitLiquid || isDefaultLiquid) {
      liquid += baseBal;
    } else if (acc.account_type === "savings") {
      // Excluded from liquid cash explicitly, still counts in savings reserve
      savings += baseBal;
    }
  }

  return {
    liquidAvailableBase: round2(liquid),
    savingsBase: round2(savings),
    totalWithSavingsBase: round2(liquid + savings),
    cardDebtBase: cards === null ? null : round2(cards),
    overdraftBase: overdrafts === null ? null : round2(overdrafts),
    netLiquidAfterCardsBase: cards === null ? null : round2(liquid - cards),
    netLiquidAfterCardsAndOverdraftsBase: cards === null || overdrafts === null
      ? null : round2(liquid - cards - overdrafts),
  };
}

export interface SurvivalLineItem {
  id: string;
  kind: "subscription" | "debt" | "category";
  name: string;
  monthlyBase: number;
  priority: ExpensePriority | null;
  suggestedPriority: ExpensePriority | null;
  coveredByCardSpendBase?: number;
}

export interface SurvivalCutItem {
  id: string;
  kind: "subscription" | "debt" | "category";
  name: string;
  priority: "nice_to_have" | "important";
  monthlySavingBase: number;
  runningMonthlySavingBase: number;
  remainingMonthlySpendBase: number;
  liquidRunwayAfterCutMonths: number | null;
  totalWithSavingsRunwayAfterCutMonths: number | null;
}

/**
 * Survival View for a hard month:
 *   - Zero double-counting across subscriptions, debts (`incrementalDebtPaydownBase`), and residual categories
 *   - Day-1 guard (`runwayMonthsAtMinimum: null`, `setupIncomplete: true`, `suggestedPriority`)
 *   - Both liquid-only and liquid+savings runway figures
 *   - Ordered cut list: `nice_to_have` DESC -> `important` DESC with running totals & runway impact
 * Strictly read-only.
 */
export function getSurvivalView(
  db: BankDatabase,
  fx: FxRateService | null,
  baseCurrency: string,
  options: { entity?: string; asOfDate?: string } = {}
) {
  const scope = buildEntityScope(db, options.entity);
  const asOfDate =
    options.asOfDate && isValidIsoDate(options.asOfDate) ? options.asOfDate : formatLocalDate();
  const scopeClause = scope.sql ? ` AND ${scope.sql}` : "";

  const balances = computeAvailableBalances(db, fx, baseCurrency, options.entity);

  const items: SurvivalLineItem[] = [];

  // 1. Active subscriptions (itemized)
  const subs = listSubscriptions(db, fx, baseCurrency, {
    status: "active",
    entity: options.entity,
    asOfDate,
  });
  for (const s of subs.subscriptions) {
    if (s.monthlyEquivalentBase <= 0) continue;
    items.push({
      id: s.id,
      kind: "subscription",
      name: s.merchant,
      monthlyBase: s.monthlyEquivalentBase,
      priority: s.priority,
      suggestedPriority: s.priority ? null : suggestPriorityForItem("subscription", s.merchant, s.category),
    });
  }

  // 2. Active debts (itemized using `incrementalDebtPaydownBase` to prevent connected CC double-count)
  const debts = listDebts(db, fx, baseCurrency, {
    entity: options.entity,
    includePaidOff: false,
    asOfDate,
  });
  for (const d of debts.debts) {
    if (d.incrementalDebtPaydownBase <= 0) continue;
    items.push({
      id: d.id,
      kind: "debt",
      name: d.lender,
      monthlyBase: d.incrementalDebtPaydownBase,
      priority: d.priority,
      suggestedPriority: null,
      ...(d.coveredByCardSpendBase > 0
        ? { coveredByCardSpendBase: d.coveredByCardSpendBase }
        : {}),
    });
  }

  // 3. Residual 3-complete-month spending categories (excluding subscription_transactions, debt_payments, refunds & M7 one-offs)
  const trailing3 = listCompleteCalendarMonths(3, asOfDate);
  const earliestRow = db.get<{ min_ym: string | null }>(
    `SELECT MIN(substr(t.booking_date, 1, 7)) AS min_ym
     FROM transactions t
     JOIN accounts a ON a.id = t.account_id
     JOIN entities e ON e.id = a.entity_id
     WHERE a.hidden = 0 AND t.status = 'booked'${scopeClause}`,
    scope.params
  );
  const earliestYm = earliestRow?.min_ym;
  const activeMonths = earliestYm ? trailing3.filter((m) => m >= earliestYm) : [];
  const divisorMonths = Math.max(1, activeMonths.length);

  // Load saved category priorities (prefer entity-specific, fallback to personal)
  const catPriorityRows = db.all<CategoryPriorityRow>(
    scope.entityId
      ? `SELECT * FROM category_priorities WHERE entity_id = ?`
      : `SELECT * FROM category_priorities`,
    scope.entityId ? [scope.entityId] : []
  );
  const catPriorityMap = new Map<string, ExpensePriority>();
  // Personal first, then any specific entity override
  for (const row of catPriorityRows) {
    if (row.entity_id === DEFAULT_ENTITY_ID) {
      catPriorityMap.set(row.category_key.toLowerCase(), row.priority);
    }
  }
  for (const row of catPriorityRows) {
    if (row.entity_id !== DEFAULT_ENTITY_ID) {
      catPriorityMap.set(row.category_key.toLowerCase(), row.priority);
    }
  }

  if (activeMonths.length > 0) {
    const windowStart = `${activeMonths[0]}-01`;
    const windowEnd = lastDayOfMonth(activeMonths[activeMonths.length - 1]);

    // Identify one-offs via M7 so large one-off purchases don't inflate survival baseline
    const patterns = getSpendingPatterns(db, fx, baseCurrency, {
      months: 6,
      entity: options.entity,
      asOfDate,
      persistAlerts: false,
    });
    const oneOffTxIds = new Set(patterns.oneOffPayments.map((o) => o.transactionId));

    const refunds = computeRefundAttribution(db, {
      dateFrom: windowStart,
      dateTo: windowEnd,
      entity: options.entity,
    });

    const residualRows = db.all<{
      transaction_id: string;
      ym: string;
      category: string;
      amount_base: number;
    }>(
      `SELECT t.transaction_id, substr(t.booking_date, 1, 7) AS ym,
              COALESCE(t.category, CASE WHEN t.is_person_transfer = 1 THEN 'Transfers to people' ELSE 'Uncategorized' END) AS category,
              t.amount_base
       FROM v_transaction_lines t
       JOIN accounts a ON a.id = t.account_id
       JOIN entities e ON e.id = a.entity_id
       WHERE a.hidden = 0
         AND t.status = 'booked'
         AND t.is_internal_transfer = 0
         AND t.is_one_off = 0
         AND t.amount < 0
         AND t.amount_base IS NOT NULL
         AND t.booking_date >= ? AND t.booking_date <= ?
         AND NOT EXISTS (SELECT 1 FROM subscription_transactions st WHERE st.transaction_id = t.transaction_id)
         AND NOT EXISTS (SELECT 1 FROM debt_payments dp WHERE dp.transaction_id = t.transaction_id)${scopeClause}`,
      [windowStart, windowEnd, ...scope.params]
    );

    const byCatMonth = new Map<string, { label: string; months: Map<string, number> }>();
    for (const r of residualRows) {
      if (oneOffTxIds.has(r.transaction_id)) continue;
      const key = r.category.trim().toLowerCase();
      const entry = byCatMonth.get(key) ?? { label: r.category.trim(), months: new Map() };
      entry.months.set(r.ym, (entry.months.get(r.ym) ?? 0) + Math.abs(r.amount_base));
      byCatMonth.set(key, entry);
    }

    for (const [catKey, entry] of byCatMonth.entries()) {
      let totalNet = 0;
      for (const m of activeMonths) {
        const raw = entry.months.get(m) ?? 0;
        const refundOffset = refunds.offsetByMonthCategory.get(`${m}||${catKey}`) ?? 0;
        totalNet += Math.max(0, raw - refundOffset);
      }
      const monthlyAvg = round2(totalNet / divisorMonths);
      if (monthlyAvg <= 0.01) continue;

      const savedPriority = catPriorityMap.get(catKey) ?? null;
      items.push({
        id: entry.label,
        kind: "category",
        name: entry.label,
        monthlyBase: monthlyAvg,
        priority: savedPriority,
        suggestedPriority: savedPriority ? null : suggestPriorityForItem("category", entry.label),
      });
    }
  }

  const essentialItems = items.filter((i) => i.priority === "essential");
  const importantItems = items.filter((i) => i.priority === "important");
  const niceToHaveItems = items.filter((i) => i.priority === "nice_to_have");
  const unprioritizedItems = items.filter((i) => i.priority === null);

  const bareMinimumMonthlyBase = round2(essentialItems.reduce((s, i) => s + i.monthlyBase, 0));
  const importantMonthlyBase = round2(importantItems.reduce((s, i) => s + i.monthlyBase, 0));
  const niceToHaveMonthlyBase = round2(niceToHaveItems.reduce((s, i) => s + i.monthlyBase, 0));
  const unprioritizedMonthlyBase = round2(unprioritizedItems.reduce((s, i) => s + i.monthlyBase, 0));
  const currentMonthlySpendBase = round2(items.reduce((s, i) => s + i.monthlyBase, 0));

  const setupIncomplete = bareMinimumMonthlyBase <= 0 || unprioritizedItems.length > 0;

  const calcRunway = (pool: number, monthly: number): number | null => {
    if (monthly <= 0) return null;
    return round2(pool / monthly);
  };

  // Ordered cut list: nice_to_have DESC -> important DESC
  const sortedCuts = [
    ...niceToHaveItems.sort((a, b) => b.monthlyBase - a.monthlyBase),
    ...importantItems.sort((a, b) => b.monthlyBase - a.monthlyBase),
  ];

  let runningSaving = 0;
  const cutList: SurvivalCutItem[] = sortedCuts.map((item) => {
    runningSaving = round2(runningSaving + item.monthlyBase);
    const remainingSpend = round2(Math.max(0, currentMonthlySpendBase - runningSaving));
    return {
      id: item.id,
      kind: item.kind,
      name: item.name,
      priority: item.priority as "nice_to_have" | "important",
      monthlySavingBase: item.monthlyBase,
      runningMonthlySavingBase: runningSaving,
      remainingMonthlySpendBase: remainingSpend,
      liquidRunwayAfterCutMonths: calcRunway(balances.liquidAvailableBase, remainingSpend),
      totalWithSavingsRunwayAfterCutMonths: calcRunway(balances.totalWithSavingsBase, remainingSpend),
    };
  });

  return {
    securityNotice: UNTRUSTED_BANK_DATA_WARNING,
    baseCurrency,
    entityScope: scope.label,
    asOfDate,
    setupIncomplete,
    availableMoney: balances,
    monthlyCosts: {
      bareMinimumMonthlyBase,
      importantMonthlyBase,
      niceToHaveMonthlyBase,
      unprioritizedMonthlyBase,
      currentMonthlySpendBase,
    },
    runway: {
      runwayMonthsAtMinimum:
        bareMinimumMonthlyBase > 0
          ? calcRunway(balances.liquidAvailableBase, bareMinimumMonthlyBase)
          : null,
      runwayMonthsAtMinimumWithSavings:
        bareMinimumMonthlyBase > 0
          ? calcRunway(balances.totalWithSavingsBase, bareMinimumMonthlyBase)
          : null,
      runwayMonthsAtCurrentSpend: calcRunway(balances.liquidAvailableBase, currentMonthlySpendBase),
      runwayMonthsAtCurrentSpendWithSavings: calcRunway(
        balances.totalWithSavingsBase,
        currentMonthlySpendBase
      ),
    },
    unprioritizedItems: unprioritizedItems.sort((a, b) => b.monthlyBase - a.monthlyBase),
    essentialItems: essentialItems.sort((a, b) => b.monthlyBase - a.monthlyBase),
    cutList,
  };
}
