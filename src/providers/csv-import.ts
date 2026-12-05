import fs from "node:fs";
import { redactSensitivePatterns, sanitizeBankText } from "../security/sanitize.js";
import { isValidIsoDate } from "../utils/dates.js";
import type { NormalizedTransaction } from "./types.js";

export interface CsvColumnMapping {
  dateColumn?: string;
  valueDateColumn?: string;
  amountColumn?: string;
  debitColumn?: string;
  creditColumn?: string;
  balanceColumn?: string;
  currencyColumn?: string;
  merchantColumn?: string;
  descriptionColumn?: string;
  externalIdColumn?: string;
  defaultCurrency?: string;
  delimiter?: string;
}

export interface ParsedStatement {
  transactions: NormalizedTransaction[];
  openingBalance: number | null;
  closingBalance: number | null;
  periodStart: string | null;
  periodEnd: string | null;
  detectedCurrency: string | null;
}

const MONTH_MAP: Record<string, number> = {
  // English
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
  // Romanian (diacritics stripped)
  ian: 1, ianuarie: 1,
  februarie: 2,
  martie: 3,
  aprilie: 4,
  mai: 5,
  iun: 6, iunie: 6,
  iul: 7, iulie: 7,
  septembrie: 9,
  octombrie: 10,
  noi: 11, noiembrie: 11,
  decembrie: 12,
};

const SKIPPED_STATES = new Set([
  "REVERTED",
  "DECLINED",
  "FAILED",
  "CANCELLED",
  "CANCELED",
  "REJECTED",
  "CNCL",
  "CANC",
  "RJCT",
  "INFO",
]);

/**
 * Stateful RFC 4180 CSV parser supporting multiline quoted fields and escaped quotes (`""`).
 */
function parseCsvRows(raw: string, delimiter: string): string[][] {
  const text = raw.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"' && field.trim().length === 0) {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) {
        rows.push(row);
      }
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((cell) => cell.length > 0)) {
      rows.push(row);
    }
  }

  return rows;
}

function normalizeHeader(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .toLowerCase()
    .trim();
}

function findHeaderIndex(
  headers: string[],
  explicit: string | undefined,
  candidates: string[],
  options: { exactOnly?: boolean; exclude?: string[] } = {}
): number {
  const norm = headers.map(normalizeHeader);
  if (explicit) {
    const target = normalizeHeader(explicit);
    const idx = norm.indexOf(target);
    return idx;
  }
  const isExcluded = (h: string) =>
    Boolean(options.exclude?.some((ex) => h.includes(ex)));

  // First pass: exact header matches
  for (const cand of candidates) {
    const idx = norm.findIndex((h) => !isExcluded(h) && h === cand);
    if (idx !== -1) return idx;
  }
  if (options.exactOnly) return -1;

  // Second pass: substring matches
  for (const cand of candidates) {
    const idx = norm.findIndex((h) => !isExcluded(h) && h.includes(cand));
    if (idx !== -1) return idx;
  }
  return -1;
}

function buildIsoDate(year: number, month: number, day: number): string | null {
  const fullYear = year < 100 ? (year >= 70 ? 1900 + year : 2000 + year) : year;
  if (fullYear < 1970 || fullYear > 2100) return null;
  const iso = `${String(fullYear).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return isValidIsoDate(iso) ? iso : null;
}

function inferDateOrder(samples: string[]): "DMY" | "MDY" {
  let dmyVotes = 0;
  let mdyVotes = 0;
  for (const raw of samples) {
    const s = raw.trim();
    if (/^\d{4}[-/.]\d{2}[-/.]\d{2}/.test(s)) continue;
    const m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})\b/);
    if (!m) continue;
    const first = Number.parseInt(m[1], 10);
    const second = Number.parseInt(m[2], 10);
    if (first > 12 && second <= 12) dmyVotes++;
    else if (second > 12 && first <= 12) mdyVotes++;
  }
  if (mdyVotes > dmyVotes) return "MDY";
  return "DMY";
}

function parseFlexibleDate(raw: string, dateOrder: "DMY" | "MDY" = "DMY"): string | null {
  const s = raw.trim();
  if (!s) return null;

  // YYYY-MM-DD or YYYY/MM/DD (with optional timestamp)
  const iso = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:$|[\sT])/);
  if (iso) {
    return buildIsoDate(
      Number.parseInt(iso[1], 10),
      Number.parseInt(iso[2], 10),
      Number.parseInt(iso[3], 10)
    );
  }

  // DD.MM.YYYY / DD/MM/YYYY / MM/DD/YYYY / DD-MM-YY
  const numeric = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})(?:$|\s)/);
  if (numeric) {
    const a = Number.parseInt(numeric[1], 10);
    const b = Number.parseInt(numeric[2], 10);
    const y = Number.parseInt(numeric[3], 10);

    // Explicit unambiguous check before applying column order
    if (a > 12 && b <= 12) return buildIsoDate(y, b, a);
    if (b > 12 && a <= 12) return buildIsoDate(y, a, b);
    return dateOrder === "MDY" ? buildIsoDate(y, a, b) : buildIsoDate(y, b, a);
  }

  // Textual month formats: "02 Dec 2026", "15 ianuarie 2026", "Dec 02, 2026"
  const norm = s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

  const dmyText = norm.match(/^(\d{1,2})[\s.-]+([a-z]+)\.?[\s,.-]+(\d{2,4})(?:$|\s)/);
  if (dmyText) {
    const month = MONTH_MAP[dmyText[2]];
    if (month) {
      return buildIsoDate(
        Number.parseInt(dmyText[3], 10),
        month,
        Number.parseInt(dmyText[1], 10)
      );
    }
  }

  const mdyText = norm.match(/^([a-z]+)\.?[\s.-]+(\d{1,2})[\s,.-]+(\d{2,4})(?:$|\s)/);
  if (mdyText) {
    const month = MONTH_MAP[mdyText[1]];
    if (month) {
      return buildIsoDate(
        Number.parseInt(mdyText[3], 10),
        month,
        Number.parseInt(mdyText[2], 10)
      );
    }
  }

  return null;
}

type DecimalHint = "." | "," | null;

function cleanAmountToken(raw: string): { core: string; negative: boolean } | null {
  let s = raw.trim();
  if (!s) return null;

  let negative = false;

  // Accounting parentheses: "(250.00)" or "( 250,00 RON )"
  if (s.startsWith("(") && s.endsWith(")")) {
    negative = true;
    s = s.slice(1, -1).trim();
  }

  // Normalize Unicode minus / dashes
  s = s.replace(/[\u2212\u2013\u2014]/g, "-");

  // Debit/Credit markers
  if (/\b(?:DR|DBIT)\b/i.test(s)) {
    negative = true;
    s = s.replace(/\b(?:DR|DBIT)\b/gi, "").trim();
  } else if (/\b(?:CR|CRDT)\b/i.test(s)) {
    s = s.replace(/\b(?:CR|CRDT)\b/gi, "").trim();
  }

  // Strip currency symbols and leading/trailing ISO currency codes (e.g. "RON", "EUR")
  s = s
    .replace(/^[A-Za-z]{3}\s+/, "")
    .replace(/\s+[A-Za-z]{3}$/, "")
    .replace(/[€$£¥]/g, "")
    .trim();

  // Leading or trailing sign
  if (s.startsWith("-")) {
    negative = !negative;
    s = s.slice(1).trim();
  } else if (s.startsWith("+")) {
    s = s.slice(1).trim();
  }
  if (s.endsWith("-")) {
    negative = !negative;
    s = s.slice(0, -1).trim();
  } else if (s.endsWith("+")) {
    s = s.slice(0, -1).trim();
  }

  // Strip spaces, non-breaking spaces, and Swiss apostrophe thousands separators
  s = s.replace(/[\s\u00A0\u202F']/g, "");
  if (!s) return null;

  return { core: s, negative };
}

function inferDecimalSeparator(samples: string[]): DecimalHint {
  let dotDecimals = 0;
  let commaDecimals = 0;

  for (const raw of samples) {
    const tok = cleanAmountToken(raw);
    if (!tok) continue;
    const c = tok.core;
    const hasComma = c.includes(",");
    const hasDot = c.includes(".");

    if (hasComma && hasDot) {
      if (c.lastIndexOf(",") > c.lastIndexOf(".")) commaDecimals += 3;
      else dotDecimals += 3;
    } else if (hasComma) {
      if ((c.match(/,/g) ?? []).length > 1) {
        dotDecimals += 2; // multiple commas = thousands
      } else if (/,\d{1,2}$/.test(c)) {
        commaDecimals += 1;
      } else if (/^\d{1,3},\d{3}$/.test(c)) {
        dotDecimals += 1;
      }
    } else if (hasDot) {
      if ((c.match(/\./g) ?? []).length > 1) {
        commaDecimals += 2; // multiple dots = thousands
      } else if (/\.\d{1,2}$/.test(c)) {
        dotDecimals += 1;
      }
    }
  }

  if (dotDecimals > commaDecimals) return ".";
  if (commaDecimals > dotDecimals) return ",";
  return null;
}

export function parseFlexibleAmount(
  raw: string | undefined,
  decimalHint: DecimalHint = null
): number | null {
  if (!raw) return null;
  const tok = cleanAmountToken(raw);
  if (!tok) return null;

  let cleaned = tok.core;
  const hasComma = cleaned.includes(",");
  const hasDot = cleaned.includes(".");

  if (hasComma && hasDot) {
    if (cleaned.lastIndexOf(",") > cleaned.lastIndexOf(".")) {
      cleaned = cleaned.replace(/\./g, "").replace(",", ".");
    } else {
      cleaned = cleaned.replace(/,/g, "");
    }
  } else if (hasComma) {
    const commaCount = (cleaned.match(/,/g) ?? []).length;
    if (commaCount > 1) {
      // e.g. "1,000,000" -> thousands
      if (!/^\d{1,3}(,\d{3})+$/.test(cleaned)) return null;
      cleaned = cleaned.replace(/,/g, "");
    } else if (decimalHint === ".") {
      // Column uses dot decimals -> comma is thousands separator
      if (/^\d{1,3},\d{3}$/.test(cleaned)) {
        cleaned = cleaned.replace(/,/g, "");
      } else {
        return null;
      }
    } else if (/^\d{1,3},\d{3}$/.test(cleaned) && decimalHint !== ",") {
      // Ambiguous single comma with 3 digits (e.g. "1,200") -> treat as thousands
      cleaned = cleaned.replace(/,/g, "");
    } else {
      cleaned = cleaned.replace(",", ".");
    }
  } else if (hasDot) {
    const dotCount = (cleaned.match(/\./g) ?? []).length;
    if (dotCount > 1) {
      // e.g. "1.000.000" -> EU thousands
      if (!/^\d{1,3}(\.\d{3})+$/.test(cleaned)) return null;
      cleaned = cleaned.replace(/\./g, "");
    } else if (decimalHint === "," && /^\d{1,3}\.\d{3}$/.test(cleaned)) {
      cleaned = cleaned.replace(/\./g, "");
    }
  }

  // Strict numeric validation: prevents dates like "2026-12-02" or text from parsing as numbers
  if (!/^\d+(?:\.\d+)?$/.test(cleaned)) return null;

  const num = Number.parseFloat(cleaned);
  if (!Number.isFinite(num)) return null;
  return tok.negative ? -Math.abs(num) : num;
}

const DATE_CANDIDATES = [
  "booking_date",
  "booking date",
  "data tranzactie",
  "data tranzactiei",
  "data operatiunii",
  "data inregistrarii",
  "completed date",
  "started date",
  "transaction date",
  "date",
  "data",
];

const AMOUNT_CANDIDATES = ["amount", "suma", "valoare", "value", "total"];
const AMOUNT_EXCLUDE = [
  "date",
  "data",
  "time",
  "balance",
  "sold",
  "balanta",
  "fee",
  "comision",
  "tax",
  "exchange",
  "rate",
  "curs",
];
const DEBIT_CANDIDATES = ["debit", "iesiri", "retragere", "plata", "money out", "paid out"];
const CREDIT_CANDIDATES = ["credit", "intrari", "incasare", "money in", "paid in"];
const CURRENCY_CANDIDATES = ["currency", "valuta", "moneda", "ccy"];
const MERCHANT_CANDIDATES = [
  "merchant",
  "counterparty",
  "beneficiar",
  "partener",
  "platitor",
  "name",
  "payee",
];
const DESC_CANDIDATES = [
  "description",
  "descriere",
  "detalii tranzactie",
  "detalii",
  "explicatii",
  "reference",
  "memo",
  "details",
];
const EXTERNAL_ID_CANDIDATES = [
  "transaction_id",
  "transaction id",
  "id tranzactie",
  "entry_reference",
  "referinta tranzactie",
  "referinta",
  "tx_id",
  "tx id",
];
const FEE_CANDIDATES = ["fee", "comision"];
const STATE_CANDIDATES = ["state", "status", "stare"];
const VALUE_DATE_CANDIDATES = [
  "value_date",
  "value date",
  "data valuta",
  "data valutei",
  "data decontare",
  "data decontarii",
  "started date",
];
const BALANCE_CANDIDATES = ["balance", "sold", "sold disponibil", "running balance", "balanta"];

interface DetectedHeader {
  rows: string[][];
  headerRowIdx: number;
  delimiter: string;
  headers: string[];
  dateIdx: number;
  amountIdx: number;
  debitIdx: number;
  creditIdx: number;
  score: number;
}

function detectCsvHeader(raw: string, mapping: CsvColumnMapping): DetectedHeader | null {
  const delimiters = mapping.delimiter ? [mapping.delimiter] : [";", ",", "\t"];
  let best: DetectedHeader | null = null;

  for (const delim of delimiters) {
    const rows = parseCsvRows(raw, delim);
    if (rows.length < 2) continue;

    const scanLimit = Math.min(rows.length, 30);
    for (let i = 0; i < scanLimit; i++) {
      const cols = rows[i];
      if (cols.length < 2) continue;

      const dateIdx = findHeaderIndex(cols, mapping.dateColumn, DATE_CANDIDATES);
      const amountIdx = findHeaderIndex(cols, mapping.amountColumn, AMOUNT_CANDIDATES, {
        exclude: mapping.amountColumn ? undefined : AMOUNT_EXCLUDE,
      });
      const debitIdx = findHeaderIndex(cols, mapping.debitColumn, DEBIT_CANDIDATES, {
        exclude: mapping.debitColumn ? undefined : ["date", "data", "card"],
      });
      const creditIdx = findHeaderIndex(cols, mapping.creditColumn, CREDIT_CANDIDATES, {
        exclude: mapping.creditColumn ? undefined : ["date", "data", "card"],
      });

      const hasAmount = amountIdx !== -1;
      const hasDebitCredit = debitIdx !== -1 && creditIdx !== -1;
      if (dateIdx === -1 || (!hasAmount && !hasDebitCredit)) continue;

      // Prefer rows with more columns and earlier header position when equally valid
      const nextRowCols = rows[i + 1]?.length ?? 0;
      const colMatchBonus = nextRowCols >= Math.max(2, cols.length - 1) ? 10 : 0;
      const exactAmountBonus =
        amountIdx !== -1 &&
        ["amount", "suma", "valoare"].includes(normalizeHeader(cols[amountIdx]))
          ? 5
          : 0;
      const dcBonus = hasDebitCredit ? 4 : 0;
      const score = cols.length + colMatchBonus + exactAmountBonus + dcBonus - i * 0.1;

      if (!best || score > best.score) {
        best = {
          rows,
          headerRowIdx: i,
          delimiter: delim,
          headers: cols,
          dateIdx,
          amountIdx: !mapping.amountColumn && hasDebitCredit && exactAmountBonus === 0 ? -1 : amountIdx,
          debitIdx,
          creditIdx,
          score,
        };
      }
      // Once we find a strong header match with this delimiter, stop scanning deeper rows
      if (colMatchBonus > 0) break;
    }
  }

  return best;
}

/**
 * Parses CSV text directly in memory into normalized transactions.
 * Handles RFC 4180 multiline quoted fields, US/UK/EU numbers & dates,
 * Romanian bank statements (BT, ING, BRD, BCR) with preamble rows and Debit/Credit,
 * and Revolut exports with Fee and State columns.
 */
/**
 * Parses CSV text into a rich ParsedStatement including transactions plus optional
 * opening/closing balances, period bounds, and Value Date.
 */
export function parseStatementCsvText(
  rawText: string,
  mapping: CsvColumnMapping = {}
): ParsedStatement {
  const detected = detectCsvHeader(rawText, mapping);
  if (!detected) {
    const missingHints: string[] = [];
    if (mapping.dateColumn) missingHints.push(`dateColumn='${mapping.dateColumn}'`);
    if (mapping.amountColumn) missingHints.push(`amountColumn='${mapping.amountColumn}'`);
    if (mapping.debitColumn) missingHints.push(`debitColumn='${mapping.debitColumn}'`);
    if (mapping.creditColumn) missingHints.push(`creditColumn='${mapping.creditColumn}'`);
    const extra = missingHints.length > 0 ? ` (checked ${missingHints.join(", ")})` : "";
    throw new Error(
      `Could not detect required date + amount (or debit/credit) columns in CSV${extra}.`
    );
  }

  const { rows, headerRowIdx, headers, dateIdx, amountIdx, debitIdx, creditIdx } = detected;

  // Validate any additional explicit column mappings requested by the caller
  const ccyIdx = findHeaderIndex(headers, mapping.currencyColumn, CURRENCY_CANDIDATES, {
    exclude: mapping.currencyColumn ? undefined : ["data", "date"],
  });
  if (mapping.currencyColumn && ccyIdx === -1) {
    throw new Error(`Mapped currencyColumn '${mapping.currencyColumn}' not found in CSV headers.`);
  }

  const merchantIdx = findHeaderIndex(headers, mapping.merchantColumn, MERCHANT_CANDIDATES);
  if (mapping.merchantColumn && merchantIdx === -1) {
    throw new Error(`Mapped merchantColumn '${mapping.merchantColumn}' not found in CSV headers.`);
  }

  const descIdx = findHeaderIndex(headers, mapping.descriptionColumn, DESC_CANDIDATES);
  if (mapping.descriptionColumn && descIdx === -1) {
    throw new Error(`Mapped descriptionColumn '${mapping.descriptionColumn}' not found in CSV headers.`);
  }

  const externalIdIdx = findHeaderIndex(
    headers,
    mapping.externalIdColumn,
    EXTERNAL_ID_CANDIDATES,
    { exclude: mapping.externalIdColumn ? undefined : ["date", "data", "account", "cont"] }
  );
  if (mapping.externalIdColumn && externalIdIdx === -1) {
    throw new Error(`Mapped externalIdColumn '${mapping.externalIdColumn}' not found in CSV headers.`);
  }

  const valueDateIdx = findHeaderIndex(headers, mapping.valueDateColumn, VALUE_DATE_CANDIDATES);
  const balanceIdx = findHeaderIndex(headers, mapping.balanceColumn, BALANCE_CANDIDATES, {
    exclude: mapping.balanceColumn ? undefined : ["date", "data", "initial", "opening"],
  });
  const feeIdx = findHeaderIndex(headers, undefined, FEE_CANDIDATES, { exactOnly: true });
  const stateIdx = findHeaderIndex(headers, undefined, STATE_CANDIDATES, { exactOnly: true });

  const dataRows = rows.slice(headerRowIdx + 1);
  const dateOrder = inferDateOrder(dataRows.map((r) => r[dateIdx] ?? ""));

  const numericSamples: string[] = [];
  for (const r of dataRows) {
    if (amountIdx !== -1 && r[amountIdx]) numericSamples.push(r[amountIdx]);
    if (debitIdx !== -1 && r[debitIdx]) numericSamples.push(r[debitIdx]);
    if (creditIdx !== -1 && r[creditIdx]) numericSamples.push(r[creditIdx]);
    if (feeIdx !== -1 && r[feeIdx]) numericSamples.push(r[feeIdx]);
    if (balanceIdx !== -1 && r[balanceIdx]) numericSamples.push(r[balanceIdx]);
  }
  const decimalHint = inferDecimalSeparator(numericSamples);

  // Inspect preamble lines (above header) AFTER decimalHint is inferred so EU "1.200" is never misread as 1.2
  let preambleOpening: number | null = null;
  let preambleClosing: number | null = null;
  for (let i = 0; i < headerRowIdx; i++) {
    const lineJoined = rows[i].join(" ");
    const normLine = normalizeHeader(lineJoined);
    const nums = rows[i]
      .map((c) => parseFlexibleAmount(c, decimalHint))
      .filter((n): n is number => n !== null);
    if (nums.length === 0) continue;
    if (/(?:sold\s+initial|opening\s+balance|previous\s+balance|starting\s+balance)/.test(normLine)) {
      preambleOpening = nums[nums.length - 1];
    } else if (/(?:sold\s+final(?!\s+zi)|closing\s+balance|ending\s+balance)/.test(normLine)) {
      preambleClosing = nums[nums.length - 1];
    }
  }

  const defaultCurrency = (mapping.defaultCurrency ?? "RON").trim().toUpperCase();
  const transactions: NormalizedTransaction[] = [];
  const runningBalances: Array<{ date: string; amount: number; balance: number; currency: string; order: number }> = [];
  let rowOrder = 0;

  for (const cols of dataRows) {
    // Check footer summary rows (only when date column is blank OR matches non-daily BT summary, never skipping normal memos)
    const rowNorm = normalizeHeader(cols.join(" "));
    const dateCellEmpty = !(cols[dateIdx] ?? "").trim() || !parseFlexibleDate(cols[dateIdx] ?? "", dateOrder);
    if (dateCellEmpty && /(?:^|\s)(?:sold\s+initial|opening\s+balance)(?:\s|$)/.test(rowNorm)) {
      const nums = cols.map((c) => parseFlexibleAmount(c, decimalHint)).filter((n): n is number => n !== null);
      if (nums.length > 0 && preambleOpening === null) preambleOpening = nums[nums.length - 1];
      continue;
    }
    if (dateCellEmpty && /(?:^|\s)(?:sold\s+final(?!\s+zi)|closing\s+balance)(?:\s|$)/.test(rowNorm)) {
      const nums = cols.map((c) => parseFlexibleAmount(c, decimalHint)).filter((n): n is number => n !== null);
      if (nums.length > 0) preambleClosing = nums[nums.length - 1];
      continue;
    }

    // Filter out non-completed Revolut/bank states (REVERTED, DECLINED, FAILED)
    let status: "booked" | "pending" = "booked";
    if (stateIdx !== -1) {
      const stateVal = (cols[stateIdx] ?? "").trim().toUpperCase();
      if (stateVal && SKIPPED_STATES.has(stateVal)) continue;
      if (stateVal === "PENDING" || stateVal === "PDNG") status = "pending";
    }

    const bookingDate = parseFlexibleDate(cols[dateIdx] ?? "", dateOrder);
    if (!bookingDate) continue;

    const valueDate =
      valueDateIdx !== -1 && valueDateIdx !== dateIdx
        ? parseFlexibleDate(cols[valueDateIdx] ?? "", dateOrder) ?? bookingDate
        : bookingDate;

    let amount: number | null = null;
    if (amountIdx !== -1) {
      amount = parseFlexibleAmount(cols[amountIdx], decimalHint);
    } else {
      const deb = parseFlexibleAmount(cols[debitIdx], decimalHint);
      const cred = parseFlexibleAmount(cols[creditIdx], decimalHint);
      if (deb !== null && deb !== 0) {
        amount = -Math.abs(deb);
      } else if (cred !== null && cred !== 0) {
        amount = Math.abs(cred);
      }
    }
    if (amount === null) continue;

    // Incorporate Revolut-style Fee column when present and non-zero
    if (feeIdx !== -1 && feeIdx !== amountIdx) {
      const fee = parseFlexibleAmount(cols[feeIdx], decimalHint);
      if (fee !== null && fee !== 0) {
        amount = Number((amount - Math.abs(fee)).toFixed(2));
      }
    }

    const rawCcy = ccyIdx !== -1 ? (cols[ccyIdx] ?? "").trim().toUpperCase() : "";
    const currency = /^[A-Z]{3}$/.test(rawCcy) ? rawCcy : defaultCurrency;

    const description =
      descIdx !== -1 ? redactSensitivePatterns(sanitizeBankText(cols[descIdx])) : null;
    const merchant =
      merchantIdx !== -1
        ? redactSensitivePatterns(sanitizeBankText(cols[merchantIdx], 120))
        : description
          ? sanitizeBankText(description.split(/;|,|\|/)[0], 80)
          : null;

    const rawExtId =
      externalIdIdx !== -1 && externalIdIdx !== descIdx
        ? (cols[externalIdIdx] ?? "").trim()
        : "";
    const externalId = rawExtId ? rawExtId.slice(0, 128) : null;

    if (balanceIdx !== -1 && status === "booked") {
      const runBal = parseFlexibleAmount(cols[balanceIdx], decimalHint);
      if (runBal !== null) {
        runningBalances.push({ date: bookingDate, amount, balance: runBal, currency, order: rowOrder++ });
      }
    }

    transactions.push({
      externalId,
      bookingDate,
      valueDate,
      amount,
      currency,
      merchantName: merchant,
      description,
      status,
    });
  }

  // Infer opening/closing balance from running balance column only when single-currency
  let openingBalance = preambleOpening;
  let closingBalance = preambleClosing;
  const runningCurrencies = new Set(runningBalances.map((r) => r.currency));
  if (runningBalances.length > 0 && runningCurrencies.size === 1 && (openingBalance === null || closingBalance === null)) {
    const first = runningBalances[0];
    const last = runningBalances[runningBalances.length - 1];
    // Determine whether CSV is chronological ascending or descending (handles single-day descending via balance equation)
    let isDesc = first.date > last.date;
    if (!isDesc && first.date === last.date && runningBalances.length >= 2) {
      const second = runningBalances[1];
      const ascConsistent = Math.abs(first.balance + second.amount - second.balance) <= 0.02;
      const descConsistent = Math.abs(second.balance + first.amount - first.balance) <= 0.02;
      if (descConsistent && !ascConsistent) isDesc = true;
    }
    const earliest = isDesc ? last : first;
    const latest = isDesc ? first : last;
    if (openingBalance === null) {
      openingBalance = Number((earliest.balance - earliest.amount).toFixed(2));
    }
    if (closingBalance === null) {
      closingBalance = Number(latest.balance.toFixed(2));
    }
  }

  let periodStart: string | null = null;
  let periodEnd: string | null = null;
  const bookedTxs = transactions.filter((t) => t.status !== "pending");
  const periodSource = bookedTxs.length > 0 ? bookedTxs : transactions;
  for (const t of periodSource) {
    if (!periodStart || t.bookingDate < periodStart) periodStart = t.bookingDate;
    if (!periodEnd || t.bookingDate > periodEnd) periodEnd = t.bookingDate;
  }

  const currencies = new Set(transactions.map((t) => t.currency));
  const detectedCurrency = currencies.size === 1 ? Array.from(currencies)[0] : null;

  return {
    transactions,
    openingBalance,
    closingBalance,
    periodStart,
    periodEnd,
    detectedCurrency,
  };
}

export function parseTransactionsCsvText(
  rawText: string,
  mapping: CsvColumnMapping = {}
): NormalizedTransaction[] {
  return parseStatementCsvText(rawText, mapping).transactions;
}

export function parseStatementCsv(
  filePath: string,
  mapping: CsvColumnMapping = {}
): ParsedStatement {
  const raw = fs.readFileSync(filePath, "utf8");
  return parseStatementCsvText(raw, mapping);
}

/**
 * Parses a bank/broker CSV file from disk into normalized transactions.
 */
export function parseTransactionsCsv(
  filePath: string,
  mapping: CsvColumnMapping = {}
): NormalizedTransaction[] {
  return parseStatementCsv(filePath, mapping).transactions;
}
