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

function buildIso(y: number, m: number, d: number): string | null {
  const fullY = y < 100 ? (y >= 70 ? 1900 + y : 2000 + y) : y;
  const iso = `${String(fullY).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  return isValidIsoDate(iso) ? iso : null;
}

function matchLeadingDate(line: string): { date: string; rest: string } | null {
  const trimmed = line.trim();

  // YYYY-MM-DD / YYYY.MM.DD / YYYY/MM/DD
  const isoM = trimmed.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})\b(.*)$/);
  if (isoM) {
    const d = buildIso(Number(isoM[1]), Number(isoM[2]), Number(isoM[3]));
    if (d) return { date: d, rest: isoM[4].trim() };
  }

  // DD.MM.YYYY / DD/MM/YYYY / DD-MM-YYYY
  const dmyM = trimmed.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})\b(.*)$/);
  if (dmyM) {
    const a = Number(dmyM[1]);
    const b = Number(dmyM[2]);
    const y = Number(dmyM[3]);
    const d = a > 12 ? buildIso(y, b, a) : b > 12 ? buildIso(y, a, b) : buildIso(y, b, a);
    if (d) return { date: d, rest: dmyM[4].trim() };
  }

  // "15 Nov 2026" / "15 noiembrie 2026"
  const norm = fold(trimmed).toLowerCase();
  const textDmy = norm.match(/^(\d{1,2})\s+([a-z]{3,12})\.?\s*,?\s*(\d{4})\b/);
  if (textDmy && MONTH_MAP[textDmy[2]]) {
    const d = buildIso(Number(textDmy[3]), MONTH_MAP[textDmy[2]], Number(textDmy[1]));
    if (d) return { date: d, rest: trimmed.slice(textDmy[0].length).trim() };
  }

  // "Nov 15, 2026" / "Dec 01 2026"
  const textMdy = norm.match(/^([a-z]{3,12})\.?\s+(\d{1,2}),?\s+(\d{4})\b/);
  if (textMdy && MONTH_MAP[textMdy[1]]) {
    const d = buildIso(Number(textMdy[3]), MONTH_MAP[textMdy[1]], Number(textMdy[2]));
    if (d) return { date: d, rest: trimmed.slice(textMdy[0].length).trim() };
  }

  return null;
}

// Summary / header / footer lines to NEVER parse as transactions (BT, ING, Revolut, Wise, Monzo)
const SUMMARY_OR_NOISE_RE =
  /^(?:sold\s+final\s+zi|rulaj\s+(?:zi|total|perioada|debit|credit)|total\s+(?:debit|credit|rulaj|tranzactii|money\s+in|money\s+out)|sold\s+(?:initial|final|precedent|disponibil)|opening\s+balance|closing\s+balance|starting\s+balance|ending\s+balance|page\s+\d+\s+of\s+\d+|pagina\s+\d+\s+din\s+\d+|date\s+description|data\s+descriere|data\s+tranzactie|account\s+transactions)/i;

// Section headings that introduce non-booked rows (e.g. Revolut "Reverted transactions" / "Pending")
const IGNORED_SECTION_START_RE =
  /^(?:reverted\s+transactions?|pending\s+transactions?|declined\s+transactions?|cancelled\s+transactions?|tranzactii\s+(?:anulate|respinse|in\s+asteptare))\b/i;

const ACTIVE_SECTION_RESUME_RE =
  /^(?:account\s+transactions?|completed\s+transactions?|booked\s+transactions?|tranzactii\s+cont)\b/i;

const AMOUNT_TOKEN_RE =
  /(?:^|\s)((?:[+-]?\s*(?:[A-Z]{3}\s*)?[€$£]?\s*\d{1,3}(?:[.,\s']\d{3})*(?:[.,]\d{2})|[+-]?\s*\d+(?:[.,]\d{2}))(?:\s*(?:RON|EUR|GBP|USD|CHF|PLN|HUF|LEI|DR|CR))?)(?=\s|$)/gi;

function extractTrailingNumbers(text: string): {
  bodyText: string;
  amounts: number[];
  currencyHint: string | null;
} {
  const matches: Array<{ raw: string; index: number; end: number; value: number; ccy: string | null }> = [];
  const re = new RegExp(AMOUNT_TOKEN_RE.source, "gi");
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const raw = m[1].trim();
    // Skip dates or 4-digit years embedded in text
    if (/^\d{4}$/.test(raw)) continue;
    const val = parseFlexibleAmount(raw);
    if (val === null) continue;
    const ccyMatch = raw.match(/\b(RON|EUR|GBP|USD|CHF|PLN|HUF)\b/i);
    const symCcy = raw.includes("€") ? "EUR" : raw.includes("£") ? "GBP" : raw.includes("$") ? "USD" : null;
    matches.push({
      raw,
      index: m.index,
      end: m.index + m[0].length,
      value: val,
      ccy: ccyMatch ? ccyMatch[1].toUpperCase() : symCcy,
    });
  }

  if (matches.length === 0) {
    return { bodyText: text.trim(), amounts: [], currencyHint: null };
  }

  // Take the trailing contiguous block of up to 3 numeric tokens (e.g., [debit/credit, balance] or [amount, balance])
  const trailing: typeof matches = [];
  for (let i = matches.length - 1; i >= 0 && trailing.length < 3; i--) {
    const cur = matches[i];
    if (trailing.length === 0) {
      // Must be near the end of the line (allow only currency/DR/CR suffix after it)
      const tail = text.slice(cur.end).trim();
      if (tail.length > 10) break;
      trailing.unshift(cur);
    } else {
      const next = trailing[0];
      const between = text.slice(cur.end, next.index).trim();
      // Adjacent columns have only whitespace or currency code between them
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
  const bodyText = text.slice(0, cutAt).trim();
  const currencyHint = trailing.find((t) => t.ccy)?.ccy ?? null;
  return {
    bodyText,
    amounts: trailing.map((t) => t.value),
    currencyHint,
  };
}

/**
 * Pure line-based bank PDF statement parser (testable directly on extracted PDF lines
 * as well as live PDF buffers). Strips BT daily subtotals (`SOLD FINAL ZI`, `RULAJ ZI`)
 * and Revolut `"Reverted transactions"` / `"Pending"` sections cleanly.
 */
export function parseStatementPdfLines(
  lines: string[],
  options: PdfParseOptions = {}
): ParsedStatement {
  const defaultCurrency = (options.defaultCurrency ?? "RON").trim().toUpperCase();
  let detectedCurrency: string | null = null;
  let openingBalance: number | null = null;
  let closingBalance: number | null = null;
  let inIgnoredSection = false;
  let hasBalanceColumnHint = false;

  // Detect currency and table header hints across lines
  for (const rawLine of lines.slice(0, 40)) {
    const f = fold(rawLine);
    const ccyHeader = f.match(/\b(?:currency|valuta|moneda|account\s+summary)\s*[:\-]?\s*(RON|EUR|GBP|USD|CHF|PLN|HUF)\b/i);
    if (ccyHeader && !detectedCurrency) {
      detectedCurrency = ccyHeader[1].toUpperCase();
    }
    if (/\b(?:balance|sold)\b/i.test(f) && /\b(?:date|data|description|descriere|money\s+out|debit)\b/i.test(f)) {
      hasBalanceColumnHint = true;
    }
  }

  interface PendingTx {
    bookingDate: string;
    descriptionParts: string[];
    amount: number;
    runningBalance: number | null;
    currency: string;
    externalId: string | null;
  }

  const parsed: PendingTx[] = [];
  let current: PendingTx | null = null;

  for (const rawLine of lines) {
    const line = rawLine.replace(/\s+/g, " ").trim();
    if (!line) continue;
    const folded = fold(line);

    // Check section transitions (e.g. Revolut "Reverted transactions")
    if (IGNORED_SECTION_START_RE.test(folded)) {
      inIgnoredSection = true;
      current = null;
      continue;
    }
    if (inIgnoredSection && ACTIVE_SECTION_RESUME_RE.test(folded)) {
      inIgnoredSection = false;
      continue;
    }
    if (inIgnoredSection) continue;

    // Extract statement opening/closing balances from summary lines
    if (/\b(?:sold\s+initial|opening\s+balance|starting\s+balance|previous\s+balance)\b/i.test(folded)) {
      const { amounts, currencyHint } = extractTrailingNumbers(line);
      if (amounts.length > 0 && openingBalance === null) {
        openingBalance = amounts[amounts.length - 1];
      }
      if (currencyHint && !detectedCurrency) detectedCurrency = currencyHint;
      current = null;
      continue;
    }
    if (/\b(?:sold\s+final(?!\s+zi)|closing\s+balance|ending\s+balance)\b/i.test(folded)) {
      const { amounts, currencyHint } = extractTrailingNumbers(line);
      if (amounts.length > 0) {
        closingBalance = amounts[amounts.length - 1];
      }
      if (currencyHint && !detectedCurrency) detectedCurrency = currencyHint;
      current = null;
      continue;
    }

    // Explicitly skip BT daily subtotals, headers, page numbers
    if (SUMMARY_OR_NOISE_RE.test(folded)) {
      current = null;
      continue;
    }

    const leadingDate = matchLeadingDate(line);
    if (leadingDate) {
      // Skip if the remainder after the date is a BT daily subtotal like "01.11.2026 SOLD FINAL ZI 5000.00"
      if (SUMMARY_OR_NOISE_RE.test(fold(leadingDate.rest))) {
        current = null;
        continue;
      }

      const { bodyText, amounts, currencyHint } = extractTrailingNumbers(leadingDate.rest);
      if (amounts.length > 0) {
        let amount = amounts[0];
        let runningBalance: number | null = null;
        if (amounts.length >= 2 && (hasBalanceColumnHint || amounts.length === 2)) {
          // Common bank layout: [signed amount, running balance] OR [moneyOut/moneyIn, balance]
          amount = amounts[0];
          runningBalance = amounts[amounts.length - 1];
        }

        const ccy = currencyHint ?? detectedCurrency ?? defaultCurrency;
        if (currencyHint && !detectedCurrency) detectedCurrency = currencyHint;

        const refMatch = bodyText.match(/\b(?:REF|ID|TRN)[:\s#-]*([A-Za-z0-9_-]{5,32})\b/i);
        current = {
          bookingDate: leadingDate.date,
          descriptionParts: bodyText ? [bodyText] : [],
          amount,
          runningBalance,
          currency: ccy,
          externalId: refMatch ? refMatch[1] : null,
        };
        parsed.push(current);
        continue;
      }
    }

    // Continuation line for multi-line descriptions (e.g. BT / ING / Revolut details on line 2)
    if (current && line.length >= 2 && !SUMMARY_OR_NOISE_RE.test(folded)) {
      // Avoid merging unrelated page footers or IBAN boilerplate
      if (!/^(?:iban|bic|swift|revolut\s+bank\s+uab|banca\s+transilvania\s+s\.a\.)/i.test(folded)) {
        current.descriptionParts.push(line);
      }
    }
  }

  // If running balances exist and signs on amounts were unsigned (debit/credit columns), infer sign from balance delta!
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
        }
      }
      if (item.runningBalance !== null) {
        prevBal = item.runningBalance;
      }
    }
    if (openingBalance === null && chrono[0]?.runningBalance !== null) {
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
      valueDate: p.bookingDate,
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
 * and parses transactions + opening/closing balances.
 */
export async function parseStatementPdfBuffer(
  buffer: Buffer | Uint8Array,
  options: PdfParseOptions = {}
): Promise<ParsedStatement> {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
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
    verbosity: 0,
  });

  let doc: Awaited<typeof loadingTask.promise>;
  try {
    doc = await loadingTask.promise;
  } catch (err: unknown) {
    const name = err && typeof err === "object" && "name" in err ? String((err as { name: unknown }).name) : "";
    const msg = err instanceof Error ? err.message : String(err);
    if (name === "PasswordException" || /password|encrypted/i.test(msg)) {
      throw new PdfStatementError(
        "PDF_PASSWORD_REQUIRED",
        "This PDF statement is password-protected (many Romanian banks use your CNP or last digits). Pass 'password' and retry."
      );
    }
    throw new PdfStatementError("PDF_INVALID_FORMAT", `Failed to read PDF statement: ${msg}`);
  }

  try {
    const allLines: string[] = [];
    let totalTextItems = 0;

    for (let pageNum = 1; pageNum <= doc.numPages; pageNum++) {
      const page = await doc.getPage(pageNum);
      const content = await page.getTextContent();
      const positioned: Array<{ x: number; y: number; text: string }> = [];

      for (const item of content.items) {
        if (!item || typeof item !== "object" || !("str" in item)) continue;
        const text = String((item as { str: string }).str).trim();
        if (!text) continue;
        const transform = (item as { transform?: number[] }).transform;
        const x = Array.isArray(transform) && transform.length >= 6 ? transform[4] : 0;
        const y = Array.isArray(transform) && transform.length >= 6 ? transform[5] : 0;
        positioned.push({ x, y, text });
        totalTextItems++;
      }

      // Group items into visual rows by Y coordinate (PDF Y grows upward, so sort Y DESC, then X ASC)
      positioned.sort((a, b) => b.y - a.y || a.x - b.x);
      const rows: Array<{ y: number; items: Array<{ x: number; text: string }> }> = [];
      for (const p of positioned) {
        const matchRow = rows.find((r) => Math.abs(r.y - p.y) <= 3.0);
        if (matchRow) {
          matchRow.items.push({ x: p.x, text: p.text });
        } else {
          rows.push({ y: p.y, items: [{ x: p.x, text: p.text }] });
        }
      }

      for (const row of rows) {
        row.items.sort((a, b) => a.x - b.x);
        const line = row.items.map((it) => it.text).join(" ").trim();
        if (line) allLines.push(line);
      }
    }

    if (doc.numPages > 0 && totalTextItems === 0) {
      throw new PdfStatementError(
        "PDF_SCANNED_NO_TEXT",
        "This PDF appears to be a scanned image with no selectable text. Export a digital PDF or CSV statement from your banking app instead."
      );
    }

    return parseStatementPdfLines(allLines, options);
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
  const buf = fs.readFileSync(filePath);
  return parseStatementPdfBuffer(buf, options);
}
