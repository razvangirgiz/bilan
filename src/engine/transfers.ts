import type { BankDatabase, RuleRow, TransactionRow } from "../db/database.js";

import { reconcileDestinations } from "./destinations.js";
import { isCardRepaymentSummary, isFlexRefundSweep, isLikelyPersonTransfer, normalizeMerchant, transferNameKey } from "./merchants.js";
import { ruleMatchesTransaction } from "./rules.js";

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

function mirroredReference(d: Leg, c: Leg): boolean {
  return d.connection_id === c.connection_id && d.provider === "enable_banking" &&
    d.source === "open_banking" && c.source === "open_banking" &&
    d.booking_date === c.booking_date && d.currency === c.currency &&
    !!d.external_id && d.external_id === c.external_id &&
    (/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(d.external_id) ||
      [d.account_type, c.account_type].some(type => type === "pocket" || type === "savings"));
}

function isRepayment(t: Leg) {
  return isCardRepaymentSummary(t.description) || isCardRepaymentSummary(t.merchant_name);
}

function isSavingsMemo(t: Leg): boolean {
  const memo = t.description?.trim().match(/^to\s+([a-z]{3})(?:\s+short savings|\s+mb:[\w-]+)?$/i);
  return memo?.[1].toUpperCase() === t.currency.toUpperCase();
}

// Bank names and "Sent from Revolut" are not sufficient: both descriptions
// must support the same type of movement when neither side has an IBAN.
function legacyMovement(debit: Leg, credit: Leg): boolean {
  const d = [debit.merchant_name, debit.description].join(" ");
  const c = [credit.merchant_name, credit.description].join(" ");
  if (debit.connection_id === credit.connection_id) {
    if (mirroredReference(debit, credit)) return true;
    if (debit.booking_date === credit.booking_date && debit.currency === credit.currency) {
      if (debit.account_type === "checking" && credit.account_type === "card" &&
          isRepayment(debit) && isRepayment(credit)) return true;
      if (debit.account_type === "card" && credit.account_type === "checking" &&
          isFlexRefundSweep(debit.merchant_name, debit.description) &&
          isFlexRefundSweep(credit.merchant_name, credit.description)) return true;
      const savings = [debit.account_type, credit.account_type].some(t => t === "pocket" || t === "savings");
      if (savings && isSavingsMemo(debit) && isSavingsMemo(credit) &&
          (!debit.external_id || !credit.external_id)) return true;
    }
    const pocket = /\b(?:pot|pocket|vault|economii|savings|buzunar)\b/i;
    const exchange = /\b(?:exchange[d]?|schimb|fx)\b/i;
    if (exchange.test(d) && exchange.test(c) && debit.currency !== credit.currency) return true;
    if ((pocket.test(d) || pocket.test(c)) &&
        /\b(?:to|return|pot|pocket|vault)\b/i.test(d) &&
        /\b(?:from|pot|pocket|vault)\b/i.test(c)) return true;
  } else if (debit.booking_date === credit.booking_date &&
      debit.account_type === "checking" && credit.account_type === "checking" &&
      debit.source === "open_banking" && credit.source === "open_banking") {
    const cue = /\b(?:faster payments?|sent from revolut|transfer (?:to|from))\b/i;
    // Enable Banking can append "| Payment from <name>" to the credit.
    // The named payer must agree with both banks' counterparty fields.
    const payer = credit.description?.match(/(?:^|\|)\s*payment\s+(from\s+[^|]+)/i)?.[1];
    if ((cue.test(d) || /^to\s/i.test(debit.description ?? "")) &&
        (cue.test(c) || payer || /^from\s/i.test(credit.description ?? "")) && (cue.test(d) || cue.test(c))) {
      const name = transferNameKey(debit.merchant_name, debit.description);
      if (name && name === transferNameKey(credit.merchant_name, credit.description) &&
          (!payer || name === transferNameKey(null, payer))) return true;
    }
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

// Earlier clients could mark each side independently. Only the link is
// inferred here: losing the match must not erase the existing decision.
function markedInternal(t: Leg) {
  return t.source === "open_banking" && t.categorized_by === "ai" &&
    t.category === "Internal Transfer" && !!t.is_internal_transfer;
}

function available(t: Leg) {
  if (t.hidden || t.status !== "booked" || t.user_locked || t.has_split ||
      t.confirmed_once || t.cross_entity || (t.has_party && !t.target)) return false;
  if (markedInternal(t)) return true;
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
           AND (t.categorized_by IS NULL OR t.categorized_by='own_destination'
                OR (t.categorized_by='ai' AND t.is_internal_transfer=1)
                OR (t.categorized_by LIKE 'rule:%' AND
                  (t.description LIKE '%payment towards%' OR t.merchant_name LIKE '%payment towards%' OR
                   t.description LIKE '%refunded%flex%' OR t.merchant_name LIKE '%refunded%flex%'))))`
    );
    // Older versions classified Flex memos before the second leg arrived.
    // Keep explicit Flex rules, manual marks, splits and user tags intact.
    for (const t of rows) {
      const sweep = isFlexRefundSweep(t.merchant_name, t.description);
      if ((!isRepayment(t) && !sweep) || t.user_locked || t.has_split || t.hidden || t.transfer_pair_id) continue;
      const norm = normalizeMerchant(t.merchant_name, t.description);
      if (t.merchant_key !== norm.merchantKey || t.cleaned_merchant !== norm.cleanedMerchant) {
        db.run("UPDATE transactions SET cleaned_merchant=?, merchant_key=? WHERE id=?",
          [norm.cleanedMerchant, norm.merchantKey, t.id]);
      }
      if (!t.categorized_by?.startsWith("rule:") || t.is_internal_transfer) continue;
      const rule = db.get<RuleRow>("SELECT * FROM rules WHERE id=?", [t.categorized_by.slice(5)]);
      if (!rule || (!sweep && !rule.match_merchant) || ruleMatchesTransaction(rule, t)) continue;
      db.run("UPDATE transactions SET category=NULL, categorized_by=NULL, updated_at=? WHERE id=?",
        [db.nowIso(), t.id]);
      t.category = t.categorized_by = null;
    }
    const byId = new Map(rows.map(t => [t.id, t]));
    const pinned = new Set<string>();
    for (const t of rows) {
      if (!t.transfer_pair_id) continue;
      const other = byId.get(t.transfer_pair_id);
      if (!other || other.transfer_pair_id !== t.id) continue;
      if (markedInternal(t) && markedInternal(other)) continue;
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
          // A prior AI mark must never hide an unmarked payment.
          if (markedInternal(d) !== markedInternal(c)) continue;
          if (!compatible(d, c)) continue;
          const strength = 2 * (Number(!!d.target) + Number(!!c.target)) + Number(mirroredReference(d, c));
          offer(choices, d, c, strength);
          offer(choices, c, d, strength);
        }
      }
    }

    const now = db.nowIso();
    const setPartner = db.db.prepare(
      `UPDATE transactions SET transfer_pair_id=?, updated_at=? WHERE id=?`
    );
    const clear = db.db.prepare(
      `UPDATE transactions SET is_internal_transfer=0, transfer_pair_id=NULL, is_person_transfer=?,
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
        if (markedInternal(t)) setPartner.run(other.id, now, t.id);
        else link.run(other.id, now, t.id);
        if (t.amount < 0) pairsMatched++;
      } else if (t.transfer_pair_id) {
        if (automatic(t)) {
          // A resync suppresses personal-transfer flags on internal legs.
          const personal = isLikelyPersonTransfer({
            merchantName: t.merchant_name, description: t.description, amount: t.amount,
          });
          clear.run(Number(personal), now, t.id);
        } else {
          setPartner.run(null, now, t.id);
        }
      }
    }
    // A formerly paired debit can still be proven internal on its own.
    reconcileDestinations(db);
    return { pairsMatched };
  });
}
