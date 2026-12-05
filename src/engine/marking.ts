import type { BankDatabase, TransactionRow } from "../db/database.js";
import {
  redactSensitivePatterns,
  sanitizeBankText,
  UNTRUSTED_BANK_DATA_WARNING,
} from "../security/sanitize.js";
import { buildEntityScope } from "./entities.js";

export interface TransactionSplitRow {
  id: number;
  transaction_id: string;
  category: string;
  amount: number;
  amount_base: number | null;
  note: string | null;
  created_at: string;
  updated_at: string;
}

export interface SplitInput {
  category: string;
  amount: number; // positive magnitude; signed automatically to match parent tx
  note?: string | null;
}

export interface MarkTransactionInput {
  transactionId: string;
  category?: string | null;
  note?: string | null;
  splits?: SplitInput[];
  isInternalTransfer?: boolean;
  isPersonTransfer?: boolean;
  isOneOff?: boolean;
  addTags?: string[];
  replaceTags?: string[];
}

/**
 * Pure largest-remainder cent proration guaranteeing `SUM(result) === targetTotal`
 * to the exact cent, preserving the sign of `targetTotal`.
 */
export function prorateAmountsExact(
  targetTotal: number,
  weights: number[]
): number[] {
  if (weights.length === 0) return [];
  const sign = targetTotal < 0 ? -1 : 1;
  const totalCents = Math.round(Math.abs(targetTotal) * 100);
  const weightSum = weights.reduce((s, w) => s + Math.abs(w), 0);
  if (weightSum <= 0) {
    return weights.map((_, i) => (i === 0 ? Number((sign * (totalCents / 100)).toFixed(2)) : 0));
  }

  const raw = weights.map((w, idx) => {
    const exact = (Math.abs(w) / weightSum) * totalCents;
    const floor = Math.floor(exact);
    return { idx, floor, remainder: exact - floor };
  });

  let assigned = raw.reduce((s, r) => s + r.floor, 0);
  let leftover = totalCents - assigned;

  // Distribute remaining cents to entries with largest fractional remainder
  const byRem = [...raw].sort((a, b) => b.remainder - a.remainder || a.idx - b.idx);
  const cents = raw.map((r) => r.floor);
  for (let i = 0; i < leftover; i++) {
    cents[byRem[i % byRem.length].idx] += 1;
  }

  return cents.map((c) => (c === 0 ? 0 : Number(((sign * c) / 100).toFixed(2))));
}

/**
 * Prorates `parentAmountBase` across splits.
 * Strictly returns `null` for every split when `parentAmountBase === null` (never turning missing FX into 0!).
 */
export function prorateSplitBaseAmounts(
  parentAmountBase: number | null,
  splits: Array<{ amount: number }>
): Array<number | null> {
  if (parentAmountBase === null) {
    return splits.map(() => null);
  }
  return prorateAmountsExact(
    parentAmountBase,
    splits.map((s) => Math.abs(s.amount))
  );
}

/**
 * Recomputes `transaction_splits.amount_base` (and optionally native `amount` when
 * `reconcileNativeAmount` is true, e.g. on pending->booked FX settlement) to maintain
 * exact sum invariants after `BASE_CURRENCY` switches or FX updates.
 */
export function recomputeSplitBaseAmounts(
  db: BankDatabase,
  options: { transactionIds?: string[]; reconcileNativeAmount?: boolean } = {}
): number {
  const now = db.nowIso();
  let updatedRows = 0;

  db.transaction(() => {
    const parentRows: Array<{ id: string; amount: number; amount_base: number | null }> = [];
    if (options.transactionIds && options.transactionIds.length > 0) {
      const BATCH = 500;
      for (let i = 0; i < options.transactionIds.length; i += BATCH) {
        const slice = options.transactionIds.slice(i, i + BATCH);
        const placeholders = slice.map(() => "?").join(",");
        parentRows.push(
          ...db.all<{ id: string; amount: number; amount_base: number | null }>(
            `SELECT DISTINCT t.id, t.amount, t.amount_base
             FROM transactions t
             JOIN transaction_splits s ON s.transaction_id = t.id
             WHERE t.id IN (${placeholders})`,
            slice
          )
        );
      }
    } else {
      parentRows.push(
        ...db.all<{ id: string; amount: number; amount_base: number | null }>(
          `SELECT DISTINCT t.id, t.amount, t.amount_base
           FROM transactions t
           JOIN transaction_splits s ON s.transaction_id = t.id`
        )
      );
    }

    if (parentRows.length === 0) return;

    for (const parent of parentRows) {
      const splits = db.all<TransactionSplitRow>(
        `SELECT * FROM transaction_splits WHERE transaction_id = ? ORDER BY id ASC`,
        [parent.id]
      );
      if (splits.length === 0) continue;

      const nextNative = options.reconcileNativeAmount
        ? prorateAmountsExact(
            parent.amount,
            splits.map((s) => Math.abs(s.amount))
          )
        : splits.map((s) => s.amount);

      const nextBase = prorateSplitBaseAmounts(
        parent.amount_base,
        nextNative.map((a) => ({ amount: a }))
      );

      for (let i = 0; i < splits.length; i++) {
        if (
          splits[i].amount !== nextNative[i] ||
          splits[i].amount_base !== nextBase[i]
        ) {
          db.run(
            `UPDATE transaction_splits SET amount = ?, amount_base = ?, updated_at = ? WHERE id = ?`,
            [nextNative[i], nextBase[i], now, splits[i].id]
          );
          updatedRows++;
        }
      }
    }
  });

  return updatedRows;
}

export function getSplitsForTransactions(
  db: BankDatabase,
  txIds: string[]
): Map<
  string,
  Array<{
    id: number;
    category: string;
    amount: number;
    amountBase: number | null;
    note: string | null;
  }>
> {
  const map = new Map<
    string,
    Array<{
      id: number;
      category: string;
      amount: number;
      amountBase: number | null;
      note: string | null;
    }>
  >();
  if (txIds.length === 0) return map;

  const BATCH = 500;
  for (let i = 0; i < txIds.length; i += BATCH) {
    const slice = txIds.slice(i, i + BATCH);
    const placeholders = slice.map(() => "?").join(",");
    const rows = db.all<TransactionSplitRow>(
      `SELECT * FROM transaction_splits WHERE transaction_id IN (${placeholders}) ORDER BY id ASC`,
      slice
    );

    for (const r of rows) {
      const list = map.get(r.transaction_id) ?? [];
      list.push({
        id: r.id,
        category: r.category,
        amount: Number(r.amount.toFixed(2)),
        amountBase: r.amount_base !== null ? Number(r.amount_base.toFixed(2)) : null,
        note: redactSensitivePatterns(r.note),
      });
      map.set(r.transaction_id, list);
    }
  }
  return map;
}

/**
 * Marks a single transaction with a category + note OR splits it across multiple categories.
 * Always locks the transaction (`user_locked = 1`, `categorized_by = 'manual'`) so automatic
 * categorization and future statement imports never overwrite the user's mark.
 */
export function markTransaction(
  db: BankDatabase,
  input: MarkTransactionInput
): {
  transactionId: string;
  category: string | null;
  note: string | null;
  userLocked: boolean;
  isInternalTransfer: boolean;
  isPersonTransfer: boolean;
  isOneOff: boolean;
  splits: Array<{
    id: number;
    category: string;
    amount: number;
    amountBase: number | null;
    note: string | null;
  }>;
} {
  const now = db.nowIso();

  if (input.splits !== undefined) {
    if (input.splits.length < 2) {
      throw new Error("A split requires at least 2 category lines.");
    }
    if (input.splits.length > 20) {
      throw new Error("A transaction can have at most 20 split lines.");
    }
  }

  db.transaction(() => {
    const existing = db.get<TransactionRow & { entity_id: string }>(
      `SELECT t.*, a.entity_id
       FROM transactions t
       JOIN accounts a ON a.id = t.account_id
       WHERE t.id = ?`,
      [input.transactionId]
    );
    if (!existing) {
      throw new Error(`Transaction not found: ${input.transactionId}`);
    }

    const absTotal = Math.abs(existing.amount);
    const nextNotes =
      input.note !== undefined
        ? input.note === null || input.note.trim() === ""
          ? null
          : sanitizeBankText(input.note, 500)
        : existing.notes;

    const nextInternal =
      input.isInternalTransfer !== undefined
        ? input.isInternalTransfer
          ? 1
          : 0
        : existing.is_internal_transfer;

    const nextPerson =
      input.isPersonTransfer !== undefined
        ? input.isPersonTransfer
          ? 1
          : 0
        : existing.is_person_transfer;

    const nextOneOff =
      input.isOneOff !== undefined ? (input.isOneOff ? 1 : 0) : existing.is_one_off;

    if (input.splits && input.splits.length >= 2) {
      if (nextInternal === 1) {
        throw new Error(
          "Cannot split an internal transfer. Set isInternalTransfer: false first if this is a real expense or income."
        );
      }
      if (absTotal < 0.01) {
        throw new Error("Cannot split a zero-amount transaction.");
      }
      for (const s of input.splits) {
        const cleanSplitCat = sanitizeBankText(s.category, 80);
        if (!cleanSplitCat) {
          throw new Error("Every split line requires a non-empty category.");
        }
        if (!Number.isFinite(s.amount) || s.amount <= 0) {
          throw new Error(`Split amount for '${s.category}' must be a positive number.`);
        }
      }
      const sumSplits = input.splits.reduce((acc, s) => acc + s.amount, 0);
      if (Math.abs(sumSplits - absTotal) > 0.015) {
        throw new Error(
          `Split amounts sum to ${sumSplits.toFixed(2)} ${existing.currency}, which does not match transaction total ${absTotal.toFixed(2)} ${existing.currency}.`
        );
      }
    }

    const unmarkingPair =
      input.isInternalTransfer === false && Boolean(existing.transfer_pair_id);
    const nextPairId = unmarkingPair ? null : existing.transfer_pair_id;

    if (input.splits && input.splits.length >= 2) {
      const signedNative = prorateAmountsExact(
        existing.amount,
        input.splits.map((s) => s.amount)
      );
      const signedBase = prorateSplitBaseAmounts(
        existing.amount_base,
        signedNative.map((a) => ({ amount: a }))
      );

      db.run(`DELETE FROM transaction_splits WHERE transaction_id = ?`, [existing.id]);
      for (let i = 0; i < input.splits.length; i++) {
        const s = input.splits[i];
        const cleanSplitCat = sanitizeBankText(s.category, 80)!;
        const cleanSplitNote = s.note?.trim() ? sanitizeBankText(s.note, 300) : null;
        db.run(
          `INSERT INTO transaction_splits (
            transaction_id, category, amount, amount_base, note, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            existing.id,
            cleanSplitCat,
            signedNative[i],
            signedBase[i],
            cleanSplitNote,
            now,
            now,
          ]
        );
      }

      db.run(
        `UPDATE transactions
         SET category = NULL,
             notes = ?,
             is_internal_transfer = ?,
             transfer_pair_id = ?,
             is_person_transfer = ?,
             is_one_off = ?,
             categorized_by = 'manual',
             user_locked = 1,
             updated_at = ?
         WHERE id = ?`,
        [nextNotes, nextInternal, nextPairId, nextPerson, nextOneOff, now, existing.id]
      );
    } else {
      const hasCategoryParam = input.category !== undefined;
      let cleanCat =
        input.category === undefined
          ? existing.category
          : input.category === null || input.category.trim() === ""
            ? null
            : sanitizeBankText(input.category, 80);

      // Clear stale 'Internal Transfer' category on primary leg when unmarking an internal transfer
      if (input.isInternalTransfer === false && !hasCategoryParam && cleanCat === "Internal Transfer") {
        cleanCat = null;
      }

      // Clear splits if caller explicitly sets/clears a single category OR marks as internal transfer
      if (hasCategoryParam || nextInternal === 1) {
        db.run(`DELETE FROM transaction_splits WHERE transaction_id = ?`, [existing.id]);
      }

      const explicitlyClearingMark =
        hasCategoryParam &&
        cleanCat === null &&
        input.note === undefined &&
        input.isInternalTransfer === undefined &&
        input.isPersonTransfer === undefined &&
        input.isOneOff === undefined &&
        input.addTags === undefined &&
        input.replaceTags === undefined;

      const nextUserLocked = explicitlyClearingMark ? 0 : 1;
      const nextCategorizedBy = explicitlyClearingMark ? null : "manual";

      db.run(
        `UPDATE transactions
         SET category = ?,
             notes = ?,
             is_internal_transfer = ?,
             transfer_pair_id = ?,
             is_person_transfer = ?,
             is_one_off = ?,
             categorized_by = ?,
             user_locked = ?,
             updated_at = ?
         WHERE id = ?`,
        [
          cleanCat,
          nextNotes,
          nextInternal,
          nextPairId,
          nextPerson,
          nextOneOff,
          nextCategorizedBy,
          nextUserLocked,
          now,
          existing.id,
        ]
      );
    }

    if (unmarkingPair && existing.transfer_pair_id) {
      const partner = db.get<TransactionRow & { entity_id: string }>(
        `SELECT t.*, a.entity_id
         FROM transactions t
         JOIN accounts a ON a.id = t.account_id
         WHERE t.id = ?`,
        [existing.transfer_pair_id]
      );
      if (partner && partner.entity_id === existing.entity_id) {
        if (partner.source === "cash") {
          // Delete paired auto-created cash transfer leg and reverse wallet balance instead of turning it into income
          db.run(
            `UPDATE accounts SET balance = ROUND(balance - ?, 2), balance_updated_at = ?, updated_at = ? WHERE id = ?`,
            [partner.amount, now, now, partner.account_id]
          );
          db.run(`DELETE FROM transactions WHERE id = ?`, [partner.id]);
        } else {
          db.run(
            `UPDATE transactions
             SET is_internal_transfer = 0,
                 transfer_pair_id = NULL,
                 category = CASE WHEN user_locked = 0 AND category = 'Internal Transfer' THEN NULL ELSE category END,
                 categorized_by = CASE WHEN categorized_by = 'auto_transfer' THEN NULL ELSE categorized_by END,
                 updated_at = ?
             WHERE id = ?`,
            [now, partner.id]
          );
        }
      }
    }

    if (input.replaceTags !== undefined) {
      db.replaceTags(existing.id, input.replaceTags);
    } else if (input.addTags && input.addTags.length > 0) {
      db.addTags(existing.id, input.addTags);
    }
  });

  const updated = db.get<TransactionRow>(`SELECT * FROM transactions WHERE id = ?`, [
    input.transactionId,
  ])!;
  const splits = getSplitsForTransactions(db, [input.transactionId]).get(input.transactionId) ?? [];

  return {
    transactionId: updated.id,
    category: splits.length > 0 ? null : updated.category,
    note: redactSensitivePatterns(updated.notes),
    userLocked: Boolean(updated.user_locked),
    isInternalTransfer: Boolean(updated.is_internal_transfer),
    isPersonTransfer: Boolean(updated.is_person_transfer),
    isOneOff: Boolean(updated.is_one_off),
    splits,
  };
}

/**
 * Returns transfers to/from people that have not been categorized or split yet.
 * Agents should ask the user what each payment was for instead of guessing.
 */
export function listUnmarkedTransfers(
  db: BankDatabase,
  options: { entity?: string; limit?: number } = {}
) {
  const scope = buildEntityScope(db, options.entity);
  const scopeClause = scope.sql ? ` AND ${scope.sql}` : "";
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);

  const rows = db.all<
    TransactionRow & {
      account_alias: string;
      bank_name: string;
      entity_id: string;
      entity_name: string;
    }
  >(
    `SELECT t.*, a.alias AS account_alias, a.bank_name, a.entity_id, e.name AS entity_name
     FROM transactions t
     JOIN accounts a ON a.id = t.account_id
     JOIN entities e ON e.id = a.entity_id
     WHERE a.hidden = 0
       AND t.is_internal_transfer = 0
       AND t.is_person_transfer = 1
       AND t.category IS NULL
       AND NOT EXISTS (SELECT 1 FROM transaction_splits s WHERE s.transaction_id = t.id)${scopeClause}
     ORDER BY t.booking_date DESC, ABS(COALESCE(t.amount_base, t.amount)) DESC
     LIMIT ?`,
    [...scope.params, limit]
  );

  const totalCount =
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

  return {
    securityNotice: UNTRUSTED_BANK_DATA_WARNING,
    entityScope: scope.label,
    totalUnmarked: totalCount,
    guidance:
      "Transfers to people are never categorized by recipient name alone. Ask the user what each transfer was for, then call mark_transaction (with category or splits).",
    transfers: rows.map((r) => ({
      id: r.id,
      date: r.booking_date,
      direction: r.amount < 0 ? "outgoing" : "incoming",
      amount: Number(r.amount.toFixed(2)),
      currency: r.currency,
      amountBase: r.amount_base !== null ? Number(r.amount_base.toFixed(2)) : null,
      baseCurrency: r.base_currency,
      recipient: redactSensitivePatterns(r.cleaned_merchant ?? r.merchant_name),
      rawMerchant: redactSensitivePatterns(r.merchant_name),
      description: redactSensitivePatterns(r.description),
      accountId: r.account_id,
      accountAlias: r.account_alias,
      bankName: r.bank_name,
      entityId: r.entity_id,
      entityName: r.entity_name,
    })),
  };
}
