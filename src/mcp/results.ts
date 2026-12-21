import type { BankDatabase } from "../db/database.js";
import { queryTransactions, type TransactionFilter, type getOverview } from "../engine/analytics.js";
import type { cashflowForecast } from "../engine/forecast.js";
import { formatLocalDate } from "../utils/dates.js";

export function transactionResult(
  db: BankDatabase,
  baseCurrency: string,
  filter: TransactionFilter,
  essentials: boolean
) {
  const detail = filter.detail ?? (essentials && !filter.transactionId ? "compact" : "full");
  const limit = filter.limit ?? (detail === "compact" ? 10 : 50);
  const { transactions, returned, offset, nextOffset, hasMore, ...totals } =
    queryTransactions(db, { ...filter, detail, limit });
  const result = { ...totals, baseCurrency, detail };
  if (detail === "summary") return result;
  const rows = detail === "full" ? transactions : transactions.map(t => ({
    id: t.id,
    date: t.date,
    accountId: t.accountId,
    bankName: t.bankName,
    entityId: t.entityId,
    merchant: t.cleanedMerchant || t.merchant || t.description,
    amount: t.amount,
    currency: t.currency,
    amountBase: t.amountBase,
    effectiveCategory: t.effectiveCategory,
    status: t.status,
    isInternalTransfer: t.isInternalTransfer,
    userLocked: t.userLocked,
  }));
  return { ...result, returned, offset, hasMore, nextOffset, transactions: rows };
}

export function overviewSummary(report: ReturnType<typeof getOverview>) {
  const {
    securityNotice, asOf, baseCurrency, entityScope, netWorthBase, currentMonth,
    uncategorizedCount, unmarkedTransfersCount, weeklyBriefingDue, briefingUri,
    connectionsCount, alerts,
  } = report;
  return {
    securityNotice, asOf, today: formatLocalDate(), baseCurrency, entityScope,
    netWorthBase, currentMonth, connectionsCount,
    byEntity: report.byEntity.map(({ id, name, kind, country, accountCount, netWorthBase }) =>
      ({ id, entity: "id:" + id, name, kind, country, accountCount, netWorthBase })),
    alerts, uncategorizedCount, unmarkedTransfersCount, weeklyBriefingDue, briefingUri,
  };
}

export function forecastResult(
  forecast: ReturnType<typeof cashflowForecast>,
  detail: "summary" | "daily" | "events"
) {
  if (detail === "events") return forecast;
  const daily = ({ accountBalancesBase, events, ...day }: (typeof forecast.byEntity)[number]["today"]) => ({
    ...day, events: events.filter(e => e.kind !== "variable"),
  });
  return {
    ...forecast,
    byEntity: forecast.byEntity.map(({ today, days, accounts, variableSpending, incomes, ...risks }) =>
      detail === "summary"
        ? risks
        : { ...risks, accounts, variableSpending, incomes, today: daily(today), days: days.map(daily) }
    ),
  };
}
