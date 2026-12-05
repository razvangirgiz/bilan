import fs from "node:fs";
import { redactSensitivePatterns, sanitizeBankText } from "../security/sanitize.js";
import { isValidIsoDate } from "../utils/dates.js";
import { parseFlexibleAmount, type ParsedStatement } from "./csv-import.js";
import type { NormalizedTransaction } from "./types.js";

export class PdfStatementError extends Error {
  constructor(
    public readonly code:
      | "PDF_INVALID_FORMAT"
      | "PDF_PASSWORD_REQUIRED"
      | "PDF_SCANNED_NO_TEXT"
      | "PDF_NO_TRANSACTIONS",
    message: string
  ) {
    super(message);
    this.name = "PdfStatementError";
  }
}

export interface PdfParseOptions {
  defaultCurrency?: string;
  password?: string;
}

export interface PdfPositionedItem {
  x: number;
  text: string;
}

export interface PdfPositionedRow {
  y: number;
  items: PdfPositionedItem[];
  text: string;
}

const MAX_PDF_BYTES = 15 * 1024 * 1024; // 15 MB
const MAX_PDF_PAGES = 100;
const MAX_TEXT_ITEMS = 100_000;
const MAX_TOTAL_CHARS = 5_000_000;
const PDF_PARSE_TIMEOUT_MS = 25_000;

const MONTH_MAP: Record<string, number> = {
  jan: 1, january: 1, ian: 1, ianuarie: 1,
  feb: 2, february: 2, februarie: 2,
  mar: 3, march: 3, martie: 3,
  apr: 4, april: 4, aprilie: 4,
  may: 5, mai: 5,
  jun: 6, june: 6, iun: 6, iunie: 6,
  jul: 7, july: 7, iul: 7, iulie: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9, septembrie: 9,
  oct: 10, october: 10, octombrie: 10,
  nov: 11, november: 11, noi: 11, noiembrie: 11,
  dec: 12, december: 12, decembrie: 12,
};

function fold(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeMinusSigns(s: string): string {
  // Normalize Unicode minus (\u2212) and en-dash (\u2013) adjacent to digits into ASCII '-'
  return s
    .replace(/[\u2212\u2013]\s*(?=[€$£]?\s*\d)/g, "-")
    .replace(/(?<=\d[.,]\d{2})[\u2212\u2013](?=\s|$)/g, "-");
}

function buildIso(y: number, m: number, d: number): string | null {
  const fullY = y < 100 ? (y >= 70 ? 1900 + y : 2000 + y) : y;
  const iso = `${String(fullY).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  return isValidIsoDate(iso) ? iso : null;
}

function inferPdfDateOrder(lines: string[]): "DMY" | "MDY" {
  let dmyVotes = 0;
  let mdyVotes = 0;
  for (const raw of lines) {
    const m = raw.trim().match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})\b/);
    if (!m) continue;
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (a > 12 && b <= 12) dmyVotes++;
    else if (b > 12 && a <= 12) mdyVotes++;
  }
  return mdyVotes > dmyVotes ? "MDY" : "DMY";
}

function matchLeadingDate(
  line: string,
  dateOrder: "DMY" | "MDY" = "DMY"
): { date: string; valueDate: string | null; rest: string } | null {
  const trimmed = line.trim();

  const matchOne = (s: string): { date: string; rest: string } | null => {
    // YYYY-MM-DD / YYYY.MM.DD / YYYY/MM/DD
    const isoM = s.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})\b(.*)$/);
    if (isoM) {
      const d = buildIso(Number(isoM[1]), Number(isoM[2]), Number(isoM[3]));
      if (d) return { date: d, rest: isoM[4].trim() };
    }

    // DD.MM.YYYY / MM/DD/YYYY
    const dmyM = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})\b(.*)$/);
    if (dmyM) {
      const a = Number(dmyM[1]);
      const b = Number(dmyM[2]);
      const y = Number(dmyM[3]);
      let d: string | null;
      if (a > 12) d = buildIso(y, b, a);
      else if (b > 12) d = buildIso(y, a, b);
      else d = dateOrder === "MDY" ? buildIso(y, a, b) : buildIso(y, b, a);
      if (d) return { date: d, rest: dmyM[4].trim() };
    }

    // "15 Nov 2026" / "15 noiembrie 2026" (match directly on trimmed so slicing never misaligns!)
    const textDmy = s.match(/^(\d{1,2})\s+([\p{L}]{3,14})\.?\s*,?\s*(\d{4})\b(.*)$/u);
    if (textDmy) {
      const monKey = fold(textDmy[2]).toLowerCase();
      if (MONTH_MAP[monKey]) {
        const d = buildIso(Number(textDmy[3]), MONTH_MAP[monKey], Number(textDmy[1]));
        if (d) return { date: d, rest: textDmy[4].trim() };
      }
    }

    // "Nov 15, 2026" / "Dec 01 2026"
    const textMdy = s.match(/^([\p{L}]{3,14})\.?\s+(\d{1,2}),?\s+(\d{4})\b(.*)$/u);
    if (textMdy) {
      const monKey = fold(textMdy[1]).toLowerCase();
      if (MONTH_MAP[monKey]) {
        const d = buildIso(Number(textMdy[3]), MONTH_MAP[monKey], Number(textMdy[2]));
        if (d) return { date: d, rest: textMdy[4].trim() };
      }
    }

    return null;
  };

  const first = matchOne(trimmed);
  if (!first) return null;

  // Handle double-date bank lines (bookingDate + valueDate, e.g. "01.11.2026 02.11.2026 POS Lidl -50.00")
  const second = matchOne(first.rest);
  if (second) {
    return { date: first.date, valueDate: second.date, rest: second.rest };
  }
  return { date: first.date, valueDate: null, rest: first.rest };
}

// Summary / header / footer lines to NEVER parse as transactions (BT, ING, Revolut, Wise, Monzo)
const SUMMARY_OR_NOISE_RE =
  /^(?:sold\s+final\s+zi|sold\s+la\s+data|rulaj\s+(?:zi|total|perioada|debit|credit)|total\s+(?:debit|credit|rulaj|tranzactii|intrari|iesiri|money\s+in|money\s+out)|sold\s+(?:initial|final|precedent|disponibil)|opening\s+balance|closing\s+balance|starting\s+balance|ending\s+balance|balance\s+(?:brought|carried)\s+forward|page\s+\d+\s+of\s+\d+|pagina\s+\d+\s+din\s+\d+|date\s+description|data\s+descriere|data\s+tranzactie|account\s+transactions)/i;

// Section headings that introduce non-booked rows (e.g. Revolut "Reverted transactions" / "Pending")
const IGNORED_SECTION_START_RE =
  /^(?:reverted\s+transactions?|pending\s+transactions?|declined\s+transactions?|cancelled\s+transactions?|tranzactii\s+(?:anulate|respinse|in\s+asteptare))\b/i;

const ACTIVE_SECTION_RESUME_RE =
  /^(?:account\s+transactions?|completed\s+transactions?|booked\s+transactions?|tranzactii\s+cont)\b/i;

// Strict amount token regex:
// - NEVER merges space-separated description integers (e.g. "POS Lidl 340 150.00" stays "150.00", NOT "340150.00"!)
// - Supports leading +/-, accounting parens (120.50), trailing minus 120.50-, currency symbols & codes (including LEI)
const AMOUNT_TOKEN_RE =
  /(?:^|\s)((?:\(\s*(?:[A-Z]{3}\s*)?[€$£]?\s*\d{1,3}(?:[.,']\d{3})*(?:[.,]\d{2})\s*\)|[+-]?\s*(?:[A-Z]{3}\s*)?[€$£]?\s*(?:\d{1,3}(?:[.,']\d{3})*[.,]\d{2}|\d+[.,]\d{2})-?)(?:\s*(?:RON|EUR|GBP|USD|CHF|PLN|HUF|LEI|DR|CR))?)(?=\s|$)/gi;

const SUMMARY_INT_AMOUNT_RE =
  /(?:^|\s)([+-]?\s*(?:[A-Z]{3}\s*)?[€$£]?\s*(?:\d{1,3}(?:[.,']\d{3})*(?:[.,]\d{2})?|\d+(?:[.,]\d{2})?)-?(?:\s*(?:RON|EUR|GBP|USD|CHF|PLN|HUF|LEI))?)(?=\s|$)/gi;

interface ExtractedAmount {
  raw: string;
  index: number;
  end: number;
  value: number;
  explicitSign: boolean;
  ccy: string | null;
}

function parsePdfAmountToken(raw: string): { value: number; explicitSign: boolean; ccy: string | null } | null {
  const norm = normalizeMinusSigns(raw).trim();
  const ccyMatch = norm.match(/\b(RON|EUR|GBP|USD|CHF|PLN|HUF|LEI)\b/i);
  const symCcy = norm.includes("€") ? "EUR" : norm.includes("£") ? "GBP" : norm.includes("$") ? "USD" : null;
  const ccy = ccyMatch
    ? ccyMatch[1].toUpperCase() === "LEI"
      ? "RON"
      : ccyMatch[1].toUpperCase()
    : symCcy;

  let cleaned = norm;
  let trailingNeg = false;
  if (/\d-$/.test(cleaned.replace(/\s*(?:RON|EUR|GBP|USD|CHF|PLN|HUF|LEI|DR|CR)$/i, "").trim())) {
    trailingNeg = true;
    cleaned = cleaned.replace(/-(?=\s*(?:RON|EUR|GBP|USD|CHF|PLN|HUF|LEI|DR|CR)?$)/i, "");
  }

  const hasParens = /^\(.*\)$/.test(cleaned);
  const hasExplicitPlusMinus =
    hasParens ||
    trailingNeg ||
    /^[+-]/.test(cleaned) ||
    /\b(?:DR|CR)\b/i.test(cleaned);

  const val = parseFlexibleAmount(cleaned);
  if (val === null) return null;
  const signedVal = trailingNeg ? -Math.abs(val) : val;
  return { value: signedVal, explicitSign: hasExplicitPlusMinus, ccy };
}

function extractTrailingNumbers(
  text: string,
  allowInteger = false
): {
  bodyText: string;
  amounts: ExtractedAmount[];
  currencyHint: string | null;
} {
  const normText = normalizeMinusSigns(text);
  const matches: ExtractedAmount[] = [];
  const re = new RegExp((allowInteger ? SUMMARY_INT_AMOUNT_RE : AMOUNT_TOKEN_RE).source, "gi");
  let m: RegExpExecArray | null;
  while ((m = re.exec(normText)) !== null) {
    const raw = m[1].trim();
    if (/^\d{4}$/.test(raw)) continue;
    const parsed = parsePdfAmountToken(raw);
    if (!parsed) continue;
    matches.push({
      raw,
      index: m.index,
      end: m.index + m[0].length,
      value: parsed.value,
      explicitSign: parsed.explicitSign,
      ccy: parsed.ccy,
    });
  }

  if (matches.length === 0) {
    return { bodyText: text.trim(), amounts: [], currencyHint: null };
  }

  // Take the trailing contiguous block of up to 3 numeric tokens
  const trailing: ExtractedAmount[] = [];
  for (let i = matches.length - 1; i >= 0 && trailing.length < 3; i--) {
    const cur = matches[i];
    if (trailing.length === 0) {
      const tail = normText.slice(cur.end).trim();
      if (tail.length > 10) break;
      trailing.unshift(cur);
    } else {
      const next = trailing[0];
      const between = normText.slice(cur.end, next.index).trim();
      if (between.length <= 4 && !/[a-z]{4,}/i.test(between)) {
        trailing.unshift(cur);
      } else {
        break;
      }
    }
  }

  if (trailing.length === 0) {
    return { bodyText: text.trim(), amounts: [], currencyHint: null };
  }

  const cutAt = trailing[0].index;
  const bodyText = normText.slice(0, cutAt).trim();
  const currencyHint = trailing[trailing.length - 1].ccy ?? trailing.find((t) => t.ccy)?.ccy ?? null;
  return {
    bodyText,
    amounts: trailing,
    currencyHint,
  };
}

interface ColumnBands {
  debitX: number | null;
  creditX: number | null;
  balanceX: number | null;
}

function detectColumnBands(positionedRows?: PdfPositionedRow[]): ColumnBands {
  const bands: ColumnBands = { debitX: null, creditX: null, balanceX: null };
  if (!positionedRows) return bands;

  for (const row of positionedRows.slice(0, 80)) {
    const f = fold(row.text);
    const hasHeaderCue =
      /\b(?:debit|money\s+out|iesiri|cheltuieli|paid\s+out|withdrawals?)\b/i.test(f) &&
      /\b(?:credit|money\s+in|intrari|incasari|paid\s+in|deposits?)\b/i.test(f);
    if (!hasHeaderCue) continue;

    for (const it of row.items) {
      const t = fold(it.text).toLowerCase();
      if (/^(?:debit|money\s+out|iesiri|paid\s+out|withdrawals?|out)$/.test(t)) {
        bands.debitX = it.x;
      } else if (/^(?:credit|money\s+in|intrari|paid\s+in|deposits?|in)$/.test(t)) {
        bands.creditX = it.x;
      } else if (/^(?:balance|sold|running\s+balance)$/.test(t)) {
        bands.balanceX = it.x;
      }
    }
    if (bands.debitX !== null && bands.creditX !== null) break;
  }
  return bands;
}

function inferSignFromGeometry(
  row: PdfPositionedRow | undefined,
  bands: ColumnBands
): -1 | 1 | null {
  if (!row || bands.debitX === null || bands.creditX === null) return null;
  // Find numeric items in this row that fall nearest to debitX or creditX (ignoring balanceX)
  for (let i = row.items.length - 1; i >= 0; i--) {
    const it = row.items[i];
    const parsed = parsePdfAmountToken(it.text);
    if (!parsed || Math.abs(parsed.value) < 0.005) continue;
    if (bands.balanceX !== null && Math.abs(it.x - bands.balanceX) <= 35) continue;
    const distDebit = Math.abs(it.x - bands.debitX);
    const distCredit = Math.abs(it.x - bands.creditX);
    if (distDebit < distCredit && distDebit <= 65) return -1;
    if (distCredit < distDebit && distCredit <= 65) return 1;
  }
  return null;
}

/**
 * Pure line-based bank PDF statement parser (testable directly on extracted PDF lines
 * as well as live PDF buffers with optional X-coordinate geometry). Strips BT daily
 * subtotals (`SOLD FINAL ZI`, `RULAJ ZI`) and Revolut `"Reverted transactions"` / `"Pending"`.
 */
export function parseStatementPdfLines(
  lines: string[],
  options: PdfParseOptions = {},
  positionedRows?: PdfPositionedRow[]
): ParsedStatement {
  const defaultCurrency = (options.defaultCurrency ?? "RON").trim().toUpperCase();
  const dateOrder = inferPdfDateOrder(lines);
  const colBands = detectColumnBands(positionedRows);
  let detectedCurrency: string | null = null;
  let openingBalance: number | null = null;
  let closingBalance: number | null = null;
  let inIgnoredSection = false;
  let hasBalanceColumnHint = colBands.balanceX !== null;

  // Scan up to first 120 lines (handles cover-paged statements)
  for (const rawLine of lines.slice(0, 120)) {
    const f = fold(rawLine);
    const ccyHeader = f.match(
      /\b(?:currency|valuta|moneda|account\s+summary)\s*[:\-]?\s*(RON|EUR|GBP|USD|CHF|PLN|HUF|LEI)\b/i
    );
    if (ccyHeader && !detectedCurrency) {
      const c = ccyHeader[1].toUpperCase();
      detectedCurrency = c === "LEI" ? "RON" : c;
    }
    if (
      /\b(?:balance|sold)\b/i.test(f) &&
      /\b(?:date|data|description|descriere|money\s+out|debit|credit)\b/i.test(f)
    ) {
      hasBalanceColumnHint = true;
    }
  }

  interface PendingTx {
    bookingDate: string;
    valueDate: string;
    descriptionParts: string[];
    amount: number;
    explicitSign: boolean;
    runningBalance: number | null;
    currency: string;
    externalId: string | null;
  }

  const parsed: PendingTx[] = [];
  let current: PendingTx | null = null;
  // Buffer for BT 2-line transactions where line 1 has date + text and line 2 carries the amounts
  let awaitingAmounts: { date: string; valueDate: string; parts: string[] } | null = null;

  const commitTx = (
    date: string,
    valueDate: string,
    descParts: string[],
    amounts: ExtractedAmount[],
    currencyHint: string | null,
    posRow?: PdfPositionedRow
  ): PendingTx => {
    let amount = amounts[0].value;
    let explicitSign = amounts[0].explicitSign;
    let runningBalance: number | null = null;
    let chosenCcy = currencyHint;

    if (amounts.length === 3) {
      // Common 3-column layout: [Debit, Credit, Running Balance] (one of Debit/Credit is 0.00)
      const [col1, col2, col3] = amounts;
      runningBalance = col3.value;
      if (Math.abs(col1.value) < 0.005 && Math.abs(col2.value) >= 0.005) {
        amount = Math.abs(col2.value);
        explicitSign = true;
      } else if (Math.abs(col2.value) < 0.005 && Math.abs(col1.value) >= 0.005) {
        amount = -Math.abs(col1.value);
        explicitSign = true;
      } else {
        amount = Number((Math.abs(col2.value) - Math.abs(col1.value)).toFixed(2));
        explicitSign = true;
      }
      chosenCcy = col3.ccy ?? col2.ccy ?? col1.ccy ?? currencyHint;
    } else if (amounts.length === 2) {
      const [first, second] = amounts;
      // Guard against embedded foreign currency in description: "POS Amazon 20.00 EUR -100.00 RON"
      const foreignFirst =
        !hasBalanceColumnHint &&
        first.ccy &&
        second.ccy &&
        first.ccy !== second.ccy &&
        (second.explicitSign || second.ccy === (detectedCurrency ?? defaultCurrency));
      if (foreignFirst) {
        amount = second.value;
        explicitSign = second.explicitSign;
        runningBalance = null;
        chosenCcy = second.ccy;
      } else if (hasBalanceColumnHint || !second.explicitSign) {
        amount = first.value;
        explicitSign = first.explicitSign;
        runningBalance = second.value;
        chosenCcy = second.ccy ?? first.ccy ?? currencyHint;
      } else {
        amount = second.value;
        explicitSign = second.explicitSign;
        runningBalance = null;
        chosenCcy = second.ccy;
      }
    }

    // If still unsigned and we have X-coordinate column geometry, infer debit/credit sign!
    if (!explicitSign) {
      const geoSign = inferSignFromGeometry(posRow, colBands);
      if (geoSign !== null) {
        amount = geoSign * Math.abs(amount);
        explicitSign = true;
      }
    }

    const ccy = chosenCcy ?? detectedCurrency ?? defaultCurrency;
    if (chosenCcy && !detectedCurrency) detectedCurrency = chosenCcy;

    const joinedBody = descParts.join(" ");
    // Require an explicit separator + at least one digit so plain words like "REF PAYMENT" are never captured
    const refMatch = joinedBody.match(
      /\b(?:REF|ID|TRN)(?:\s*[:#-]\s*|\s+)(?=[A-Za-z0-9_-]*\d)([A-Za-z0-9_-]{5,32})\b/i
    );
    const created: PendingTx = {
      bookingDate: date,
      valueDate,
      descriptionParts: descParts.filter(Boolean),
      amount,
      explicitSign,
      runningBalance,
      currency: ccy,
      externalId: refMatch ? refMatch[1] : null,
    };
    parsed.push(created);
    return created;
  };

  for (let idx = 0; idx < lines.length; idx++) {
    const rawLine = lines[idx];
    const posRow = positionedRows?.[idx];
    const line = rawLine.replace(/\s+/g, " ").trim();
    if (!line) continue;
    const folded = fold(line);

    if (IGNORED_SECTION_START_RE.test(folded)) {
      inIgnoredSection = true;
      current = null;
      awaitingAmounts = null;
      continue;
    }
    if (inIgnoredSection && ACTIVE_SECTION_RESUME_RE.test(folded)) {
      inIgnoredSection = false;
      continue;
    }
    if (inIgnoredSection) continue;

    // Opening / closing balance summary lines (allow integer amounts like "Opening Balance 2000 RON")
    if (/\b(?:sold\s+initial|opening\s+balance|starting\s+balance|previous\s+balance)\b/i.test(folded)) {
      const { amounts, currencyHint } = extractTrailingNumbers(line, true);
      if (amounts.length > 0 && openingBalance === null) {
        openingBalance = amounts[amounts.length - 1].value;
      }
      if (currencyHint && !detectedCurrency) detectedCurrency = currencyHint;
      current = null;
      awaitingAmounts = null;
      continue;
    }
    if (/\b(?:sold\s+final(?!\s+zi)|closing\s+balance|ending\s+balance)\b/i.test(folded)) {
      const { amounts, currencyHint } = extractTrailingNumbers(line, true);
      if (amounts.length > 0) {
        closingBalance = amounts[amounts.length - 1].value;
      }
      if (currencyHint && !detectedCurrency) detectedCurrency = currencyHint;
      current = null;
      awaitingAmounts = null;
      continue;
    }

    if (SUMMARY_OR_NOISE_RE.test(folded)) {
      current = null;
      awaitingAmounts = null;
      continue;
    }

    const leadingDate = matchLeadingDate(line, dateOrder);
    if (leadingDate) {
      awaitingAmounts = null;
      if (SUMMARY_OR_NOISE_RE.test(fold(leadingDate.rest))) {
        current = null;
        continue;
      }

      const { bodyText, amounts, currencyHint } = extractTrailingNumbers(leadingDate.rest);
      if (amounts.length > 0) {
        current = commitTx(
          leadingDate.date,
          leadingDate.valueDate ?? leadingDate.date,
          bodyText ? [bodyText] : [],
          amounts,
          currencyHint,
          posRow
        );
        continue;
      }

      // BT 2-line row: date + description on line 1, amounts on line 2!
      if (leadingDate.rest.length >= 2) {
        awaitingAmounts = {
          date: leadingDate.date,
          valueDate: leadingDate.valueDate ?? leadingDate.date,
          parts: [leadingDate.rest],
        };
        current = null;
      }
      continue;
    }

    // Complete a buffered 2-line transaction if this line brings the trailing amounts
    if (awaitingAmounts) {
      const { bodyText, amounts, currencyHint } = extractTrailingNumbers(line);
      if (amounts.length > 0) {
        const parts = [...awaitingAmounts.parts];
        if (bodyText) parts.push(bodyText);
        current = commitTx(
          awaitingAmounts.date,
          awaitingAmounts.valueDate,
          parts,
          amounts,
          currencyHint,
          posRow
        );
        awaitingAmounts = null;
        continue;
      }
      if (awaitingAmounts.parts.length < 3 && line.length >= 2) {
        awaitingAmounts.parts.push(line);
        continue;
      }
      awaitingAmounts = null;
    }

    // Continuation line for multi-line descriptions
    if (current && line.length >= 2 && !SUMMARY_OR_NOISE_RE.test(folded)) {
      if (!/^(?:iban|bic|swift|revolut\s+bank\s+uab|banca\s+transilvania\s+s\.a\.)/i.test(folded)) {
        current.descriptionParts.push(line);
      }
    }
  }

  // Infer unsigned debit/credit signs from running balance deltas when balances exist
  const withBalances = parsed.filter((p) => p.runningBalance !== null);
  if (withBalances.length >= 2) {
    const isDesc = withBalances[0].bookingDate > withBalances[withBalances.length - 1].bookingDate;
    const chrono = isDesc ? [...parsed].reverse() : parsed;
    let prevBal: number | null = openingBalance;
    for (const item of chrono) {
      if (item.runningBalance !== null && prevBal !== null) {
        const delta = Number((item.runningBalance - prevBal).toFixed(2));
        if (Math.abs(Math.abs(delta) - Math.abs(item.amount)) <= 0.02) {
          item.amount = delta;
          item.explicitSign = true;
        }
      }
      if (item.runningBalance !== null) {
        prevBal = item.runningBalance;
      }
    }
    // Only back-calculate openingBalance if chrono[0] actually has a known sign (never fabricate openingBalance on unsigned first row!)
    if (openingBalance === null && chrono[0]?.runningBalance !== null && chrono[0].explicitSign) {
      openingBalance = Number((chrono[0].runningBalance - chrono[0].amount).toFixed(2));
    }
    if (closingBalance === null && chrono[chrono.length - 1]?.runningBalance !== null) {
      closingBalance = Number(chrono[chrono.length - 1].runningBalance!.toFixed(2));
    }
  }

  const transactions: NormalizedTransaction[] = parsed.map((p) => {
    const fullDesc = p.descriptionParts.join(" ").trim();
    const cleanDesc = redactSensitivePatterns(sanitizeBankText(fullDesc, 240));
    const merchant = cleanDesc
      ? sanitizeBankText(cleanDesc.split(/;|,|\|/)[0], 100)
      : null;
    return {
      externalId: p.externalId,
      bookingDate: p.bookingDate,
      valueDate: p.valueDate,
      amount: Number(p.amount.toFixed(2)),
      currency: p.currency,
      merchantName: merchant,
      description: cleanDesc,
      status: "booked",
    };
  });

  let periodStart: string | null = null;
  let periodEnd: string | null = null;
  for (const t of transactions) {
    if (!periodStart || t.bookingDate < periodStart) periodStart = t.bookingDate;
    if (!periodEnd || t.bookingDate > periodEnd) periodEnd = t.bookingDate;
  }

  return {
    transactions,
    openingBalance,
    closingBalance,
    periodStart,
    periodEnd,
    detectedCurrency,
  };
}

/**
 * Extracts coordinate-sorted visual lines from a PDF buffer using lazy-loaded `pdfjs-dist`
 * with strict memory, page, item, and timeout bounds, then parses transactions + balances.
 */
export async function parseStatementPdfBuffer(
  buffer: Buffer | Uint8Array,
  options: PdfParseOptions = {}
): Promise<ParsedStatement> {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.byteLength === 0) {
    throw new PdfStatementError("PDF_INVALID_FORMAT", "Uploaded PDF file is empty.");
  }
  if (bytes.byteLength > MAX_PDF_BYTES) {
    throw new PdfStatementError(
      "PDF_INVALID_FORMAT",
      `PDF exceeds maximum allowed size (${MAX_PDF_BYTES / (1024 * 1024)} MB).`
    );
  }
  // Validate `%PDF-` magic header
  const magic = Buffer.from(bytes.subarray(0, 5)).toString("ascii");
  if (magic !== "%PDF-") {
    throw new PdfStatementError(
      "PDF_INVALID_FORMAT",
      "Uploaded file does not have a valid %PDF- header."
    );
  }

  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(bytes),
    password: options.password,
    useSystemFonts: false,
    disableFontFace: true,
    useWasm: false,
    maxImageSize: 0,
    useWorkerFetch: false,
    disableRange: true,
    disableStream: true,
    disableAutoFetch: true,
    enableXfa: false,
    verbosity: 0,
  } as Parameters<typeof pdfjs.getDocument>[0]);

  const deadline = Date.now() + PDF_PARSE_TIMEOUT_MS;
  const checkDeadline = () => {
    if (Date.now() > deadline) {
      throw new PdfStatementError("PDF_INVALID_FORMAT", "PDF parsing timed out.");
    }
  };

  let timer: NodeJS.Timeout | null = null;
  let doc: Awaited<typeof loadingTask.promise>;
  try {
    doc = await Promise.race([
      loadingTask.promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          void loadingTask.destroy().catch(() => {});
          reject(new PdfStatementError("PDF_INVALID_FORMAT", "PDF parsing timed out."));
        }, PDF_PARSE_TIMEOUT_MS);
        timer.unref?.();
      }),
    ]);
  } catch (err: unknown) {
    if (err instanceof PdfStatementError) throw err;
    const name = err && typeof err === "object" && "name" in err ? String((err as { name: unknown }).name) : "";
    const msg = err instanceof Error ? err.message : String(err);
    if (name === "PasswordException" || /password|encrypted/i.test(msg)) {
      throw new PdfStatementError(
        "PDF_PASSWORD_REQUIRED",
        "This PDF statement is password-protected (many Romanian banks use your CNP or last digits). Pass 'password' and retry."
      );
    }
    throw new PdfStatementError("PDF_INVALID_FORMAT", `Failed to read PDF statement: ${msg}`);
  } finally {
    if (timer) clearTimeout(timer);
  }

  try {
    if (doc.numPages > MAX_PDF_PAGES) {
      throw new PdfStatementError(
        "PDF_INVALID_FORMAT",
        `PDF has ${doc.numPages} pages (max supported is ${MAX_PDF_PAGES}). Split the statement into smaller periods.`
      );
    }

    const allLines: string[] = [];
    const allPositionedRows: PdfPositionedRow[] = [];
    let totalTextItems = 0;
    let totalChars = 0;

    for (let pageNum = 1; pageNum <= doc.numPages; pageNum++) {
      checkDeadline();
      const page = await doc.getPage(pageNum);
      try {
        const content = await page.getTextContent();
        const positioned: Array<{ x: number; y: number; text: string }> = [];

        for (const item of content.items) {
          if (!item || typeof item !== "object" || !("str" in item)) continue;
          const text = String((item as { str: string }).str).trim();
          if (!text) continue;
          totalTextItems++;
          totalChars += text.length;
          if (totalTextItems > MAX_TEXT_ITEMS || totalChars > MAX_TOTAL_CHARS) {
            throw new PdfStatementError(
              "PDF_INVALID_FORMAT",
              "PDF text content exceeds safety limits."
            );
          }
          const transform = (item as { transform?: number[] }).transform;
          const x = Array.isArray(transform) && transform.length >= 6 ? transform[4] : 0;
          const y = Array.isArray(transform) && transform.length >= 6 ? transform[5] : 0;
          positioned.push({ x, y, text });
        }

        // Group items into visual rows in O(N log N) sort + O(N) single pass (since sorted by Y DESC)
        positioned.sort((a, b) => b.y - a.y || a.x - b.x);
        const rows: Array<{ y: number; items: PdfPositionedItem[] }> = [];
        for (const p of positioned) {
          const last = rows.length > 0 ? rows[rows.length - 1] : null;
          if (last && Math.abs(last.y - p.y) <= 3.0) {
            last.items.push({ x: p.x, text: p.text });
          } else {
            rows.push({ y: p.y, items: [{ x: p.x, text: p.text }] });
          }
        }

        for (const row of rows) {
          row.items.sort((a, b) => a.x - b.x);
          const line = row.items.map((it) => it.text).join(" ").trim();
          if (line) {
            allLines.push(line);
            allPositionedRows.push({ y: row.y, items: row.items, text: line });
          }
        }
      } finally {
        page.cleanup();
      }
    }

    if (doc.numPages > 0 && totalTextItems === 0) {
      throw new PdfStatementError(
        "PDF_SCANNED_NO_TEXT",
        "This PDF appears to be a scanned image with no selectable text. Export a digital PDF or CSV statement from your banking app instead."
      );
    }

    const result = parseStatementPdfLines(allLines, options, allPositionedRows);
    if (result.transactions.length === 0) {
      throw new PdfStatementError(
        "PDF_NO_TRANSACTIONS",
        "No transactions could be extracted from this PDF. Export a CSV statement or a bank account PDF statement with transaction lines."
      );
    }
    return result;
  } finally {
    await doc.cleanup();
    if ("destroy" in doc && typeof (doc as { destroy?: () => Promise<void> }).destroy === "function") {
      await (doc as { destroy: () => Promise<void> }).destroy();
    }
  }
}

export async function parseStatementPdf(
  filePath: string,
  options: PdfParseOptions = {}
): Promise<ParsedStatement> {
  const st = fs.statSync(filePath);
  if (st.size > MAX_PDF_BYTES) {
    throw new PdfStatementError(
      "PDF_INVALID_FORMAT",
      `PDF exceeds maximum allowed size (${MAX_PDF_BYTES / (1024 * 1024)} MB).`
    );
  }
  const buf = fs.readFileSync(filePath);
  return parseStatementPdfBuffer(buf, options);
}
