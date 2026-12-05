import type { SQLInputValue } from "node:sqlite";
import type {
  AccountRow,
  BankDatabase,
  ConnectionRow,
  TransactionRow,
} from "../db/database.js";
import type { FxRateService } from "../fx/rates.js";
import {
  formatMaskedAccount,
  redactSensitivePatterns,
  sanitizeBankText,
  UNTRUSTED_BANK_DATA_WARNING,
} from "../security/sanitize.js";
import {
  formatLocalDate,
  formatLocalMonth,
  subtractMonthsClamped,
} from "../utils/dates.js";
import { evaluateBudgets } from "./budgets.js";
import { buildEntityScope, listEntities } from "./entities.js";

export interface TransactionFilter {
  dateFrom?: string;
  dateTo?: string;
  accountId?: string;
  bankName?: string;
  entity?: string;
  category?: string;
  tag?: string;
  search?: string;
  direction?: "debit" | "credit";
  minAmountBase?: number;
  maxAmountBase?: number;
  includeInternalTransfers?: boolean;
  includeHidden?: boolean;
  onlyUncategorized?: boolean;
  limit?: number;
  offset?: number;
}

type AccountWithEntityRow = AccountRow & {
  entity_name: string;
  entity_kind: "personal" | "business";
  entity_color: string;
  entity_country: string | null;
};

export function getOverview(
  db: BankDatabase,
  fx: FxRateService,
  baseCurrency: string,
  options: { entity?: string } = {}
) {
  const scope = buildEntityScope(db, options.entity);
  const allAccounts = db.all<AccountWithEntityRow>(
    `SELECT a.*, e.name AS entity_name, e.kind AS entity_kind,
            e.color AS entity_color, e.country AS entity_country
     FROM accounts a
     JOIN entities e ON e.id = a.entity_id
     WHERE a.hidden = 0
     ORDER BY a.bank_name ASC, a.alias ASC`
  );

  const fxWarnings = new Set<string>();

  // Build consolidated per-entity breakdown across all entities
  const entityTotals = new Map<string, { accountCount: number; netWorthBase: number }>();
  for (const acc of allAccounts) {
    const conv = fx.tryConvert(acc.balance, acc.currency, baseCurrency);
    if (conv.warning) fxWarnings.add(conv.warning);
    const cur = entityTotals.get(acc.entity_id) ?? { accountCount: 0, netWorthBase: 0 };
    cur.accountCount += 1;
    if (acc.include_in_net_worth && conv.amount !== null) {
      cur.netWorthBase = Number((cur.netWorthBase + conv.amount).toFixed(2));
    }
    entityTotals.set(acc.entity_id, cur);
  }

  const byEntity = listEntities(db).map((ent) => {
    const stats = entityTotals.get(ent.id) ?? { accountCount: 0, netWorthBase: 0 };
    return {
      id: ent.id,
      name: ent.name,
      kind: ent.kind,
      color: ent.color,
      country: ent.country,
      currency: ent.currency,
      taxId: ent.taxId,
      notes: ent.notes,
      isDefault: ent.isDefault,
      accountCount: stats.accountCount,
      netWorthBase: stats.netWorthBase,
      accounts: ent.accounts,
    };
  });

  const accounts = allAccounts.filter((acc) => {
    if (!scope.sql) return true;
    if (scope.entityId) return acc.entity_id === scope.entityId;
    if (scope.entityKind) return acc.entity_kind === scope.entityKind;
    if (scope.country) return (acc.entity_country ?? "").toUpperCase() === scope.country;
    return true;
  });

  const connections = db.all<ConnectionRow>(
    `SELECT * FROM connections ORDER BY bank_name ASC`
  );

  let netWorthBase = 0;
  const byCurrency = new Map<
    string,
    { nativeTotal: number; baseTotal: number | null; rate: number | null }
  >();

  const accountSummaries = accounts.map((acc) => {
    const conv = fx.tryConvert(acc.balance, acc.currency, baseCurrency);
    if (conv.warning) fxWarnings.add(conv.warning);
    if (acc.include_in_net_worth) {
      if (conv.amount !== null) {
        netWorthBase += conv.amount;
      }
      const prev = byCurrency.get(acc.currency) ?? {
        nativeTotal: 0,
        baseTotal: conv.amount !== null ? 0 : null,
        rate: conv.rate,
      };
      prev.nativeTotal = Number((prev.nativeTotal + acc.balance).toFixed(2));
      if (conv.amount !== null) {
        prev.baseTotal = Number(((prev.baseTotal ?? 0) + conv.amount).toFixed(2));
      }
      byCurrency.set(acc.currency, prev);
    }

    return {
      id: acc.id,
      connectionId: acc.connection_id,
      entityId: acc.entity_id,
      entityName: acc.entity_name,
      entityKind: acc.entity_kind,
      entityColor: acc.entity_color,
      entityCountry: acc.entity_country,
      alias: acc.alias,
      bankName: acc.bank_name,
      accountType: acc.account_type,
      maskedAccount: formatMaskedAccount(acc.iban_last4),
      currency: acc.currency,
      balance: Number(acc.balance.toFixed(2)),
      availableBalance:
        acc.available_balance !== null
          ? Number(acc.available_balance.toFixed(2))
          : null,
      balanceBase: conv.amount,
      fxRateToBase: conv.rate,
      includeInNetWorth: Boolean(acc.include_in_net_worth),
      balanceUpdatedAt: acc.balance_updated_at,
    };
  });

  // Current month cashflow snapshot in local calendar time (scoped to visible accounts & entity)
  const currentMonth = formatLocalMonth();
  const scopeClause = scope.sql ? ` AND ${scope.sql}` : "";
  const monthStats = db.get<{ income: number; expenses: number; tx_count: number }>(
    `SELECT
       COALESCE(SUM(CASE WHEN t.amount > 0 THEN t.amount_base ELSE 0 END), 0) AS income,
       COALESCE(SUM(CASE WHEN t.amount < 0 THEN ABS(t.amount_base) ELSE 0 END), 0) AS expenses,
       COUNT(*) AS tx_count
     FROM transactions t
     JOIN accounts a ON a.id = t.account_id
     JOIN entities e ON e.id = a.entity_id
     WHERE a.hidden = 0
       AND substr(t.booking_date, 1, 7) = ?
       AND t.amount_base IS NOT NULL
       AND t.is_internal_transfer = 0${scopeClause}`,
    [currentMonth, ...scope.params]
  );

  const income = Number((monthStats?.income ?? 0).toFixed(2));
  const expenses = Number((monthStats?.expenses ?? 0).toFixed(2));
  const netSavings = Number((income - expenses).toFixed(2));
  const savingsRatePct =
    income > 0 ? Number(((netSavings / income) * 100).toFixed(1)) : null;

  // Budgets for current month (scoped to entity)
  const budgets = evaluateBudgets(db, fx, baseCurrency, currentMonth, options.entity);

  // Actionable alerts (consent expiry, stale syncs, FX warnings, uncategorized items, budget warnings)
  const alerts: Array<{ severity: "info" | "warning" | "critical"; message: string }> = [];
  const nowMs = Date.now();

  for (const warn of fxWarnings) {
    alerts.push({ severity: "warning", message: warn });
  }

  for (const conn of connections) {
    const expiresMs = conn.consent_valid_until ? Date.parse(conn.consent_valid_until) : NaN;
    const isExpiredByDate = Number.isFinite(expiresMs) && expiresMs <= nowMs;
    if (conn.status === "expired" || isExpiredByDate) {
      alerts.push({
        severity: "critical",
        message: `${conn.bank_name} (${conn.country}) consent has expired. Reconnect via Web UI or start_bank_connect tool.`,
      });
    } else if (Number.isFinite(expiresMs)) {
      const daysLeft = Math.floor((expiresMs - nowMs) / 86400000);
      if (daysLeft <= 14) {
        alerts.push({
          severity: "warning",
          message: `${conn.bank_name} (${conn.country}) PSD2 consent expires in ${Math.max(0, daysLeft)} day(s).`,
        });
      }
    }
    if (conn.last_error) {
      alerts.push({
        severity: "warning",
        message: `${conn.bank_name} last sync failed: ${sanitizeBankText(conn.last_error, 200) ?? "Sync error"}`,
      });
    }
  }

  for (const b of budgets) {
    if (b.status === "exceeded") {
      alerts.push({
        severity: "critical",
        message: `Budget "${b.name}" exceeded: ${b.spentBase} / ${b.monthlyLimitBase} ${baseCurrency} (${b.percentUsed}%).`,
      });
    } else if (b.status === "warning") {
      alerts.push({
        severity: "warning",
        message: `Budget "${b.name}" at ${b.percentUsed}% (${b.spentBase} / ${b.monthlyLimitBase} ${baseCurrency}).`,
      });
    }
  }

  const uncategorizedCount =
    db.get<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt
       FROM transactions t
       JOIN accounts a ON a.id = t.account_id
       JOIN entities e ON e.id = a.entity_id
       WHERE a.hidden = 0
         AND t.category IS NULL
         AND t.is_internal_transfer = 0${scopeClause}`,
      scope.params
    )?.cnt ?? 0;

  if (uncategorizedCount > 0) {
    alerts.push({
      severity: "info",
      message: `${uncategorizedCount} transaction(s) are uncategorized. Call list_uncategorized to review and tag them.`,
    });
  }

  return {
    securityNotice: UNTRUSTED_BANK_DATA_WARNING,
    asOf: new Date().toISOString(),
    baseCurrency,
    entityScope: {
      filter: scope.filter,
      label: scope.label,
      entityId: scope.entityId,
      entityKind: scope.entityKind,
    },
    netWorthBase: Number(netWorthBase.toFixed(2)),
    byCurrency: Object.fromEntries(byCurrency.entries()),
    byEntity,
    currentMonth: {
      month: currentMonth,
      incomeBase: income,
      expensesBase: expenses,
      netSavingsBase: netSavings,
      savingsRatePct,
      transactionCount: monthStats?.tx_count ?? 0,
    },
    accounts: accountSummaries,
    budgets,
    alerts,
    connectionsCount: connections.length,
  };
}

export function queryTransactions(db: BankDatabase, filter: TransactionFilter = {}) {
  const conditions: string[] = [];
  const params: SQLInputValue[] = [];
  const scope = buildEntityScope(db, filter.entity);

  // Exclude hidden accounts by default unless caller explicitly filtered by accountId or includeHidden
  if (!filter.accountId && !filter.includeHidden) {
    conditions.push(`a.hidden = 0`);
  }
  if (scope.sql) {
    conditions.push(scope.sql);
    params.push(...scope.params);
  }
  if (filter.dateFrom) {
    conditions.push(`t.booking_date >= ?`);
    params.push(filter.dateFrom);
  }
  if (filter.dateTo) {
    conditions.push(`t.booking_date <= ?`);
    params.push(filter.dateTo);
  }
  if (filter.accountId) {
    conditions.push(`t.account_id = ?`);
    params.push(filter.accountId);
  }
  if (filter.bankName) {
    conditions.push(`LOWER(a.bank_name) LIKE LOWER(?)`);
    params.push(`%${filter.bankName.trim()}%`);
  }
  if (filter.category) {
    conditions.push(`LOWER(COALESCE(t.category, '')) = LOWER(?)`);
    params.push(filter.category.trim());
  }
  if (filter.onlyUncategorized) {
    conditions.push(`t.category IS NULL AND t.is_internal_transfer = 0`);
  }
  if (filter.tag) {
    conditions.push(
      `EXISTS (SELECT 1 FROM transaction_tags tt WHERE tt.transaction_id = t.id AND LOWER(tt.tag) = LOWER(?))`
    );
    params.push(filter.tag.trim());
  }
  if (filter.search) {
    const like = `%${filter.search.trim()}%`;
    conditions.push(
      `(LOWER(COALESCE(t.merchant_name, '')) LIKE LOWER(?) OR LOWER(COALESCE(t.description, '')) LIKE LOWER(?) OR LOWER(COALESCE(t.notes, '')) LIKE LOWER(?))`
    );
    params.push(like, like, like);
  }
  if (filter.direction === "debit") {
    conditions.push(`t.amount < 0`);
  } else if (filter.direction === "credit") {
    conditions.push(`t.amount > 0`);
  }
  if (filter.minAmountBase !== undefined) {
    conditions.push(`ABS(t.amount_base) >= ?`);
    params.push(filter.minAmountBase);
  }
  if (filter.maxAmountBase !== undefined) {
    conditions.push(`ABS(t.amount_base) <= ?`);
    params.push(filter.maxAmountBase);
  }
  if (filter.includeInternalTransfers === false) {
    conditions.push(`t.is_internal_transfer = 0`);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const limit = Math.min(Math.max(filter.limit ?? 50, 1), 250);
  const offset = Math.max(filter.offset ?? 0, 0);

  const countRow = db.get<{
    total: number;
    sum_base: number;
    inflow_base: number;
    outflow_base: number;
    uncategorized_count: number;
  }>(
    `SELECT
       COUNT(*) AS total,
       COALESCE(SUM(t.amount_base), 0) AS sum_base,
       COALESCE(SUM(CASE WHEN t.amount > 0 AND t.is_internal_transfer = 0 THEN t.amount_base ELSE 0 END), 0) AS inflow_base,
       COALESCE(SUM(CASE WHEN t.amount < 0 AND t.is_internal_transfer = 0 THEN ABS(t.amount_base) ELSE 0 END), 0) AS outflow_base,
       COALESCE(SUM(CASE WHEN t.category IS NULL AND t.is_internal_transfer = 0 THEN 1 ELSE 0 END), 0) AS uncategorized_count
     FROM transactions t
     JOIN accounts a ON a.id = t.account_id
     JOIN entities e ON e.id = a.entity_id
     ${where}`,
    params
  );

  const rows = db.all<
    TransactionRow & {
      account_alias: string;
      bank_name: string;
      entity_id: string;
      entity_name: string;
      entity_kind: string;
      entity_color: string;
      entity_country: string | null;
    }
  >(
    `SELECT t.*, a.alias AS account_alias, a.bank_name,
            a.entity_id, e.name AS entity_name, e.kind AS entity_kind,
            e.color AS entity_color, e.country AS entity_country
     FROM transactions t
     JOIN accounts a ON a.id = t.account_id
     JOIN entities e ON e.id = a.entity_id
     ${where}
     ORDER BY t.booking_date DESC, ABS(COALESCE(t.amount_base, t.amount)) DESC
     LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );

  const tagMap = db.getTagsForTransactions(rows.map((r) => r.id));
  const inflowBase = Number((countRow?.inflow_base ?? 0).toFixed(2));
  const outflowBase = Number((countRow?.outflow_base ?? 0).toFixed(2));

  return {
    securityNotice: UNTRUSTED_BANK_DATA_WARNING,
    entityScope: scope.label,
    totalMatches: countRow?.total ?? 0,
    sumMatchingBase: Number((countRow?.sum_base ?? 0).toFixed(2)),
    inflowBase,
    outflowBase,
    netBase: Number((inflowBase - outflowBase).toFixed(2)),
    uncategorizedCount: countRow?.uncategorized_count ?? 0,
    returned: rows.length,
    offset,
    transactions: rows.map((r) => ({
      id: r.id,
      date: r.booking_date,
      accountId: r.account_id,
      accountAlias: r.account_alias,
      bankName: r.bank_name,
      entityId: r.entity_id,
      entityName: r.entity_name,
      entityKind: r.entity_kind,
      entityColor: r.entity_color,
      entityCountry: r.entity_country,
      amount: Number(r.amount.toFixed(2)),
      currency: r.currency,
      amountBase: r.amount_base !== null ? Number(r.amount_base.toFixed(2)) : null,
      baseCurrency: r.base_currency,
      merchant: redactSensitivePatterns(r.merchant_name),
      description: redactSensitivePatterns(r.description),
      category: r.category,
      tags: tagMap.get(r.id) ?? [],
      notes: redactSensitivePatterns(r.notes),
      status: r.status,
      isInternalTransfer: Boolean(r.is_internal_transfer),
      categorizedBy: r.categorized_by,
    })),
  };
}

export function getCashflowReport(
  db: BankDatabase,
  baseCurrency: string,
  options: { months?: number; dateFrom?: string; dateTo?: string; entity?: string } = {}
) {
  const scope = buildEntityScope(db, options.entity);
  const scopeClause = scope.sql ? ` AND ${scope.sql}` : "";
  const months = Math.min(Math.max(options.months ?? 3, 1), 24);
  const now = new Date();
  const defaultFrom = formatLocalDate(
    new Date(now.getFullYear(), now.getMonth() - (months - 1), 1)
  );

  const dateFrom = options.dateFrom ?? defaultFrom;
  const dateTo = options.dateTo ?? formatLocalDate(now);

  const monthly = db.all<{
    month: string;
    income: number;
    expenses: number;
    tx_count: number;
  }>(
    `SELECT
       substr(t.booking_date, 1, 7) AS month,
       COALESCE(SUM(CASE WHEN t.amount > 0 THEN t.amount_base ELSE 0 END), 0) AS income,
       COALESCE(SUM(CASE WHEN t.amount < 0 THEN ABS(t.amount_base) ELSE 0 END), 0) AS expenses,
       COUNT(*) AS tx_count
     FROM transactions t
     JOIN accounts a ON a.id = t.account_id
     JOIN entities e ON e.id = a.entity_id
     WHERE a.hidden = 0
       AND t.booking_date >= ? AND t.booking_date <= ?
       AND t.amount_base IS NOT NULL
       AND t.is_internal_transfer = 0${scopeClause}
     GROUP BY substr(t.booking_date, 1, 7)
     ORDER BY month ASC`,
    [dateFrom, dateTo, ...scope.params]
  );

  const byCategory = db.all<{
    category: string;
    spent: number;
    tx_count: number;
  }>(
    `SELECT
       COALESCE(t.category, 'Uncategorized') AS category,
       COALESCE(SUM(ABS(t.amount_base)), 0) AS spent,
       COUNT(*) AS tx_count
     FROM transactions t
     JOIN accounts a ON a.id = t.account_id
     JOIN entities e ON e.id = a.entity_id
     WHERE a.hidden = 0
       AND t.booking_date >= ? AND t.booking_date <= ?
       AND t.amount < 0
       AND t.amount_base IS NOT NULL
       AND t.is_internal_transfer = 0${scopeClause}
     GROUP BY COALESCE(t.category, 'Uncategorized')
     ORDER BY spent DESC`,
    [dateFrom, dateTo, ...scope.params]
  );

  const topMerchants = db.all<{
    merchant: string;
    spent: number;
    tx_count: number;
  }>(
    `SELECT
       COALESCE(t.merchant_name, 'Unknown') AS merchant,
       COALESCE(SUM(ABS(t.amount_base)), 0) AS spent,
       COUNT(*) AS tx_count
     FROM transactions t
     JOIN accounts a ON a.id = t.account_id
     JOIN entities e ON e.id = a.entity_id
     WHERE a.hidden = 0
       AND t.booking_date >= ? AND t.booking_date <= ?
       AND t.amount < 0
       AND t.amount_base IS NOT NULL
       AND t.is_internal_transfer = 0${scopeClause}
     GROUP BY COALESCE(t.merchant_name, 'Unknown')
     ORDER BY spent DESC
     LIMIT 15`,
    [dateFrom, dateTo, ...scope.params]
  );

  const totalIncome = monthly.reduce((s, m) => s + m.income, 0);
  const totalExpenses = monthly.reduce((s, m) => s + m.expenses, 0);
  const totalNet = totalIncome - totalExpenses;

  return {
    securityNotice: UNTRUSTED_BANK_DATA_WARNING,
    baseCurrency,
    entityScope: scope.label,
    period: { dateFrom, dateTo },
    totals: {
      incomeBase: Number(totalIncome.toFixed(2)),
      expensesBase: Number(totalExpenses.toFixed(2)),
      netSavingsBase: Number(totalNet.toFixed(2)),
      savingsRatePct:
        totalIncome > 0 ? Number(((totalNet / totalIncome) * 100).toFixed(1)) : null,
    },
    monthly: monthly.map((m) => ({
      month: m.month,
      incomeBase: Number(m.income.toFixed(2)),
      expensesBase: Number(m.expenses.toFixed(2)),
      netBase: Number((m.income - m.expenses).toFixed(2)),
      savingsRatePct:
        m.income > 0
          ? Number((((m.income - m.expenses) / m.income) * 100).toFixed(1))
          : null,
      transactionCount: m.tx_count,
    })),
    expensesByCategory: byCategory.map((c) => ({
      category: c.category,
      spentBase: Number(c.spent.toFixed(2)),
      sharePct:
        totalExpenses > 0
          ? Number(((c.spent / totalExpenses) * 100).toFixed(1))
          : 0,
      transactionCount: c.tx_count,
    })),
    topMerchants: topMerchants.map((m) => ({
      merchant: redactSensitivePatterns(m.merchant),
      spentBase: Number(m.spent.toFixed(2)),
      transactionCount: m.tx_count,
    })),
  };
}

export function detectRecurringExpenses(
  db: BankDatabase,
  baseCurrency: string,
  monthsBack = 6,
  entity?: string
) {
  const scope = buildEntityScope(db, entity);
  const scopeClause = scope.sql ? ` AND ${scope.sql}` : "";
  const now = new Date();
  const dateFrom = formatLocalDate(subtractMonthsClamped(monthsBack, now));
  const todayIso = formatLocalDate(now);
  const todayMs = Date.parse(`${todayIso}T00:00:00Z`);

  const txs = db.all<
    TransactionRow & { account_alias: string; entity_name: string }
  >(
    `SELECT t.*, a.alias AS account_alias, e.name AS entity_name
     FROM transactions t
     JOIN accounts a ON a.id = t.account_id
     JOIN entities e ON e.id = a.entity_id
     WHERE a.hidden = 0
       AND t.booking_date >= ?
       AND t.amount < 0
       AND t.is_internal_transfer = 0${scopeClause}
     ORDER BY t.booking_date ASC`,
    [dateFrom, ...scope.params]
  );

  // Group by (normalized merchant key, currency) so mixed currencies never blend
  const groups = new Map<
    string,
    Array<TransactionRow & { account_alias: string; entity_name: string }>
  >();
  for (const tx of txs) {
    const rawKey = (tx.merchant_name || tx.description || "").trim().toLowerCase();
    if (!rawKey) continue;
    // Strip 4+ digit reference/date suffixes, preserving purely numeric merchant names like "365"
    const stripped = rawKey.replace(/\d{4,}/g, "").replace(/\s+/g, " ").trim();
    const merchantKey = stripped || rawKey;
    const groupKey = `${merchantKey}||${tx.currency.toUpperCase()}`;
    const list = groups.get(groupKey) ?? [];
    list.push(tx);
    groups.set(groupKey, list);
  }

  const recurring: Array<{
    merchant: string;
    category: string | null;
    accountAlias: string;
    entityName: string;
    currency: string;
    cadence: "weekly" | "monthly" | "quarterly";
    occurrences: number;
    avgAmountNative: number;
    avgAmountBase: number;
    estimatedMonthlyBase: number;
    estimatedAnnualBase: number;
    lastChargeDate: string;
    nextExpectedDate: string;
  }> = [];

  for (const list of groups.values()) {
    if (list.length < 2) continue;

    // Require distinct dates
    const uniqueByDate = list.filter(
      (t, idx, arr) => idx === 0 || t.booking_date !== arr[idx - 1].booking_date
    );
    if (uniqueByDate.length < 2) continue;

    const gaps: number[] = [];
    for (let i = 1; i < uniqueByDate.length; i++) {
      const diffDays =
        (Date.parse(`${uniqueByDate[i].booking_date}T00:00:00Z`) -
          Date.parse(`${uniqueByDate[i - 1].booking_date}T00:00:00Z`)) /
        86400000;
      gaps.push(diffDays);
    }
    const avgGap = gaps.reduce((a, b) => a + b, 0) / gaps.length;

    let cadence: "weekly" | "monthly" | "quarterly" | null = null;
    let monthlyMultiplier = 1;
    let stepDays = 30;
    let minGap = 0;
    let maxGap = 0;
    if (avgGap >= 5.5 && avgGap <= 9.5) {
      cadence = "weekly";
      monthlyMultiplier = 4.33;
      stepDays = 7;
      minGap = 4;
      maxGap = 11;
    } else if (avgGap >= 22 && avgGap <= 38) {
      cadence = "monthly";
      monthlyMultiplier = 1;
      stepDays = 30;
      minGap = 18;
      maxGap = 45;
    } else if (avgGap >= 80 && avgGap <= 105) {
      cadence = "quarterly";
      monthlyMultiplier = 1 / 3;
      stepDays = 91;
      minGap = 70;
      maxGap = 120;
    }
    if (!cadence) continue;

    // Require individual gap consistency (reject irregular [5, 55] sequences averaging 30)
    if (gaps.some((g) => g < minGap || g > maxGap)) continue;

    // Drop stale/cancelled subscriptions whose last charge is well past expected recurrence
    const latest = uniqueByDate[uniqueByDate.length - 1];
    const latestMs = Date.parse(`${latest.booking_date}T00:00:00Z`);
    const daysSinceLast = (todayMs - latestMs) / 86400000;
    if (daysSinceLast > Math.round(stepDays * 1.6) + 7) continue;

    // Check amount consistency (within ±25% of average — allows slight utility/FX variance)
    const nativeAmounts = uniqueByDate.map((t) => Math.abs(t.amount));
    const avgNative = nativeAmounts.reduce((a, b) => a + b, 0) / nativeAmounts.length;
    const maxDeviation = Math.max(
      ...nativeAmounts.map((v) => Math.abs(v - avgNative) / Math.max(1, avgNative))
    );
    if (maxDeviation > 0.25) continue;

    // Compute avgBase strictly over rows with a valid base conversion
    const baseValues = uniqueByDate
      .filter((t) => t.amount_base !== null)
      .map((t) => Math.abs(t.amount_base!));
    const avgBase =
      baseValues.length > 0
        ? baseValues.reduce((s, v) => s + v, 0) / baseValues.length
        : 0;

    const nextDate = new Date(latestMs + stepDays * 86400000)
      .toISOString()
      .slice(0, 10);

    const estMonthly = avgBase * monthlyMultiplier;
    recurring.push({
      merchant: redactSensitivePatterns(latest.merchant_name ?? latest.description) ?? "Unknown",
      category: latest.category,
      accountAlias: latest.account_alias,
      entityName: latest.entity_name,
      currency: latest.currency,
      cadence,
      occurrences: uniqueByDate.length,
      avgAmountNative: Number(avgNative.toFixed(2)),
      avgAmountBase: Number(avgBase.toFixed(2)),
      estimatedMonthlyBase: Number(estMonthly.toFixed(2)),
      estimatedAnnualBase: Number((estMonthly * 12).toFixed(2)),
      lastChargeDate: latest.booking_date,
      nextExpectedDate: nextDate,
    });
  }

  recurring.sort((a, b) => b.estimatedMonthlyBase - a.estimatedMonthlyBase);

  const totalMonthly = recurring.reduce((s, r) => s + r.estimatedMonthlyBase, 0);
  return {
    securityNotice: UNTRUSTED_BANK_DATA_WARNING,
    baseCurrency,
    entityScope: scope.label,
    lookbackMonths: monthsBack,
    recurringCount: recurring.length,
    totalEstimatedMonthlyBase: Number(totalMonthly.toFixed(2)),
    totalEstimatedAnnualBase: Number((totalMonthly * 12).toFixed(2)),
    items: recurring,
  };
}

const DEFAULT_CATEGORIES = [
  "Groceries",
  "Dining & Coffee",
  "Transport",
  "Housing",
  "Utilities & Telecom",
  "Subscriptions & Software",
  "Travel",
  "Shopping",
  "Health",
  "Income",
  "Taxes & Fees",
  "Professional Services",
  "Payroll & Dividends",
  "Office & Equipment",
  "Marketing",
  "Other",
];

export function listKnownCategories(db: BankDatabase): string[] {
  const txCats = db.all<{ category: string }>(
    `SELECT DISTINCT t.category
     FROM transactions t
     JOIN accounts a ON a.id = t.account_id
     WHERE a.hidden = 0 AND t.category IS NOT NULL AND TRIM(t.category) != ''`
  );
  const ruleCats = db.all<{ category: string }>(
    `SELECT DISTINCT set_category AS category FROM rules WHERE set_category IS NOT NULL AND TRIM(set_category) != ''`
  );
  const seen = new Map<string, string>();
  for (const raw of [
    ...txCats.map((r) => r.category),
    ...ruleCats.map((r) => r.category),
    ...DEFAULT_CATEGORIES,
  ]) {
    const clean = raw.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) seen.set(key, clean);
  }
  return Array.from(seen.values()).sort((a, b) => a.localeCompare(b));
}

export function getEntityPeriodBreakdown(
  db: BankDatabase,
  options: { dateFrom: string; dateTo: string; entity?: string }
) {
  const scope = buildEntityScope(db, options.entity);
  const scopeClause = scope.sql ? ` AND ${scope.sql}` : "";

  const rows = db.all<{
    entity_id: string;
    entity_name: string;
    entity_kind: "personal" | "business";
    entity_color: string;
    entity_country: string | null;
    entity_tax_id: string | null;
    income: number;
    expenses: number;
    tx_count: number;
    uncategorized_count: number;
  }>(
    `SELECT
       e.id AS entity_id,
       e.name AS entity_name,
       e.kind AS entity_kind,
       e.color AS entity_color,
       e.country AS entity_country,
       e.tax_id AS entity_tax_id,
       COALESCE(SUM(CASE WHEN t.amount > 0 THEN t.amount_base ELSE 0 END), 0) AS income,
       COALESCE(SUM(CASE WHEN t.amount < 0 THEN ABS(t.amount_base) ELSE 0 END), 0) AS expenses,
       COUNT(t.id) AS tx_count,
       COALESCE(SUM(CASE WHEN t.id IS NOT NULL AND t.category IS NULL THEN 1 ELSE 0 END), 0) AS uncategorized_count
     FROM entities e
     LEFT JOIN accounts a ON a.entity_id = e.id AND a.hidden = 0
     LEFT JOIN transactions t
       ON t.account_id = a.id
      AND t.booking_date >= ?
      AND t.booking_date <= ?
      AND t.amount_base IS NOT NULL
      AND t.is_internal_transfer = 0
     WHERE 1=1${scopeClause}
     GROUP BY e.id
     ORDER BY e.is_default DESC, e.name ASC`,
    [options.dateFrom, options.dateTo, ...scope.params]
  );

  return rows.map((r) => {
    const incomeBase = Number(r.income.toFixed(2));
    const expensesBase = Number(r.expenses.toFixed(2));
    const netBase = Number((incomeBase - expensesBase).toFixed(2));
    return {
      id: r.entity_id,
      name: r.entity_name,
      kind: r.entity_kind,
      color: r.entity_color,
      country: r.entity_country,
      taxId: r.entity_tax_id,
      incomeBase,
      expensesBase,
      netBase,
      savingsRatePct:
        incomeBase > 0 ? Number(((netBase / incomeBase) * 100).toFixed(1)) : null,
      transactionCount: r.tx_count,
      uncategorizedCount: r.uncategorized_count,
    };
  });
}
