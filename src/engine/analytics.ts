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
  lastDayOfMonth,
  subtractMonthsClamped,
} from "../utils/dates.js";
import { isWeeklyBriefingDue } from "./briefing.js";
import { evaluateBudgets } from "./budgets.js";
import { buildEntityScope, listEntities } from "./entities.js";
import { getSplitsForTransactions } from "./marking.js";
import { normalizeMerchant, verificationDisplay } from "./merchants.js";
import { computeRefundAttribution } from "./refunds.js";
import { detectRecurringReadOnlyFallback } from "./subscriptions.js";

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
  forceExcludeHidden?: boolean;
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

const ACCOUNT_ROLE_META: Record<string, { label: string; order: number }> = {
  checking: { label: "Checking & flow", order: 1 },
  cash: { label: "Cash wallet", order: 2 },
  pocket: { label: "Pockets & bills", order: 3 },
  savings: { label: "Savings & vaults", order: 4 },
  investment: { label: "Portfolios & invest", order: 5 },
  card: { label: "Cards", order: 6 },
  loan: { label: "Loans & debt", order: 7 },
  other: { label: "Other", order: 8 },
};

export function getOverview(
  db: BankDatabase,
  fx: FxRateService,
  baseCurrency: string,
  options: { entity?: string; includeHiddenAccounts?: boolean } = {}
) {
  const scope = buildEntityScope(db, options.entity);
  const allAccountsWithHidden = db.all<AccountWithEntityRow>(
    `SELECT a.*, e.name AS entity_name, e.kind AS entity_kind,
            e.color AS entity_color, e.country AS entity_country
     FROM accounts a
     JOIN entities e ON e.id = a.entity_id
     ORDER BY a.is_primary DESC, a.bank_name ASC, a.alias ASC`
  );
  const allAccounts = allAccountsWithHidden.filter((a) => a.hidden === 0);
  const allHiddenAccounts = allAccountsWithHidden.filter((a) => a.hidden !== 0);

  const txCountRows = db.all<{ account_id: string; tx_count: number; last_tx_date: string | null }>(
    `SELECT account_id, COUNT(*) AS tx_count, MAX(booking_date) AS last_tx_date
     FROM transactions
     GROUP BY account_id`
  );
  const txMetaByAccount = new Map(
    txCountRows.map((r) => [r.account_id, { txCount: r.tx_count, lastTxDate: r.last_tx_date }])
  );

  // Suggest one primary flow hub per entity when the user has not pinned one manually yet
  const entitiesWithExplicitPrimary = new Set(
    allAccounts.filter((a) => a.is_primary === 1).map((a) => a.entity_id)
  );
  const suggestedPrimaryIds = new Set<string>();
  const checkingByEntity = new Map<string, AccountWithEntityRow[]>();
  for (const acc of allAccounts) {
    if (acc.account_type !== "checking" || entitiesWithExplicitPrimary.has(acc.entity_id)) continue;
    const list = checkingByEntity.get(acc.entity_id) ?? [];
    list.push(acc);
    checkingByEntity.set(acc.entity_id, list);
  }
  for (const list of checkingByEntity.values()) {
    list.sort((a, b) => {
      const txDiff =
        (txMetaByAccount.get(b.id)?.txCount ?? 0) - (txMetaByAccount.get(a.id)?.txCount ?? 0);
      if (txDiff !== 0) return txDiff;
      return Math.abs(b.balance) - Math.abs(a.balance);
    });
    if (list[0] && ((txMetaByAccount.get(list[0].id)?.txCount ?? 0) > 0 || Math.abs(list[0].balance) > 0.005)) {
      suggestedPrimaryIds.add(list[0].id);
    }
  }

  const fxWarnings = new Set<string>();

  // Build consolidated per-entity breakdown across all entities (do NOT record out-of-scope fxWarnings here!)
  const entityTotals = new Map<string, { accountCount: number; netWorthBase: number }>();
  for (const acc of allAccounts) {
    const conv = fx.tryConvert(acc.balance, acc.currency, baseCurrency);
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

  const matchesScope = (acc: AccountWithEntityRow): boolean => {
    if (!scope.sql) return true;
    if (scope.entityId) return acc.entity_id === scope.entityId;
    if (scope.entityKind) return acc.entity_kind === scope.entityKind;
    if (scope.country) return (acc.entity_country ?? "").toUpperCase() === scope.country;
    return true;
  };

  const accounts = allAccounts.filter(matchesScope);
  const hiddenAccountsRaw =
    options.includeHiddenAccounts === false ? [] : allHiddenAccounts.filter(matchesScope);

  const allConnections = db.all<ConnectionRow>(
    `SELECT * FROM connections ORDER BY bank_name ASC`
  );
  const scopedEntityIds = new Set(
    byEntity
      .filter((ent) => {
        if (!scope.sql) return true;
        if (scope.entityId) return ent.id === scope.entityId;
        if (scope.entityKind) return ent.kind === scope.entityKind;
        if (scope.country) return (ent.country ?? "").toUpperCase() === scope.country;
        return true;
      })
      .map((ent) => ent.id)
  );
  const scopedConnIds = new Set(accounts.map((a) => a.connection_id));
  const hiddenOnlyConnIds = new Set(
    allHiddenAccounts
      .map((a) => a.connection_id)
      .filter((cid) => !allAccounts.some((v) => v.connection_id === cid))
  );
  const connections = (
    scope.sql
      ? allConnections.filter(
          (c) => scopedConnIds.has(c.id) || scopedEntityIds.has(c.default_entity_id)
        )
      : allConnections
  ).filter((c) => options.includeHiddenAccounts !== false || !hiddenOnlyConnIds.has(c.id));

  let netWorthBase = 0;
  const byCurrency = new Map<
    string,
    { nativeTotal: number; baseTotal: number | null; rate: number | null }
  >();
  const roleBuckets = new Map<
    string,
    { role: string; label: string; order: number; accountCount: number; balanceBase: number }
  >();
  const bankBuckets = new Map<
    string,
    {
      bankName: string;
      accountCount: number;
      activeAccountCount: number;
      emptyAccountCount: number;
      currencies: Set<string>;
      balanceBase: number;
      hasPrimary: boolean;
      roleCounts: Record<string, number>;
    }
  >();

  const accountSummaries = accounts.map((acc) => {
    const conv = fx.tryConvert(acc.balance, acc.currency, baseCurrency);
    if (conv.warning) fxWarnings.add(conv.warning);
    const txMeta = txMetaByAccount.get(acc.id);
    const txCount = txMeta?.txCount ?? 0;
    const isPrimary = Boolean(acc.is_primary);
    const isSuggestedPrimary = suggestedPrimaryIds.has(acc.id);
    const isEmpty = txCount === 0 && Math.abs(acc.balance) < 0.005 && !isPrimary;
    const roleKey = ACCOUNT_ROLE_META[acc.account_type] ? acc.account_type : "other";
    const roleMeta = ACCOUNT_ROLE_META[roleKey];

    const roleEntry = roleBuckets.get(roleKey) ?? {
      role: roleKey,
      label: roleMeta.label,
      order: roleMeta.order,
      accountCount: 0,
      balanceBase: 0,
    };
    roleEntry.accountCount += 1;

    const bankEntry = bankBuckets.get(acc.bank_name) ?? {
      bankName: acc.bank_name,
      accountCount: 0,
      activeAccountCount: 0,
      emptyAccountCount: 0,
      currencies: new Set<string>(),
      balanceBase: 0,
      hasPrimary: false,
      roleCounts: {},
    };
    bankEntry.accountCount += 1;
    if (isEmpty) bankEntry.emptyAccountCount += 1;
    else bankEntry.activeAccountCount += 1;
    bankEntry.currencies.add(acc.currency);
    if (isPrimary) bankEntry.hasPrimary = true;
    bankEntry.roleCounts[roleKey] = (bankEntry.roleCounts[roleKey] ?? 0) + 1;

    if (acc.include_in_net_worth) {
      if (conv.amount !== null) {
        netWorthBase += conv.amount;
        roleEntry.balanceBase = Number((roleEntry.balanceBase + conv.amount).toFixed(2));
        bankEntry.balanceBase = Number((bankEntry.balanceBase + conv.amount).toFixed(2));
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

    roleBuckets.set(roleKey, roleEntry);
    bankBuckets.set(acc.bank_name, bankEntry);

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
      accountType: roleKey,
      isPrimary,
      isSuggestedPrimary,
      isEmpty,
      notes: acc.notes ?? null,
      txCount,
      lastTxDate: txMeta?.lastTxDate ?? null,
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
      hidden: false,
      balanceUpdatedAt: acc.balance_updated_at,
    };
  });

  // Net shares are misleading when liabilities offset assets, even if a
  // single bank or role nets the two signs into a positive balance.
  const hasLiabilities = accounts.some(acc => acc.include_in_net_worth && acc.balance < 0);
  const sharePct = (value: number) => hasLiabilities ? null
    : netWorthBase > 0 ? Number(((value / netWorthBase) * 100).toFixed(1)) : 0;
  const byRole = Array.from(roleBuckets.values())
    .sort((a, b) => a.order - b.order)
    .map((r) => ({
      role: r.role,
      label: r.label,
      accountCount: r.accountCount,
      balanceBase: r.balanceBase,
      sharePct: sharePct(r.balanceBase),
    }));

  const byBank = Array.from(bankBuckets.values())
    .sort((a, b) => {
      if (a.hasPrimary !== b.hasPrimary) return a.hasPrimary ? -1 : 1;
      return Math.abs(b.balanceBase) - Math.abs(a.balanceBase);
    })
    .map((b) => ({
      bankName: b.bankName,
      accountCount: b.accountCount,
      activeAccountCount: b.activeAccountCount,
      emptyAccountCount: b.emptyAccountCount,
      currencies: Array.from(b.currencies).sort(),
      balanceBase: b.balanceBase,
      sharePct: sharePct(b.balanceBase),
      hasPrimary: b.hasPrimary,
      roleCounts: b.roleCounts,
    }));

  const hiddenAccounts = hiddenAccountsRaw.map((acc) => {
    const conv = fx.tryConvert(acc.balance, acc.currency, baseCurrency);
    const txMeta = txMetaByAccount.get(acc.id);
    return {
      id: acc.id,
      connectionId: acc.connection_id,
      entityId: acc.entity_id,
      entityName: acc.entity_name,
      entityKind: acc.entity_kind,
      entityColor: acc.entity_color,
      alias: acc.alias,
      bankName: acc.bank_name,
      accountType: ACCOUNT_ROLE_META[acc.account_type] ? acc.account_type : "other",
      isPrimary: Boolean(acc.is_primary),
      notes: acc.notes ?? null,
      txCount: txMeta?.txCount ?? 0,
      maskedAccount: formatMaskedAccount(acc.iban_last4),
      currency: acc.currency,
      balance: Number(acc.balance.toFixed(2)),
      balanceBase: conv.amount,
      includeInNetWorth: Boolean(acc.include_in_net_worth),
      hidden: true,
    };
  });

  // Current month cashflow snapshot in local calendar time (scoped to visible accounts & entity, net of refunds)
  const currentMonth = formatLocalMonth();
  const currentMonthStart = `${currentMonth}-01`;
  const currentMonthEnd = lastDayOfMonth(currentMonth);
  const scopeClause = scope.sql ? ` AND ${scope.sql}` : "";
  const monthStats = db.get<{ income: number; expenses: number; tx_count: number }>(
    `SELECT
       COALESCE(SUM(CASE WHEN t.amount > 0 AND t.is_non_cashflow_inflow = 0 THEN t.amount_base ELSE 0 END), 0) AS income,
       COALESCE(SUM(CASE WHEN t.amount < 0 THEN ABS(t.amount_base) ELSE 0 END), 0) AS expenses,
       COUNT(DISTINCT t.transaction_id) AS tx_count
     FROM v_transaction_lines t
     JOIN accounts a ON a.id = t.account_id
     JOIN entities e ON e.id = a.entity_id
     WHERE a.hidden = 0
       AND substr(t.booking_date, 1, 7) = ?
       AND t.amount_base IS NOT NULL
       AND t.is_internal_transfer = 0${scopeClause}`,
    [currentMonth, ...scope.params]
  );

  const monthRefunds = computeRefundAttribution(db, {
    dateFrom: currentMonthStart,
    dateTo: currentMonthEnd,
    entity: options.entity,
  });
  const monthRefundIncomeExcl = monthRefunds.incomeExcludedByMonth.get(currentMonth) ?? 0;
  const monthRefundExpenseOff = monthRefunds.offsetByMonth.get(currentMonth) ?? 0;

  const income = Number(Math.max(0, (monthStats?.income ?? 0) - monthRefundIncomeExcl).toFixed(2));
  const expenses = Number(Math.max(0, (monthStats?.expenses ?? 0) - monthRefundExpenseOff).toFixed(2));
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
      `SELECT COUNT(DISTINCT t.transaction_id) AS cnt
       FROM v_transaction_lines t
       JOIN accounts a ON a.id = t.account_id
       JOIN entities e ON e.id = a.entity_id
       WHERE a.hidden = 0
         AND t.category IS NULL AND t.amount <> 0
         AND t.is_internal_transfer = 0${scopeClause}`,
      scope.params
    )?.cnt ?? 0;

  const unmarkedTransfersCount =
    db.get<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt
       FROM transactions t
       JOIN accounts a ON a.id = t.account_id
       JOIN entities e ON e.id = a.entity_id
       WHERE a.hidden = 0
         AND t.is_internal_transfer = 0
         AND t.is_person_transfer = 1
         AND t.category IS NULL
         AND NOT EXISTS (SELECT 1 FROM transaction_splits s WHERE s.transaction_id = t.id)${scopeClause}`,
      scope.params
    )?.cnt ?? 0;

  if (uncategorizedCount > 0) {
    alerts.push({
      severity: "info",
      message: `${uncategorizedCount} transaction(s) are uncategorized. Call list_uncategorized to review and tag them.`,
    });
  }
  if (unmarkedTransfersCount > 0) {
    alerts.push({
      severity: "info",
      message: `${unmarkedTransfersCount} transfer(s) to people are unmarked. Call unmarked_transfers to ask the user what they were for.`,
    });
  }

  const briefingStatus = isWeeklyBriefingDue(db, { entity: options.entity });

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
    byRole,
    byBank,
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
    hiddenAccounts,
    budgets,
    alerts,
    unmarkedTransfersCount,
    weeklyBriefingDue: briefingStatus.due,
    briefingUri: briefingStatus.briefingUri,
    connectionsCount: connections.length,
  };
}

export function queryTransactions(db: BankDatabase, filter: TransactionFilter = {}) {
  // Read-only clients may open a v4 database before the next writable startup.
  const hasParties = !!db.get("SELECT 1 FROM sqlite_master WHERE type='view' AND name='transfer_identity'");
  const hasProfileGuard = hasParties && !!db.get("SELECT 1 FROM pragma_table_info('transfer_identity') WHERE name='cross_entity'");
  const partySearch = (column: string) => hasParties
    ? " OR EXISTS (SELECT 1 FROM transfer_identity dest WHERE dest.tx=" + column +
      " AND (LOWER(dest.bank) LIKE LOWER(?) OR LOWER(dest.label) LIKE LOWER(?)))" : "";
  const conditions: string[] = [];
  const params: SQLInputValue[] = [];
  const scope = buildEntityScope(db, filter.entity);

  // Exclude hidden accounts when forceExcludeHidden is set (remote tokens), or by default unless accountId/includeHidden
  if (filter.forceExcludeHidden || (!filter.accountId && !filter.includeHidden)) {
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
    const wantedCat = filter.category.trim();
    if (wantedCat.toLowerCase() === "transfers to people") {
      conditions.push(
        `(LOWER(COALESCE(t.category, '')) = 'transfers to people' OR (t.category IS NULL AND t.is_person_transfer = 1 AND t.is_internal_transfer = 0 AND NOT EXISTS (SELECT 1 FROM transaction_splits s WHERE s.transaction_id = t.id)))`
      );
    } else {
      conditions.push(
        `(LOWER(COALESCE(t.category, '')) = LOWER(?) OR EXISTS (SELECT 1 FROM transaction_splits s WHERE s.transaction_id = t.id AND LOWER(s.category) = LOWER(?)))`
      );
      params.push(wantedCat, wantedCat);
    }
  }
  if (filter.onlyUncategorized) {
    conditions.push(
      `t.category IS NULL AND t.amount <> 0 AND t.is_internal_transfer = 0 AND t.is_person_transfer = 0 AND NOT EXISTS (SELECT 1 FROM transaction_splits s WHERE s.transaction_id = t.id)`
    );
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
      `(LOWER(COALESCE(t.merchant_name, '')) LIKE LOWER(?) OR LOWER(COALESCE(t.cleaned_merchant, '')) LIKE LOWER(?) OR LOWER(COALESCE(t.description, '')) LIKE LOWER(?) OR LOWER(COALESCE(t.notes, '')) LIKE LOWER(?) OR EXISTS (SELECT 1 FROM transaction_splits s WHERE s.transaction_id = t.id AND LOWER(COALESCE(s.note, '')) LIKE LOWER(?))${partySearch("t.id")})`
    );
    params.push(like, like, like, like, like);
    if (hasParties) params.push(like, like);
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

  // Build matching v_transaction_lines predicates so split category totals & non-cashflow inflows stay 100% accurate
  const lineConds: string[] = [];
  const lineParams: SQLInputValue[] = [];
  if (filter.forceExcludeHidden || (!filter.accountId && !filter.includeHidden)) {
    lineConds.push(`a.hidden = 0`);
  }
  if (scope.sql) {
    lineConds.push(scope.sql);
    lineParams.push(...scope.params);
  }
  if (filter.dateFrom) {
    lineConds.push(`t.booking_date >= ?`);
    lineParams.push(filter.dateFrom);
  }
  if (filter.dateTo) {
    lineConds.push(`t.booking_date <= ?`);
    lineParams.push(filter.dateTo);
  }
  if (filter.accountId) {
    lineConds.push(`t.account_id = ?`);
    lineParams.push(filter.accountId);
  }
  if (filter.bankName) {
    lineConds.push(`LOWER(a.bank_name) LIKE LOWER(?)`);
    lineParams.push(`%${filter.bankName.trim()}%`);
  }
  if (filter.category) {
    lineConds.push(`LOWER(COALESCE(t.category, '')) = LOWER(?)`);
    lineParams.push(filter.category.trim());
  }
  if (filter.onlyUncategorized) {
    lineConds.push(`t.category IS NULL AND t.amount <> 0 AND t.is_internal_transfer = 0`);
  }
  if (filter.tag) {
    lineConds.push(
      `EXISTS (SELECT 1 FROM transaction_tags tt WHERE tt.transaction_id = t.transaction_id AND LOWER(tt.tag) = LOWER(?))`
    );
    lineParams.push(filter.tag.trim());
  }
  if (filter.search) {
    const like = `%${filter.search.trim()}%`;
    lineConds.push(
      `(LOWER(COALESCE(t.merchant_name, '')) LIKE LOWER(?) OR LOWER(COALESCE(t.cleaned_merchant, '')) LIKE LOWER(?) OR LOWER(COALESCE(t.description, '')) LIKE LOWER(?) OR LOWER(COALESCE(t.notes, '')) LIKE LOWER(?)${partySearch("t.transaction_id")})`
    );
    lineParams.push(like, like, like, like);
    if (hasParties) lineParams.push(like, like);
  }
  if (filter.direction === "debit") {
    lineConds.push(`t.amount < 0`);
  } else if (filter.direction === "credit") {
    lineConds.push(`t.amount > 0`);
  }
  if (filter.minAmountBase !== undefined) {
    lineConds.push(`ABS(t.amount_base) >= ?`);
    lineParams.push(filter.minAmountBase);
  }
  if (filter.maxAmountBase !== undefined) {
    lineConds.push(`ABS(t.amount_base) <= ?`);
    lineParams.push(filter.maxAmountBase);
  }
  if (filter.includeInternalTransfers === false) {
    lineConds.push(`t.is_internal_transfer = 0`);
  }
  const lineWhere = lineConds.length > 0 ? `WHERE ${lineConds.join(" AND ")}` : "";

  const countRow = db.get<{
    total: number;
    sum_base: number;
    inflow_base: number;
    outflow_base: number;
    uncategorized_count: number;
  }>(
    `SELECT
       COUNT(DISTINCT t.transaction_id) AS total,
       COALESCE(SUM(t.amount_base), 0) AS sum_base,
       COALESCE(SUM(CASE WHEN t.amount > 0 AND t.is_internal_transfer = 0 AND t.is_non_cashflow_inflow = 0 THEN t.amount_base ELSE 0 END), 0) AS inflow_base,
       COALESCE(SUM(CASE WHEN t.amount < 0 AND t.is_internal_transfer = 0 THEN ABS(t.amount_base) ELSE 0 END), 0) AS outflow_base,
       COUNT(DISTINCT CASE WHEN t.category IS NULL AND t.amount <> 0 AND t.is_internal_transfer = 0 THEN t.transaction_id END) AS uncategorized_count
     FROM v_transaction_lines t
     JOIN accounts a ON a.id = t.account_id
     JOIN entities e ON e.id = a.entity_id
     ${lineWhere}`,
    lineParams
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
      registration_id?: string; party_bank?: string; party_last4?: string; party_label?: string;
      party_ownership?: string; party_stable?: number; party_conflict?: number; party_cross?: number;
    }
  >(
    `SELECT t.*, a.alias AS account_alias, a.bank_name,
            ${hasProfileGuard ? "dest.cross_entity AS party_cross," : ""}
            ${hasParties ? "dest.registration_id, dest.bank AS party_bank, dest.last4 AS party_last4, dest.label AS party_label, dest.ownership AS party_ownership, dest.conflict AS party_conflict, dest.fingerprint IS NOT NULL AS party_stable," : ""}
            a.entity_id, e.name AS entity_name, e.kind AS entity_kind,
            e.color AS entity_color, e.country AS entity_country
     FROM transactions t
     JOIN accounts a ON a.id = t.account_id
     JOIN entities e ON e.id = a.entity_id
     ${hasParties ? "LEFT JOIN transfer_identity dest ON dest.tx=t.id" : ""}
     ${where}
     ORDER BY t.booking_date DESC, ABS(COALESCE(t.amount_base, t.amount)) DESC
     LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );

  const rowIds = rows.map((r) => r.id);
  const tagMap = db.getTagsForTransactions(rowIds);
  const splitMap = getSplitsForTransactions(db, rowIds);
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
    transactions: rows.map((r) => {
      const splits = splitMap.get(r.id) ?? [];
      // Preserve the imported text and deterministic ID, including on legacy rows.
      const verification = r.amount === 0 && r.source === "open_banking"
        ? verificationDisplay(r.merchant_name, r.description) : null;
      const effectiveCategory =
        splits.length > 0
          ? `Split (${splits.map((s) => s.category).join(", ")})`
          : r.category ??
            (r.is_person_transfer === 1 && r.is_internal_transfer === 0
              ? "Transfers to people"
              : null);
      return {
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
        counterparty: r.party_bank || r.party_stable || r.party_label || r.party_conflict ? {
          registrationId: r.registration_id ?? null,
          bank: r.party_bank ?? null,
          last4: r.party_last4 ?? null,
          ownAccount: r.party_label ?? null,
          ownership: r.party_ownership ?? null,
          canRemember: !!r.party_stable && !r.party_cross,
          canConfirm: !r.party_cross,
          conflict: !!r.party_conflict,
        } : null,
        merchant: redactSensitivePatterns(verification ?? r.merchant_name),
        cleanedMerchant: redactSensitivePatterns(verification ? normalizeMerchant(verification).cleanedMerchant : r.cleaned_merchant ?? r.merchant_name),
        description: redactSensitivePatterns(r.description),
        category: r.category,
        effectiveCategory,
        splits,
        tags: tagMap.get(r.id) ?? [],
        notes: redactSensitivePatterns(r.notes),
        status: r.status,
        isInternalTransfer: Boolean(r.is_internal_transfer),
        isPersonTransfer: Boolean(r.is_person_transfer),
        userLocked: Boolean(r.user_locked),
        source: r.source,
        categorizedBy: r.categorized_by,
      };
    }),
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

  const rawMonthly = db.all<{
    month: string;
    income: number;
    expenses: number;
    tx_count: number;
  }>(
    `SELECT
       substr(t.booking_date, 1, 7) AS month,
       COALESCE(SUM(CASE WHEN t.amount > 0 AND t.is_non_cashflow_inflow = 0 THEN t.amount_base ELSE 0 END), 0) AS income,
       COALESCE(SUM(CASE WHEN t.amount < 0 THEN ABS(t.amount_base) ELSE 0 END), 0) AS expenses,
       COUNT(DISTINCT t.transaction_id) AS tx_count
     FROM v_transaction_lines t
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

  const refunds = computeRefundAttribution(db, {
    dateFrom,
    dateTo,
    entity: options.entity,
  });

  const monthly = rawMonthly.map((m) => ({
    month: m.month,
    income: Math.max(0, Number((m.income - (refunds.incomeExcludedByMonth.get(m.month) ?? 0)).toFixed(2))),
    expenses: Math.max(0, Number((m.expenses - (refunds.offsetByMonth.get(m.month) ?? 0)).toFixed(2))),
    tx_count: m.tx_count,
  }));

  const rawByCategory = db.all<{
    category: string;
    spent: number;
    tx_count: number;
  }>(
    `SELECT
       COALESCE(t.category, 'Uncategorized') AS category,
       COALESCE(SUM(ABS(t.amount_base)), 0) AS spent,
       COUNT(DISTINCT t.transaction_id) AS tx_count
     FROM v_transaction_lines t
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

  const byCategory = rawByCategory
    .map((c) => {
      const refundOff = refunds.offsetByCategory.get(c.category.toLowerCase()) ?? 0;
      return {
        category: c.category,
        spent: Math.max(0, Number((c.spent - refundOff).toFixed(2))),
        tx_count: c.tx_count,
      };
    })
    .filter((c) => c.spent > 0)
    .sort((a, b) => b.spent - a.spent);

  const topMerchants = db.all<{
    merchant: string;
    spent: number;
    tx_count: number;
  }>(
    `SELECT
       MIN(COALESCE(t.cleaned_merchant, t.merchant_name, 'Unknown')) AS merchant,
       COALESCE(SUM(ABS(t.amount_base)), 0) AS spent,
       COUNT(DISTINCT t.transaction_id) AS tx_count
     FROM v_transaction_lines t
     JOIN accounts a ON a.id = t.account_id
     JOIN entities e ON e.id = a.entity_id
     WHERE a.hidden = 0
       AND t.booking_date >= ? AND t.booking_date <= ?
       AND t.amount < 0
       AND t.amount_base IS NOT NULL
       AND t.is_internal_transfer = 0${scopeClause}
     GROUP BY COALESCE(NULLIF(t.merchant_key, ''), LOWER(COALESCE(t.cleaned_merchant, t.merchant_name, 'Unknown')))
     ORDER BY spent DESC
     LIMIT 15`,
    [dateFrom, dateTo, ...scope.params]
  );

  const totalIncome = monthly.reduce((s, m) => s + m.income, 0);
  const totalExpenses = monthly.reduce((s, m) => s + m.expenses, 0);
  const totalNet = totalIncome - totalExpenses;
  const activeMonthCount = Math.max(1, monthly.length);

  // Month-over-Month (MoM) trend metrics & category movers
  let trends: {
    hasComparison: boolean;
    latestMonth: string | null;
    previousMonth: string | null;
    incomeDeltaBase: number | null;
    incomeChangePct: number | null;
    expensesDeltaBase: number | null;
    expensesChangePct: number | null;
    netDeltaBase: number | null;
    savingsRateDeltaPts: number | null;
    spendingDirection: "rising" | "falling" | "stable";
    avgMonthlyIncomeBase: number;
    avgMonthlyExpensesBase: number;
    avgMonthlyNetBase: number;
    topCategoryMovers: Array<{
      category: string;
      latestBase: number;
      previousBase: number;
      deltaBase: number;
      changePct: number | null;
    }>;
  } = {
    hasComparison: false,
    latestMonth: monthly.length > 0 ? monthly[monthly.length - 1].month : null,
    previousMonth: null,
    incomeDeltaBase: null,
    incomeChangePct: null,
    expensesDeltaBase: null,
    expensesChangePct: null,
    netDeltaBase: null,
    savingsRateDeltaPts: null,
    spendingDirection: "stable",
    avgMonthlyIncomeBase: Number((totalIncome / activeMonthCount).toFixed(2)),
    avgMonthlyExpensesBase: Number((totalExpenses / activeMonthCount).toFixed(2)),
    avgMonthlyNetBase: Number((totalNet / activeMonthCount).toFixed(2)),
    topCategoryMovers: [],
  };

  if (monthly.length >= 2) {
    const latest = monthly[monthly.length - 1];
    const prev = monthly[monthly.length - 2];
    const incDelta = Number((latest.income - prev.income).toFixed(2));
    const expDelta = Number((latest.expenses - prev.expenses).toFixed(2));
    const incPct =
      prev.income > 0 ? Number(((incDelta / prev.income) * 100).toFixed(1)) : null;
    const expPct =
      prev.expenses > 0 ? Number(((expDelta / prev.expenses) * 100).toFixed(1)) : null;
    const latestNet = latest.income - latest.expenses;
    const prevNet = prev.income - prev.expenses;
    const latestRate = latest.income > 0 ? (latestNet / latest.income) * 100 : null;
    const prevRate = prev.income > 0 ? (prevNet / prev.income) * 100 : null;
    const rateDelta =
      latestRate !== null && prevRate !== null
        ? Number((latestRate - prevRate).toFixed(1))
        : null;
    const spendingDirection: "rising" | "falling" | "stable" =
      expPct !== null && expPct > 8
        ? "rising"
        : expPct !== null && expPct < -8
          ? "falling"
          : "stable";

    const catMonthRows = db.all<{ category: string; month: string; spent: number }>(
      `SELECT
         COALESCE(t.category, 'Uncategorized') AS category,
         substr(t.booking_date, 1, 7) AS month,
         COALESCE(SUM(ABS(t.amount_base)), 0) AS spent
       FROM v_transaction_lines t
       JOIN accounts a ON a.id = t.account_id
       JOIN entities e ON e.id = a.entity_id
       WHERE a.hidden = 0
         AND substr(t.booking_date, 1, 7) IN (?, ?)
         AND t.amount < 0
         AND t.amount_base IS NOT NULL
         AND t.is_internal_transfer = 0${scopeClause}
       GROUP BY COALESCE(t.category, 'Uncategorized'), substr(t.booking_date, 1, 7)`,
      [latest.month, prev.month, ...scope.params]
    );
    const catMap = new Map<string, { latest: number; prev: number }>();
    for (const r of catMonthRows) {
      const entry = catMap.get(r.category) ?? { latest: 0, prev: 0 };
      const refundOff = refunds.offsetByMonthCategory.get(`${r.month}||${r.category.toLowerCase()}`) ?? 0;
      const netSpent = Math.max(0, Number((r.spent - refundOff).toFixed(2)));
      if (r.month === latest.month) entry.latest = netSpent;
      else if (r.month === prev.month) entry.prev = netSpent;
      catMap.set(r.category, entry);
    }
    const topCategoryMovers = Array.from(catMap.entries())
      .map(([category, vals]) => {
        const deltaBase = Number((vals.latest - vals.prev).toFixed(2));
        const changePct =
          vals.prev > 0 ? Number(((deltaBase / vals.prev) * 100).toFixed(1)) : null;
        return {
          category,
          latestBase: Number(vals.latest.toFixed(2)),
          previousBase: Number(vals.prev.toFixed(2)),
          deltaBase,
          changePct,
        };
      })
      .filter((m) => Math.abs(m.deltaBase) >= 1)
      .sort((a, b) => Math.abs(b.deltaBase) - Math.abs(a.deltaBase))
      .slice(0, 6);

    trends = {
      hasComparison: true,
      latestMonth: latest.month,
      previousMonth: prev.month,
      incomeDeltaBase: incDelta,
      incomeChangePct: incPct,
      expensesDeltaBase: expDelta,
      expensesChangePct: expPct,
      netDeltaBase: Number((latestNet - prevNet).toFixed(2)),
      savingsRateDeltaPts: rateDelta,
      spendingDirection,
      avgMonthlyIncomeBase: Number((totalIncome / activeMonthCount).toFixed(2)),
      avgMonthlyExpensesBase: Number((totalExpenses / activeMonthCount).toFixed(2)),
      avgMonthlyNetBase: Number((totalNet / activeMonthCount).toFixed(2)),
      topCategoryMovers,
    };
  }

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
    trends,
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
  entity?: string,
  fx: FxRateService | null = null
) {
  return detectRecurringReadOnlyFallback(db, baseCurrency, monthsBack, entity, fx);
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
     FROM v_transaction_lines t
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
    "Transfers to people",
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
       COALESCE(SUM(CASE WHEN t.amount > 0 AND t.is_non_cashflow_inflow = 0 THEN t.amount_base ELSE 0 END), 0) AS income,
       COALESCE(SUM(CASE WHEN t.amount < 0 THEN ABS(t.amount_base) ELSE 0 END), 0) AS expenses,
       COUNT(DISTINCT t.transaction_id) AS tx_count,
       COUNT(DISTINCT CASE WHEN t.transaction_id IS NOT NULL AND t.category IS NULL AND t.amount <> 0 THEN t.transaction_id END) AS uncategorized_count
     FROM entities e
     LEFT JOIN accounts a ON a.entity_id = e.id AND a.hidden = 0
     LEFT JOIN v_transaction_lines t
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

  const refunds = computeRefundAttribution(db, {
    dateFrom: options.dateFrom,
    dateTo: options.dateTo,
    entity: options.entity,
  });

  return rows.map((r) => {
    const incExcl = refunds.incomeExcludedByEntity.get(r.entity_id) ?? 0;
    const expOff = refunds.offsetByEntity.get(r.entity_id) ?? 0;
    const incomeBase = Number(Math.max(0, r.income - incExcl).toFixed(2));
    const expensesBase = Number(Math.max(0, r.expenses - expOff).toFixed(2));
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

export type FlowCorridorKind =
  | "fx_exchange"
  | "cash_withdrawal"
  | "cash_deposit"
  | "pocket_funding"
  | "loan_funding"
  | "savings_allocation"
  | "investment_funding"
  | "pocket_return"
  | "bank_transfer";

function classifyCorridor(
  fromType: string,
  toType: string,
  fromCurrency: string,
  toCurrency: string
): FlowCorridorKind {
  if (toType === "cash") return "cash_withdrawal";
  if (fromType === "cash") return "cash_deposit";
  if (fromCurrency.toUpperCase() !== toCurrency.toUpperCase()) return "fx_exchange";
  if (toType === "pocket") return "pocket_funding";
  if (toType === "loan") return "loan_funding";
  if (toType === "savings") return "savings_allocation";
  if (toType === "investment") return "investment_funding";
  if (
    (fromType === "pocket" ||
      fromType === "savings" ||
      fromType === "investment" ||
      fromType === "loan") &&
    toType === "checking"
  ) {
    return "pocket_return";
  }
  return "bank_transfer";
}

/**
 * Reconstructs the exact, deduplicated money flow graph across primary hubs,
 * multi-currency sub-accounts, pockets/loans, savings vaults, and portfolios.
 * Every paired internal transfer is counted once (debit -> credit) and kept strictly
 * separate from real external income and spending.
 */
export function getMoneyFlowReport(
  db: BankDatabase,
  fx: FxRateService,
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

  // Per-account external vs internal flow totals in period
  const accountRows = db.all<{
    id: string;
    alias: string;
    bank_name: string;
    account_type: string;
    is_primary: number;
    notes: string | null;
    currency: string;
    balance: number;
    include_in_net_worth: number;
    entity_id: string;
    entity_name: string;
    ext_in: number;
    ext_out: number;
    int_in: number;
    int_out: number;
    ext_tx_count: number;
    int_tx_count: number;
  }>(
    `SELECT
       a.id, a.alias, a.bank_name, a.account_type, a.is_primary, a.notes,
       a.currency, a.balance, a.include_in_net_worth,
       a.entity_id, e.name AS entity_name,
       COALESCE(SUM(CASE WHEN t.transaction_id IS NOT NULL AND t.is_internal_transfer = 0 AND t.is_non_cashflow_inflow = 0 AND t.amount > 0 THEN t.amount_base ELSE 0 END), 0) AS ext_in,
       COALESCE(SUM(CASE WHEN t.transaction_id IS NOT NULL AND t.is_internal_transfer = 0 AND t.amount < 0 THEN ABS(t.amount_base) ELSE 0 END), 0) AS ext_out,
       COALESCE(SUM(CASE WHEN t.transaction_id IS NOT NULL AND t.is_internal_transfer = 1 AND t.source != 'cash_opening' AND t.amount > 0 THEN t.amount_base ELSE 0 END), 0) AS int_in,
       COALESCE(SUM(CASE WHEN t.transaction_id IS NOT NULL AND t.is_internal_transfer = 1 AND t.source != 'cash_opening' AND t.amount < 0 THEN ABS(t.amount_base) ELSE 0 END), 0) AS int_out,
       COUNT(DISTINCT CASE WHEN t.transaction_id IS NOT NULL AND t.is_internal_transfer = 0 AND t.is_non_cashflow_inflow = 0 THEN t.transaction_id END) AS ext_tx_count,
       COUNT(DISTINCT CASE WHEN t.transaction_id IS NOT NULL AND t.is_internal_transfer = 1 AND t.source != 'cash_opening' THEN t.transaction_id END) AS int_tx_count
     FROM accounts a
     JOIN entities e ON e.id = a.entity_id
     LEFT JOIN v_transaction_lines t
       ON t.account_id = a.id
      AND t.booking_date >= ?
      AND t.booking_date <= ?
      AND t.amount_base IS NOT NULL
     WHERE a.hidden = 0${scopeClause}
     GROUP BY a.id
     ORDER BY a.is_primary DESC, (ext_in + ext_out + int_in + int_out) DESC, a.alias ASC`,
    [dateFrom, dateTo, ...scope.params]
  );

  // Exact paired corridors (each debit -> credit pair counted ONCE)
  const pairRows = db.all<{
    from_id: string;
    from_alias: string;
    from_bank: string;
    from_type: string;
    from_ccy: string;
    from_primary: number;
    to_id: string;
    to_alias: string;
    to_bank: string;
    to_type: string;
    to_ccy: string;
    to_primary: number;
    amount_base: number;
    native_out: number;
    native_in: number;
    cnt: number;
  }>(
    `SELECT
       ad.id AS from_id, ad.alias AS from_alias, ad.bank_name AS from_bank,
       ad.account_type AS from_type, ad.currency AS from_ccy, ad.is_primary AS from_primary,
       ac.id AS to_id, ac.alias AS to_alias, ac.bank_name AS to_bank,
       ac.account_type AS to_type, ac.currency AS to_ccy, ac.is_primary AS to_primary,
       COALESCE(SUM(ABS(d.amount_base)), 0) AS amount_base,
       COALESCE(SUM(ABS(d.amount)), 0) AS native_out,
       COALESCE(SUM(ABS(c.amount)), 0) AS native_in,
       COUNT(*) AS cnt
     FROM transactions d
     JOIN transactions c ON c.id = d.transfer_pair_id
     JOIN accounts ad ON ad.id = d.account_id
     JOIN accounts ac ON ac.id = c.account_id
     JOIN entities e ON e.id = ad.entity_id
     WHERE ad.hidden = 0
       AND ac.hidden = 0
       AND d.is_internal_transfer = 1
       AND c.is_internal_transfer = 1
       AND d.amount < 0
       AND c.amount > 0
       AND d.booking_date >= ?
       AND d.booking_date <= ?
       AND d.amount_base IS NOT NULL${scopeClause}
     GROUP BY ad.id, ac.id
     ORDER BY amount_base DESC`,
    [dateFrom, dateTo, ...scope.params]
  );

  // Count unpaired manually flagged internal transfer legs so deduplication total is transparent
  const manualInternalRow = db.get<{ cnt: number; volume: number }>(
    `SELECT COUNT(*) AS cnt, COALESCE(SUM(ABS(t.amount_base)), 0) AS volume
     FROM transactions t
     JOIN accounts a ON a.id = t.account_id
     JOIN entities e ON e.id = a.entity_id
     WHERE a.hidden = 0
       AND t.is_internal_transfer = 1
       AND t.transfer_pair_id IS NULL
       AND t.source != 'cash_opening'
       AND t.booking_date >= ?
       AND t.booking_date <= ?
       AND t.amount_base IS NOT NULL${scopeClause}`,
    [dateFrom, dateTo, ...scope.params]
  );

  // Preserve the debit date and value for pairs. For manual/rule marks
  // only the unpaired bucket leg establishes an allocation, never both ends.
  const monthlyAllocRows = db.all<{
    month: string;
    to_type: string;
    from_type: string;
    amount_base: number;
  }>(
    `SELECT
       substr(d.booking_date, 1, 7) AS month,
       ac.account_type AS to_type,
       ad.account_type AS from_type,
       COALESCE(SUM(ABS(d.amount_base)), 0) AS amount_base
     FROM transactions d
     JOIN transactions c ON c.id = d.transfer_pair_id
     JOIN accounts ad ON ad.id = d.account_id
     JOIN accounts ac ON ac.id = c.account_id
     JOIN entities e ON e.id = ad.entity_id
     WHERE ad.hidden = 0
       AND ac.hidden = 0
       AND d.is_internal_transfer = 1
       AND c.is_internal_transfer = 1
       AND d.amount < 0
       AND c.amount > 0
       AND d.booking_date >= ?
       AND d.booking_date <= ?
       AND d.amount_base IS NOT NULL${scopeClause}
     GROUP BY substr(d.booking_date, 1, 7), ac.account_type, ad.account_type
     UNION ALL
     SELECT substr(t.booking_date, 1, 7) AS month,
            CASE WHEN t.amount > 0 THEN a.account_type ELSE 'checking' END AS to_type,
            CASE WHEN t.amount < 0 THEN a.account_type ELSE 'checking' END AS from_type,
            SUM(ABS(t.amount_base)) AS amount_base
     FROM transactions t
     JOIN accounts a ON a.id = t.account_id
     JOIN entities e ON e.id = a.entity_id
     WHERE a.hidden = 0 AND a.account_type IN ('pocket','savings','investment','loan')
       AND t.is_internal_transfer = 1 AND t.transfer_pair_id IS NULL
       AND t.source != 'cash_opening' AND t.amount <> 0 AND t.amount_base IS NOT NULL
       AND t.booking_date >= ? AND t.booking_date <= ?${scopeClause}
     GROUP BY substr(t.booking_date, 1, 7), a.account_type, t.amount > 0
     ORDER BY month ASC`,
    [dateFrom, dateTo, ...scope.params, dateFrom, dateTo, ...scope.params]
  );

  const allocByMonth = new Map<
    string,
    {
      month: string;
      toPocketsBase: number;
      toSavingsBase: number;
      toInvestmentsBase: number;
      toLoansBase: number;
      returnedToCheckingBase: number;
    }
  >();
  const bucketTypes = new Set(["pocket", "savings", "investment", "loan"]);
  for (const r of monthlyAllocRows) {
    const entry = allocByMonth.get(r.month) ?? {
      month: r.month,
      toPocketsBase: 0,
      toSavingsBase: 0,
      toInvestmentsBase: 0,
      toLoansBase: 0,
      returnedToCheckingBase: 0,
    };
    if (r.from_type === "checking" && r.to_type === "pocket") {
      entry.toPocketsBase = Number((entry.toPocketsBase + r.amount_base).toFixed(2));
    } else if (r.from_type === "checking" && r.to_type === "savings") {
      entry.toSavingsBase = Number((entry.toSavingsBase + r.amount_base).toFixed(2));
    } else if (r.from_type === "checking" && r.to_type === "investment") {
      entry.toInvestmentsBase = Number((entry.toInvestmentsBase + r.amount_base).toFixed(2));
    } else if (r.from_type === "checking" && r.to_type === "loan") {
      entry.toLoansBase = Number((entry.toLoansBase + r.amount_base).toFixed(2));
    } else if (bucketTypes.has(r.from_type) && r.to_type === "checking") {
      entry.returnedToCheckingBase = Number(
        (entry.returnedToCheckingBase + r.amount_base).toFixed(2)
      );
    }
    allocByMonth.set(r.month, entry);
  }

  const corridors = pairRows.map((p) => ({
    fromAccountId: p.from_id,
    fromAlias: p.from_alias,
    fromBank: p.from_bank,
    fromType: p.from_type,
    fromCurrency: p.from_ccy,
    fromIsPrimary: Boolean(p.from_primary),
    toAccountId: p.to_id,
    toAlias: p.to_alias,
    toBank: p.to_bank,
    toType: p.to_type,
    toCurrency: p.to_ccy,
    toIsPrimary: Boolean(p.to_primary),
    kind: classifyCorridor(p.from_type, p.to_type, p.from_ccy, p.to_ccy),
    amountBase: Number(p.amount_base.toFixed(2)),
    nativeOut: Number(p.native_out.toFixed(2)),
    nativeIn: Number(p.native_in.toFixed(2)),
    count: p.cnt,
  }));

  const pairedMovements = corridors.reduce((s, c) => s + c.count, 0);
  const pairedVolumeBase = Number(
    corridors.reduce((s, c) => s + c.amountBase, 0).toFixed(2)
  );
  const manualInternalLegs = manualInternalRow?.cnt ?? 0;
  const manualInternalVolumeBase = Number((manualInternalRow?.volume ?? 0).toFixed(2));
  const totalExternalIn = accountRows.reduce((s, a) => s + a.ext_in, 0);
  const totalExternalOut = accountRows.reduce((s, a) => s + a.ext_out, 0);

  const enrichedAccounts = accountRows.map((a) => {
    const conv = fx.tryConvert(a.balance, a.currency, baseCurrency);
    const totalActivity = a.ext_in + a.ext_out + a.int_in + a.int_out;
    return {
      id: a.id,
      alias: a.alias,
      bankName: a.bank_name,
      accountType: ACCOUNT_ROLE_META[a.account_type] ? a.account_type : "other",
      isPrimary: Boolean(a.is_primary),
      notes: a.notes ?? null,
      currency: a.currency,
      entityId: a.entity_id,
      entityName: a.entity_name,
      balance: Number(a.balance.toFixed(2)),
      balanceBase: conv.amount,
      includeInNetWorth: Boolean(a.include_in_net_worth),
      externalInflowBase: Number(a.ext_in.toFixed(2)),
      externalOutflowBase: Number(a.ext_out.toFixed(2)),
      internalInBase: Number(a.int_in.toFixed(2)),
      internalOutBase: Number(a.int_out.toFixed(2)),
      netInternalBase: Number((a.int_in - a.int_out).toFixed(2)),
      netExternalBase: Number((a.ext_in - a.ext_out).toFixed(2)),
      externalTxCount: a.ext_tx_count,
      internalTxCount: a.int_tx_count,
      totalActivityBase: Number(totalActivity.toFixed(2)),
    };
  });

  // Hubs = explicit primary accounts OR active checking accounts sorted by volume
  const explicitPrimaries = enrichedAccounts.filter((a) => a.isPrimary);
  const hubs = (
    explicitPrimaries.length > 0
      ? explicitPrimaries
      : enrichedAccounts.filter(
          (a) => a.accountType === "checking" && a.totalActivityBase > 0
        )
  ).map((h) => ({
    ...h,
    inflowSharePct:
      totalExternalIn > 0
        ? Number(((h.externalInflowBase / totalExternalIn) * 100).toFixed(1))
        : 0,
    outflowSharePct:
      totalExternalOut > 0
        ? Number(((h.externalOutflowBase / totalExternalOut) * 100).toFixed(1))
        : 0,
  }));

  // Buckets = Pockets, Savings, Investments, Loans
  const buckets = enrichedAccounts
    .filter((a) => bucketTypes.has(a.accountType))
    .map((b) => ({
      id: b.id,
      alias: b.alias,
      bankName: b.bankName,
      accountType: b.accountType,
      currency: b.currency,
      notes: b.notes,
      balance: b.balance,
      balanceBase: b.balanceBase,
      fundedFromHubBase: b.internalInBase,
      returnedToHubBase: b.internalOutBase,
      spentDirectlyBase: b.externalOutflowBase,
      externalInflowBase: b.externalInflowBase,
      netAllocatedBase: Number(
        (b.internalInBase - b.internalOutBase - b.externalOutflowBase).toFixed(2)
      ),
      txCount: b.externalTxCount + b.internalTxCount,
    }));

  const monthlyAllocations = Array.from(allocByMonth.values()).map((m) => ({
    ...m,
    netParkedBase: Number(
      (
        m.toPocketsBase +
        m.toSavingsBase +
        m.toInvestmentsBase +
        m.toLoansBase -
        m.returnedToCheckingBase
      ).toFixed(2)
    ),
  }));

  return {
    securityNotice: UNTRUSTED_BANK_DATA_WARNING,
    baseCurrency,
    entityScope: scope.label,
    period: { dateFrom, dateTo },
    totals: {
      externalInflowBase: Number(totalExternalIn.toFixed(2)),
      externalOutflowBase: Number(totalExternalOut.toFixed(2)),
      pairedInternalVolumeBase: pairedVolumeBase,
      totalParkedInBucketsBase: Number(
        buckets.reduce((s, b) => s + (b.balanceBase ?? 0), 0).toFixed(2)
      ),
    },
    deduplication: {
      pairedMovements,
      pairedVolumeBase,
      manualInternalLegs,
      manualInternalVolumeBase,
      totalExcludedLegs: pairedMovements * 2 + manualInternalLegs,
    },
    hubs,
    buckets,
    corridors,
    monthlyAllocations,
  };
}
