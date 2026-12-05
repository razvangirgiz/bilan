import type { SQLInputValue } from "node:sqlite";
import type { BankDatabase, BudgetRow } from "../db/database.js";
import type { FxRateService } from "../fx/rates.js";
import { assertValidCurrencyCode } from "../setup/env-writer.js";
import { formatLocalMonth, isValidYearMonth, lastDayOfMonth } from "../utils/dates.js";
import { buildEntityScope, resolveEntity } from "./entities.js";
import { computeRefundAttribution, type RefundAttributionResult } from "./refunds.js";

export interface BudgetInput {
  name: string;
  targetType: "category" | "tag" | "total";
  targetValue?: string | null;
  monthlyLimit: number;
  currency?: string;
  alertThresholdPct?: number;
  entityId?: string | null;
  isDemo?: boolean;
  enabled?: boolean;
}

export interface BudgetEvaluation {
  id: number;
  name: string;
  targetType: string;
  targetValue: string | null;
  entityId: string | null;
  month: string;
  budgetCurrency: string;
  monthlyLimitNative: number;
  monthlyLimitBase: number | null;
  spentBase: number;
  remainingBase: number | null;
  percentUsed: number;
  alertThresholdPct: number;
  status: "ok" | "warning" | "exceeded";
  dailyAverageBase: number;
  projectedMonthEndBase: number;
  onTrack: boolean;
  transactionCount: number;
  baseCurrency: string;
  fxWarning?: string;
}

export function upsertBudget(
  db: BankDatabase,
  input: BudgetInput,
  defaultCurrency = "RON"
): BudgetRow {
  const now = db.nowIso();
  const currency = assertValidCurrencyCode(input.currency ?? defaultCurrency);
  const targetValue =
    input.targetType === "total" ? null : (input.targetValue?.trim() ?? null);

  if (input.targetType !== "total" && !targetValue) {
    throw new Error(
      `Budget targetValue is required when targetType is '${input.targetType}'.`
    );
  }
  if (!Number.isFinite(input.monthlyLimit) || input.monthlyLimit <= 0) {
    throw new Error("Budget monthlyLimit must be a positive number.");
  }

  let resolvedEntityId: string | null = null;
  if (input.entityId && input.entityId.trim() && input.entityId.trim().toLowerCase() !== "all") {
    const ent = resolveEntity(db, input.entityId);
    if (!ent) {
      throw new Error(`Entity not found for budget: ${input.entityId}`);
    }
    resolvedEntityId = ent.id;
  }

  const trimmedName = input.name.trim();
  if (!trimmedName) {
    throw new Error("Budget name is required.");
  }

  return db.transaction(() => {
    const existing = db.get<BudgetRow>(
      `SELECT * FROM budgets
       WHERE COALESCE(entity_id, '') = COALESCE(?, '')
         AND LOWER(name) = LOWER(?)`,
      [resolvedEntityId, trimmedName]
    );
    if (existing) {
      db.run(
        `UPDATE budgets
         SET name = ?,
             target_type = ?,
             target_value = ?,
             monthly_limit = ?,
             currency = ?,
             alert_threshold_pct = ?,
             is_demo = CASE WHEN ? = 1 THEN 1 ELSE 0 END,
             enabled = ?,
             updated_at = ?
         WHERE id = ?`,
        [
          trimmedName,
          input.targetType,
          targetValue,
          input.monthlyLimit,
          currency,
          input.alertThresholdPct ?? 80,
          input.isDemo ? 1 : 0,
          input.enabled === false ? 0 : 1,
          now,
          existing.id,
        ]
      );
      return db.get<BudgetRow>(`SELECT * FROM budgets WHERE id = ?`, [existing.id])!;
    }

    const res = db.run(
      `INSERT INTO budgets (
        name, target_type, target_value, monthly_limit, currency,
        alert_threshold_pct, entity_id, is_demo, enabled, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        trimmedName,
        input.targetType,
        targetValue,
        input.monthlyLimit,
        currency,
        input.alertThresholdPct ?? 80,
        resolvedEntityId,
        input.isDemo ? 1 : 0,
        input.enabled === false ? 0 : 1,
        now,
        now,
      ]
    );
    return db.get<BudgetRow>(`SELECT * FROM budgets WHERE id = ?`, [
      Number(res.lastInsertRowid),
    ])!;
  });
}

export function deleteBudget(
  db: BankDatabase,
  nameOrId: string | number,
  allowedEntityIds?: string[]
): boolean {
  const scopeClause =
    allowedEntityIds && allowedEntityIds.length > 0
      ? ` AND entity_id IN (${allowedEntityIds.map(() => "?").join(",")})`
      : "";
  const scopeParams: SQLInputValue[] =
    allowedEntityIds && allowedEntityIds.length > 0 ? allowedEntityIds : [];

  if (typeof nameOrId === "number") {
    return (
      db.run(`DELETE FROM budgets WHERE id = ?${scopeClause}`, [nameOrId, ...scopeParams])
        .changes > 0
    );
  }
  const trimmed = nameOrId.trim();
  const asNum = Number(trimmed);
  if (Number.isInteger(asNum) && String(asNum) === trimmed) {
    return (
      db.run(`DELETE FROM budgets WHERE id = ?${scopeClause}`, [asNum, ...scopeParams])
        .changes > 0
    );
  }
  return (
    db.run(`DELETE FROM budgets WHERE LOWER(name) = LOWER(?)${scopeClause}`, [
      trimmed,
      ...scopeParams,
    ]).changes > 0
  );
}

export function listBudgets(db: BankDatabase): BudgetRow[] {
  return db.all<BudgetRow>(`SELECT * FROM budgets ORDER BY enabled DESC, name ASC`);
}

function roundDemoLimit(amount: number): number {
  if (amount >= 1000) return Math.round(amount / 50) * 50;
  if (amount >= 100) return Math.round(amount / 10) * 10;
  return Math.max(10, Math.round(amount / 5) * 5);
}

export function seedDemoBudgetsIfEmpty(
  db: BankDatabase,
  baseCurrency = "RON",
  fx?: FxRateService
): number {
  const existing = db.get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM budgets`);
  if ((existing?.cnt ?? 0) > 0) return 0;

  const targetCurrency = baseCurrency.toUpperCase();
  const scale = (ronLimit: number): number => {
    if (targetCurrency === "RON" || !fx) return ronLimit;
    const conv = fx.tryConvert(ronLimit, "RON", targetCurrency);
    if (conv.amount === null || conv.amount <= 0) return ronLimit;
    return roundDemoLimit(conv.amount);
  };

  const starter: BudgetInput[] = [
    { name: "Groceries", targetType: "category", targetValue: "Groceries", monthlyLimit: scale(1800), currency: targetCurrency, isDemo: true },
    { name: "Dining & Coffee", targetType: "category", targetValue: "Dining & Coffee", monthlyLimit: scale(800), currency: targetCurrency, isDemo: true },
    { name: "Subscriptions", targetType: "category", targetValue: "Subscriptions & Software", monthlyLimit: scale(400), currency: targetCurrency, isDemo: true },
    { name: "Transport", targetType: "category", targetValue: "Transport", monthlyLimit: scale(700), currency: targetCurrency, isDemo: true },
    { name: "Total Monthly Spend", targetType: "total", monthlyLimit: scale(9500), currency: targetCurrency, alertThresholdPct: 85, isDemo: true },
  ];

  db.transaction(() => {
    for (const b of starter) upsertBudget(db, b, targetCurrency);
  });
  return starter.length;
}

export function evaluateBudgets(
  db: BankDatabase,
  fx: FxRateService,
  baseCurrency: string,
  month?: string,
  entity?: string
): BudgetEvaluation[] {
  const now = new Date();
  const currentMonthStr = formatLocalMonth(now);
  const targetMonth = month ?? currentMonthStr;
  if (!isValidYearMonth(targetMonth)) {
    throw new Error(`Invalid month '${targetMonth}'. Expected YYYY-MM (e.g. ${currentMonthStr}).`);
  }

  const [yearStr, monthStr] = targetMonth.split("-");
  const year = Number.parseInt(yearStr, 10);
  const monthNum = Number.parseInt(monthStr, 10);
  const daysInMonth = new Date(year, monthNum, 0).getDate();

  const isPastMonth = targetMonth < currentMonthStr;
  const isCurrentMonth = targetMonth === currentMonthStr;
  const daysElapsed = isCurrentMonth
    ? Math.max(1, now.getDate())
    : isPastMonth
      ? daysInMonth
      : 1;

  const monthStart = `${targetMonth}-01`;
  const monthEnd = lastDayOfMonth(targetMonth);
  const scope = buildEntityScope(db, entity);

  const allBudgets = db.all<
    BudgetRow & { budget_entity_kind: string | null; budget_entity_country: string | null }
  >(
    `SELECT b.*, e.kind AS budget_entity_kind, e.country AS budget_entity_country
     FROM budgets b
     LEFT JOIN entities e ON e.id = b.entity_id
     WHERE b.enabled = 1
     ORDER BY b.target_type = 'total' ASC, b.name ASC`
  );

  // When a specific entity/kind/country is requested, include global budgets (entity_id IS NULL)
  // plus budgets matching the requested scope.
  const budgets = allBudgets.filter((b) => {
    if (!scope.sql) return true;
    if (!b.entity_id) return true;
    if (scope.entityId) return b.entity_id === scope.entityId;
    if (scope.entityKind) return b.budget_entity_kind === scope.entityKind;
    if (scope.country) {
      return (b.budget_entity_country ?? "").toUpperCase() === scope.country;
    }
    return true;
  });

  const refundCache = new Map<string, RefundAttributionResult>();
  const getRefundsForBudget = (budgetEntityId: string | null): RefundAttributionResult => {
    const scopeArg = budgetEntityId ?? entity;
    const key = scopeArg ?? "__all__";
    let cached = refundCache.get(key);
    if (!cached) {
      cached = computeRefundAttribution(db, {
        dateFrom: monthStart,
        dateTo: monthEnd,
        entity: scopeArg,
      });
      refundCache.set(key, cached);
    }
    return cached;
  };

  return budgets.map((b) => {
    let limitBase: number | null = null;
    let fxWarning: string | undefined;

    if (b.currency.toUpperCase() === baseCurrency.toUpperCase()) {
      limitBase = b.monthly_limit;
    } else {
      const fxDate = isPastMonth ? monthEnd : undefined;
      const conv = fx.tryConvert(b.monthly_limit, b.currency, baseCurrency, fxDate);
      limitBase = conv.amount;
      fxWarning = conv.warning;
    }

    const extraConds: string[] = [];
    const extraParams: SQLInputValue[] = [];
    if (b.entity_id) {
      extraConds.push(`e.id = ?`);
      extraParams.push(b.entity_id);
    } else if (scope.sql) {
      extraConds.push(scope.sql);
      extraParams.push(...scope.params);
    }
    const entityWhere =
      extraConds.length > 0 ? ` AND ${extraConds.join(" AND ")}` : "";

    let row: { spent: number; cnt: number } | undefined;
    if (b.target_type === "total") {
      row = db.get<{ spent: number; cnt: number }>(
        `SELECT COALESCE(SUM(ABS(t.amount_base)), 0) AS spent, COUNT(DISTINCT t.transaction_id) AS cnt
         FROM v_transaction_lines t
         JOIN accounts a ON a.id = t.account_id
         JOIN entities e ON e.id = a.entity_id
         WHERE a.hidden = 0
           AND t.booking_date >= ? AND t.booking_date <= ?
           AND t.amount < 0
           AND t.amount_base IS NOT NULL
           AND t.is_internal_transfer = 0${entityWhere}`,
        [monthStart, monthEnd, ...extraParams]
      );
    } else if (b.target_type === "category") {
      row = db.get<{ spent: number; cnt: number }>(
        `SELECT COALESCE(SUM(ABS(t.amount_base)), 0) AS spent, COUNT(DISTINCT t.transaction_id) AS cnt
         FROM v_transaction_lines t
         JOIN accounts a ON a.id = t.account_id
         JOIN entities e ON e.id = a.entity_id
         WHERE a.hidden = 0
           AND t.booking_date >= ? AND t.booking_date <= ?
           AND t.amount < 0
           AND t.amount_base IS NOT NULL
           AND t.is_internal_transfer = 0
           AND LOWER(COALESCE(t.category, '')) = LOWER(?)${entityWhere}`,
        [monthStart, monthEnd, b.target_value ?? "", ...extraParams]
      );
    } else if (b.target_type === "tag") {
      row = db.get<{ spent: number; cnt: number }>(
        `SELECT COALESCE(SUM(ABS(t.amount_base)), 0) AS spent, COUNT(DISTINCT t.transaction_id) AS cnt
         FROM v_transaction_lines t
         JOIN accounts a ON a.id = t.account_id
         JOIN entities e ON e.id = a.entity_id
         WHERE a.hidden = 0
           AND t.booking_date >= ? AND t.booking_date <= ?
           AND t.amount < 0
           AND t.amount_base IS NOT NULL
           AND t.is_internal_transfer = 0
           AND EXISTS (
             SELECT 1 FROM transaction_tags tt
             WHERE tt.transaction_id = t.transaction_id AND LOWER(tt.tag) = LOWER(?)
           )${entityWhere}`,
        [monthStart, monthEnd, b.target_value ?? "", ...extraParams]
      );
    }

    let rawSpent = row?.spent ?? 0;
    if (b.target_type === "total") {
      const refunds = getRefundsForBudget(b.entity_id ?? null);
      const refundOffset = refunds.offsetByMonth.get(targetMonth) ?? 0;
      rawSpent = Math.max(0, rawSpent - refundOffset);
    } else if (b.target_type === "category" && b.target_value) {
      const refunds = getRefundsForBudget(b.entity_id ?? null);
      const refundOffset =
        refunds.offsetByMonthCategory.get(`${targetMonth}||${b.target_value.trim().toLowerCase()}`) ?? 0;
      rawSpent = Math.max(0, rawSpent - refundOffset);
    }

    const spentBase = Number(rawSpent.toFixed(2));
    const roundedLimit = limitBase !== null ? Number(limitBase.toFixed(2)) : null;
    const remainingBase =
      roundedLimit !== null ? Number((roundedLimit - spentBase).toFixed(2)) : null;
    const percentUsed =
      roundedLimit !== null && roundedLimit > 0
        ? Number(((spentBase / roundedLimit) * 100).toFixed(1))
        : 0;
    const dailyAverageBase = Number((spentBase / daysElapsed).toFixed(2));
    const projectedMonthEndBase = isPastMonth
      ? spentBase
      : Number(((spentBase / daysElapsed) * daysInMonth).toFixed(2));

    let status: BudgetEvaluation["status"] = "ok";
    if (roundedLimit !== null && spentBase > roundedLimit) status = "exceeded";
    else if (roundedLimit !== null && percentUsed >= b.alert_threshold_pct) status = "warning";

    return {
      id: b.id,
      name: b.name,
      targetType: b.target_type,
      targetValue: b.target_value,
      entityId: b.entity_id ?? null,
      month: targetMonth,
      budgetCurrency: b.currency,
      monthlyLimitNative: b.monthly_limit,
      monthlyLimitBase: roundedLimit,
      spentBase,
      remainingBase,
      percentUsed,
      alertThresholdPct: b.alert_threshold_pct,
      status,
      dailyAverageBase,
      projectedMonthEndBase,
      onTrack: roundedLimit !== null ? projectedMonthEndBase <= roundedLimit : true,
      transactionCount: row?.cnt ?? 0,
      baseCurrency,
      ...(fxWarning ? { fxWarning } : {}),
    };
  });
}
