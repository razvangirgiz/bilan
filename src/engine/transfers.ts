import type { BankDatabase, TransactionRow } from "../db/database.js";

import { reconcileDestinations } from "./destinations.js";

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

type Leg = TransactionRow & {
  entity_id: string;
  provider: string;
  connection_id: string;
  account_type: string;
  hidden: number;
  own_key: string | null;
  target: string | null;
  has_party: number;
  cross_entity: number | null;
  has_split: number;
  confirmed_once: number;
};

// Bank names and "Sent from Revolut" are not sufficient: both descriptions
// must support the same type of movement when neither side has an IBAN.
function legacyMovement(debit: Leg, credit: Leg): boolean {
  const d = [debit.merchant_name, debit.description].join(" ");
  const c = [credit.merchant_name, credit.description].join(" ");
  if (debit.connection_id === credit.connection_id) {
    const pocket = /\b(?:pot|pocket|vault|economii|savings|buzunar)\b/i;
    const exchange = /\b(?:exchange[d]?|schimb|fx)\b/i;
    if (exchange.test(d) && exchange.test(c) && debit.currency !== credit.currency) return true;
    if ((pocket.test(d) || pocket.test(c)) &&
        /\b(?:to|return|pot|pocket|vault)\b/i.test(d) &&
        /\b(?:from|pot|pocket|vault)\b/i.test(c)) return true;
  }
  if (/\btop[\s-]?up\b/i.test(d) && /\btop[\s-]?up\b/i.test(c)) return true;
  const own = /\b(?:internal transfer|own account|cont propriu|transfer intern)\b/i;
  if (own.test(d) && own.test(c)) return true;
  return credit.account_type === "card" && /\b(?:payment|repayment)\b/i.test(d)
    && /\b(?:payment received|repayment)\b/i.test(c);
}

function compatible(debit: Leg, credit: Leg): boolean {
  if (debit.amount >= 0 || credit.amount <= 0 ||
      debit.status !== "booked" || credit.status !== "booked" ||
      debit.hidden || credit.hidden || debit.account_id === credit.account_id ||
      debit.entity_id !== credit.entity_id || debit.cross_entity || credit.cross_entity ||
      (debit.provider === "mock") !== (credit.provider === "mock")) return false;
  // A BIC alone or a quarantined identity cannot prove this specific leg.
  if (debit.has_party && (!debit.target || debit.target !== credit.own_key)) return false;
  if (credit.has_party && (!credit.target || credit.target !== debit.own_key)) return false;
  if (!debit.target && !credit.target && !legacyMovement(debit, credit)) return false;
  const days = signedDayDiff(debit.booking_date, credit.booking_date);
  if (!Number.isFinite(days) || days < -1 || days > 3) return false;
  if (debit.currency.toUpperCase() === credit.currency.toUpperCase()) {
    return Math.abs(debit.amount + credit.amount) < 0.005;
  }
  if (!debit.base_currency || debit.base_currency.toUpperCase() !== credit.base_currency?.toUpperCase()) {
    return false;
  }
  const a = Math.abs(debit.amount_base ?? 0);
  const b = Math.abs(credit.amount_base ?? 0);
  if (!a || !b) return false;
  const hinted = [debit, credit].some(t => TRANSFER_HINTS.test([t.merchant_name, t.description].join(" ")));
  const sameBank = debit.connection_id === credit.connection_id && Math.abs(days) <= 1;
  return Math.abs(a - b) / Math.max(a, b) <= (hinted ? 0.035 : sameBank ? 0.03 : 0.015);
}

function automatic(t: Leg) {
  return t.categorized_by === "auto_transfer" && !t.user_locked && !t.has_split;
}

function available(t: Leg) {
  if (t.hidden || t.status !== "booked" || t.user_locked || t.has_split ||
      t.confirmed_once || t.cross_entity || (t.has_party && !t.target)) return false;
  if (t.transfer_pair_id) return automatic(t);
  if (t.categorized_by === "own_destination") return true;
  if (t.category && NON_TRANSFER_CATEGORIES.has(t.category.trim().toLowerCase())) return false;
  return !t.is_internal_transfer && !t.categorized_by && !t.category;
}

type Choice = { strength: number; partner: Leg | null };
function offer(choices: Map<string, Choice>, t: Leg, other: Leg, strength: number) {
  const current = choices.get(t.id);
  if (!current || current.strength < strength) choices.set(t.id, { strength, partner: other });
  else if (current.strength === strength) current.partner = null;
}

// Re-evaluate old automatic links as well as new rows. Keep stable links
// untouched, and never turn a stale pointer into permission to erase a user edit.
export function detectInternalTransfers(db: BankDatabase): { pairsMatched: number } {
  return db.transaction(() => {
    const rows = db.all<Leg>(
      `SELECT t.*, a.entity_id, a.connection_id, a.account_type, a.hidden, c.provider,
              p.fingerprint AS target, k.fingerprint AS own_key, p.cross_entity,
              (p.fingerprint IS NOT NULL OR p.conflict IS NOT NULL) AS has_party,
              (p.ownership='confirmed_once') AS confirmed_once,
              EXISTS (SELECT 1 FROM transaction_splits s WHERE s.transaction_id=t.id) AS has_split
       FROM transactions t JOIN accounts a ON a.id=t.account_id
       JOIN connections c ON c.id=a.connection_id
       LEFT JOIN transfer_identity p ON p.tx=t.id
       LEFT JOIN connected_iban k ON k.account_id=t.account_id
       WHERE t.transfer_pair_id IS NOT NULL OR
         (a.hidden=0 AND t.status='booked' AND t.user_locked=0
           AND (t.categorized_by IS NULL OR t.categorized_by='own_destination'))`
    );
    const byId = new Map(rows.map(t => [t.id, t]));
    const pinned = new Set<string>();
    for (const t of rows) {
      if (!t.transfer_pair_id) continue;
      const other = byId.get(t.transfer_pair_id);
      if (!other || other.transfer_pair_id !== t.id) continue;
      if (t.source === "cash" || other.source === "cash" ||
          (!automatic(t) && !automatic(other))) {
        pinned.add(t.id);
      } else if (!automatic(t) || !automatic(other)) {
        if (t.amount < 0 ? compatible(t, other) : compatible(other, t)) pinned.add(t.id);
      }
    }
    const candidates = rows.filter(t => !pinned.has(t.id) && available(t));
    const credits = new Map<number, Leg[]>();
    const day = (t: Leg) => Date.parse(t.booking_date + "T00:00:00Z") / 86400000;
    for (const t of candidates) {
      if (t.amount <= 0) continue;
      const key = day(t);
      const bucket = credits.get(key) ?? [];
      bucket.push(t);
      credits.set(key, bucket);
    }
    const choices = new Map<string, Choice>();
    for (const d of candidates) {
      if (d.amount >= 0) continue;
      const key = day(d);
      for (let offset = -1; offset <= 3; offset++) {
        for (const c of credits.get(key + offset) ?? []) {
          if (!compatible(d, c)) continue;
          const strength = Number(!!d.target) + Number(!!c.target);
          offer(choices, d, c, strength);
          offer(choices, c, d, strength);
        }
      }
    }

    const now = db.nowIso();
    const unlink = db.db.prepare(
      `UPDATE transactions SET transfer_pair_id=NULL, updated_at=? WHERE id=?`
    );
    const clear = db.db.prepare(
      `UPDATE transactions SET is_internal_transfer=0, transfer_pair_id=NULL,
       category=CASE WHEN category='Internal Transfer' THEN NULL ELSE category END,
       categorized_by=NULL, updated_at=? WHERE id=?`
    );
    const link = db.db.prepare(
      `UPDATE transactions SET is_internal_transfer=1, transfer_pair_id=?,
       category='Internal Transfer', categorized_by='auto_transfer', updated_at=? WHERE id=?`
    );
    let pairsMatched = 0;
    for (const t of rows) {
      if (pinned.has(t.id)) continue;
      const other = choices.get(t.id)?.partner;
      if (other && choices.get(other.id)?.partner === t) {
        if (t.transfer_pair_id === other.id && other.transfer_pair_id === t.id) continue;
        link.run(other.id, now, t.id);
        if (t.amount < 0) pairsMatched++;
      } else if (t.transfer_pair_id) {
        (automatic(t) ? clear : unlink).run(now, t.id);
      }
    }
    // A formerly paired debit can still be proven internal on its own.
    reconcileDestinations(db);
    return { pairsMatched };
  });
}
