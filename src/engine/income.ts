import type { BankDatabase } from "../db/database.js";
import { addDaysIso, calendarDaysBetween } from "../utils/dates.js";
import { buildEntityScope } from "./entities.js";
import { transferNameKey } from "./merchants.js";
import { computeRefundAttribution } from "./refunds.js";

export interface LineRecord {
  transaction_id: string;
  split_id?: number | null;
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

// Use the very same split lines and refund, reimbursement and personal-transfer
// rules for the historical report, the payday estimate and normalized savings.
export function incomeLines(
  db: BankDatabase,
  entity: string | undefined,
  windowStart: string,
  windowEnd: string,
  refundLineKeys: Set<string>,
  outgoing?: LineRecord[]
): LineRecord[] {
  const scope = buildEntityScope(db, entity);
  const scopeClause = scope.sql ? " AND " + scope.sql : "";
  const creditLines = db.all<LineRecord>(
    `SELECT t.transaction_id, t.split_id, t.account_id, t.is_person_transfer, a.entity_id, t.booking_date, substr(t.booking_date, 1, 7) AS month,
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
     ORDER BY t.booking_date ASC,t.transaction_id`,
    [windowStart, windowEnd, ...scope.params]
  );
  const debits =
    outgoing ??
    (creditLines.some((l) => l.is_person_transfer)
      ? db.all<LineRecord>(
          `SELECT t.*, a.entity_id, COALESCE(t.category,'') AS category, substr(t.booking_date,1,7) AS month
       FROM v_transaction_lines t JOIN accounts a ON a.id=t.account_id JOIN entities e ON e.id=a.entity_id
      WHERE a.hidden=0 AND t.status='booked' AND t.is_internal_transfer=0 AND t.is_person_transfer=1
        AND t.amount<0 AND t.amount_base IS NOT NULL AND t.booking_date BETWEEN ? AND ?${scopeClause}`,
          [windowStart, windowEnd, ...scope.params]
        )
      : []);

  // Compare only like-for-like person transfers within the same entity.
  // Keep the original ledger amounts intact, including expense sharing.
  const personKey = (line: LineRecord) => {
    if (!line.is_person_transfer || /^(income|salary|payroll)$/i.test(line.category)) return null;
    const name = transferNameKey(line.merchant_name, line.description);
    return name ? JSON.stringify([line.entity_id, name]) : null;
  };
  const refunded = (line: LineRecord) =>
    refundLineKeys.has(line.transaction_id + "::" + (line.split_id ?? ""));
  const flows = new Map<string, { incoming: number; outgoing: number }>();
  for (const line of [...debits, ...creditLines]) {
    const key = personKey(line);
    if (!key || refunded(line)) continue;
    const flow = flows.get(key) ?? { incoming: 0, outgoing: 0 };
    if (line.amount > 0) flow.incoming += line.amount_base;
    else flow.outgoing -= line.amount_base;
    flows.set(key, flow);
  }

  const accepted: LineRecord[] = [];
  for (const line of creditLines) {
    if (refunded(line)) continue;
    const flow = flows.get(personKey(line) ?? "");
    if (flow && flow.outgoing >= flow.incoming * 0.8 && flow.outgoing <= flow.incoming * 1.25) continue;
    if (
      /\b(?:reimbursement|expense split)\b/i.test(line.description ?? "") &&
      !/^(income|salary|payroll)$/i.test(line.category)
    )
      continue;

    accepted.push(line);
  }
  return accepted;
}

export interface MonthlyIncome {
  accountId: string;
  amountBase: number;
  day: number;
  lastDate: string;
  lastTransactionId: string;
  months: number;
  payroll: boolean;
}

// A single large credit is not a payday. Combine splits, require payments
// on similar dates in consecutive months and avoid counting a paid cycle twice.
export function monthlyIncomes(db: BankDatabase, entity: string | undefined, asOfDate: string) {
  return db.readOnce(["monthlyIncome", entity, asOfDate], () => readMonthlyIncomes(db, entity, asOfDate));
}

function readMonthlyIncomes(db: BankDatabase, entity: string | undefined, asOfDate: string) {
  const start = addDaysIso(asOfDate, -95);
  const refunds = computeRefundAttribution(db, { dateFrom: start, dateTo: asOfDate, entity });
  const groups = new Map<
    string,
    { accountId: string; payroll: boolean; lastTransactionId: string; receipts: Map<string, number> }
  >();
  for (const r of incomeLines(db, entity, start, asOfDate, refunds.refundLineKeys)) {
    const payroll = /^(income|salary|payroll)$/i.test(r.category.trim());
    const source = r.merchant_key?.trim() || (payroll ? "salary" : null);
    if (!source || (r.is_person_transfer && !payroll)) continue;
    const key = JSON.stringify([r.account_id, source.toLowerCase(), payroll]);
    const g = groups.get(key) ?? {
      accountId: r.account_id,
      payroll,
      lastTransactionId: r.transaction_id,
      receipts: new Map<string, number>(),
    };
    g.lastTransactionId = r.transaction_id;
    g.receipts.set(r.booking_date, (g.receipts.get(r.booking_date) ?? 0) + r.amount_base);
    groups.set(key, g);
  }
  const sources: MonthlyIncome[] = [];
  for (const { accountId, payroll, receipts, lastTransactionId } of groups.values()) {
    const dates = [...receipts.keys()];
    if (dates.length < 2) continue;
    const lastDate = dates.at(-1)!;
    if (calendarDaysBetween(lastDate, asOfDate) > 40) continue;
    const recent = dates.slice(-3);
    const days = recent.map((d) => Number(d.slice(-2))).sort((a, b) => a - b);
    if (
      days.at(-1)! - days[0] > 6 ||
      recent.slice(1).some((d, i) => {
        const gap = calendarDaysBetween(recent[i], d);
        return gap < 24 || gap > 38;
      })
    )
      continue;
    const amounts = recent.map((d) => receipts.get(d)!).sort((a, b) => a - b);
    if (!payroll && amounts.at(-1)! > amounts[0] * 1.5) continue;
    const amountBase = Number(amounts[Math.floor((amounts.length - 1) / 2)].toFixed(2));
    if (amountBase > 0)
      sources.push({
        accountId,
        payroll,
        amountBase,
        day: days[Math.floor(days.length / 2)],
        lastDate,
        lastTransactionId,
        months: recent.length,
      });
  }
  return sources.sort(
    (a, b) =>
      Number(b.payroll) - Number(a.payroll) ||
      b.amountBase - a.amountBase ||
      b.months - a.months ||
      a.accountId.localeCompare(b.accountId)
  );
}
