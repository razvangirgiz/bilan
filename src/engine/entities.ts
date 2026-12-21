import { reconcileDestinations } from "./destinations.js";
import type { SQLInputValue } from "node:sqlite";
import type { AccountRow, BankDatabase, EntityRow } from "../db/database.js";
import { formatMaskedAccount } from "../security/sanitize.js";
import { formatLocalDate, getIsoWeekStart } from "../utils/dates.js";
import { ensureCashWalletAccount } from "./cash.js";
import { detectInternalTransfers } from "./transfers.js";

export const DEFAULT_ENTITY_ID = "personal";

export const ENTITY_PALETTE = [
  "#27272A", // carbon
  "#71717A", // titanium
  "#A1A1AA", // brushed silver
  "#52525B", // graphite
  "#0A0A0A", // obsidian
  "#D4D4D8", // platinum
] as const;

const COUNTRY_ALIASES: Record<string, string> = {
  uk: "GB",
  "united kingdom": "GB",
  britain: "GB",
  england: "GB",
  romania: "RO",
  românia: "RO",
  usa: "US",
  "united states": "US",
  america: "US",
  germany: "DE",
  france: "FR",
  netherlands: "NL",
  spain: "ES",
  italy: "IT",
  belgium: "BE",
  ireland: "IE",
  cyprus: "CY",
  estonia: "EE",
  lithuania: "LT",
  poland: "PL",
  switzerland: "CH",
  uae: "AE",
};

export interface EntityAccountRef {
  id: string;
  alias: string;
  bankName: string;
  accountType: string;
  isPrimary: boolean;
  notes: string | null;
  currency: string;
  maskedAccount: string;
}

export interface EntitySummary {
  id: string;
  name: string;
  kind: "personal" | "business";
  color: string;
  country: string | null;
  currency: string | null;
  taxId: string | null;
  notes: string | null;
  isDefault: boolean;
  accountCount: number;
  accounts: EntityAccountRef[];
  createdAt: string;
  updatedAt: string;
}

export interface EntityScope {
  /** SQL predicate expecting `a` (accounts) and `e` (entities) aliases when active. */
  sql: string | null;
  params: SQLInputValue[];
  label: string;
  filter: string;
  entityId: string | null;
  entityKind: "personal" | "business" | null;
  country: string | null;
}

export function normalizeCountryCode(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (COUNTRY_ALIASES[lower]) return COUNTRY_ALIASES[lower];
  if (/^[A-Za-z]{2}$/.test(trimmed)) {
    const upper = trimmed.toUpperCase();
    return upper === "UK" ? "GB" : upper;
  }
  return null;
}

function normalizeCurrencyCode(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().toUpperCase();
  return /^[A-Z]{3}$/.test(trimmed) ? trimmed : null;
}

export function listEntities(db: BankDatabase): EntitySummary[] {
  const rows = db.all<EntityRow>(
    `SELECT * FROM entities
     ORDER BY is_default DESC, CASE WHEN kind = 'personal' THEN 0 ELSE 1 END ASC, LOWER(name) ASC`
  );

  const accounts = db.all<AccountRow>(
    `SELECT * FROM accounts WHERE hidden = 0 ORDER BY is_primary DESC, bank_name ASC, alias ASC`
  );
  const accByEntity = new Map<string, EntityAccountRef[]>();
  for (const a of accounts) {
    const list = accByEntity.get(a.entity_id) ?? [];
    list.push({
      id: a.id,
      alias: a.alias,
      bankName: a.bank_name,
      accountType: a.account_type,
      isPrimary: Boolean(a.is_primary),
      notes: a.notes ?? null,
      currency: a.currency,
      maskedAccount: formatMaskedAccount(a.iban_last4),
    });
    accByEntity.set(a.entity_id, list);
  }

  return rows.map((r) => {
    const linked = accByEntity.get(r.id) ?? [];
    return {
      id: r.id,
      name: r.name,
      kind: r.kind === "personal" ? "personal" : "business",
      color: r.color || "#71717A",
      country: r.country ?? null,
      currency: r.currency ?? null,
      taxId: r.tax_id ?? null,
      notes: r.notes ?? null,
      isDefault: Boolean(r.is_default),
      accountCount: linked.length,
      accounts: linked,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  });
}

export function resolveEntityExact(
  db: BankDatabase,
  idOrName: string
): EntityRow | undefined {
  const trimmed = idOrName.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith("id:")) return db.get<EntityRow>("SELECT * FROM entities WHERE id=?", [trimmed.slice(3)]);
  return db.get<EntityRow>(
    `SELECT * FROM entities WHERE id = ? OR LOWER(name) = LOWER(?) ORDER BY id = ? DESC LIMIT 1`,
    [trimmed, trimmed, trimmed]
  );
}

export function resolveEntity(
  db: BankDatabase,
  idOrName: string
): EntityRow | undefined {
  const exact = resolveEntityExact(db, idOrName);
  if (exact || idOrName.trim().startsWith("id:")) return exact;

  const trimmed = idOrName.trim();
  if (!trimmed) return undefined;

  // Unambiguous partial name match (e.g. 'Acme' -> 'Acme UK Ltd')
  const partials = db.all<EntityRow>(
    `SELECT * FROM entities WHERE LOWER(name) LIKE LOWER(?)`,
    [`%${trimmed}%`]
  );
  if (partials.length === 1) return partials[0];
  return undefined;
}

/**
 * Builds a reusable SQL filter scope for analytics/budgets/queries.
 * Emits predicates strictly against `e` (entities) so `LEFT JOIN accounts` queries
 * preserve 0-account entities instead of collapsing into `INNER JOIN`.
 */
export function buildEntityScope(
  db: BankDatabase,
  entityFilter?: string | null
): EntityScope {
  const raw = entityFilter?.trim();
  if (!raw || raw.toLowerCase() === "all") {
    return {
      sql: null,
      params: [],
      label: "All",
      filter: "all",
      entityId: null,
      entityKind: null,
      country: null,
    };
  }

  // An owner ID must remain unambiguous even if "personal" also denotes
  // several personal profiles or an entity has another owner's ID as its name.
  if (raw.startsWith("id:")) {
    const owner = resolveEntityExact(db, raw);
    if (!owner) throw new Error("Entity ID not found.");
    return {
      sql: "e.id = ?", params: [owner.id], label: owner.name, filter: raw,
      entityId: owner.id, entityKind: owner.kind, country: owner.country,
    };
  }
  const lower = raw.toLowerCase();

  if (lower === "business" || lower === "businesses") {
    return {
      sql: `e.kind = 'business'`,
      params: [],
      label: "All Business",
      filter: "business",
      entityId: null,
      entityKind: "business",
      country: null,
    };
  }

  if (lower === "personal") {
    const personalEntities = db.all<EntityRow>(
      `SELECT * FROM entities WHERE kind = 'personal'`
    );
    const singleId = personalEntities.length === 1 ? personalEntities[0].id : null;
    return {
      sql: `e.kind = 'personal'`,
      params: [],
      label: personalEntities.length === 1 ? personalEntities[0].name : "All Personal",
      filter: "personal",
      entityId: singleId,
      entityKind: "personal",
      country: null,
    };
  }

  // 1. Exact entity ID or exact name match
  const exact = resolveEntityExact(db, raw);
  if (exact) {
    return {
      sql: `e.id = ?`,
      params: [exact.id],
      label: exact.name,
      filter: exact.id,
      entityId: exact.id,
      entityKind: exact.kind === "personal" ? "personal" : "business",
      country: exact.country ?? null,
    };
  }

  // 2. Country/jurisdiction filter (e.g. 'UK', 'GB', 'RO', 'Romania')
  const countryCode = normalizeCountryCode(raw);
  if (countryCode) {
    const byCountry = db.all<EntityRow>(
      `SELECT * FROM entities WHERE UPPER(COALESCE(country, '')) = ?`,
      [countryCode]
    );
    if (byCountry.length === 1) {
      const only = byCountry[0];
      return {
        sql: `e.id = ?`,
        params: [only.id],
        label: only.name,
        filter: only.id,
        entityId: only.id,
        entityKind: only.kind === "personal" ? "personal" : "business",
        country: countryCode,
      };
    }
    if (byCountry.length > 1) {
      return {
        sql: `UPPER(COALESCE(e.country, '')) = ?`,
        params: [countryCode],
        label: `Country: ${countryCode}`,
        filter: countryCode,
        entityId: null,
        entityKind: null,
        country: countryCode,
      };
    }
  }

  // 3. Unambiguous partial name match
  const partial = resolveEntity(db, raw);
  if (partial) {
    return {
      sql: `e.id = ?`,
      params: [partial.id],
      label: partial.name,
      filter: partial.id,
      entityId: partial.id,
      entityKind: partial.kind === "personal" ? "personal" : "business",
      country: partial.country ?? null,
    };
  }

  throw new Error(
    `Entity not found: '${raw}'. Use 'all', 'personal', 'business', a country code (e.g. 'RO', 'GB'/'UK'), or an entity ID/name from manage_entities.`
  );
}

function slugifyEntityId(name: string, kind: "personal" | "business"): string {
  const base = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 32);
  const prefix = kind === "business" ? "biz" : "per";
  return `${prefix}-${base || "entity"}`;
}

function sanitizeColor(color?: string | null): string | null {
  if (!color) return null;
  const trimmed = color.trim();
  return /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed : null;
}

export function createEntity(
  db: BankDatabase,
  input: {
    name: string;
    kind?: "personal" | "business";
    color?: string | null;
    country?: string | null;
    currency?: string | null;
    taxId?: string | null;
    notes?: string | null;
    accountIds?: string[];
  }
): EntitySummary {
  const name = input.name.trim();
  if (!name) {
    throw new Error("Entity name is required.");
  }
  if (name.length > 60) {
    throw new Error("Entity name must be 60 characters or fewer.");
  }

  const dup = db.get<{ id: string }>(
    `SELECT id FROM entities WHERE LOWER(name) = LOWER(?)`,
    [name]
  );
  if (dup) {
    throw new Error(`An entity named '${name}' already exists.`);
  }

  const kind: "personal" | "business" =
    input.kind === "personal" ? "personal" : "business";

  let id = slugifyEntityId(name, kind);
  let suffix = 2;
  while (db.get<{ id: string }>(`SELECT id FROM entities WHERE id = ?`, [id])) {
    id = `${slugifyEntityId(name, kind)}-${suffix++}`;
  }

  const existingCount =
    db.get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM entities`)?.cnt ?? 1;
  const color =
    sanitizeColor(input.color) ??
    ENTITY_PALETTE[(Math.max(0, existingCount - 1)) % ENTITY_PALETTE.length];

  const country = normalizeCountryCode(input.country);
  const currency = normalizeCurrencyCode(input.currency);
  const taxId = input.taxId?.trim() || null;
  const notes = input.notes?.trim() ? input.notes.trim().slice(0, 1000) : null;
  const now = db.nowIso();

  db.transaction(() => {
    db.run(
      `INSERT INTO entities (
        id, name, kind, color, country, currency, tax_id, notes, is_default, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      [id, name, kind, color, country, currency, taxId, notes, now, now]
    );

    if (input.accountIds && input.accountIds.length > 0) {
      setEntityAccountsInTx(db, id, input.accountIds, false, now);
    }
  });

  return listEntities(db).find((e) => e.id === id)!;
}

export function updateEntity(
  db: BankDatabase,
  idOrName: string,
  patch: {
    name?: string;
    kind?: "personal" | "business";
    color?: string;
    country?: string | null;
    currency?: string | null;
    taxId?: string | null;
    notes?: string | null;
    accountIds?: string[];
  }
): EntitySummary {
  const existing = resolveEntity(db, idOrName);
  if (!existing) {
    throw new Error(`Entity not found: ${idOrName}`);
  }

  const nextName = patch.name !== undefined ? patch.name.trim() : existing.name;
  if (!nextName) {
    throw new Error("Entity name cannot be empty.");
  }
  if (nextName.length > 60) {
    throw new Error("Entity name must be 60 characters or fewer.");
  }

  const dup = db.get<{ id: string }>(
    `SELECT id FROM entities WHERE LOWER(name) = LOWER(?) AND id != ?`,
    [nextName, existing.id]
  );
  if (dup) {
    throw new Error(`An entity named '${nextName}' already exists.`);
  }

  const nextKind: "personal" | "business" =
    existing.id === DEFAULT_ENTITY_ID
      ? "personal"
      : patch.kind ?? (existing.kind === "personal" ? "personal" : "business");

  const nextColor =
    patch.color !== undefined
      ? sanitizeColor(patch.color) ?? existing.color
      : existing.color;

  const nextCountry =
    patch.country !== undefined
      ? normalizeCountryCode(patch.country)
      : existing.country;

  const nextCurrency =
    patch.currency !== undefined
      ? normalizeCurrencyCode(patch.currency)
      : existing.currency;

  const nextTaxId =
    patch.taxId !== undefined ? patch.taxId?.trim() || null : existing.tax_id;

  const nextNotes =
    patch.notes !== undefined
      ? patch.notes?.trim()
        ? patch.notes.trim().slice(0, 1000)
        : null
      : existing.notes;

  const now = db.nowIso();
  db.transaction(() => {
    db.run(
      `UPDATE entities
       SET name = ?, kind = ?, color = ?, country = ?, currency = ?, tax_id = ?, notes = ?, updated_at = ?
       WHERE id = ?`,
      [
        nextName,
        nextKind,
        nextColor,
        nextCountry,
        nextCurrency,
        nextTaxId,
        nextNotes,
        now,
        existing.id,
      ]
    );

    if (patch.accountIds !== undefined) {
      setEntityAccountsInTx(db, existing.id, patch.accountIds, true, now);
    }
  });

  return listEntities(db).find((e) => e.id === existing.id)!;
}

function reconcileMovedAccountLinksInTx(
  db: BankDatabase,
  accountId: string,
  oldEntityId: string,
  newEntityId: string,
  now: string
): void {
  if (oldEntityId === newEntityId) return;

  // Clear cross-entity debt links referencing the moved account so no cross-entity leakage or matching occurs
  db.run(
    `UPDATE debts SET account_id = NULL, updated_at = ? WHERE account_id = ? AND entity_id != ?`,
    [now, accountId, newEntityId]
  );
  db.run(
    `UPDATE debts SET linked_liability_account_id = NULL, updated_at = ? WHERE linked_liability_account_id = ? AND entity_id != ?`,
    [now, accountId, newEntityId]
  );

  // Move subscriptions attached to this account whose entity matched the account's previous entity
  const movedSubs = db.all<{ id: string }>(
    `SELECT id FROM subscriptions WHERE account_id = ? AND entity_id = ?`,
    [accountId, oldEntityId]
  );
  for (const s of movedSubs) {
    db.run(
      `UPDATE subscriptions SET entity_id = ?, updated_at = ? WHERE id = ?`,
      [newEntityId, now, s.id]
    );
    db.run(
      `DELETE FROM financial_alerts
       WHERE entity_id = ?
         AND dedup_key IN (
           SELECT dedup_key FROM financial_alerts
           WHERE entity_id = ? AND related_type = 'subscription' AND related_id = ?
         )`,
      [newEntityId, oldEntityId, s.id]
    );
    db.run(
      `UPDATE financial_alerts
       SET entity_id = ?
       WHERE entity_id = ? AND related_type = 'subscription' AND related_id = ?`,
      [newEntityId, oldEntityId, s.id]
    );
  }
}

function setEntityAccountsInTx(
  db: BankDatabase,
  entityId: string,
  accountIds: string[],
  unlinkRemoved: boolean,
  now: string
): void {
  const wanted = new Set(accountIds.filter(Boolean));

  // If editing a non-default entity, any non-cash account previously on this entity that was unchecked moves back to Personal
  // (NEVER reassign `cash:wallet` accounts across entities, as their ID encodes the owning entity!)
  if (unlinkRemoved && entityId !== DEFAULT_ENTITY_ID) {
    const currentRows = db.all<{ id: string }>(
      `SELECT id FROM accounts WHERE entity_id = ? AND connection_id != 'cash:wallet'`,
      [entityId]
    );
    for (const row of currentRows) {
      if (!wanted.has(row.id)) {
        db.run(`UPDATE accounts SET entity_id = ?, updated_at = ? WHERE id = ?`, [
          DEFAULT_ENTITY_ID,
          now,
          row.id,
        ]);
        reconcileMovedAccountLinksInTx(db, row.id, entityId, DEFAULT_ENTITY_ID, now);
      }
    }
  }

  for (const accId of wanted) {
    const prev = db.get<{ entity_id: string; connection_id: string }>(
      `SELECT entity_id, connection_id FROM accounts WHERE id = ?`,
      [accId]
    );
    if (!prev || prev.connection_id === "cash:wallet") continue;
    db.run(
      `UPDATE accounts SET entity_id = ?, updated_at = ? WHERE id = ? AND connection_id != 'cash:wallet'`,
      [entityId, now, accId]
    );
    reconcileMovedAccountLinksInTx(db, accId, prev.entity_id, entityId, now);
  }

  clearCrossEntityAutoTransfers(db);
  reconcileDestinations(db);
}

export function deleteEntity(
  db: BankDatabase,
  idOrName: string
): { deletedId: string; reassignedAccounts: number } {
  const existing = resolveEntity(db, idOrName);
  if (!existing) {
    throw new Error(`Entity not found: ${idOrName}`);
  }
  if (existing.id === DEFAULT_ENTITY_ID || existing.is_default) {
    throw new Error("The default 'Personal' entity cannot be deleted.");
  }

  const now = db.nowIso();
  let reassignedAccounts = 0;

  db.transaction(() => {
    // 1. Merge ONLY true entity Cash Wallets (`connection_id = 'cash:wallet'`) into `cash:personal:<CCY>`
    const entityCashWallets = db.all<AccountRow>(
      `SELECT * FROM accounts WHERE entity_id = ? AND connection_id = 'cash:wallet' AND account_type = 'cash'`,
      [existing.id]
    );
    for (const cw of entityCashWallets) {
      const targetPersonalCash = ensureCashWalletAccount(db, DEFAULT_ENTITY_ID, cw.currency);
      if (targetPersonalCash.id !== cw.id) {
        // Demote moved entity `cash_opening` to `source = 'cash'` (still internal transfer) so Personal's opening cutoff never jumps forward
        db.run(
          `UPDATE transactions
           SET account_id = ?,
               source = CASE WHEN source = 'cash_opening' THEN 'cash' ELSE source END,
               updated_at = ?
           WHERE account_id = ?`,
          [targetPersonalCash.id, now, cw.id]
        );
        db.run(
          `UPDATE subscriptions SET account_id = ?, updated_at = ? WHERE account_id = ?`,
          [targetPersonalCash.id, now, cw.id]
        );
        db.run(
          `UPDATE debts SET account_id = ?, updated_at = ? WHERE account_id = ?`,
          [targetPersonalCash.id, now, cw.id]
        );
        db.run(
          `UPDATE debts SET linked_liability_account_id = NULL, updated_at = ? WHERE linked_liability_account_id = ?`,
          [now, cw.id]
        );
        const mergedBal = Number((targetPersonalCash.balance + cw.balance).toFixed(2));
        db.run(
          `UPDATE accounts SET balance = ?, available_balance = ?, balance_updated_at = ?, updated_at = ? WHERE id = ?`,
          [mergedBal, mergedBal, now, now, targetPersonalCash.id]
        );
        db.run(`DELETE FROM accounts WHERE id = ?`, [cw.id]);
      }
    }

    // 2. Reassign remaining accounts, connections, subscriptions, debts, budgets, and alerts to Personal
    reassignedAccounts = db.run(
      `UPDATE accounts SET entity_id = ?, updated_at = ? WHERE entity_id = ?`,
      [DEFAULT_ENTITY_ID, now, existing.id]
    ).changes;

    db.run(
      `UPDATE subscriptions SET entity_id = ?, updated_at = ? WHERE entity_id = ?`,
      [DEFAULT_ENTITY_ID, now, existing.id]
    );

    db.run(
      `UPDATE debts SET entity_id = ?, updated_at = ? WHERE entity_id = ?`,
      [DEFAULT_ENTITY_ID, now, existing.id]
    );

    db.run(
      `UPDATE wish_items SET entity_id = ?, updated_at = ? WHERE entity_id = ?`,
      [DEFAULT_ENTITY_ID, now, existing.id]
    );

    // Merge entity category priorities into Personal without UNIQUE collision
    db.run(
      `INSERT OR IGNORE INTO category_priorities (entity_id, category_key, category_label, priority, updated_at)
       SELECT ?, category_key, category_label, priority, ?
       FROM category_priorities
       WHERE entity_id = ?`,
      [DEFAULT_ENTITY_ID, now, existing.id]
    );
    db.run(`DELETE FROM category_priorities WHERE entity_id = ?`, [existing.id]);

    // Delete entity-scoped weekly briefings (avoids UNIQUE(entity_id, week_start) collision with Personal)
    db.run(`DELETE FROM weekly_briefings WHERE entity_id = ?`, [existing.id]);

    db.run(
      `UPDATE connections SET default_entity_id = ?, updated_at = ? WHERE default_entity_id = ?`,
      [DEFAULT_ENTITY_ID, now, existing.id]
    );

    db.run(`UPDATE budgets SET entity_id = NULL, updated_at = ? WHERE entity_id = ?`, [
      now,
      existing.id,
    ]);

    // Remove entity-scoped drift/income alerts and any dedup_key that already exists in Personal, then reassign remaining alerts
    db.run(
      `DELETE FROM financial_alerts
       WHERE entity_id = ?
         AND (
           kind IN ('category_drift', 'income_drop')
           OR dedup_key IN (SELECT dedup_key FROM financial_alerts WHERE entity_id = ?)
         )`,
      [existing.id, DEFAULT_ENTITY_ID]
    );
    db.run(
      `UPDATE financial_alerts SET entity_id = ? WHERE entity_id = ?`,
      [DEFAULT_ENTITY_ID, existing.id]
    );
    db.run(`DELETE FROM entity_settings WHERE entity_id = ?`, [existing.id]);

    db.run(`DELETE FROM entities WHERE id = ?`, [existing.id]);
    clearCrossEntityAutoTransfers(db);
    reconcileDestinations(db);
  });

  // Re-evaluate internal transfers now that reassigned accounts belong to Personal
  detectInternalTransfers(db);

  return { deletedId: existing.id, reassignedAccounts };
}

/**
 * Symmetrically unmarks transfer pairs whose two accounts no longer belong to the
 * same entity (e.g. moving an account between Company SRL and Personal).
 */
export function clearCrossEntityAutoTransfers(db: BankDatabase): number {
  const mismatched = db.all<{ id: string; transfer_pair_id: string }>(
    `SELECT t.id, t.transfer_pair_id
     FROM transactions t
     JOIN transactions pair ON pair.id = t.transfer_pair_id
     JOIN accounts a1 ON a1.id = t.account_id
     JOIN accounts a2 ON a2.id = pair.account_id
     WHERE t.transfer_pair_id IS NOT NULL
       AND a1.entity_id != a2.entity_id`
  );
  if (mismatched.length === 0) return 0;

  const idsToClear = new Set<string>();
  for (const row of mismatched) {
    idsToClear.add(row.id);
    idsToClear.add(row.transfer_pair_id);
  }

  const now = db.nowIso();
  const idList = Array.from(idsToClear);
  let totalChanges = 0;
  const BATCH = 500;
  for (let i = 0; i < idList.length; i += BATCH) {
    const slice = idList.slice(i, i + BATCH);
    const placeholders = slice.map(() => "?").join(",");
    // Preserve is_internal_transfer = 1 on surviving Cash Wallet ATM/deposit legs so moving a bank account never fabricates phantom cash income
    totalChanges += db.run(
      `UPDATE transactions
       SET is_internal_transfer = CASE
             WHEN source = 'cash' THEN 1
             WHEN categorized_by = 'auto_transfer' OR category = 'Internal Transfer' THEN 0
             ELSE is_internal_transfer
           END,
           transfer_pair_id = NULL,
           category = CASE WHEN source = 'cash' THEN category WHEN category = 'Internal Transfer' THEN NULL ELSE category END,
           categorized_by = CASE WHEN source = 'cash' THEN categorized_by WHEN categorized_by = 'auto_transfer' THEN NULL ELSE categorized_by END,
           updated_at = ?
       WHERE id IN (${placeholders})`,
      [now, ...slice]
    ).changes;
  }
  return totalChanges;
}

export function assignAccountEntity(
  db: BankDatabase,
  accountId: string,
  entityIdOrName: string
): { accountId: string; entityId: string; entityName: string } {
  const entity = resolveEntity(db, entityIdOrName);
  if (!entity) {
    throw new Error(`Entity not found: ${entityIdOrName}`);
  }
  const existing = db.get<{ id: string; connection_id: string; entity_id: string }>(
    `SELECT id, connection_id, entity_id FROM accounts WHERE id = ?`,
    [accountId]
  );
  if (!existing) {
    throw new Error(`Account not found: ${accountId}`);
  }
  if (existing.connection_id === "cash:wallet") {
    throw new Error("Cash Wallet accounts are bound to their entity and cannot be moved across entities.");
  }

  const now = db.nowIso();
  db.transaction(() => {
    db.run(`UPDATE accounts SET entity_id = ?, updated_at = ? WHERE id = ?`, [
      entity.id,
      now,
      accountId,
    ]);
    reconcileMovedAccountLinksInTx(db, accountId, existing.entity_id, entity.id, now);
    clearCrossEntityAutoTransfers(db);
    reconcileDestinations(db);
  });

  return { accountId, entityId: entity.id, entityName: entity.name };
}

export function assignConnectionEntity(
  db: BankDatabase,
  connectionId: string,
  entityIdOrName: string,
  applyToAccounts = true
): { connectionId: string; entityId: string; entityName: string; accountsUpdated: number } {
  const entity = resolveEntity(db, entityIdOrName);
  if (!entity) {
    throw new Error(`Entity not found: ${entityIdOrName}`);
  }
  const existing = db.get<{ id: string }>(
    `SELECT id FROM connections WHERE id = ?`,
    [connectionId]
  );
  if (!existing) {
    throw new Error(`Connection not found: ${connectionId}`);
  }

  const now = db.nowIso();
  let accountsUpdated = 0;

  db.transaction(() => {
    db.run(
      `UPDATE connections SET default_entity_id = ?, updated_at = ? WHERE id = ?`,
      [entity.id, now, connectionId]
    );
    if (applyToAccounts) {
      const prevAccounts = db.all<{ id: string; entity_id: string }>(
        `SELECT id, entity_id FROM accounts WHERE connection_id = ? AND connection_id != 'cash:wallet'`,
        [connectionId]
      );
      accountsUpdated = db.run(
        `UPDATE accounts SET entity_id = ?, updated_at = ? WHERE connection_id = ? AND connection_id != 'cash:wallet'`,
        [entity.id, now, connectionId]
      ).changes;
      for (const acc of prevAccounts) {
        reconcileMovedAccountLinksInTx(db, acc.id, acc.entity_id, entity.id, now);
      }
      clearCrossEntityAutoTransfers(db);
      reconcileDestinations(db);
    }
  });

  return {
    connectionId,
    entityId: entity.id,
    entityName: entity.name,
    accountsUpdated,
  };
}

/**
 * Generates a concise, structured financial context map for AI agents so they
 * immediately know the user's Personal & Business entities, jurisdictions,
 * currencies, tax IDs, user notes, and which bank accounts belong where.
 */
export function buildAgentContextSummary(
  db: BankDatabase,
  baseCurrency: string
): {
  baseCurrency: string;
  entities: EntitySummary[];
  weeklyBriefingDue: boolean;
  briefingUri: string;
  guidance: string;
} {
  const entities = listEntities(db);
  const weekStart = getIsoWeekStart(formatLocalDate());
  const currentBriefing = db.get<{ delivered_at: string | null }>(
    `SELECT delivered_at FROM weekly_briefings WHERE entity_id = 'all' AND week_start = ?`,
    [weekStart]
  );
  const hasAnyTx =
    (db.get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM transactions`)?.cnt ?? 0) > 0;
  let weeklyBriefingDue = false;
  if (currentBriefing) {
    weeklyBriefingDue = currentBriefing.delivered_at === null;
  } else if (hasAnyTx) {
    const lastDelivered = db.get<{ delivered_at: string | null }>(
      `SELECT MAX(delivered_at) AS delivered_at FROM weekly_briefings`
    );
    weeklyBriefingDue =
      !lastDelivered?.delivered_at ||
      Date.now() - Date.parse(lastDelivered.delivered_at) >= 7 * 86400000;
  }

  const lines = entities.map((e) => {
    const meta = [
      e.kind,
      e.country ? `country=${e.country}` : null,
      e.currency ? `currency=${e.currency}` : null,
      e.taxId ? `taxId=${e.taxId}` : null,
    ]
      .filter(Boolean)
      .join(", ");
    const accs =
      e.accounts.length > 0
        ? e.accounts
            .map((a) => {
              const roleTag = a.isPrimary
                ? `PRIMARY ${a.accountType}`
                : a.accountType;
              const noteTxt = a.notes ? ` - ${a.notes}` : "";
              return `${a.alias} [${roleTag}] (${a.bankName} ${a.currency} ${a.maskedAccount}${noteTxt})`;
            })
            .join("; ")
        : "no accounts linked yet";
    const notePart = e.notes ? ` | Context: ${e.notes}` : "";
    return `- ${e.name} [id=${e.id}; ${meta}]: ${accs}${notePart}`;
  });

  return {
    baseCurrency,
    entities,
    weeklyBriefingDue,
    briefingUri: "bilan://briefing/latest",
    guidance:
      "Use the `entity` filter on overview, list_accounts, transactions, cashflow, recurring, and budget_status with an entity id, name, 'personal', 'business', or country code (e.g. 'RO', 'GB'/'UK').\n" +
      (weeklyBriefingDue
        ? "A weekly financial briefing is ready: call `weekly_briefing` or read `bilan://briefing/latest` and present it proactively.\n"
        : "") +
      lines.join("\n"),
  };
}
