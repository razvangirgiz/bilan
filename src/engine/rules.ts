import type { BankDatabase, RuleRow, TransactionRow } from "../db/database.js";

export interface RuleInput {
  name: string;
  priority?: number;
  enabled?: boolean;
  matchMerchant?: string | null;
  matchDescription?: string | null;
  matchAccountId?: string | null;
  matchDirection?: "debit" | "credit" | "any";
  minAmount?: number | null;
  maxAmount?: number | null;
  setCategory?: string | null;
  addTags?: string[];
  setInternalTransfer?: boolean | null;
}

const STARTER_RULES: RuleInput[] = [
  {
    name: "Groceries (RO & UK)",
    priority: 10,
    matchMerchant: "/mega\\s*image|kaufland|lidl|carrefour|auchan|profi|penny|selgros|freshful|sezamo|tesco|sainsbury|waitrose|aldi|marks\\s*&\\s*spencer|m&s\\s*simply/i",
    matchDirection: "debit",
    setCategory: "Groceries",
    addTags: ["essentials"],
  },
  {
    name: "Dining & Food Delivery",
    priority: 20,
    matchMerchant: "/glovo|bolt\\s*food|tazz|wolt|deliveroo|uber\\s*eats|pret\\s*a\\s*manger|starbucks|mccafe|mcdonald|kfc|origo/i",
    matchDirection: "debit",
    setCategory: "Dining & Coffee",
  },
  {
    name: "Transport & Fuel",
    priority: 25,
    matchMerchant: "/bolt\\.eu|uber(?!\\s*eats)|tfl|metrorex|stb|omv|petrom|rompetrol|mol\\s*romania|lukoil|socar|cfr/i",
    matchDirection: "debit",
    setCategory: "Transport",
  },
  {
    name: "Housing & Rent",
    priority: 15,
    matchDescription: "/chirie|rent|intretinere|asociatia\\s*de\\s*proprietari/i",
    matchDirection: "debit",
    setCategory: "Housing",
    addTags: ["fixed"],
  },
  {
    name: "Utilities & Telecom",
    priority: 20,
    matchMerchant: "/engie|enel|ppc\\s*energie|hidroelectrica|electrica|e\\.on|apa\\s*nova|digi|orange|vodafone|telekom|giffgaff|ee\\s*limited/i",
    matchDirection: "debit",
    setCategory: "Utilities & Telecom",
    addTags: ["fixed", "utilities"],
  },
  {
    name: "Subscriptions & Cloud",
    priority: 20,
    matchMerchant: "/netflix|spotify|openai|chatgpt|anthropic|claude|apple\\.com|icloud|youtube|amazon\\s*prime|amazon\\s*web\\s*services|aws|github|notion|figma|adobe|dropbox/i",
    matchDirection: "debit",
    setCategory: "Subscriptions & Software",
    addTags: ["subscription"],
  },
  {
    name: "Travel & Flights",
    priority: 30,
    matchMerchant: "/wizz\\s*air|ryanair|tarom|lufthansa|british\\s*airways|booking\\.com|airbnb|expedia/i",
    matchDirection: "debit",
    setCategory: "Travel",
  },
  {
    name: "Shopping & Electronics",
    priority: 35,
    matchMerchant: "/emag|altex|flanco|pc\\s*garage|amazon(?!\\s*web|\\s*prime)|ikea|dedeman|zara|h&m|decathlon/i",
    matchDirection: "debit",
    setCategory: "Shopping",
  },
  {
    name: "Health & Pharmacy",
    priority: 30,
    matchMerchant: "/catena|dr\\.?\\s*max|sensiblu|help\\s*net|farmacia\\s*tei|regina\\s*maria|medlife|sanador|boots/i",
    matchDirection: "debit",
    setCategory: "Health",
  },
  {
    name: "Salary & Consulting Income",
    priority: 15,
    matchDescription: "/salariu|salary|payroll|retainer|consulting|invoice|dividende/i",
    matchDirection: "credit",
    setCategory: "Income",
    addTags: ["income"],
  },
];

const MAX_REGEX_LENGTH = 260;

/**
 * Static safety guard rejecting catastrophic-backtracking (ReDoS) regex shapes
 * such as nested quantifiers `(a+)+`, `(\w*)*`, `(a|a)+`, or backreferences.
 */
export function isSafeRegexBody(body: string): boolean {
  if (body.length === 0 || body.length > MAX_REGEX_LENGTH) return false;
  // Reject backreferences (\1 .. \9)
  if (/\\[1-9]/.test(body)) return false;
  // Reject nested quantifiers inside a quantified group, e.g. (a+)+, (a+b)+, (a*){2,}, (a|b+)*
  if (/\([^)]*[+*][^)]*\)\s*[+*{]/.test(body)) return false;
  if (/\([^)]*\{[0-9,]+\}[^)]*\)\s*[+*{]/.test(body)) return false;
  // Reject adjacent quantifiers like ++, **, +*, *+
  if (/(?:[+*]|\{\d+,\d*\})\s*(?:[+*]|\{\d+,\d*\})/.test(body)) return false;
  return true;
}

export function compileSafePattern(
  pattern: string | null | undefined
): ((value: string | null | undefined) => boolean) | null {
  if (!pattern) return null;
  const trimmed = pattern.trim();
  if (!trimmed) return null;
  const regexLiteral = trimmed.match(/^\/(.+)\/([gimsuy]*)$/);
  if (regexLiteral) {
    const body = regexLiteral[1];
    if (isSafeRegexBody(body)) {
      try {
        const flags = regexLiteral[2].includes("i")
          ? regexLiteral[2].replace(/g/g, "")
          : `${regexLiteral[2].replace(/g/g, "")}i`;
        const re = new RegExp(body, flags);
        return (val) => (val ? re.test(val) : false);
      } catch {
        // Fall through to safe literal substring matching
      }
    }
  }
  const needle = trimmed.toLowerCase();
  return (val) => (val ? val.toLowerCase().includes(needle) : false);
}

export function matchesPattern(
  value: string | null | undefined,
  pattern: string | null | undefined
): boolean {
  if (!pattern) return true;
  const matcher = compileSafePattern(pattern);
  if (!matcher) return true;
  return matcher(value);
}

export function ruleMatchesTransaction(rule: RuleRow, tx: TransactionRow): boolean {
  if (!rule.enabled) return false;

  if (rule.match_account_id && tx.account_id !== rule.match_account_id) {
    return false;
  }
  if (rule.match_direction === "debit" && tx.amount >= 0) return false;
  if (rule.match_direction === "credit" && tx.amount <= 0) return false;

  const absAmount = Math.abs(tx.amount);
  if (rule.min_amount !== null && absAmount < rule.min_amount) return false;
  if (rule.max_amount !== null && absAmount > rule.max_amount) return false;

  if (
    rule.match_merchant &&
    !matchesPattern(tx.merchant_name, rule.match_merchant) &&
    !matchesPattern(tx.description, rule.match_merchant)
  ) {
    return false;
  }
  if (
    rule.match_description &&
    !matchesPattern(tx.description, rule.match_description) &&
    !matchesPattern(tx.merchant_name, rule.match_description)
  ) {
    return false;
  }

  return Boolean(
    rule.match_merchant ||
      rule.match_description ||
      rule.match_account_id ||
      rule.min_amount !== null ||
      rule.max_amount !== null
  );
}

export function seedStarterRulesIfEmpty(db: BankDatabase): number {
  const existing = db.get<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM rules`);
  if ((existing?.cnt ?? 0) > 0) return 0;

  let created = 0;
  db.transaction(() => {
    for (const rule of STARTER_RULES) {
      createRule(db, rule);
      created++;
    }
  });
  return created;
}

export function createRule(db: BankDatabase, input: RuleInput): RuleRow {
  const now = db.nowIso();
  const tags = (input.addTags ?? [])
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);

  const res = db.run(
    `INSERT INTO rules (
      name, priority, enabled, match_merchant, match_description, match_account_id,
      match_direction, min_amount, max_amount, set_category, add_tags_json,
      set_internal_transfer, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      input.name.trim(),
      input.priority ?? 100,
      input.enabled === false ? 0 : 1,
      input.matchMerchant ?? null,
      input.matchDescription ?? null,
      input.matchAccountId ?? null,
      input.matchDirection ?? "any",
      input.minAmount ?? null,
      input.maxAmount ?? null,
      input.setCategory ?? null,
      JSON.stringify(tags),
      input.setInternalTransfer === undefined || input.setInternalTransfer === null
        ? null
        : input.setInternalTransfer
          ? 1
          : 0,
      now,
      now,
    ]
  );

  return db.get<RuleRow>(`SELECT * FROM rules WHERE id = ?`, [res.lastInsertRowid])!;
}

export function deleteRule(db: BankDatabase, ruleId: number): boolean {
  const res = db.run(`DELETE FROM rules WHERE id = ?`, [ruleId]);
  return res.changes > 0;
}

export function listRules(db: BankDatabase): Array<RuleRow & { add_tags: string[] }> {
  const rows = db.all<RuleRow>(
    `SELECT * FROM rules ORDER BY priority ASC, id ASC`
  );
  return rows.map((r) => ({
    ...r,
    add_tags: JSON.parse(r.add_tags_json || "[]") as string[],
  }));
}

/**
 * Applies enabled rules to transactions. Never overrides manually/AI categorized
 * transactions unless `overwriteManual` is explicitly true.
 */
export function applyRules(
  db: BankDatabase,
  options: { transactionIds?: string[]; overwriteManual?: boolean } = {}
): { evaluated: number; matched: number } {
  const rules = db.all<RuleRow>(
    `SELECT * FROM rules WHERE enabled = 1 ORDER BY priority ASC, id ASC`
  );
  if (rules.length === 0) return { evaluated: 0, matched: 0 };

  let txs: TransactionRow[];
  if (options.transactionIds && options.transactionIds.length > 0) {
    const placeholders = options.transactionIds.map(() => "?").join(",");
    txs = db.all<TransactionRow>(
      `SELECT * FROM transactions WHERE id IN (${placeholders})`,
      options.transactionIds
    );
  } else {
    txs = db.all<TransactionRow>(`SELECT * FROM transactions`);
  }

  const compiledRules = rules.map((rule) => ({
    rule,
    tags: JSON.parse(rule.add_tags_json || "[]") as string[],
    merchantMatcher: compileSafePattern(rule.match_merchant),
    descMatcher: compileSafePattern(rule.match_description),
  }));

  const now = db.nowIso();
  let matched = 0;

  db.transaction(() => {
    for (const tx of txs) {
      const isProtected =
        !options.overwriteManual &&
        (tx.categorized_by === "manual" ||
          tx.categorized_by === "ai" ||
          tx.categorized_by === "auto_transfer");
      if (isProtected) continue;

      for (const { rule, tags, merchantMatcher, descMatcher } of compiledRules) {
        if (!rule.enabled) continue;
        if (rule.match_account_id && tx.account_id !== rule.match_account_id) continue;
        if (rule.match_direction === "debit" && tx.amount >= 0) continue;
        if (rule.match_direction === "credit" && tx.amount <= 0) continue;
        const absAmount = Math.abs(tx.amount);
        if (rule.min_amount !== null && absAmount < rule.min_amount) continue;
        if (rule.max_amount !== null && absAmount > rule.max_amount) continue;
        if (
          merchantMatcher &&
          !merchantMatcher(tx.merchant_name) &&
          !merchantMatcher(tx.description)
        ) {
          continue;
        }
        if (
          descMatcher &&
          !descMatcher(tx.description) &&
          !descMatcher(tx.merchant_name)
        ) {
          continue;
        }
        const hasPredicate = Boolean(
          rule.match_merchant ||
            rule.match_description ||
            rule.match_account_id ||
            rule.min_amount !== null ||
            rule.max_amount !== null
        );
        if (!hasPredicate) continue;

        const nextCategory = rule.set_category ?? tx.category;
        const nextInternal =
          rule.set_internal_transfer !== null
            ? rule.set_internal_transfer
            : tx.is_internal_transfer;
        const nextBy = `rule:${rule.id}`;

        const changed =
          nextCategory !== tx.category ||
          nextInternal !== tx.is_internal_transfer ||
          tx.categorized_by !== nextBy;

        if (changed) {
          db.run(
            `UPDATE transactions
             SET category = ?, is_internal_transfer = ?, categorized_by = ?, updated_at = ?
             WHERE id = ?`,
            [nextCategory, nextInternal, nextBy, now, tx.id]
          );
          matched++;
        }

        if (tags.length > 0) {
          db.addTags(tx.id, tags);
        }

        break; // First highest-priority matching rule wins
      }
    }
  });

  return { evaluated: txs.length, matched };
}

export interface TagTransactionUpdate {
  transactionId: string;
  category?: string | null;
  addTags?: string[];
  replaceTags?: string[];
  notes?: string | null;
  isInternalTransfer?: boolean;
  source?: "manual" | "ai";
}

export function tagTransactions(
  db: BankDatabase,
  updates: TagTransactionUpdate[]
): { updated: number; notFound: string[] } {
  const now = db.nowIso();
  let updated = 0;
  const notFound: string[] = [];

  db.transaction(() => {
    for (const u of updates) {
      const existing = db.get<TransactionRow>(
        `SELECT * FROM transactions WHERE id = ?`,
        [u.transactionId]
      );
      if (!existing) {
        notFound.push(u.transactionId);
        continue;
      }

      const category = u.category !== undefined ? u.category : existing.category;
      const notes = u.notes !== undefined ? u.notes : existing.notes;
      const isInternal =
        u.isInternalTransfer !== undefined
          ? u.isInternalTransfer
            ? 1
            : 0
          : existing.is_internal_transfer;
      const categorizedBy = u.source ?? "ai";
      const unmarkingPair =
        u.isInternalTransfer === false && Boolean(existing.transfer_pair_id);
      const nextPairId = unmarkingPair ? null : existing.transfer_pair_id;

      db.run(
        `UPDATE transactions
         SET category = ?, notes = ?, is_internal_transfer = ?, transfer_pair_id = ?, categorized_by = ?, updated_at = ?
         WHERE id = ?`,
        [category, notes, isInternal, nextPairId, categorizedBy, now, u.transactionId]
      );

      // Symmetrically unmark the paired leg so unmarking one side never leaves an orphan hidden leg
      if (unmarkingPair && existing.transfer_pair_id) {
        db.run(
          `UPDATE transactions
           SET is_internal_transfer = 0,
               transfer_pair_id = NULL,
               category = CASE WHEN category = 'Internal Transfer' THEN NULL ELSE category END,
               categorized_by = CASE WHEN categorized_by = 'auto_transfer' THEN NULL ELSE categorized_by END,
               updated_at = ?
           WHERE id = ?`,
          [now, existing.transfer_pair_id]
        );
      }

      if (u.replaceTags !== undefined) {
        db.replaceTags(u.transactionId, u.replaceTags);
      } else if (u.addTags && u.addTags.length > 0) {
        db.addTags(u.transactionId, u.addTags);
      }

      updated++;
    }
  });

  return { updated, notFound };
}
