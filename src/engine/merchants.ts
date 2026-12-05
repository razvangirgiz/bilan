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
  /^(?:payu|netopia|euplatesc|mobilpay|stripe|sq|sumup|izettle|crv|paypal|pp|pos|plata\s+card|cumparare\s+pos|tranzactie\s+pos|card\s+payment|contactless|visa|mastercard|mc)\s*[*:/-]\s*/i;

const LEADING_NOISE_RE =
  /^(?:https?:\/\/)?(?:www\.)?/i;

const LEGAL_SUFFIX_RE =
  /\b(?:s\.?r\.?l\.?|s\.?a\.?|p\.?f\.?a\.?|ltd\.?|limited|inc\.?|corp\.?|gmbh|b\.?v\.?|n\.?v\.?|llc|plc|a\.?g\.?|s\.?a\.?s\.?|s\.?a\.?r\.?l\.?|oy|ab|aps|as|sl)\b\.?/gi;

const CITY_COUNTRY_SUFFIX_RE =
  /\b(?:bucharest|bucuresti|arad|cluj(?:-napoca)?|timisoara|iasi|brasov|constanta|oradea|sibiu|craiova|ploiesti|galati|london|dublin|amsterdam|luxembourg|san\s+francisco|seattle|new\s+york|singapore|berlin|munich|paris|madrid|milan|warsaw|vilnius|tallinn|rou|romania|gbr|uk|gb|irl|ie|nld|nl|lux|lu|usa|us|deu|de|fra|fr|esp|es|ita|it|ro|online|store|shop|retail)\b$/i;

const TRAILING_TERMINAL_RE =
  /(?:[\s-]+(?:dt|bf\d+|sfc\d+|c\d+|m\d+|\d+m|pos\d*|ro\d*|#\w+|\*\d{3,4}|x{2,}\d{3,4}|\d{2,}))+$/i;

const CARD_AND_REF_RE =
  /(?:\bcard\s*\*?\d{3,4}\b|\bxxxx\d{3,4}\b|\*\d{4}\b|\bref[:\s#-]*[a-z0-9-]{4,}\b|\binv(?:oice)?[:\s#-]*[a-z0-9-]{3,}\b|\b\d{4,}\b)/gi;

function toDisplayCase(raw: string): string {
  return raw
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => {
      if (w.length <= 3 && /^[A-Z0-9]+$/.test(w)) return w;
      return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
    })
    .join(" ");
}

export function normalizeMerchant(
  merchantName: string | null | undefined,
  description?: string | null
): NormalizedMerchantResult {
  const raw = (merchantName?.trim() || description?.trim() || "").trim();
  if (!raw) {
    return { cleanedMerchant: "Unknown", merchantKey: "" };
  }

  const combined = `${merchantName ?? ""} ${description ?? ""}`;
  const foldedCombined = FOLD_DIACRITICS(combined);

  // 1. Check well-known platform / brand rules first (keeps Google One != YouTube Premium, Apple.com/bill verbatim)
  for (const [pattern, display, key] of PLATFORM_RULES) {
    if (pattern.test(FOLD_DIACRITICS(raw)) || (merchantName && pattern.test(foldedCombined) && !/\b(?:to|from)\s+/i.test(raw))) {
      // Avoid hijacking P2P transfers like "To Razvan" when description mentions another brand
      if (!/^(?:to|from)\s+/i.test(raw)) {
        return { cleanedMerchant: display, merchantKey: key };
      }
    }
  }

  let text = FOLD_DIACRITICS(raw);

  // 2. Strip repeated payment gateway wrappers (e.g. "Payu*vodafone.ro")
  for (let i = 0; i < 3; i++) {
    const next = text.replace(GATEWAY_PREFIX_RE, "").trim();
    if (next === text) break;
    text = next;
  }
  text = text.replace(LEADING_NOISE_RE, "").trim();

  // 3. Strip common domain TLDs (unless apple.com/bill, already handled above)
  text = text.replace(/\.(?:ro|com|eu|co\.uk|uk|net|org|io|app|de|fr|nl)(?:\/[^\s]*)?$/i, "").trim();

  // 4. Strip card suffixes, reference numbers, legal suffixes
  text = text.replace(CARD_AND_REF_RE, " ");
  text = text.replace(LEGAL_SUFFIX_RE, " ");
  text = text.replace(/[_*|,;]+/g, " ").replace(/\s+/g, " ").trim();

  // 5. Iteratively strip trailing terminal/store/city/country codes
  for (let i = 0; i < 4; i++) {
    const prev = text;
    text = text.replace(TRAILING_TERMINAL_RE, "").trim();
    text = text.replace(CITY_COUNTRY_SUFFIX_RE, "").trim();
    text = text.replace(/[-/]+$/, "").trim();
    if (text === prev || text.length <= 2) break;
  }

  text = text.replace(/\s+/g, " ").trim();
  const fallback = FOLD_DIACRITICS(raw).replace(/\s+/g, " ").trim();
  const finalBase = text.length >= 2 ? text : fallback;

  const merchantKey = finalBase
    .toLowerCase()
    .replace(/[^a-z0-9./\s-]/g, "")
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

  if (!keyA && !keyB) return true;
  if (!keyA || !keyB) return false;
  if (keyA === keyB) return true;
  if (keyA.length >= 4 && keyB.length >= 4 && (keyA.includes(keyB) || keyB.includes(keyA))) {
    return true;
  }

  const tokenize = (s: string): Set<string> =>
    new Set(
      FOLD_DIACRITICS(s)
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, " ")
        .split(/\s+/)
        .filter((t) => t.length >= 2)
    );

  const tokA = tokenize(`${keyA} ${aDesc ?? ""}`);
  const tokB = tokenize(`${keyB} ${bDesc ?? ""}`);
  if (tokA.size === 0 || tokB.size === 0) return false;

  let inter = 0;
  for (const t of tokA) {
    if (tokB.has(t)) inter++;
  }
  const union = tokA.size + tokB.size - inter;
  if (union > 0 && inter / union >= 0.6) return true;

  // Also check containment on key tokens alone (handles brief bank desc vs verbose CSV desc)
  const keyTokA = tokenize(keyA);
  const keyTokB = tokenize(keyB);
  if (keyTokA.size > 0 && keyTokB.size > 0) {
    let keyInter = 0;
    for (const t of keyTokA) {
      if (keyTokB.has(t)) keyInter++;
    }
    const minSize = Math.min(keyTokA.size, keyTokB.size);
    if (minSize > 0 && keyInter / minSize >= 0.6) return true;
  }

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
  // Exclude Stripe-hosted SaaS billing like "STRIPE*NOTION" (has merchant after asterisk)
  if (/stripe\*[a-z0-9]{2,}/i.test(text)) return false;
  return true;
}

const FEE_EXCLUSION_RE =
  /\b(?:comision|fee|taxa|charge|interest|dobanda|commission|penalitate|penalty)\b/i;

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
  return ATM_WITHDRAWAL_RE.test(text);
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
]);

const CORPORATE_OR_POS_RE =
  /\b(?:s\.?r\.?l\.?|s\.?a\.?|p\.?f\.?a\.?|ltd\.?|limited|inc\.?|gmbh|b\.?v\.?|llc|plc|s\.?c\.?|i\.?i\.?|i\.?f\.?|pos\b|card\s+payment|plata\s+card|cumparare|apple\s+pay|google\s+pay|stripe|payu|netopia|euplatesc|asociatia|primaria|trezoreria|anaf|banca|bank|leasing|clinica|farmacie|spital|hotel|restaurant|supermarket|hypermarket|magazin)\b/i;

const TRANSFER_CUE_RE =
  /\b(?:plata\s+op|op\s+nr|ordin\s+de\s+plata|transfer\s+(?:catre|de\s+la|bancar|instant|sepa|to|from)|bt\s*pay|faster\s+payment|sent\s+from|p2p|instant\s+transfer|sepa\s+transfer)\b/i;

function looksLikeHumanName(candidate: string): boolean {
  const trimmed = candidate.trim();
  if (!trimmed || trimmed.length < 3 || trimmed.length > 60) return false;
  if (/\d/.test(trimmed)) return false;
  if (CORPORATE_OR_POS_RE.test(FOLD_DIACRITICS(trimmed))) return false;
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
  const combinedFolded = FOLD_DIACRITICS(`${merchant} ${desc}`);

  if (!merchant && !desc) return false;
  if (CORPORATE_OR_POS_RE.test(combinedFolded)) return false;
  if (isProcessorPayout(merchant, desc)) return false;
  if (ATM_WITHDRAWAL_RE.test(combinedFolded) || CASH_DEPOSIT_RE.test(combinedFolded)) {
    return false;
  }

  // Pattern 1: Revolut / UK "To <Name>" or "From <Name>" in description or merchant (even when followed by "| reference")
  for (const field of [desc, merchant]) {
    const segments = field.split("|");
    for (const seg of segments) {
      const revolutMatch = seg.trim().match(/^(?:to|from)\s+([^;]+)$/i);
      if (revolutMatch && looksLikeHumanName(revolutMatch[1].trim())) {
        return true;
      }
    }
  }

  // Pattern 2: Inline Romanian/UK transfer wording "Transfer catre <Name>", "BT Pay catre <Name>", "Faster Payment to <Name>"
  const inlineMatch = desc.match(
    /(?:transfer\s+(?:catre|către|de\s+la|to|from)|bt\s*pay\s+(?:catre|către|to|from)|faster\s+payment\s+(?:to|from))\s+([^|;,]+)/i
  );
  if (inlineMatch && looksLikeHumanName(inlineMatch[1])) {
    return true;
  }

  // Pattern 3: Enable Banking separated fields — clean human name in merchant_name + transfer cue in description
  if (merchant && looksLikeHumanName(merchant) && TRANSFER_CUE_RE.test(FOLD_DIACRITICS(desc))) {
    return true;
  }

  return false;
}
