import type { SQLInputValue } from "node:sqlite";
import type { BankDatabase, RuleRow, TransactionRow } from "../db/database.js";
import { sanitizeBankText } from "../security/sanitize.js";
import { matchesDayOfMonthWithTolerance } from "../utils/dates.js";
import { isCardRepaymentSummary, isFlexRefundSweep } from "./merchants.js";

const foldDiacritics = (s: string): string =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");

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
  matchDayOfMonth?: number | null;
  dayTolerance?: number;
  forPersonTransfer?: boolean;
  setCategory?: string | null;
  addTags?: string[];
  setInternalTransfer?: boolean | null;
}

const STARTER_RULES: RuleInput[] = [
  {
    name: "Groceries (RO & UK)",
    priority: 10,
    matchMerchant: "/\\b(?:mega\\s*image|kaufland|lidl|carrefour|auchan|profi|penny|selgros|freshful|sezamo|tesco|sainsbury|waitrose|aldi|marks\\s*&\\s*spencer|m&s\\s*simply)\\b/i",
    matchDirection: "debit",
    setCategory: "Groceries",
    addTags: ["essentials"],
  },
  {
    name: "Dining & Food Delivery",
    priority: 20,
    matchMerchant: "/\\b(?:glovo|bolt\\s*food|tazz|wolt|deliveroo|uber\\s*eats|pret\\s*a\\s*manger|starbucks|mccafe|mcdonald|kfc|origo)\\b/i",
    matchDirection: "debit",
    setCategory: "Dining & Coffee",
  },
  {
    name: "Transport & Fuel",
    priority: 25,
    matchMerchant: "/\\b(?:bolt\\.eu|uber(?!\\s*eats)|tfl|metrorex|stb|omv|petrom|rompetrol|mol\\s*romania|lukoil|socar|cfr)\\b/i",
    matchDirection: "debit",
    setCategory: "Transport",
  },
  {
    name: "Housing & Rent",
    priority: 15,
    matchDescription: "/\\b(?:chirie|rent|intretinere|asociatia\\s*de\\s*proprietari)\\b/i",
    matchDirection: "debit",
    setCategory: "Housing",
    addTags: ["fixed"],
  },
  {
    name: "Utilities & Telecom",
    priority: 20,
    matchMerchant: "/\\b(?:engie|enel|ppc\\s*energie|hidroelectrica|electrica|e\\.on|apa\\s*nova|digi|orange|vodafone|telekom|giffgaff|ee\\s*limited)\\b/i",
    matchDirection: "debit",
    setCategory: "Utilities & Telecom",
    addTags: ["fixed", "utilities"],
  },
  {
    name: "Subscriptions & Cloud",
    priority: 20,
    matchMerchant: "/\\b(?:netflix|spotify|openai|chatgpt|anthropic|claude|apple\\.com|icloud|youtube|amazon\\s*prime|amazon\\s*web\\s*services|aws|github|notion|figma|adobe|dropbox)\\b/i",
    matchDirection: "debit",
    setCategory: "Subscriptions & Software",
    addTags: ["subscription"],
  },
  {
    name: "Travel & Flights",
    priority: 30,
    matchMerchant: "/\\b(?:wizz\\s*air|ryanair|tarom|lufthansa|british\\s*airways|booking\\.com|airbnb|expedia)\\b/i",
    matchDirection: "debit",
    setCategory: "Travel",
  },
  {
    name: "Shopping & Electronics",
    priority: 35,
    matchMerchant: "/\\b(?:emag|altex|flanco|pc\\s*garage|amazon(?!\\s*web|\\s*prime)|ikea|dedeman|zara|h&m|decathlon)\\b/i",
    matchDirection: "debit",
    setCategory: "Shopping",
  },
  {
    name: "Health & Pharmacy",
    priority: 30,
    matchMerchant: "/\\b(?:catena|dr\\.?\\s*max|sensiblu|help\\s*net|farmacia\\s*tei|regina\\s*maria|medlife|sanador|boots)\\b/i",
    matchDirection: "debit",
    setCategory: "Health",
  },
  {
    name: "Salary & Consulting Income",
    priority: 15,
    matchDescription: "/^(?!.*\\brefund\\b).*\\b(?:salariu|salary|payroll|retainer|consulting|invoice|dividende)\\b/i",
    matchDirection: "credit",
    setCategory: "Income",
    addTags: ["income"],
  },
];

const MAX_REGEX_LENGTH = 260;

/**
 * Static safety guard rejecting catastrophic-backtracking (ReDoS) regex shapes
 * such as nested quantifiers `(a+)+`, `((a+))+`, quantified alternations `(a|a)+`,
 * large repetitions `(a?){25}`, wildcard chains `.*.*.*`, or backreferences.
 */
export function isSafeRegexBody(body: string): boolean {
  if (body.length === 0 || body.length > MAX_REGEX_LENGTH) return false;
  // Reject backreferences (\1 .. \9)
  if (/\\[1-9]/.test(body)) return false;
  // Reject adjacent quantifiers like ++, **, +*, *+, {2,}+
  if (/(?:[+*?]|\{\d+,?\d*\})\s*(?:[+*]|\{\d+,\d*\})/.test(body)) return false;

  // Reject unbounded/huge repetition bounds like {25} or {1,100}
  const braces = body.matchAll(/\{(\d+)(?:,(\d*))?\}/g);
  for (const m of braces) {
    const low = Number(m[1]);
    const high = m[2] === undefined ? low : m[2] === "" ? Infinity : Number(m[2]);
    if (low > 20 || (Number.isFinite(high) && high > 20)) return false;
  }

  // Reject polynomial wildcard chains (more than 2 unbounded broad wildcards in any single branch; \s* between literals is safe)
  for (const branch of body.split("|")) {
    const wildcards = branch.match(/(?:\.|\\w|\\S|\\D|\\W|\[[^\]]+\])\s*(?:[+*]|\{\d+,\d*\})/g);
    if (wildcards && wildcards.length > 2) return false;
  }

  // Stack-based paren check: reject any quantified group that contains a quantifier OR alternation
  const stack: Array<{ hasQuantifier: boolean; hasAlternation: boolean }> = [];
  let inCharClass = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === "\\") {
      i++;
      continue;
    }
    if (ch === "[" && !inCharClass) {
      inCharClass = true;
      continue;
    }
    if (ch === "]" && inCharClass) {
      inCharClass = false;
      continue;
    }
    if (inCharClass) continue;

    if (ch === "(") {
      stack.push({ hasQuantifier: false, hasAlternation: false });
      continue;
    }
    if (ch === "|") {
      if (stack.length > 0) stack[stack.length - 1].hasAlternation = true;
      continue;
    }
    if (ch === "+" || ch === "*" || ch === "?" || ch === "{") {
      // Ignore non-capturing/lookahead markers like (?:, (?!, (?=
      if (ch === "?" && i > 0 && body[i - 1] === "(") continue;
      if (stack.length > 0) stack[stack.length - 1].hasQuantifier = true;
      continue;
    }
    if (ch === ")") {
      const frame = stack.pop();
      if (!frame) continue;
      // Check if this closing paren is followed by a quantifier (+, *, {m,n})
      let j = i + 1;
      while (j < body.length && body[j] === " ") j++;
      const nextCh = body[j];
      const isQuantified = nextCh === "+" || nextCh === "*" || nextCh === "{";
      if (isQuantified && (frame.hasQuantifier || frame.hasAlternation)) {
        return false;
      }
      // Propagate contained quantifiers/alternations to parent group
      if (stack.length > 0) {
        if (frame.hasQuantifier || isQuantified) {
          stack[stack.length - 1].hasQuantifier = true;
        }
        if (frame.hasAlternation) {
          stack[stack.length - 1].hasAlternation = true;
        }
      }
    }
  }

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
    const body = foldDiacritics(regexLiteral[1]);
    if (isSafeRegexBody(body)) {
      try {
        const flags = regexLiteral[2].includes("i")
          ? regexLiteral[2].replace(/g/g, "")
          : `${regexLiteral[2].replace(/g/g, "")}i`;
        const re = new RegExp(body, flags);
        return (val) => (val ? re.test(foldDiacritics(val)) : false);
      } catch {
        // Fall through to safe literal substring matching
      }
    }
  }
  const needle = foldDiacritics(trimmed).toLowerCase();
  return (val) => (val ? foldDiacritics(val).toLowerCase().includes(needle) : false);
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

function merchantMatches(tx: TransactionRow, matcher: (value: string | null) => boolean): boolean {
  if (isCardRepaymentSummary(tx.merchant_name)) return false;
  return matcher(tx.merchant_name) || (!isCardRepaymentSummary(tx.description) &&
    (matcher(tx.cleaned_merchant) || matcher(tx.description)));
}

export function ruleMatchesTransaction(rule: RuleRow, tx: TransactionRow): boolean {
  if (!rule.enabled) return false;
  if (isFlexRefundSweep(tx.merchant_name, tx.description) && rule.set_internal_transfer !== 1) return false;

  if (rule.match_account_id && tx.account_id !== rule.match_account_id) {
    return false;
  }
  if (rule.match_direction === "debit" && tx.amount >= 0) return false;
  if (rule.match_direction === "credit" && tx.amount <= 0) return false;

  const absAmount = Math.abs(tx.amount);
  if (rule.min_amount !== null && absAmount < rule.min_amount) return false;
  if (rule.max_amount !== null && absAmount > rule.max_amount) return false;

  if (
    rule.match_day_of_month !== null &&
    !matchesDayOfMonthWithTolerance(tx.booking_date, rule.match_day_of_month, rule.day_tolerance ?? 2)
  ) {
    return false;
  }

  if (tx.is_person_transfer === 1 && rule.allow_on_person_transfer === 0) {
    return false;
  }

  if (
    rule.match_merchant &&
    !merchantMatches(tx, value => matchesPattern(value, rule.match_merchant))
  ) {
    return false;
  }
  if (rule.match_description) {
    // On person transfers, strictly match payment description/reference (NEVER fall back to recipient merchant_name!)
    const descMatch = matchesPattern(tx.description, rule.match_description);
    const merchFallback =
      tx.is_person_transfer === 1 ? false : matchesPattern(tx.merchant_name, rule.match_description);
    if (!descMatch && !merchFallback) return false;
  }

  return Boolean(
    rule.match_merchant ||
      rule.match_description ||
      rule.match_account_id ||
      rule.min_amount !== null ||
      rule.max_amount !== null ||
      rule.match_day_of_month !== null
  );
}

function normalizePatternCore(p: string | null | undefined): string {
  if (!p) return "";
  return p
    .trim()
    .replace(/^\/+|\/+[gimsuy]*$/g, "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

const P2P_GENERIC_DESC_WORDS = new Set([
  "to",
  "from",
  "transfer",
  "plata",
  "catre",
  "de",
  "la",
  "bt",
  "pay",
  "sepa",
  "instant",
  "faster",
  "payment",
  "op",
  "nr",
  "ordin",
  "sent",
  "p2p",
]);

function extractPatternWordTokens(p: string): string[] {
  return normalizePatternCore(p)
    .replace(/\\(?:b|s|d|w|\+|\*|\?|\.)/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2);
}

function isTrivialWildcardRegex(pattern: string | null | undefined): boolean {
  if (!pattern) return false;
  const trimmed = pattern.trim();
  const m = trimmed.match(/^\/(.+)\/([gimsuy]*)$/);
  if (!m) return false;
  const body = m[1].trim();
  // Wildcard / match-anything shapes like /.*/, /.+/, /\w/, /\S/, /^.+$/
  if (/^\^?(?:\.[+*?]?|\\[wdsS][+*?]?|\[[^\]]+\][+*?]?)\$?$/.test(body)) {
    return true;
  }
  return false;
}

function ruleQualifiesForPersonTransfer(
  input: RuleInput,
  matchedPersonRows: Array<{ merchant_name: string | null; description: string | null }> = []
): boolean {
  const rawDesc = (input.matchDescription ?? "").trim();
  const descCore = normalizePatternCore(rawDesc);
  const merchCore = normalizePatternCore(input.matchMerchant);
  const descIsRegex = /^\/.+\/[gimsuy]*$/.test(rawDesc);

  let hasDistinctRefKeyword = false;
  if (descCore.length >= 3 && !isTrivialWildcardRegex(rawDesc)) {
    // Extract meaningful alphabetic non-stopword tokens
    const descTokens = extractPatternWordTokens(rawDesc).filter(
      (t) => !P2P_GENERIC_DESC_WORDS.has(t) && /[a-z]{3,}/.test(t)
    );
    const merchTokens = new Set(
      extractPatternWordTokens(input.matchMerchant ?? "").filter(
        (t) => !P2P_GENERIC_DESC_WORDS.has(t)
      )
    );

    if (descTokens.length > 0) {
      // Reject if every meaningful token overlaps with matchMerchant (e.g. "To ELIZA" vs "ELIZA MOLER")
      const overlapsMerch =
        merchCore.length > 0 &&
        descTokens.every(
          (dt) =>
            merchTokens.has(dt) ||
            merchCore.includes(dt) ||
            [...merchTokens].some((mt) => mt.includes(dt) || dt.includes(mt))
        );

      // Also reject if matchDescription matches recipient name tokens on actual P2P transactions!
      const descMatcher = compileSafePattern(rawDesc);
      const matchesRecipientHeader =
        Boolean(descMatcher) &&
        matchedPersonRows.some((p) => {
          if (p.merchant_name && descMatcher!(p.merchant_name)) return true;
          const recipientSources: string[] = [];
          if (p.merchant_name) recipientSources.push(p.merchant_name);
          // Check "To <Name>" / "Transfer catre <Name>" header before "|" or " - "
          const head = (p.description ?? "").split(/\s*\|\s*|\s+-\s+/)[0] ?? "";
          if (head && /^(?:to|from|transfer|bt\s*pay|faster\s+payment)\b/i.test(foldDiacritics(head).trim())) {
            const nameOnly = foldDiacritics(head)
              .replace(/^(?:to|from|transfer\s+(?:catre|de\s+la|to|from)|bt\s*pay\s+(?:catre|to|from)|faster\s+payment\s+(?:to|from))\s+/i, "")
              .trim();
            if (nameOnly) {
              if (descMatcher!(nameOnly)) return true;
              recipientSources.push(nameOnly);
            }
          }
          // Reject when every meaningful non-stopword token of matchDescription (e.g. "To ELIZA" -> ["eliza"]) is just part of the recipient's name
          const recipientTokens = recipientSources.flatMap((s) =>
            extractPatternWordTokens(s).filter((t) => !P2P_GENERIC_DESC_WORDS.has(t))
          );
          if (
            recipientTokens.length > 0 &&
            descTokens.every((dt) =>
              recipientTokens.some((rt) => rt === dt || rt.includes(dt) || dt.includes(rt))
            )
          ) {
            return true;
          }
          return false;
        });

      // Only allow regex on P2P if it does not match recipient names and has real alphabetic keywords
      if (!overlapsMerch && !matchesRecipientHeader && (!descIsRegex || descTokens.every((t) => t.length >= 3))) {
        hasDistinctRefKeyword = true;
      }
    }
  }

  // Fixed amount (tight band) + fixed day of month (tolerance 0..3)
  const tol = input.dayTolerance ?? 2;
  const hasFixedAmountAndDay =
    input.minAmount !== undefined &&
    input.minAmount !== null &&
    input.maxAmount !== undefined &&
    input.maxAmount !== null &&
    input.maxAmount >= input.minAmount &&
    input.maxAmount - input.minAmount <= Math.max(2, input.minAmount * 0.05) &&
    input.matchDayOfMonth !== undefined &&
    input.matchDayOfMonth !== null &&
    input.matchDayOfMonth >= 1 &&
    input.matchDayOfMonth <= 31 &&
    tol >= 0 &&
    tol <= 3;

  return hasDistinctRefKeyword || hasFixedAmountAndDay;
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

export function createRule(
  db: BankDatabase,
  input: RuleInput,
  options: { allowedEntityIds?: string[] } = {}
): RuleRow {
  const now = db.nowIso();
  const tags = (input.addTags ?? [])
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);

  if (
    input.matchDayOfMonth !== undefined &&
    input.matchDayOfMonth !== null &&
    (!Number.isInteger(input.matchDayOfMonth) || input.matchDayOfMonth < 1 || input.matchDayOfMonth > 31)
  ) {
    throw new Error("matchDayOfMonth must be an integer between 1 and 31.");
  }
  const dayTolerance = input.dayTolerance ?? 2;
  if (!Number.isInteger(dayTolerance) || dayTolerance < 0 || dayTolerance > 3) {
    throw new Error("dayTolerance must be an integer between 0 and 3.");
  }
  if (isTrivialWildcardRegex(input.matchMerchant) || isTrivialWildcardRegex(input.matchDescription)) {
    throw new Error("Match-all wildcard regex patterns are not allowed in rules.");
  }
  for (const rawPat of [input.matchMerchant, input.matchDescription]) {
    if (!rawPat) continue;
    const m = rawPat.trim().match(/^\/(.+)\/([gimsuy]*)$/);
    if (m) {
      if (!isSafeRegexBody(m[1])) {
        throw new Error("Unsafe regex pattern rejected (potential catastrophic backtracking / ReDoS).");
      }
      try {
        new RegExp(foldDiacritics(m[1]), m[2].replace(/g/g, ""));
      } catch {
        throw new Error(`Invalid regex pattern: ${rawPat}`);
      }
    }
  }

  // Check if rule targets a recipient that appears on existing person-transfer transactions
  let targetsExistingPerson = Boolean(input.forPersonTransfer);
  let matchedPersonRows: Array<{ merchant_name: string | null; description: string | null }> = [];
  if (input.matchMerchant || input.matchDescription) {
    const merchMatcher = compileSafePattern(input.matchMerchant);
    const descMatcher = compileSafePattern(input.matchDescription);
    const entClause =
      options.allowedEntityIds && options.allowedEntityIds.length > 0
        ? ` AND a.entity_id IN (${options.allowedEntityIds.map(() => "?").join(",")})`
        : "";
    const entParams: SQLInputValue[] =
      options.allowedEntityIds && options.allowedEntityIds.length > 0
        ? options.allowedEntityIds
        : [];
    const personTxs = db.all<{ merchant_name: string | null; description: string | null }>(
      `SELECT DISTINCT t.merchant_name, t.description
       FROM transactions t
       JOIN accounts a ON a.id = t.account_id
       WHERE a.hidden = 0
         AND t.is_person_transfer = 1
         AND t.is_internal_transfer = 0${entClause}
       ORDER BY t.booking_date DESC`,
      entParams
    );
    matchedPersonRows = personTxs.filter(
      (p) =>
        (merchMatcher && (merchMatcher(p.merchant_name) || merchMatcher(p.description))) ||
        (descMatcher && (descMatcher(p.merchant_name) || descMatcher(p.description)))
    );
    if (matchedPersonRows.length > 0) {
      targetsExistingPerson = true;
    }
  }

  const allowOnPerson = ruleQualifiesForPersonTransfer(input, matchedPersonRows);

  if (targetsExistingPerson && !allowOnPerson) {
    throw new Error(
      "Transfers to people cannot be auto-categorized by recipient name alone. Add a specific payment reference keyword (matchDescription distinct from recipient name) OR a fixed amount (minAmount/maxAmount) plus fixed day of month (matchDayOfMonth)."
    );
  }

  const cleanCategory = input.setCategory ? sanitizeBankText(input.setCategory, 80) : null;

  const res = db.run(
    `INSERT INTO rules (
      name, priority, enabled, match_merchant, match_description, match_account_id,
      match_direction, min_amount, max_amount, match_day_of_month, day_tolerance,
      allow_on_person_transfer, set_category, add_tags_json,
      set_internal_transfer, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      sanitizeBankText(input.name, 120) ?? input.name.trim(),
      input.priority ?? 100,
      input.enabled === false ? 0 : 1,
      input.matchMerchant ?? null,
      input.matchDescription ?? null,
      input.matchAccountId ?? null,
      input.matchDirection ?? "any",
      input.minAmount ?? null,
      input.maxAmount ?? null,
      input.matchDayOfMonth ?? null,
      dayTolerance,
      allowOnPerson ? 1 : 0,
      cleanCategory,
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
  options: { transactionIds?: string[]; overwriteManual?: boolean; allowedEntityIds?: string[] } = {}
): { evaluated: number; matched: number } {
  const rules = db.all<RuleRow>(
    `SELECT * FROM rules WHERE enabled = 1 ORDER BY priority ASC, id ASC`
  );
  if (rules.length === 0) return { evaluated: 0, matched: 0 };

  const entCond =
    options.allowedEntityIds && options.allowedEntityIds.length > 0
      ? ` AND a.entity_id IN (${options.allowedEntityIds.map(() => "?").join(",")})`
      : "";
  const entParams: SQLInputValue[] =
    options.allowedEntityIds && options.allowedEntityIds.length > 0
      ? options.allowedEntityIds
      : [];

  let txs: TransactionRow[] = [];
  if (options.transactionIds && options.transactionIds.length > 0) {
    const BATCH = 500;
    for (let i = 0; i < options.transactionIds.length; i += BATCH) {
      const slice = options.transactionIds.slice(i, i + BATCH);
      const placeholders = slice.map(() => "?").join(",");
      txs.push(
        ...db.all<TransactionRow>(
          `SELECT t.*
           FROM transactions t
           JOIN accounts a ON a.id = t.account_id
           WHERE a.hidden = 0 AND t.id IN (${placeholders})${entCond}`,
          [...slice, ...entParams]
        )
      );
    }
  } else {
    txs = db.all<TransactionRow>(
      `SELECT t.*
       FROM transactions t
       JOIN accounts a ON a.id = t.account_id
       WHERE a.hidden = 0${entCond}`,
      entParams
    );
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
      // User-locked marks/splits and paired internal/cash transfers are NEVER overwritten by rules
      if (tx.user_locked === 1) continue;
      if (tx.categorized_by === "auto_transfer" || tx.categorized_by === "own_destination" || tx.transfer_pair_id !== null) continue;
      if (tx.source === "cash_opening") continue;

      const isProtected =
        !options.overwriteManual &&
        (tx.categorized_by === "manual" || tx.categorized_by === "ai");
      if (isProtected) continue;

      const sweep = isFlexRefundSweep(tx.merchant_name, tx.description);
      for (const { rule, tags, merchantMatcher, descMatcher } of compiledRules) {
        if (!rule.enabled) continue;
        if (sweep && rule.set_internal_transfer !== 1) continue;
        if (tx.is_person_transfer === 1 && rule.allow_on_person_transfer === 0) continue;
        if (rule.match_account_id && tx.account_id !== rule.match_account_id) continue;
        if (rule.match_direction === "debit" && tx.amount >= 0) continue;
        if (rule.match_direction === "credit" && tx.amount <= 0) continue;
        const absAmount = Math.abs(tx.amount);
        if (rule.min_amount !== null && absAmount < rule.min_amount) continue;
        if (rule.max_amount !== null && absAmount > rule.max_amount) continue;
        if (
          rule.match_day_of_month !== null &&
          !matchesDayOfMonthWithTolerance(
            tx.booking_date,
            rule.match_day_of_month,
            rule.day_tolerance ?? 2
          )
        ) {
          continue;
        }
        if (merchantMatcher && !merchantMatches(tx, merchantMatcher)) {
          continue;
        }
        if (descMatcher) {
          // On person transfers, strictly match payment description/reference (never merchant_name!)
          const descOk = descMatcher(tx.description);
          const merchFallback = tx.is_person_transfer === 1 ? false : descMatcher(tx.merchant_name);
          if (!descOk && !merchFallback) continue;
        }
        const hasPredicate = Boolean(
          rule.match_merchant ||
            rule.match_description ||
            rule.match_account_id ||
            rule.min_amount !== null ||
            rule.max_amount !== null ||
            rule.match_day_of_month !== null
        );
        if (!hasPredicate) continue;

        const nextCategory = rule.set_category ?? tx.category;
        const nextInternal =
          rule.set_internal_transfer !== null
            ? rule.set_internal_transfer
            : tx.is_internal_transfer;
        const nextBy = `rule:${rule.id}`;

        const setsClassification = rule.set_category !== null || rule.set_internal_transfer !== null;
        const changed =
          setsClassification &&
          (nextCategory !== tx.category ||
            nextInternal !== tx.is_internal_transfer ||
            tx.categorized_by !== nextBy);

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

        if (setsClassification) {
          break; // First highest-priority classifying rule wins
        }
      }
    }
  });

  return { evaluated: txs.length, matched };
}

export interface TagTransactionUpdate {
  transactionId: string;
  category?: string | null;
  clearSplits?: boolean;
  addTags?: string[];
  replaceTags?: string[];
  notes?: string | null;
  isInternalTransfer?: boolean;
  source?: "manual" | "ai";
}

export function tagTransactions(
  db: BankDatabase,
  updates: TagTransactionUpdate[]
): {
  updated: number;
  notFound: string[];
  skippedLocked: string[];
  skippedPersonTransfer: string[];
} {
  const now = db.nowIso();
  let updated = 0;
  const notFound: string[] = [];
  const skippedLocked: string[] = [];
  const skippedPersonTransfer: string[] = [];

  db.transaction(() => {
    for (const u of updates) {
      const existing = db.get<TransactionRow & { entity_id: string }>(
        `SELECT t.*, a.entity_id
         FROM transactions t
         JOIN accounts a ON a.id = t.account_id
         WHERE t.id = ?`,
        [u.transactionId]
      );
      if (!existing) {
        notFound.push(u.transactionId);
        continue;
      }

      const source = u.source ?? "ai";

      // AI batch-tagging must NEVER overwrite a user-locked mark or guess/hide unmarked transfers to people
      if (source === "ai" && existing.user_locked === 1) {
        skippedLocked.push(u.transactionId);
        continue;
      }
      if (
        source === "ai" &&
        existing.is_person_transfer === 1 &&
        (u.category !== undefined || u.isInternalTransfer !== undefined)
      ) {
        skippedPersonTransfer.push(u.transactionId);
        continue;
      }

      const normalizedCat =
        u.category === undefined
          ? undefined
          : u.category === null || u.category.trim() === ""
            ? null
            : sanitizeBankText(u.category, 80);

      let category = normalizedCat !== undefined ? normalizedCat : existing.category;
      const notes =
        u.notes !== undefined
          ? u.notes === null || u.notes.trim() === ""
            ? null
            : sanitizeBankText(u.notes, 500)
          : existing.notes;
      const isInternal =
        u.isInternalTransfer !== undefined
          ? u.isInternalTransfer
            ? 1
            : 0
          : existing.is_internal_transfer;

      // Clear stale 'Internal Transfer' label on primary leg when unmarking an internal transfer
      if (u.isInternalTransfer === false && normalizedCat === undefined && category === "Internal Transfer") {
        category = null;
      }

      const categorizedBy =
        u.category !== undefined || u.isInternalTransfer !== undefined
          ? source
          : existing.categorized_by ?? source;
      const nextUserLocked = source === "manual" ? 1 : existing.user_locked;
      const unmarkingPair =
        u.isInternalTransfer === false && Boolean(existing.transfer_pair_id);
      const nextPairId = unmarkingPair ? null : existing.transfer_pair_id;

      // Clear splits only when explicitly requested, marking as internal transfer, or setting a non-null category
      const shouldClearSplits =
        isInternal === 1 ||
        (source === "manual" && (u.clearSplits === true || (normalizedCat !== undefined && normalizedCat !== null)));
      if (shouldClearSplits) {
        db.run(`DELETE FROM transaction_splits WHERE transaction_id = ?`, [u.transactionId]);
      }

      db.run(
        `UPDATE transactions
         SET category = ?, notes = ?, is_internal_transfer = ?, transfer_pair_id = ?,
             categorized_by = ?, user_locked = ?, updated_at = ?
         WHERE id = ?`,
        [category, notes, isInternal, nextPairId, categorizedBy, nextUserLocked, now, u.transactionId]
      );

      // Symmetrically handle the paired leg (protecting cross-entity & user_locked, and reversing cash ATM legs!)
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
            // Reversing a bank<->cash ATM/deposit link deletes the auto-created cash leg and restores wallet balance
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

      if (u.replaceTags !== undefined) {
        db.replaceTags(u.transactionId, u.replaceTags);
      } else if (u.addTags && u.addTags.length > 0) {
        db.addTags(u.transactionId, u.addTags);
      }

      updated++;
    }
  });

  return { updated, notFound, skippedLocked, skippedPersonTransfer };
}
