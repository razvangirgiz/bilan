import { randomUUID } from "node:crypto";
import type { BankDatabase } from "../db/database.js";
import type { Party } from "../providers/party.js";

export function saveParty(db: BankDatabase, id: string, party?: Party) {
  if (!party) return;
  // Missing fields on a later page must not erase a known identifier.
  // Quarantine conflicting identities instead of silently reassigning a payment.
  const prev = db.get<Party>("SELECT * FROM transfer_parties WHERE tx=?", [id]);
  const conflict = prev?.conflict || party.conflict ||
    (prev?.fingerprint && party.fingerprint && prev.fingerprint !== party.fingerprint) ||
    (prev?.bank && party.bank && prev.bank !== party.bank);
  const bank = conflict ? null : party.bank ?? prev?.bank ?? null;
  const last4 = conflict ? null : party.last4 ?? prev?.last4 ?? null;
  const fingerprint = conflict ? null : party.fingerprint ?? prev?.fingerprint ?? null;
  if (prev && prev.bank === bank && prev.last4 === last4 && prev.fingerprint === fingerprint &&
      Boolean(prev.conflict) === Boolean(conflict)) return;
  db.run(`INSERT OR REPLACE INTO transfer_parties(tx,bank,last4,fingerprint,conflict)
          VALUES(?,?,?,?,?)`, [id, bank, last4, fingerprint, conflict ? 1 : 0]);
}

// Only modify our own flags. Never overwrite manual decisions, splits, or paired legs.
export function reconcileDestinations(db: BankDatabase, entity?: string) {
  const scope = entity ? " AND account_id IN (SELECT id FROM accounts WHERE entity_id=?)" : "";
  const args = entity ? [entity] : [];
  const eligible = `user_locked=0 AND transfer_pair_id IS NULL`;
  const owned = `id IN (SELECT tx FROM transfer_identity WHERE ownership IS NOT NULL)
    AND status='booked' AND account_id IN (SELECT id FROM accounts WHERE hidden=0)
    AND NOT EXISTS (SELECT 1 FROM transaction_splits s WHERE s.transaction_id=transactions.id)`;
  return db.transaction(() => {
    const cleared = db.run(`UPDATE transactions SET is_internal_transfer=0,
      categorized_by=NULL, updated_at=? WHERE categorized_by='own_destination'
      AND ` + eligible + ` AND NOT (` + owned + `)` + scope, [db.nowIso(), ...args]);
    const marked = db.run(`UPDATE transactions SET is_internal_transfer=1,
      categorized_by='own_destination', updated_at=? WHERE is_internal_transfer=0
      AND categorized_by IS NULL AND category IS NULL AND ` + eligible + ` AND ` + owned + scope,
      [db.nowIso(), ...args]);
    return { marked: Number(marked.changes), cleared: Number(cleared.changes) };
  });
}

export type DestinationAction = {
  action: "list" | "confirm_once" | "remember" | "forget" | "forget_once";
  transactionId?: string; label?: string; registrationId?: string; confirmed?: boolean;
};

export function manageDestinations(db: BankDatabase, entity: string, input: DestinationAction) {
  if (input.action === "list") {
    return {
      registrations: db.all("SELECT id, label, bank, last4 FROM own_destinations WHERE entity_id=?", [entity]),
      singlePayments: db.all(`SELECT s.tx, s.label FROM single_destinations s
        JOIN transactions t ON t.id=s.tx JOIN accounts a ON a.id=t.account_id
        WHERE s.entity_id=? AND a.entity_id=s.entity_id AND a.hidden=0`, [entity]),
    };
  }
  if (!input.confirmed) throw new Error("Explicit ownership confirmation required.");
  return db.transaction(() => {
    if (input.action === "forget") {
      const result = db.run("DELETE FROM own_destinations WHERE id=? AND entity_id=?",
        [input.registrationId ?? "", entity]);
      if (!result.changes) throw new Error("Unknown registration.");
    } else {
      const tx = input.transactionId ?? "";
      const row = db.get<{
        fingerprint: string | null; bank: string | null; last4: string | null;
        conflict: number | null; cross_entity: number | null; protected: number;
      }>(
        `SELECT p.fingerprint,p.bank,p.last4,p.conflict,p.cross_entity,
                (t.user_locked=1 OR t.category IS NOT NULL OR t.categorized_by IS NOT NULL
                 OR t.is_internal_transfer=1 OR t.transfer_pair_id IS NOT NULL
                 OR EXISTS (SELECT 1 FROM transaction_splits s WHERE s.transaction_id=t.id)) AS protected
         FROM transactions t JOIN accounts a ON a.id=t.account_id
         LEFT JOIN transfer_identity p ON p.tx=t.id
         WHERE t.id=? AND a.entity_id=? AND a.hidden=0 AND t.status='booked'
         AND t.amount<>0 AND t.source NOT LIKE 'cash%'`, [tx, entity]);
      if (!row) throw new Error("Select a visible booked bank transaction in this entity.");
      if (input.action === "forget_once") {
        db.run("DELETE FROM single_destinations WHERE tx=? AND entity_id=?", [tx, entity]);
      } else {
        if (row.cross_entity || row.protected) {
          throw new Error("Cannot confirm this transfer. Refresh and check its profile and classification.");
        }
        const label = input.label?.trim() ?? "";
        if (!/^[\p{L}0-9 ._-]{1,40}$/u.test(label) || /(?:[A-Z]{2}\d{2}[A-Z0-9]{11,30}|\d{5})/i.test(label.replace(/[\s._-]/g, ""))) {
          throw new Error("Give a short account nickname, never an IBAN or account number.");
        }
        if (input.action === "remember") {
          if (!row.fingerprint || row.conflict || !row.last4) {
            throw new Error("No reliable account identifier. Use confirm_once for this transaction only.");
          }
          db.run(`INSERT INTO own_destinations(id,entity_id,fingerprint,label,last4,bank)
            VALUES(?,?,?,?,?,?) ON CONFLICT(entity_id,fingerprint) DO UPDATE SET label=excluded.label`,
            [randomUUID(), entity, row.fingerprint, label, row.last4, row.bank]);
        } else if (input.action === "confirm_once") {
          db.run("INSERT OR REPLACE INTO single_destinations(tx,entity_id,label) VALUES(?,?,?)",
            [tx, entity, label]);
        }
      }
    }
    return reconcileDestinations(db, entity);
  });
}
