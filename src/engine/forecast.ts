import type { BankDatabase } from "../db/database.js";
import type { FxRateService } from "../fx/rates.js";
import { UNTRUSTED_BANK_DATA_WARNING, redactSensitivePatterns } from "../security/sanitize.js";
import { addDaysIso, expandOccurrencesInWindow, formatLocalDate, isValidIsoDate } from "../utils/dates.js";
import { forecastAccuracy, storeForecastSnapshot } from "./forecast-history.js";
import { variableSpendingHistory } from "./forecast-spending.js";
import { monthlyIncomes } from "./income.js";
import { planningAmount, planningOwners, type PlanningIssue } from "./planning.js";
import { getEntityPlanningSettings, planningWindow, type UpcomingObligationItem } from "./wishlist.js";

export interface ForecastTransfer {
  date: string;
  fromAccountId: string;
  toAccountId: string;
  amount: number;
}

type EventKind = UpcomingObligationItem["kind"] | "income" | "variable" | "transfer";
type Issue = {
  code:
    | PlanningIssue["code"]
    | "unknown_income_amount"
    | "limited_history"
    | "unpriced_history"
    | "unassigned_payment"
    | "no_accounts";
  accountId?: string;
  message: string;
};
interface Movement {
  date: string;
  dueDate?: string;
  kind: EventKind;
  sourceId: string;
  name: string;
  accountId: string | null;
  destinationAccountId?: string;
  principalBase?: number | null;
  amountBase: number | null;
  sourceAmount?: number;
  sourceCurrency?: string;
  certainty: "confirmed" | "estimated";
}

export interface ProjectedMovement extends Movement {
  currency: string;
  balanceAfterBase: number | null;
  accountBalanceAfterBase: number | null;
  destinationBalanceAfterBase: number | null;
}

export interface Shortfall {
  date: string;
  kind: EventKind | "opening";
  name: string;
  sourceId: string | null;
  accountId: string | null;
  balanceBase: number;
  shortfallBase: number;
}

function money(n: number) {
  return Number(n.toFixed(2));
}
function shortage(
  date: string,
  accountId: string | null,
  balanceBase: number,
  reserve: number,
  m?: Movement
): Shortfall {
  return {
    date,
    accountId,
    kind: m?.kind ?? "opening",
    sourceId: m?.sourceId ?? null,
    name: m?.name ?? "Opening balance",
    balanceBase,
    shortfallBase: money(reserve - balanceBase),
  };
}

function openingAccounts(plan: ReturnType<typeof planningWindow>, asOfDate: string) {
  const issues = plan.issues;
  return plan.accounts.map((a) => {
    const unavailable = issues.some(
      (i) =>
        i.accountId === a.accountId && ["incomplete_sync", "stale_balance", "missing_fx"].includes(i.code)
    );
    const opening =
      unavailable || a.openingBase === null || a.pendingBase === null
        ? null
        : money(a.openingBase - a.pendingBase);
    const liability = a.type === "card" || a.type === "loan";
    const included = a.liquid || (a.type === "checking" && opening !== null && opening < 0);
    return {
      ...a,
      liquid: included,
      openingBase: opening,
      closingBase: opening,
      minimumBase: opening,
      minimumDate: opening === null ? null : asOfDate,
      firstShortfall:
        !liability && opening !== null && opening < 0 ? shortage(asOfDate, a.accountId, opening, 0) : null,
    };
  });
}

// Run the calendar on a new set of balances. This has no database access.
// The baseline follows the same schedule without inferred income or daily spending.
function projectBalances(
  byId: Map<string, ReturnType<typeof openingAccounts>[number]>,
  movements: Map<string, Movement[]>,
  openingBalanceBase: number | null,
  safetyBufferBase: number,
  asOfDate: string,
  horizon: number,
  base: string
) {
  const accounts = [...byId.values()];
  let cash = openingBalanceBase,
    baseline = openingBalanceBase;
  let minimumBalanceBase = cash,
    minimumDate = cash === null ? null : asOfDate;
  let firstBelowReserve: Shortfall | null =
    cash !== null && cash < safetyBufferBase ? shortage(asOfDate, null, cash, safetyBufferBase) : null;
  let firstAccountShortfall = accounts.find((a) => a.firstShortfall)?.firstShortfall ?? null;

  function applyDay(date: string) {
    const events: ProjectedMovement[] = [];
    let minimumBase = cash;
    // Same-day debits come first. A transfer is one atomic movement with both
    // account balances updated before looking for a workspace shortfall.
    const order = (m: Movement) =>
      m.kind === "income" ? 3 : m.kind === "transfer" ? 2 : m.kind === "variable" ? 1 : 0;
    const entries = (movements.get(date) ?? []).sort(
      (a, b) =>
        order(a) - order(b) ||
        (a.dueDate ?? date).localeCompare(b.dueDate ?? date) ||
        (a.amountBase ?? 0) - (b.amountBase ?? 0) ||
        a.sourceId.localeCompare(b.sourceId)
    );
    for (const m of entries) {
      const a = m.accountId ? byId.get(m.accountId) : undefined;
      const to = m.destinationAccountId ? byId.get(m.destinationAccountId) : undefined;
      if (a) {
        a.closingBase =
          a.closingBase === null || m.amountBase === null ? null : money(a.closingBase + m.amountBase);
        if (a.closingBase !== null && (a.minimumBase === null || a.closingBase < a.minimumBase)) {
          a.minimumBase = a.closingBase;
          a.minimumDate = date;
        }
        if (
          a.closingBase !== null &&
          a.closingBase < 0 &&
          a.type !== "card" &&
          a.type !== "loan" &&
          !a.firstShortfall
        ) {
          a.firstShortfall = shortage(date, a.accountId, a.closingBase, 0, m);
          firstAccountShortfall ??= a.firstShortfall;
        }
      }
      if (to) {
        if (to.closingBase === null || m.amountBase === null) to.closingBase = null;
        else if (m.kind === "transfer") to.closingBase = money(to.closingBase - m.amountBase);
        else if (to.closingBase < 0) {
          to.closingBase = Math.min(0, money(to.closingBase + (m.principalBase ?? -m.amountBase)));
          if (to.minimumBase === null || to.closingBase < to.minimumBase) {
            to.minimumBase = to.closingBase;
            to.minimumDate = date;
          }
        }
      }
      if (m.kind !== "transfer" && (!a || a.liquid)) {
        cash = cash === null || m.amountBase === null ? null : money(cash + m.amountBase);
        if (m.kind !== "income" && m.kind !== "variable") {
          baseline = baseline === null || m.amountBase === null ? null : money(baseline + m.amountBase);
        }
      }
      if (cash !== null) {
        if (minimumBase === null || cash < minimumBase) minimumBase = cash;
        if (minimumBalanceBase === null || cash < minimumBalanceBase) {
          minimumBalanceBase = cash;
          minimumDate = date;
        }
        if (cash < safetyBufferBase && !firstBelowReserve)
          firstBelowReserve = shortage(date, m.accountId, cash, safetyBufferBase, m);
      }
      events.push({
        ...m,
        currency: base,
        balanceAfterBase: cash,
        accountBalanceAfterBase: a?.closingBase ?? null,
        destinationBalanceAfterBase: to?.closingBase ?? null,
      });
    }
    return {
      date,
      closingBase: cash,
      minimumBase,
      baselineBase: baseline,
      events,
      accountBalancesBase: Object.fromEntries(accounts.map((a) => [a.accountId, a.closingBase])),
    };
  }

  const today = applyDay(asOfDate);
  const days = Array.from({ length: horizon }, (_, index) => applyDay(addDaysIso(asOfDate, index + 1)));
  return {
    today,
    days,
    closingBalanceBase: cash,
    minimumBalanceBase,
    minimumDate,
    firstBelowReserve,
    firstAccountShortfall,
  };
}

function ownerForecast(
  db: BankDatabase,
  fx: FxRateService | null,
  base: string,
  owner: { id: string; name: string },
  asOfDate: string,
  horizon: number,
  transfers: ForecastTransfer[]
) {
  const entity = "id:" + owner.id;
  const throughDate = addDaysIso(asOfDate, horizon);
  const fixedBills = new Set<string>();
  const plan = planningWindow(db, fx, base, entity, asOfDate, throughDate, fixedBills);
  const issues: Issue[] = [...plan.issues];
  const safetyBufferBase = plan.safetyBufferBase;
  const accounts = openingAccounts(plan, asOfDate);
  const byId = new Map(accounts.map((a) => [a.accountId, a]));
  if (!accounts.length)
    issues.push({ code: "no_accounts", message: "No visible balance for this workspace." });
  const unavailable = plan.incomplete || !accounts.length;
  const openingBalanceBase = unavailable
    ? null
    : money(accounts.reduce((s, a) => s + (a.liquid ? (a.openingBase ?? 0) : 0), 0));
  const movements = new Map<string, Movement[]>();
  const schedule = (event: Movement) => {
    const entries = movements.get(event.date) ?? [];
    entries.push(event);
    movements.set(event.date, entries);
  };

  let unassignedPaymentsBase = 0;
  for (const item of plan.obligations.items) {
    const payer = item.accountId && byId.has(item.accountId) ? item.accountId : null;
    if (!payer) unassignedPaymentsBase += item.amountBase ?? 0;
    schedule({
      date: item.overdue ? asOfDate : item.dueDate,
      dueDate: item.dueDate,
      kind: item.kind,
      sourceId: item.id,
      name: item.name,
      accountId: payer,
      destinationAccountId: item.liabilityAccountId ?? undefined,
      principalBase: item.principalBase,
      amountBase: item.amountBase === null ? null : -item.amountBase,
      sourceAmount: item.sourceAmount,
      sourceCurrency: item.sourceCurrency,
      certainty: item.kind === "debt" || item.kind === "card_statement" ? "confirmed" : "estimated",
    });
  }
  if (unassignedPaymentsBase > 0)
    issues.push({
      code: "unassigned_payment",
      message:
        "Payments without a funding account reduce workspace cash only. Check which account will be debited.",
    });

  const income = monthlyIncomes(db, entity, asOfDate);
  const payday = getEntityPlanningSettings(db, owner.id)?.expected_payday_day;
  if (payday && !income.length)
    issues.push({
      code: "unknown_income_amount",
      message: "A payday is set but no recurring amount is available. No income was added.",
    });
  for (const [i, src] of income.entries()) {
    const dates = expandOccurrencesInWindow({
      windowStart: addDaysIso(asOfDate, 1),
      windowEnd: throughDate,
      dueDay: i === 0 && payday ? payday : src.day,
    });
    for (const date of dates) {
      if (date.slice(0, 7) === src.lastDate.slice(0, 7)) continue;
      schedule({
        date,
        kind: "income",
        name: src.payroll ? "Recurring salary" : "Recurring income",
        accountId: src.accountId,
        sourceId: src.lastTransactionId,
        amountBase: src.amountBase,
        certainty: "estimated",
      });
    }
  }

  const { rates, missing } = variableSpendingHistory(db, fx, base, owner.id, asOfDate, fixedBills);
  for (const accountId of missing)
    issues.push({
      code: "unpriced_history",
      accountId,
      message: "Some historical expenses lack a stored rate and are excluded from the estimate.",
    });
  if (accounts.some((a) => a.liquid && !rates.some((r) => r.accountId === a.accountId)))
    issues.push({
      code: "limited_history",
      message: "An account has no complete month of activity. Its variable spending is excluded.",
    });
  for (const r of rates) {
    if (!r.totalBase) continue;
    // Round cumulative cents, so repeating decimals never accumulate drift.
    const cents = Math.round(r.totalBase * 100);
    for (let n = 1; n <= horizon; n++) {
      const debit =
        (Math.round((cents * n) / r.coveredDays) - Math.round((cents * (n - 1)) / r.coveredDays)) / 100;
      if (debit > 0)
        schedule({
          date: addDaysIso(asOfDate, n),
          kind: "variable",
          sourceId: "variable:" + r.accountId,
          name: "Variable spending",
          accountId: r.accountId,
          amountBase: -debit,
          certainty: "estimated",
        });
    }
  }
  for (const [i, transfer] of transfers.entries()) {
    const from = byId.get(transfer.fromAccountId),
      to = byId.get(transfer.toAccountId);
    if (
      !from?.liquid ||
      !to?.liquid ||
      from === to ||
      from.currency !== to.currency ||
      !isValidIsoDate(transfer.date) ||
      transfer.date <= asOfDate ||
      transfer.date > throughDate ||
      !Number.isFinite(transfer.amount) ||
      money(transfer.amount) <= 0
    ) {
      throw new Error(
        "Choose a positive transfer within the forecast between distinct visible cash accounts in the same currency."
      );
    }
    const value = planningAmount(fx, transfer.amount, from.currency, base, asOfDate);
    if (value === null) throw new Error("A stored rate is required for this transfer.");
    schedule({
      date: transfer.date,
      kind: "transfer",
      sourceId: "transfer:" + (i + 1),
      name: "Planned own transfer",
      accountId: from.accountId,
      destinationAccountId: to.accountId,
      amountBase: -value,
      sourceAmount: transfer.amount,
      sourceCurrency: from.currency,
      certainty: "estimated",
    });
  }

  const projection = projectBalances(
    byId,
    movements,
    openingBalanceBase,
    safetyBufferBase,
    asOfDate,
    horizon,
    base
  );
  const { minimumBalanceBase, firstBelowReserve } = projection;
  const minimumIfCardsDueBase =
    minimumBalanceBase === null ? null : money(minimumBalanceBase - plan.unknownCardExposureBase);
  const status: "needs_info" | "deficit" | "no_deficit" = unavailable
    ? "needs_info"
    : firstBelowReserve
      ? "deficit"
      : (minimumIfCardsDueBase !== null && minimumIfCardsDueBase < safetyBufferBase) || missing.size
        ? "needs_info"
        : "no_deficit";
  return {
    entityId: owner.id,
    entityName: redactSensitivePatterns(owner.name) || "Workspace",
    status,
    openingBalanceBase,
    ...projection,
    minimumIfCardsDueBase,
    safetyBufferBase,
    unknownCardExposureBase: plan.unknownCardExposureBase,
    unassignedPaymentsBase: money(unassignedPaymentsBase),
    accounts,
    issues,
    variableSpending: rates,
    incomes: income,
    accuracy: forecastAccuracy(db, owner.id, base, asOfDate),
  };
}

/** Read-only projection. Today is kept separate so day 7 and day 30 are exact calendar offsets. */
export function cashflowForecast(
  db: BankDatabase,
  fx: FxRateService | null,
  baseCurrency: string,
  options: { entity?: string; asOfDate?: string; days?: number; transfers?: ForecastTransfer[] } = {}
) {
  const asOfDate = options.asOfDate ?? formatLocalDate();
  const days = options.days ?? 30;
  if (!isValidIsoDate(asOfDate) || !Number.isInteger(days) || days < 1 || days > 30)
    throw new Error("Invalid forecast date or duration. Choose 1 to 30 days.");
  const owners = planningOwners(db, options.entity);
  const transfers = options.transfers ?? [];
  if (transfers.length && owners.length !== 1)
    throw new Error("Select one workspace for planned transfers.");
  return {
    securityNotice: UNTRUSTED_BANK_DATA_WARNING,
    asOfDate,
    throughDate: addDaysIso(asOfDate, days),
    baseCurrency,
    horizonDays: days,
    assumptions: [
      "Unpaid overdue charges are applied today. Same-day debits precede transfers and income.",
      "Only cash accounts contribute to workspace balances. Unassigned payments reduce the workspace total.",
      "Variable spending uses up to three complete months. The baseline uses scheduled payments only.",
      "Unknown card payments are shown as exposure without assigning an invented due date.",
    ],
    byEntity: owners.map((o) => ownerForecast(db, fx, baseCurrency, o, asOfDate, days, transfers)),
  };
}

export function forecastSummary(
  db: BankDatabase,
  fx: FxRateService | null,
  base: string,
  options: { entity?: string; asOfDate?: string } = {}
) {
  return cashflowForecast(db, fx, base, options).byEntity.map((f) => ({
    entityId: f.entityId,
    entityName: f.entityName,
    status: f.status,
    throughDate: f.days.at(-1)!.date,
    minimumBalanceBase: f.minimumBalanceBase,
    minimumDate: f.minimumDate,
    safetyBufferBase: f.safetyBufferBase,
    closingBalanceBase: f.closingBalanceBase,
    minimumIfCardsDueBase: f.minimumIfCardsDueBase,
    firstBelowReserve: f.firstBelowReserve,
    firstAccountShortfall: f.firstAccountShortfall,
    issues: f.issues,
    accuracy: f.accuracy,
  }));
}

/** Called only after a complete sync. A fresh balance on one bank cannot
 * stand in for a missing account, an earlier run or another provider. */
export function recordForecastSnapshots(
  db: BankDatabase,
  fx: FxRateService,
  base: string,
  completedIds: string[]
) {
  if (!completedIds.length) return 0;
  return db.transaction(() => {
    const capturedAt = db.nowIso();
    const date = formatLocalDate(new Date(capturedAt));
    const completed = new Set(completedIds);
    const coverage = db.all<{
      entity_id: string;
      connection_id: string;
      provider: string;
      balance_updated_at: string | null;
      status: string | null;
      started_at: string | null;
    }>(
      `SELECT a.entity_id,a.connection_id,c.provider,a.balance_updated_at,r.status,r.started_at
        FROM accounts a JOIN connections c ON c.id=a.connection_id
        LEFT JOIN sync_runs r ON r.id=(SELECT MAX(id) FROM sync_runs WHERE connection_id=a.connection_id)
        WHERE a.hidden=0`
    );
    let saved = 0;
    for (const owner of planningOwners(db)) {
      const bank = coverage.filter((a) => a.entity_id === owner.id && a.provider !== "cash");
      if (
        !bank.length ||
        bank.some(
          (a) =>
            !completed.has(a.connection_id) ||
            a.status !== "success" ||
            !a.balance_updated_at ||
            !a.started_at ||
            !Number.isFinite(Date.parse(a.balance_updated_at)) ||
            Date.parse(a.balance_updated_at) < Date.parse(a.started_at) ||
            formatLocalDate(new Date(a.balance_updated_at)) !== date
        )
      )
        continue;
      const f = ownerForecast(db, fx, base, owner, date, 30, []);
      const week = f.days[6],
        month = f.days[29];
      if (
        f.openingBalanceBase === null ||
        week.closingBase === null ||
        month.closingBase === null ||
        week.baselineBase === null ||
        month.baselineBase === null
      )
        continue;
      storeForecastSnapshot(db, {
        entityId: owner.id,
        currency: base,
        date,
        capturedAt,
        accounts: f.accounts,
        observed: f.openingBalanceBase,
        reserve: f.safetyBufferBase,
        predicted7: week.closingBase,
        predicted30: month.closingBase,
        baseline7: week.baselineBase,
        baseline30: month.baselineBase,
        needsInfo: f.status === "needs_info",
      });
      saved++;
    }
    db.run("DELETE FROM forecast_snapshots WHERE as_of_date<?", [addDaysIso(date, -395)]);
    return saved;
  });
}
