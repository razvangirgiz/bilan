import type { BankDatabase, TransactionRow } from "../db/database.js";

const TRANSFER_HINTS =
  /top[\s-]?up|internal\s+transfer|revolut|wise|monzo|banca\s*transilvania|\bbt\b|\bing\b|economii|savings|own\s*account|cont\s*propriu|pocket|vault|buzunar|exchanged|schimb|imprumut|împrumut|rata|transfer\s+(?:to|from|din|catre|către)/i;

const NON_TRANSFER_CATEGORIES = new Set([
  "groceries",
  "dining & coffee",
  "shopping",
  "health",
  "travel",
  "utilities & telecom",
  "subscriptions & software",
  "housing",
  "transport",
  "taxes & fees",
]);

function signedDayDiff(debitDate: string, creditDate: string): number {
  const a = Date.parse(`${debitDate}T00:00:00Z`);
  const b = Date.parse(`${creditDate}T00:00:00Z`);
  return (b - a) / 86400000;
}

/**
 * Detects pairs of transactions across different accounts owned by the user that
 * represent internal money movements (including cross-currency transfers such as
 * BT RON -> Revolut EUR or Wise USD -> BT RON), preventing double-counting in
 * income, expenses, and budgets.
 */
export function detectInternalTransfers(db: BankDatabase): {
  pairsMatched: number;
} {
  const candidates = db.all<
    TransactionRow & { entity_id: string; provider: string; connection_id: string }
  >(
    `SELECT t.*, a.entity_id, a.connection_id, c.provider
     FROM transactions t
     JOIN accounts a ON a.id = t.account_id
     JOIN connections c ON c.id = a.connection_id
     WHERE a.hidden = 0
       AND t.status != 'pending'
       AND t.is_internal_transfer = 0
       AND t.transfer_pair_id IS NULL
       AND t.user_locked = 0
       AND (
         t.categorized_by IS NULL
         OR (t.categorized_by NOT IN ('manual', 'ai') AND t.categorized_by NOT LIKE 'rule:%')
       )
     ORDER BY t.booking_date ASC`
  );

  const isRetailCategorized = (tx: TransactionRow): boolean =>
    Boolean(tx.category && NON_TRANSFER_CATEGORIES.has(tx.category.trim().toLowerCase()));

  const debits = candidates.filter((t) => t.amount < 0 && !isRetailCategorized(t));
  const credits = candidates.filter((t) => t.amount > 0 && !isRetailCategorized(t));
  const usedCredits = new Set<string>();
  const matches: Array<[TransactionRow, TransactionRow]> = [];

  for (const debit of debits) {
    let bestCredit:
      | (TransactionRow & { entity_id: string; provider: string; connection_id: string })
      | null = null;
    let bestScore = Number.POSITIVE_INFINITY;

    for (const credit of credits) {
      if (usedCredits.has(credit.id)) continue;
      if (credit.account_id === debit.account_id) continue;
      // Never pair mock demo transactions with real bank/CSV accounts
      if ((debit.provider === "mock") !== (credit.provider === "mock")) continue;
      // Only treat money movement within the same entity as an internal transfer.
      // Cross-entity flows (Company -> Personal dividends/salary, Company A -> B) are real flows.
      if (credit.entity_id !== debit.entity_id) continue;

      // Chronological plausibility: credit arrives between -1 day (timezone/posting skew) and +3 days after debit
      const diff = signedDayDiff(debit.booking_date, credit.booking_date);
      if (diff < -1 || diff > 3) continue;
      const absDayDiff = Math.abs(diff);

      const sameCurrency = debit.currency.toUpperCase() === credit.currency.toUpperCase();
      let relativeDiff: number;

      if (sameCurrency) {
        const absDiff = Math.abs(Math.abs(debit.amount) - Math.abs(credit.amount));
        if (absDiff > 0.05) continue;
        relativeDiff = absDiff / Math.max(1, Math.abs(debit.amount));
      } else {
        // Require matching base_currency on both rows before comparing amount_base
        if (
          !debit.base_currency ||
          !credit.base_currency ||
          debit.base_currency.toUpperCase() !== credit.base_currency.toUpperCase()
        ) {
          continue;
        }
        const baseDebit = Math.abs(debit.amount_base ?? 0);
        const baseCredit = Math.abs(credit.amount_base ?? 0);
        if (baseDebit <= 0 || baseCredit <= 0) continue;

        relativeDiff = Math.abs(baseDebit - baseCredit) / Math.max(baseDebit, baseCredit);
        const debitText = `${debit.merchant_name ?? ""} ${debit.description ?? ""}`;
        const creditText = `${credit.merchant_name ?? ""} ${credit.description ?? ""}`;
        const hasTransferHint =
          TRANSFER_HINTS.test(debitText) || TRANSFER_HINTS.test(creditText);

        const sameBank = debit.connection_id === credit.connection_id && absDayDiff <= 1;
        // Allow up to 3.5% FX spread if explicit transfer wording exists, 3.0% for same-bank FX,
        // or 1.5% purely on amount+date across different banks.
        const maxAllowedSpread = hasTransferHint ? 0.035 : sameBank ? 0.03 : 0.015;
        if (relativeDiff > maxAllowedSpread) continue;
      }

      const score = relativeDiff * 100 + absDayDiff * 0.5;
      if (score < bestScore) {
        bestScore = score;
        bestCredit = credit;
      }
    }

    if (bestCredit) {
      usedCredits.add(bestCredit.id);
      matches.push([debit, bestCredit]);
    }
  }

  if (matches.length === 0) return { pairsMatched: 0 };

  const now = db.nowIso();
  db.transaction(() => {
    const stmt = db.db.prepare(
      `UPDATE transactions
       SET is_internal_transfer = 1,
           is_person_transfer = 0,
           transfer_pair_id = ?,
           category = 'Internal Transfer',
           categorized_by = 'auto_transfer',
           updated_at = ?
       WHERE id = ?`
    );
    for (const [debit, credit] of matches) {
      stmt.run(credit.id, now, debit.id);
      stmt.run(debit.id, now, credit.id);
    }
  });

  return { pairsMatched: matches.length };
}
