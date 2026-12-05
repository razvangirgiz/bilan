import type { BudgetEvaluation } from "./budgets.js";

function sanitizeSpreadsheetCell(raw: string): string {
  // Neutralize spreadsheet formula injection even after leading whitespace/newlines
  if (/^[\s\u0000-\u001F]*[=+\-@|]/.test(raw)) {
    return `'${raw}`;
  }
  return raw;
}

function mdCell(value: string | null | undefined): string {
  return String(value ?? "")
    .replace(/[\r\n]+/g, " ")
    .replace(/\|/g, "\\|")
    .trim();
}

function csvCell(value: string | number | boolean | null | undefined, isNumeric = false): string {
  if (value === null || value === undefined) return "";
  if (isNumeric) return String(value);
  const str = sanitizeSpreadsheetCell(String(value));
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export interface ExportableTransaction {
  date: string;
  entityName: string;
  entityCountry: string | null;
  bankName: string;
  accountAlias: string;
  merchant: string | null;
  cleanedMerchant?: string | null;
  description: string | null;
  category: string | null;
  effectiveCategory?: string | null;
  splits?: Array<{
    category: string;
    amount: number;
    amountBase: number | null;
    note: string | null;
  }>;
  tags: string[];
  amount: number;
  currency: string;
  amountBase: number | null;
  baseCurrency: string;
  isInternalTransfer: boolean;
  notes: string | null;
}

export function formatTransactionsCsv(rows: ExportableTransaction[]): string {
  const header = [
    "Date",
    "Entity",
    "Country",
    "Bank",
    "Account",
    "Merchant",
    "Description",
    "Category",
    "Tags",
    "Direction",
    "Amount",
    "Currency",
    "BaseAmount",
    "BaseCurrency",
    "InternalTransfer",
    "Notes",
  ].join(",");

  const lines: string[] = [];
  for (const r of rows) {
    const merchantDisplay = r.merchant ?? r.cleanedMerchant ?? "";
    if (r.splits && r.splits.length > 0) {
      for (const s of r.splits) {
        lines.push(
          [
            csvCell(r.date),
            csvCell(r.entityName),
            csvCell(r.entityCountry ?? ""),
            csvCell(r.bankName),
            csvCell(r.accountAlias),
            csvCell(merchantDisplay),
            csvCell(r.description ?? ""),
            csvCell(s.category),
            csvCell(r.tags.join("; ")),
            csvCell(s.amount >= 0 ? "credit" : "debit"),
            csvCell(s.amount.toFixed(2), true),
            csvCell(r.currency),
            csvCell(s.amountBase !== null ? s.amountBase.toFixed(2) : "", true),
            csvCell(r.baseCurrency),
            csvCell(r.isInternalTransfer ? "yes" : "no"),
            csvCell(s.note ?? r.notes ?? ""),
          ].join(",")
        );
      }
      continue;
    }

    const catDisplay = r.effectiveCategory ?? r.category ?? "Uncategorized";
    lines.push(
      [
        csvCell(r.date),
        csvCell(r.entityName),
        csvCell(r.entityCountry ?? ""),
        csvCell(r.bankName),
        csvCell(r.accountAlias),
        csvCell(merchantDisplay),
        csvCell(r.description ?? ""),
        csvCell(catDisplay),
        csvCell(r.tags.join("; ")),
        csvCell(r.amount >= 0 ? "credit" : "debit"),
        csvCell(r.amount.toFixed(2), true),
        csvCell(r.currency),
        csvCell(r.amountBase !== null ? r.amountBase.toFixed(2) : "", true),
        csvCell(r.baseCurrency),
        csvCell(r.isInternalTransfer ? "yes" : "no"),
        csvCell(r.notes ?? ""),
      ].join(",")
    );
  }

  // Prefix UTF-8 BOM so Excel / Numbers display RO diacritics cleanly
  return `\uFEFF${header}\n${lines.join("\n")}\n`;
}

export interface ReportMarkdownInput {
  baseCurrency: string;
  entityScope: string;
  entityMeta?: {
    country: string | null;
    taxId: string | null;
    notes: string | null;
  } | null;
  period: { dateFrom: string; dateTo: string };
  totals: {
    incomeBase: number;
    expensesBase: number;
    netSavingsBase: number;
    savingsRatePct: number | null;
  };
  entityBreakdown: Array<{
    name: string;
    country: string | null;
    incomeBase: number;
    expensesBase: number;
    netBase: number;
    savingsRatePct: number | null;
    transactionCount: number;
  }>;
  monthly: Array<{
    month: string;
    incomeBase: number;
    expensesBase: number;
    netBase: number;
    savingsRatePct: number | null;
    transactionCount: number;
  }>;
  expensesByCategory: Array<{
    category: string;
    spentBase: number;
    sharePct: number;
    transactionCount: number;
  }>;
  topMerchants: Array<{
    merchant: string | null;
    spentBase: number;
    transactionCount: number;
  }>;
  budgets: BudgetEvaluation[];
  recurring: {
    totalEstimatedMonthlyBase: number;
    totalEstimatedAnnualBase: number;
    items: Array<{
      merchant: string;
      category: string | null;
      cadence: string;
      estimatedMonthlyBase: number;
      estimatedAnnualBase: number;
      nextExpectedDate: string;
    }>;
  };
}

function fmtAmt(n: number | null | undefined, ccy: string): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return `n/a`;
  return `${Number(n).toFixed(2)} ${ccy}`;
}

export function formatReportMarkdown(input: ReportMarkdownInput): string {
  const ccy = input.baseCurrency;
  const lines: string[] = [];

  lines.push(`# bilan Financial Report: ${mdCell(input.entityScope)}`);
  lines.push("");
  lines.push(`- **Period:** ${mdCell(input.period.dateFrom)} to ${mdCell(input.period.dateTo)}`);
  lines.push(`- **Base currency:** ${mdCell(ccy)}`);
  if (input.entityMeta?.country) {
    lines.push(`- **Country:** ${mdCell(input.entityMeta.country)}`);
  }
  if (input.entityMeta?.taxId) {
    lines.push(`- **Tax ID:** ${mdCell(input.entityMeta.taxId)}`);
  }
  if (input.entityMeta?.notes) {
    lines.push(`- **Notes:** ${mdCell(input.entityMeta.notes)}`);
  }
  lines.push(`- **Generated:** ${new Date().toISOString().slice(0, 19).replace("T", " ")} UTC`);
  lines.push("");

  lines.push("## Summary");
  lines.push("");
  lines.push("| Metric | Amount |");
  lines.push("| --- | ---: |");
  lines.push(`| Total Inflow | +${fmtAmt(input.totals.incomeBase, ccy)} |`);
  lines.push(`| Total Outflow | -${fmtAmt(input.totals.expensesBase, ccy)} |`);
  lines.push(
    `| Net Cashflow | ${input.totals.netSavingsBase >= 0 ? "+" : ""}${fmtAmt(input.totals.netSavingsBase, ccy)} |`
  );
  lines.push(
    `| Savings / Margin Rate | ${input.totals.savingsRatePct !== null ? `${input.totals.savingsRatePct}%` : "n/a"} |`
  );
  lines.push("");

  if (input.entityBreakdown.length > 1) {
    lines.push("## Breakdown by Entity");
    lines.push("");
    lines.push("| Entity | Country | Inflow | Outflow | Net | Margin | Tx |");
    lines.push("| --- | --- | ---: | ---: | ---: | ---: | ---: |");
    for (const e of input.entityBreakdown) {
      lines.push(
        `| ${mdCell(e.name)} | ${mdCell(e.country) || "-"} | +${fmtAmt(e.incomeBase, ccy)} | -${fmtAmt(e.expensesBase, ccy)} | ${e.netBase >= 0 ? "+" : ""}${fmtAmt(e.netBase, ccy)} | ${e.savingsRatePct !== null ? `${e.savingsRatePct}%` : "-"} | ${e.transactionCount} |`
      );
    }
    lines.push("");
  }

  if (input.monthly.length > 0) {
    lines.push("## Monthly Cashflow");
    lines.push("");
    lines.push("| Month | Inflow | Outflow | Net | Rate | Tx |");
    lines.push("| --- | ---: | ---: | ---: | ---: | ---: |");
    for (const m of input.monthly) {
      lines.push(
        `| ${m.month} | +${fmtAmt(m.incomeBase, ccy)} | -${fmtAmt(m.expensesBase, ccy)} | ${m.netBase >= 0 ? "+" : ""}${fmtAmt(m.netBase, ccy)} | ${m.savingsRatePct !== null ? `${m.savingsRatePct}%` : "-"} | ${m.transactionCount} |`
      );
    }
    lines.push("");
  }

  if (input.expensesByCategory.length > 0) {
    lines.push("## Spending by Category");
    lines.push("");
    lines.push("| Category | Spent | Share | Tx |");
    lines.push("| --- | ---: | ---: | ---: |");
    for (const c of input.expensesByCategory) {
      lines.push(
        `| ${mdCell(c.category)} | ${fmtAmt(c.spentBase, ccy)} | ${c.sharePct}% | ${c.transactionCount} |`
      );
    }
    lines.push("");
  }

  if (input.topMerchants.length > 0) {
    lines.push("## Top Merchants");
    lines.push("");
    lines.push("| Merchant | Spent | Tx |");
    lines.push("| --- | ---: | ---: |");
    for (const m of input.topMerchants) {
      lines.push(
        `| ${mdCell(m.merchant) || "Unknown"} | ${fmtAmt(m.spentBase, ccy)} | ${m.transactionCount} |`
      );
    }
    lines.push("");
  }

  if (input.budgets.length > 0) {
    lines.push("## Budgets");
    lines.push("");
    lines.push("| Budget | Spent | Limit | Used | Status |");
    lines.push("| --- | ---: | ---: | ---: | --- |");
    for (const b of input.budgets) {
      lines.push(
        `| ${mdCell(b.name)} | ${fmtAmt(b.spentBase, ccy)} | ${fmtAmt(b.monthlyLimitBase, ccy)} | ${b.percentUsed}% | ${mdCell(b.status)} |`
      );
    }
    lines.push("");
  }

  if (input.recurring.items.length > 0) {
    lines.push("## Recurring Expenses");
    lines.push("");
    lines.push(
      `Estimated total: **${fmtAmt(input.recurring.totalEstimatedMonthlyBase, ccy)} / month** (${fmtAmt(input.recurring.totalEstimatedAnnualBase, ccy)} / year).`
    );
    lines.push("");
    lines.push("| Merchant | Category | Cadence | Est. Monthly | Est. Annual | Next Expected |");
    lines.push("| --- | --- | --- | ---: | ---: | --- |");
    for (const r of input.recurring.items) {
      lines.push(
        `| ${mdCell(r.merchant)} | ${mdCell(r.category) || "Uncategorized"} | ${mdCell(r.cadence)} | ${fmtAmt(r.estimatedMonthlyBase, ccy)} | ${fmtAmt(r.estimatedAnnualBase, ccy)} | ${mdCell(r.nextExpectedDate)} |`
      );
    }
    lines.push("");
  }

  return lines.join("\n");
}
