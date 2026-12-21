/**
 * Real-world merchant normalization, payment gateway unwrapping, and special transaction
 * classification (Stripe/processor payouts, ATM/cash movements, person-to-person transfers)
 * tuned for Romanian, UK, EU, and US banking data.
 */

export interface NormalizedMerchantResult {
  cleanedMerchant: string;
  merchantKey: string;
}

const FOLD_DIACRITICS = (s: string): string =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");

/**
 * Platform-scoped sub-services that MUST stay distinct instead of collapsing to the parent platform.
 */
const PLATFORM_RULES: Array<[RegExp, string, string]> = [
  [/\bapple\.com\/bill\b|\bitunes\.com\/bill\b/i, "Apple.com/bill", "apple.com/bill"],
  [/\bgoogle\s*\*?\s*(?:google\s*\*?\s*)?one\b/i, "Google One", "google one"],
  [/\b(?:google\s*\*?\s*)?youtube\s*premium\b|\byoutubepremium\b|\byt\s*premium\b/i, "YouTube Premium", "youtube premium"],
  [/\bgoogle\s*\*?\s*(?:google\s*)?play\b/i, "Google Play", "google play"],
  [/\bgoogle\s*\*?\s*cloud\b|\bgcp\b/i, "Google Cloud", "google cloud"],
  [/\bgoogle\s*\*?\s*workspace\b|\bgsuite\b/i, "Google Workspace", "google workspace"],
  [/\bamazon\s*web\s*services\b|\baws\s+emea\b|\baws\b/i, "AWS", "aws"],
  [/\bamazon\s*prime\b|\bamzn\s*prime\b|\bprime\s*video\b/i, "Amazon Prime", "amazon prime"],
  [/\borange\.ro\/yoxo\b|\byoxo\b/i, "Orange Yoxo", "orange yoxo"],
  [/\bopenai\b|\bchatgpt\b/i, "OpenAI", "openai"],
  [/\banthropic\b|\bclaude\.ai\b/i, "Anthropic", "anthropic"],
  [/\bgithub\b/i, "GitHub", "github"],
  [/\bhetzner\b/i, "Hetzner", "hetzner"],
  [/\bspotify\b/i, "Spotify", "spotify"],
  [/\bnetflix\b/i, "Netflix", "netflix"],
  [/\bvodafone\b/i, "Vodafone", "vodafone"],
  [/\bdigi\b|\brcs\s*&?\s*rds\b/i, "Digi", "digi"],
  [/\bcloudflare\b/i, "Cloudflare", "cloudflare"],
  [/\bnotion\b/i, "Notion", "notion"],
  [/\bfigma\b/i, "Figma", "figma"],
  [/\badobe\b/i, "Adobe", "adobe"],
  [/\bdropbox\b/i, "Dropbox", "dropbox"],
  [/\bvercel\b/i, "Vercel", "vercel"],
  [/\bcursor\.sh\b|\bcursor\s+ai\b/i, "Cursor", "cursor"],
  [/\bhidroelectrica\b/i, "Hidroelectrica", "hidroelectrica"],
  [/\bengie\b/i, "Engie", "engie"],
  [/\bppc\s*energie\b|\benel\b/i, "PPC Energie", "ppc energie"],
  [/\bcatena\b/i, "Catena", "catena"],
  [/\bdr\.?\s*max\b/i, "Dr. Max", "dr max"],
  [/\bmega\s*image\b/i, "Mega Image", "mega image"],
  [/\bkaufland\b/i, "Kaufland", "kaufland"],
  [/\blidl\b/i, "Lidl", "lidl"],
  [/\bcarrefour\b/i, "Carrefour", "carrefour"],
  [/\bauchan\b/i, "Auchan", "auchan"],
  [/\bomv\b/i, "OMV", "omv"],
  [/\bpetrom\b/i, "Petrom", "petrom"],
  [/\brompetrol\b/i, "Rompetrol", "rompetrol"],
  [/\bmcdonald'?s?\b|\bmcd\s+\d/i, "McDonald's", "mcdonalds"],
  [/\bemag\b/i, "eMAG", "emag"],
  [/\bglovo\b/i, "Glovo", "glovo"],
  [/\bbolt\s*food\b/i, "Bolt Food", "bolt food"],
  [/\bbolt\.eu\b|\bbolt\s+operations\b/i, "Bolt", "bolt"],
  [/\buber\s*eats\b/i, "Uber Eats", "uber eats"],
  [/\buber\b/i, "Uber", "uber"],
];

const GATEWAY_PREFIX_RE =
  /^(?:(?:payu|netopia|euplatesc|mobilpay|stripe|sq|sumup|izettle|zettle|crv|paypal|pp|revolut|rev|sp|visa|mastercard|mc)\s*[*:/_-]\s*|(?:plata\s+la\s+pos|plata\s+pos|plata\s+card|cumparare\s+pos|tranzactie\s+pos|card\s+payment|apple\s+pay|google\s+pay|contactless|pos)(?:\s*[*:/-]\s*|\s+))/i;

const LEADING_NOISE_RE =
  /^(?:https?:\/\/)?(?:www\.)?/i;

const LEGAL_SUFFIX_RE =
  /\b(?:s\.?\s*r\.?\s*l\.?|p\.?f\.?a\.?|ltd\.?|limited|inc\.?|corp\.?|gmbh|b\.?v\.?|n\.?v\.?|llc|plc|s\.?a\.?s\.?|s\.?a\.?r\.?l\.?|aps)\b\.?|(?:,\s*|\s+)(?:s(?:\.\s*|\s+)a\.?|a\.g\.?|oy|ab|as|sl)\.?$/gi;

const DOMAIN_TLD_RE =
  /\.(?:co\.uk|com\.ro|ro|com|eu|uk|net|org|io|app|de|fr|nl)(?:\/[^\s]*)?(?=$|\s)/gi;

const CITY_COUNTRY_SUFFIX_RE =
  /(?<!\.)\b(?:bucharest|bucuresti|arad|cluj(?:-napoca)?|timisoara|iasi|brasov|constanta|oradea|sibiu|craiova|ploiesti|galati|london|dublin|amsterdam|luxembourg|san\s+francisco|seattle|new\s+york|singapore|berlin|munich|paris|madrid|milan|warsaw|vilnius|tallinn|rou|romania|gbr|uk|gb|irl|ie|nld|nl|lux|lu|usa|us|deu|de|fra|fr|esp|es|ita|it|ro|online|store|shop|retail)\b$/i;

const DEDUP_STOPWORDS = new Set([
  "plata",
  "pos",
  "card",
  "cumparare",
  "tranzactie",
  "transfer",
  "catre",
  "de",
  "la",
  "to",
  "from",
  "bt",
  "pay",
  "payment",
  "contactless",
  "revolut",
  "op",
  "nr",
  "sepa",
  "instant",
  "faster",
]);

const TRAILING_TERMINAL_RE =
  /(?:[\s-]+(?:dt|bf\d+|sfc\d+|c\d+|m\d+|\d+m|pos\d*|ro\d*|#\w+|\*\d{3,4}|x{2,}\d{3,4}|\d{2,}))+$/i;

const CARD_AND_REF_RE =
  /(?:\bcard\s*\*?\d{3,4}\b|\bxxxx\d{3,4}\b|\*\d{4}\b|\bref[:\s#-]*[a-z0-9-]{4,}\b|\binv(?:oice)?[:\s#-]*[a-z0-9-]{3,}\b|\b\d{4,}\b)/gi;

function toDisplayCase(raw: string): string {
  return raw
    .split(/\s+/)
    .filter(Boolean)
    .map((w, index) => {
      if (/^(?:for|the|and|of|to|in|on|at|by|pentru|din|cu|si)$/i.test(w)) {
        return index > 0 ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase();
      }
      if (/^[A-Z]+(?:&[A-Z]+)+$/.test(w)) return w;
      if (w.length <= 3 && /^[A-Z0-9]+$/.test(w)) return w;
      return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
    })
    .join(" ");
}

// The brands in the bank's repayment summary are past purchases.
export function isCardRepaymentSummary(description?: string | null): boolean {
  return /(?:^|\|)\s*(?:(?:early|extra|monthly)\s+)?payment\s+towards\b/i.test(description ?? "");
}

export function isFlexRefundSweep(merchant?: string | null, description?: string | null): boolean {
  const sweep = /^\s*refunded\s*\(flex\)(?:\s*\||\s*$)/i;
  return sweep.test(description ?? "") || sweep.test(merchant ?? "");
}

export function normalizeMerchant(
  merchantName: string | null | undefined,
  description?: string | null
): NormalizedMerchantResult {
  const raw = (merchantName?.trim() || description?.trim() || "").trim();
  if (!raw) {
    return { cleanedMerchant: "Unknown", merchantKey: "" };
  }
  if (isFlexRefundSweep(merchantName, description)) {
    return { cleanedMerchant: "Flex Refund Transfer", merchantKey: "flex refund transfer" };
  }
  if (isCardRepaymentSummary(description) || isCardRepaymentSummary(merchantName)) {
    return merchantName?.trim() && !isCardRepaymentSummary(merchantName)
      ? normalizeMerchant(merchantName)
      : { cleanedMerchant: "Card Repayment", merchantKey: "card repayment" };
  }

  const combined = `${merchantName ?? ""} ${description ?? ""}`;
  const foldedCombined = FOLD_DIACRITICS(combined);

  // 1. Check well-known platform / brand rules first (keeps Google One != YouTube Premium, Apple.com/bill verbatim)
  // Avoid hijacking P2P transfers (e.g. "ELIZA MOLER" with memo "To ELIZA M | kaufland") into retail brands!
  const looksLikeP2p =
    /^(?:to|from)\s+/i.test(raw) ||
    isLikelyPersonTransfer({ merchantName, description });
  const descHasTransferWording =
    Boolean(description) &&
    /^(?:to|from|transfer\s+(?:catre|de\s+la|to|from)|plata\s+op|bt\s*pay)\b/i.test(
      FOLD_DIACRITICS(description ?? "").trim()
    );

  if (!looksLikeP2p) {
    for (const [pattern, display, key] of PLATFORM_RULES) {
      if (
        pattern.test(FOLD_DIACRITICS(raw)) ||
        (merchantName && !descHasTransferWording && pattern.test(foldedCombined))
      ) {
        return { cleanedMerchant: display, merchantKey: key };
      }
    }
  }

  let text = FOLD_DIACRITICS(raw);

  // 2. Strip repeated payment gateway / POS wrappers (e.g. "Payu*vodafone.ro", "PLATA CARD DEDEMAN")
  for (let i = 0; i < 4; i++) {
    const next = text.replace(GATEWAY_PREFIX_RE, "").trim();
    if (next === text) break;
    text = next;
  }
  text = text.replace(LEADING_NOISE_RE, "").trim();

  // 3. Strip common domain TLDs before AND after trailing city/country stripping (guarantees idempotency)
  text = text.replace(DOMAIN_TLD_RE, "").trim();

  // 4. Strip card suffixes, reference numbers, legal suffixes
  text = text.replace(CARD_AND_REF_RE, " ");
  text = text.replace(LEGAL_SUFFIX_RE, " ");
  text = text.replace(/[_*|,;]+/g, " ").replace(/\s+/g, " ").trim();

  // 5. Iteratively strip trailing terminal/store/city/country codes and any newly exposed TLD
  for (let i = 0; i < 4; i++) {
    const prev = text;
    text = text.replace(TRAILING_TERMINAL_RE, "").trim();
    const withoutLocation = text.replace(CITY_COUNTRY_SUFFIX_RE, "").trim();
    if (withoutLocation.length > 3) text = withoutLocation;
    text = text.replace(DOMAIN_TLD_RE, "").trim();
    text = text.replace(/[-/.]+$/, "").trim();
    if (text === prev || text.length <= 2) break;
  }

  text = text.replace(/\s+/g, " ").trim();
  const fallback = FOLD_DIACRITICS(raw).replace(/\s+/g, " ").trim();
  const finalBase = text.length >= 2 ? text : fallback;

  const merchantKey = finalBase
    .toLowerCase()
    .replace(/[^\p{L}\p{N}./\s-]/gu, "")
    .replace(/\s+/g, " ")
    .trim();

  const cleanedMerchant = toDisplayCase(finalBase);
  return {
    cleanedMerchant: cleanedMerchant || "Unknown",
    merchantKey,
  };
}

export function cleanMerchantKey(raw: string | null | undefined): string {
  return normalizeMerchant(raw).merchantKey;
}

/**
 * Computes similarity between two merchant/description texts for statement deduplication.
 * Returns true if normalized keys match, one contains the other (len >= 4), or token Jaccard >= 0.6.
 */
export function merchantsMatchForDedup(
  aMerchant: string | null | undefined,
  aDesc: string | null | undefined,
  bMerchant: string | null | undefined,
  bDesc: string | null | undefined
): boolean {
  const normA = normalizeMerchant(aMerchant, aDesc);
  const normB = normalizeMerchant(bMerchant, bDesc);
  const keyA = normA.merchantKey;
  const keyB = normB.merchantKey;

  if (!keyA || !keyB) return false;
  if (keyA === keyB) return true;

  const tokenize = (s: string, stripStopwords: boolean): Set<string> =>
    new Set(
      FOLD_DIACRITICS(s)
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s]/gu, " ")
        .split(/\s+/)
        .filter((t) => t.length >= 2 && (!stripStopwords || !DEDUP_STOPWORDS.has(t)))
    );

  const keyTokA = tokenize(keyA, true);
  const keyTokB = tokenize(keyB, true);
  if (keyTokA.size === 0 || keyTokB.size === 0) return false;

  // Word-boundary whole-token containment on keys (prevents "uber" matching "auberge" or "digi" matching "digitalocean")
  const allAInB = [...keyTokA].every((t) => keyTokB.has(t));
  const allBInA = [...keyTokB].every((t) => keyTokA.has(t));
  if (allAInB || allBInA) {
    // Guard against matching a single short generic token unless the shorter key has >= 4 chars and covers >= 50% of tokens
    const smaller = Math.min(keyTokA.size, keyTokB.size);
    const larger = Math.max(keyTokA.size, keyTokB.size);
    const shorterKey = keyTokA.size <= keyTokB.size ? [...keyTokA].join(" ") : [...keyTokB].join(" ");
    if (smaller >= 2 || (shorterKey.length >= 4 && smaller / larger >= 0.5)) {
      return true;
    }
  }

  const tokA = tokenize(`${keyA} ${aDesc ?? ""}`, true);
  const tokB = tokenize(`${keyB} ${bDesc ?? ""}`, true);
  if (tokA.size > 0 && tokB.size > 0) {
    let inter = 0;
    for (const t of tokA) {
      if (tokB.has(t)) inter++;
    }
    const union = tokA.size + tokB.size - inter;
    if (union > 0 && inter >= 1 && inter / union >= 0.6) return true;
  }

  let keyInter = 0;
  for (const t of keyTokA) {
    if (keyTokB.has(t)) keyInter++;
  }
  const keyUnion = keyTokA.size + keyTokB.size - keyInter;
  if (keyUnion > 0 && keyInter >= 1 && keyInter / keyUnion >= 0.6) return true;

  return false;
}

const PROCESSOR_PAYOUT_RE =
  /\b(?:stripe\s*(?:technology|payments?|payout|transfer)?|paypal\s+payout|adyen\s+payout|netopia\s+settlement|euplatesc\s+settlement|wise\s+payout|shopify\s+payout|square\s+payout)\b/i;

export function isProcessorPayout(
  merchantName: string | null | undefined,
  description: string | null | undefined
): boolean {
  const text = FOLD_DIACRITICS(`${merchantName ?? ""} ${description ?? ""}`);
  if (!PROCESSOR_PAYOUT_RE.test(text)) return false;
  // Exclude Stripe-hosted SaaS billing like "STRIPE*NOTION" or "STRIPE *NOTION"
  if (/stripe\s*[*:/-]\s*[a-z0-9]{2,}/i.test(text)) return false;
  return true;
}

const FEE_EXCLUSION_RE =
  /\b(?:comision(?!\s*[:=]?\s*0+(?:[.,]0+)?(?:\b|\s))|fee(?!\s*[:=]?\s*0+(?:[.,]0+)?(?:\b|\s))|taxa|charge|interest|dobanda|commission|penalitate|penalty|surcharge)\b/i;

const ATM_NON_WITHDRAWAL_RE =
  /\b(?:interogare|balance\s+inquiry|schimb\s+pin|pin\s+change|atm\s+milano|atm\s+surcharge|pos\s+atm|parcare|parking)\b/i;

const ATM_EXPLICIT_WITHDRAWAL_RE =
  /\b(?:retragere\s+numerar|cash\s+withdrawal|eliberare\s+numerar|retragere\s+atm|atm\s+withdrawal)\b/i;

const ATM_WITHDRAWAL_RE =
  /\b(?:atm\b|bancomat|retragere\s+numerar|cash\s+withdrawal|eliberare\s+numerar|retragere\s+atm|atm\s+withdrawal)/i;

const CASH_DEPOSIT_RE =
  /\b(?:depunere\s+numerar|cash\s+deposit|atm\s+deposit|alimentare\s+numerar|depunere\s+atm)/i;

export function isAtmWithdrawal(
  amount: number,
  merchantName: string | null | undefined,
  description: string | null | undefined
): boolean {
  if (amount >= 0) return false;
  const text = FOLD_DIACRITICS(`${merchantName ?? ""} ${description ?? ""}`);
  if (FEE_EXCLUSION_RE.test(text)) return false;
  if (ATM_NON_WITHDRAWAL_RE.test(text) && !ATM_EXPLICIT_WITHDRAWAL_RE.test(text)) {
    return false;
  }
  return ATM_WITHDRAWAL_RE.test(text) || /^cash\s+at\s+\S/i.test((description ?? "").trim());
}

export function isCashDeposit(
  amount: number,
  merchantName: string | null | undefined,
  description: string | null | undefined
): boolean {
  if (amount <= 0) return false;
  const text = FOLD_DIACRITICS(`${merchantName ?? ""} ${description ?? ""}`);
  if (FEE_EXCLUSION_RE.test(text)) return false;
  return CASH_DEPOSIT_RE.test(text);
}

// Non-person words that commonly appear after "To ..." / "From ..." in Revolut/EU banking
const NON_PERSON_TOKENS = new Set([
  "for", "of", "the", "and", "pentru", "din", "cu", "si",
  "shelter", "charity", "foundation", "fundatia", "fundatie", "trust",
  "rescue", "association", "services", "group", "solutions",
  "bills",
  "bill",
  "taxes",
  "tax",
  "loan",
  "loans",
  "car",
  "auto",
  "savings",
  "saving",
  "vault",
  "pocket",
  "pockets",
  "buzunar",
  "economii",
  "rent",
  "chirie",
  "house",
  "home",
  "holidays",
  "holiday",
  "travel",
  "emergency",
  "buffer",
  "salary",
  "salariu",
  "dividends",
  "dividende",
  "eur",
  "euro",
  "ron",
  "lei",
  "gbp",
  "usd",
  "chf",
  "huf",
  "pln",
  "stripe",
  "paypal",
  "revolut",
  "wise",
  "monzo",
  "bt",
  "ing",
  "bcr",
  "brd",
  "raiffeisen",
  "unicredit",
  "cec",
  "libra",
  "salt",
  "anaf",
  "trezoreria",
  "trezorerie",
  "primaria",
  "primarie",
  "asociatia",
  "asociatie",
  "proprietari",
  "spital",
  "clinica",
  "cabinet",
  "notar",
  "avocat",
  "curier",
  "posta",
  "fisc",
  "statului",
  "buget",
  "card",
  "pos",
  "atm",
  "bancomat",
  "bank",
  "banca",
  "leasing",
  "credit",
  "broker",
  "ibkr",
  "xtb",
  "trading",
  "crypto",
  "amazon",
  "google",
  "apple",
  "netflix",
  "spotify",
  "vodafone",
  "orange",
  "digi",
  "engie",
  "enel",
  "hidroelectrica",
  "emag",
  "lidl",
  "kaufland",
  "mega",
  "image",
  "omv",
  "petrom",
  "glovo",
  "bolt",
  "uber",
  "hetzner",
  "openai",
  "anthropic",
  "github",
  "cash",
  "numerar",
  "adjustment",
  "opening",
  "refund",
  "fond",
  "urgenta",
  "rezerva",
  "rata",
  "vacanta",
  "joint",
  "account",
  "fund",
  "wedding",
  "mortgage",
  "casa",
  "masina",
]);

const CORPORATE_ENTITY_RE =
  /\b(?:s\.?\s*r\.?\s*l\.?|s\.a\.|p\.?f\.?a\.?|ltd\.?|limited|inc\.?|gmbh|b\.?v\.?|llc|plc|s\.c\.|i\.i\.|i\.f\.|asociatia|primaria|trezoreria|anaf|banca|bank|leasing|clinica|farmacie|spital|hotel|restaurant|supermarket|hypermarket|magazin)\b|\b(?:s\.?\s*a\.?|s\.?c\.?)$/i;

const POS_OR_GATEWAY_RE =
  /\b(?:pos\b|card\s+payment|plata\s+card|cumparare|apple\s+pay|google\s+pay|stripe|payu|netopia|euplatesc)\b/i;

const TRANSFER_CUE_RE =
  /\b(?:plata\s+op|op\s+nr|ordin\s+de\s+plata|transfer\s+(?:catre|de\s+la|bancar|instant|sepa|to|from)|bt\s*pay|faster\s+payment|sent\s+from|p2p|instant\s+transfer|sepa\s+transfer)\b/i;

function looksLikeHumanName(candidate: string): boolean {
  const trimmed = candidate.trim();
  if (!trimmed || trimmed.length < 3 || trimmed.length > 60) return false;
  if (/\d/.test(trimmed)) return false;
  const folded = FOLD_DIACRITICS(trimmed);
  if (CORPORATE_ENTITY_RE.test(folded) || POS_OR_GATEWAY_RE.test(folded)) return false;
  if (/[*@/:;#$%+=_]/.test(trimmed)) return false;

  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length < 2 || words.length > 4) return false;

  // Every token must be alphabetic (Unicode letters + optional hyphen/period for initial like "M.")
  for (const w of words) {
    if (!/^[\p{L}][\p{L}'-]*\.?$/u.test(w)) return false;
  }

  // Reject if ANY token is a known non-person pocket/institution/brand keyword
  const foldedWords = words.map((w) => FOLD_DIACRITICS(w).replace(/\.$/, "").toLowerCase());
  if (foldedWords.some((w) => NON_PERSON_TOKENS.has(w))) return false;

  // At least one word must have length >= 3 (rejects "A B")
  if (!foldedWords.some((w) => w.length >= 3)) return false;

  return true;
}

// Keep names local to matching. A name alone never establishes ownership.
export function transferNameKey(merchant: string | null, description: string | null): string | null {
  const namedTransfer = /^(?:(?:faster payment|transfer)\s+)?(?:to|from)\s+/i;
  for (const field of [merchant, namedTransfer.test(description?.trim() ?? "") ? description : null]) {
    const name = FOLD_DIACRITICS(field ?? "").trim().split(/\s*\|\s*|\s+-\s+/)[0]
      .replace(namedTransfer, "")
      .replace(/[-.,]+/g, " ").replace(/\s+/g, " ").trim();
    if (/\b(?:payment[s]?|transfer|faster|instant|sepa|sent|received|credit|debit)\b/i.test(name)) continue;
    if (looksLikeHumanName(name)) return name.toLowerCase();
  }
  return null;
}

export function verificationDisplay(merchant: string | null, description: string | null): string | null {
  if (!merchant || looksLikeHumanName(merchant) || /\b(?:temporary hold|card verification)\b/i.test(description ?? "")) {
    return description?.trim() && description.trim() !== merchant?.trim() ? description.trim() : "Card verification";
  }
  return merchant;
}

/**
 * Conservatively identifies transfers to/from individual people (e.g. family members,
 * friends, landlords) so they stay protected under "Transfers to people" until the user
 * explicitly marks them or creates a specific rule.
 */
export function isLikelyPersonTransfer(tx: {
  merchantName?: string | null;
  description?: string | null;
  isInternalTransfer?: boolean | number;
  amount?: number;
}): boolean {
  if (tx.isInternalTransfer) return false;

  const merchant = (tx.merchantName ?? "").trim();
  const desc = (tx.description ?? "").trim();
  const merchantFolded = FOLD_DIACRITICS(merchant);
  const descFolded = FOLD_DIACRITICS(desc);
  const combinedFolded = `${merchantFolded} ${descFolded}`;

  if (!merchant && !desc) return false;
  // Reject POS/gateway transactions anywhere, and corporate entities on the counterparty/merchant field
  // (free-text payment memos like "bani să iei pâine" or "nota restaurant" must NOT reject a real P2P transfer!)
  if (POS_OR_GATEWAY_RE.test(combinedFolded)) return false;
  if (merchant && CORPORATE_ENTITY_RE.test(merchantFolded)) return false;
  if (isProcessorPayout(merchant, desc)) return false;
  if (ATM_WITHDRAWAL_RE.test(combinedFolded) || CASH_DEPOSIT_RE.test(combinedFolded)) {
    return false;
  }

  // Pattern 1: Revolut / UK "To <Name>" or "From <Name>" in description or merchant (supports "| reference" and " - reference")
  for (const field of [desc, merchant]) {
    const segments = field.split(/\s*\|\s*|\s+-\s+/);
    for (const seg of segments) {
      const revolutMatch = seg.trim().match(/^(?:to|from)\s+([^;]+)$/i);
      if (revolutMatch && looksLikeHumanName(revolutMatch[1].trim())) {
        return true;
      }
    }
  }

  // Pattern 2: Inline Romanian/UK transfer wording "Transfer catre <Name>", "BT Pay catre <Name>", "Faster Payment to <Name>"
  const inlineMatch = desc.match(
    /(?:transfer\s+(?:catre|către|de\s+la|to|from)|bt\s*pay\s+(?:catre|către|to|from)|faster\s+payment\s+(?:to|from))\s+([^|;,]+?)(?:\s+-\s+|$)/i
  );
  if (inlineMatch && looksLikeHumanName(inlineMatch[1])) {
    return true;
  }

  // Pattern 3: Enable Banking / Revolut separated fields — clean human name in merchant_name + transfer cue (or leading "To "/"From ") in description
  if (
    merchant &&
    looksLikeHumanName(merchant) &&
    (TRANSFER_CUE_RE.test(descFolded) || /^(?:to|from)\s+/i.test(descFolded))
  ) {
    return true;
  }

  return false;
}
