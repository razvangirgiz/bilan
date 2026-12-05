import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadConfig } from "../src/config.js";
import { BankDatabase, type AccountRow, type ConnectionRow } from "../src/db/database.js";
import { listFinancialAlerts } from "../src/engine/alerts.js";
import { markTransaction } from "../src/engine/marking.js";
import {
  importStatement,
  listImportReviews,
  resolveImportReview,
} from "../src/engine/statement-import.js";
import { SyncService } from "../src/engine/sync.js";
import { FxRateService } from "../src/fx/rates.js";
import {
  parseStatementPdfBuffer,
  parseStatementPdfLines,
  PdfStatementError,
} from "../src/providers/pdf-import.js";
import type { BankProvider, NormalizedAccount, NormalizedTransaction } from "../src/providers/types.js";
import { formatLocalDate } from "../src/utils/dates.js";

/**
 * Generates a minimal valid single-page PDF binary in pure JS (zero external deps)
 * for testing real `pdfjs-dist` extraction end-to-end (digital text or blank scanned page).
 */
function buildMinimalPdfBuffer(lines: string[]): Buffer {
  const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
  let streamContent = "";
  if (lines.length > 0) {
    const cmds = ["BT", "/F1 10 Tf"];
    let y = 760;
    for (const line of lines) {
      cmds.push(`1 0 0 1 40 ${y} Tm (${esc(line)}) Tj`);
      y -= 14;
    }
    cmds.push("ET");
    streamContent = cmds.join("\n");
  }

  const objects: string[] = [
    "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj",
    "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj",
    "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >> endobj",
    "4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj",
    `5 0 obj << /Length ${Buffer.byteLength(streamContent, "utf8")} >> stream\n${streamContent}\nendstream endobj`,
  ];

  let body = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(body, "utf8"));
    body += `${obj}\n`;
  }
  const xrefPos = Buffer.byteLength(body, "utf8");
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    body += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  body += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;
  return Buffer.from(body, "utf8");
}

class FakeOpenBankingProvider implements BankProvider {
  public readonly name = "enable_banking";
  public accounts: NormalizedAccount[] = [];
  public txs: NormalizedTransaction[] = [];

  async fetchAccounts(_conn: ConnectionRow): Promise<NormalizedAccount[]> {
    return this.accounts;
  }
  async fetchTransactions(
    _conn: ConnectionRow,
    _account: AccountRow,
    _dateFrom: string
  ): Promise<NormalizedTransaction[]> {
    return this.txs;
  }
}

function createHarness() {
  const db = new BankDatabase(":memory:");
  const fx = new FxRateService(db, false);
  const config = loadConfig({ dbPath: ":memory:", baseCurrency: "RON", minSyncIntervalMinutes: 0 });
  const provider = new FakeOpenBankingProvider();
  const sync = new SyncService(db, fx, config, [provider]);
  return { db, fx, config, provider, sync };
}

describe("Phase 2: Statement Uploads (CSV + PDF), Bidirectional 1-to-1 Dedup & Reconciliation", () => {
  it("deduplicates 1-to-1 (exact date first, same-day repeats, boundary shift, near-match review queue, multi-currency skip, duplicate file fingerprint)", async () => {
    const { db, fx, config, provider, sync } = createHarness();
    const now = db.nowIso();
    db.run(
      `INSERT INTO connections (id, provider, bank_name, country, status, default_entity_id, created_at, updated_at)
       VALUES ('eb:c1', 'enable_banking', 'Revolut', 'RO', 'active', 'personal', ?, ?)`,
      [now, now]
    );
    provider.accounts = [
      {
        externalId: "rev-ron-1",
        bankName: "Revolut",
        defaultAlias: "Revolut RON",
        accountType: "checking",
        ibanLast4: "1234",
        currency: "RON",
        balance: 5000,
        availableBalance: 5000,
      },
    ];
    // Stored Open Banking transactions:
    // - 2026-08-31: -300.00 RON Utilities (boundary shifted 1d earlier than Sep 1 in CSV!)
    // - 2026-09-10: ONE -18.00 RON Coffee (CSV has TWO identical -18.00 coffees on 2026-09-10 -> 1 skipped, 1 imported!)
    // - 2026-09-12: -95.00 RON Lidl (exact date match vs a 2026-09-13 -95.00 Lidl in CSV -> exact dayDiff=0 must match first!)
    // - 2026-09-20: -250.00 RON Restaurant (CSV has -250.00 on 2026-09-22, 2 days apart -> goes to needs-review!)
    provider.txs = [
      {
        externalId: "EB_BOUNDARY",
        bookingDate: "2026-08-31",
        valueDate: "2026-08-31",
        amount: -300,
        currency: "RON",
        merchantName: "ENGIE ROMANIA",
        description: "Engie gas bill",
        status: "booked",
      },
      {
        externalId: "EB_COFFEE_1",
        bookingDate: "2026-09-10",
        valueDate: "2026-09-10",
        amount: -18,
        currency: "RON",
        merchantName: "Origo Coffee",
        description: "Origo Coffee",
        status: "booked",
      },
      {
        externalId: "EB_LIDL_12",
        bookingDate: "2026-09-12",
        valueDate: "2026-09-12",
        amount: -95,
        currency: "RON",
        merchantName: "Lidl Ro 0340",
        description: "Lidl Ro 0340",
        status: "booked",
      },
      {
        externalId: "EB_DINNER_20",
        bookingDate: "2026-09-20",
        valueDate: "2026-09-20",
        amount: -250,
        currency: "RON",
        merchantName: "Bistro Central",
        description: "Dinner",
        status: "booked",
      },
    ];
    await sync.syncConnection("eb:c1", { force: true });
    const accId = "enable_banking:rev-ron-1";

    // Upload CSV covering Sep 2026 targeting EXISTING accountId, including:
    // - Opening balance 6000.00, Closing balance 5204.00 (delta = -796.00: -300 -18 -18 -95 -95 -250 -20 = -796!)
    // - Plus 1 EUR row (should be skipped on RON account!)
    const csv = [
      "Opening Balance,,6000.00",
      "Date,Description,Amount,Currency",
      "2026-09-01,ENGIE ROMANIA,-300.00,RON",
      "2026-09-05,Netflix Romania,-20.00,RON",
      "2026-09-10,Origo Coffee,-18.00,RON",
      "2026-09-10,Origo Coffee,-18.00,RON",
      "2026-09-13,Lidl Ro-340,-95.00,RON",
      "2026-09-12,Lidl Ro-340,-95.00,RON",
      "2026-09-22,Bistro Central,-250.00,RON",
      "2026-09-15,Hetzner EUR,-15.00,EUR",
      "Closing Balance,,5204.00",
    ].join("\n");

    const res = await importStatement(db, fx, config, {
      csvContent: csv,
      fileName: "revolut-sep-2026.csv",
      accountId: accId,
    });

    assert.equal(res.duplicateFile, false);
    assert.equal(res.otherCurrencySkipped, 1);
    // Already stored: Engie (-300, 1d shift), 1x Origo (-18), Lidl Sep 12 (-95, exact date match!) = 3 skipped
    assert.equal(res.alreadyStored, 3);
    // New rows: Netflix (-20), 2nd Origo (-18), Lidl Sep 13 (-95) = 3 new!
    assert.equal(res.newRows, 3);
    // Needs review: Bistro Central Sep 22 (-250, 2d apart from Sep 20) = 1 review!
    assert.equal(res.needsReview, 1);
    // Reconciliation stays pending_review while review item is unresolved (NO premature mismatch alarm!)
    assert.equal(res.reconciliation.status, "pending_review");
    assert.equal(listFinancialAlerts(db, { kind: "import_balance_mismatch" }).length, 0);

    // Live Open Banking account balance (5000) MUST NOT be overwritten by historical statement closing balance (5204)!
    const accRow = db.get<AccountRow>(`SELECT * FROM accounts WHERE id = ?`, [accId])!;
    assert.equal(accRow.balance, 5000);

    // Resolve the review item as 'skip' (confirmed duplicate of Sep 20 Bistro Central) -> auto-re-reconciles to 'ok'!
    const reviews = listImportReviews(db, { accountId: accId });
    assert.equal(reviews.count, 1);
    assert.equal(reviews.items[0].matchReason, "date_2d_apart");
    const resolved = resolveImportReview(db, fx, config, reviews.items[0].id, "skip");
    assert.equal(resolved.remainingInImport, 0);
    // Because boundary-shifted Engie (Aug 31) AND skipped candidate Bistro Central (Sep 20) are in union, storedDelta == -796 == expectedDelta!
    assert.equal(resolved.reconciliation.status, "ok");
    assert.equal(resolved.reconciliation.difference, 0);
    assert.equal(listFinancialAlerts(db, { kind: "import_needs_review", status: "open" }).length, 0);

    // Re-uploading exact same file -> duplicateFile: true, 0 rows added!
    const dupRes = await importStatement(db, fx, config, {
      csvContent: csv,
      fileName: "revolut-sep-2026.csv",
      accountId: accId,
    });
    assert.equal(dupRes.duplicateFile, true);
    assert.equal(dupRes.newRows, 0);

    // Corrupted statement where rows don't sum to opening->closing fires import_balance_mismatch
    const badCsv = [
      "Opening Balance,,1000.00",
      "Date,Description,Amount,Currency",
      "2026-08-05,Mega Image,-100.00,RON",
      "Closing Balance,,800.00", // missing -100!
    ].join("\n");
    const badRes = await importStatement(db, fx, config, {
      csvContent: badCsv,
      fileName: "broken-aug.csv",
      accountId: accId,
    });
    assert.equal(badRes.reconciliation.status, "mismatch");
    assert.equal(badRes.reconciliation.flagged, true);
    assert.equal(listFinancialAlerts(db, { kind: "import_balance_mismatch", status: "open" }).length, 1);

    db.close();
  });

  it("handles intraday statement cutoff as soft_intraday_diff instead of false mismatch alarm", async () => {
    const { db, fx, config, provider, sync } = createHarness();
    const today = formatLocalDate();
    const now = db.nowIso();
    db.run(
      `INSERT INTO connections (id, provider, bank_name, country, status, default_entity_id, created_at, updated_at)
       VALUES ('eb:c1', 'enable_banking', 'BT', 'RO', 'active', 'personal', ?, ?)`,
      [now, now]
    );
    provider.accounts = [
      {
        externalId: "bt-ron",
        bankName: "BT",
        defaultAlias: "BT RON",
        accountType: "checking",
        ibanLast4: "5678",
        currency: "RON",
        balance: 900,
        availableBalance: 900,
      },
    ];
    // Dinner happened tonight AFTER afternoon statement export
    provider.txs = [
      {
        externalId: "BT_LUNCH",
        bookingDate: today,
        valueDate: today,
        amount: -50,
        currency: "RON",
        merchantName: "Lunch",
        description: "Lunch",
        status: "booked",
      },
      {
        externalId: "BT_DINNER",
        bookingDate: today,
        valueDate: today,
        amount: -150,
        currency: "RON",
        merchantName: "Evening Dinner",
        description: "Evening Dinner",
        status: "booked",
      },
    ];
    await sync.syncConnection("eb:c1", { force: true });

    const csv = [
      "Opening Balance,,1100.00",
      "Date,Description,Amount,Currency",
      `${today},Lunch,-50.00,RON`,
      "Closing Balance,,1050.00",
    ].join("\n");
    const res = await importStatement(db, fx, config, {
      csvContent: csv,
      fileName: "bt-today.csv",
      accountId: "enable_banking:bt-ron",
    });
    assert.equal(res.reconciliation.status, "soft_intraday_diff");
    assert.equal(res.reconciliation.flagged, false);
    db.close();
  });

  it("upgrades CSV rows in-place on OB Sync #1 (Lookup 3 & 4) with ZERO duplicates on OB Sync #2, and migrates pending marks + native/base splits on settlement", async () => {
    const { db, fx, config, provider, sync } = createHarness();
    const now = db.nowIso();
    db.run(
      `INSERT INTO connections (id, provider, bank_name, country, status, default_entity_id, created_at, updated_at)
       VALUES ('eb:c1', 'enable_banking', 'BT', 'RO', 'active', 'personal', ?, ?)`,
      [now, now]
    );
    provider.accounts = [
      {
        externalId: "bt-1",
        bankName: "BT",
        defaultAlias: "BT RON",
        accountType: "checking",
        ibanLast4: "9999",
        currency: "RON",
        balance: 4000,
        availableBalance: 4000,
      },
    ];
    provider.txs = [];
    await sync.syncConnection("eb:c1", { force: true });
    const accId = "enable_banking:bt-1";

    // Step 1: Upload CSV BEFORE Open Banking has those rows (one WITH external_id, one WITHOUT)
    const csv = [
      "Date,Transaction ID,Description,Amount,Currency",
      "2026-10-15,TX_WITH_ID,Mega Image 045,-100.00,RON",
      "2026-10-16,,Carrefour Arad,-200.00,RON",
    ].join("\n");
    const imp = await importStatement(db, fx, config, {
      csvContent: csv,
      fileName: "bt-oct.csv",
      accountId: accId,
    });
    assert.equal(imp.newRows, 2);

    const rowsAfterCsv = db.all<{ id: string; merchant_name: string }>(
      `SELECT id, merchant_name FROM transactions WHERE account_id = ? ORDER BY booking_date ASC`,
      [accId]
    );
    // User marks & splits BOTH rows (`user_locked = 1`)
    markTransaction(db, {
      transactionId: rowsAfterCsv[0].id,
      category: "Groceries",
      note: "Weekly food",
    });
    markTransaction(db, {
      transactionId: rowsAfterCsv[1].id,
      note: "Split household",
      splits: [
        { category: "Groceries", amount: 140 },
        { category: "Shopping", amount: 60 },
      ],
    });

    // Step 2: Open Banking Sync #1 returns BOTH transactions + a pending FX card authorization (-100.00 RON)
    provider.txs = [
      {
        externalId: "TX_WITH_ID",
        bookingDate: "2026-10-15",
        valueDate: "2026-10-15",
        amount: -100,
        currency: "RON",
        merchantName: "Mega Image",
        description: "POS Mega Image 045",
        status: "booked",
      },
      {
        externalId: "OB_NEW_EXT_2",
        bookingDate: "2026-10-17", // 1 day booking shift!
        valueDate: "2026-10-16",
        amount: -200,
        currency: "RON",
        merchantName: "Carrefour",
        description: "Carrefour Arad",
        status: "booked",
      },
      {
        externalId: "OB_PENDING_1",
        bookingDate: "2026-12-01",
        valueDate: "2026-12-01",
        amount: -100,
        currency: "RON",
        merchantName: "Amazon DE",
        description: "Amazon DE pending",
        status: "pending",
      },
    ];
    await sync.syncConnection("eb:c1", { force: true, daysBack: 90 });

    // Both CSV rows MUST be upgraded in-place to source='open_banking' with ob_deterministic_id set, 0 duplicates!
    const afterSync1 = db.all<{ id: string; source: string; ob_deterministic_id: string | null; user_locked: number }>(
      `SELECT id, source, ob_deterministic_id, user_locked FROM transactions WHERE account_id = ? ORDER BY booking_date ASC`,
      [accId]
    );
    assert.equal(afterSync1.length, 3);
    assert.equal(afterSync1[0].source, "open_banking");
    assert.ok(afterSync1[0].ob_deterministic_id);
    assert.equal(afterSync1[0].user_locked, 1);
    assert.equal(afterSync1[1].source, "open_banking");
    assert.ok(afterSync1[1].ob_deterministic_id);
    assert.equal(afterSync1[1].user_locked, 1);

    // User splits & tags the PENDING transaction (-100 RON -> 60 Shopping + 40 Office, isOneOff=true)
    const pendingId = afterSync1[2].id;
    markTransaction(db, {
      transactionId: pendingId,
      note: "Desk gear",
      isOneOff: true,
      addTags: ["work"],
      splits: [
        { category: "Shopping", amount: 60 },
        { category: "Office & Equipment", amount: 40 },
      ],
    });

    // Step 3: Open Banking Sync #2 (same two booked rows + pending settles under NEW externalId at -102.50 RON!)
    provider.txs = [
      provider.txs[0],
      provider.txs[1],
      {
        externalId: "OB_SETTLED_1",
        bookingDate: "2026-12-02",
        valueDate: "2026-12-01",
        amount: -102.5,
        currency: "RON",
        merchantName: "Amazon DE",
        description: "Amazon DE settled",
        status: "booked",
      },
    ];
    await sync.syncConnection("eb:c1", { force: true, daysBack: 90 });

    // ZERO duplicates on Sync #2! Still exactly 3 rows!
    const afterSync2 = db.all<{ id: string; status: string; amount: number; user_locked: number; is_one_off: number; notes: string | null }>(
      `SELECT id, status, amount, user_locked, is_one_off, notes FROM transactions WHERE account_id = ? ORDER BY booking_date ASC`,
      [accId]
    );
    assert.equal(afterSync2.length, 3);
    const settled = afterSync2[2];
    assert.equal(settled.status, "booked");
    assert.equal(settled.amount, -102.5);
    assert.equal(settled.user_locked, 1);
    assert.equal(settled.is_one_off, 1);
    assert.equal(settled.notes, "Desk gear");
    assert.deepEqual(db.getTagsForTransactions([settled.id]).get(settled.id), ["work"]);

    // Native AND base splits MUST be re-prorated to sum EXACTLY to -102.50 (-61.50 & -41.00)!
    const settledSplits = db.all<{ category: string; amount: number; amount_base: number }>(
      `SELECT category, amount, amount_base FROM transaction_splits WHERE transaction_id = ? ORDER BY category`,
      [settled.id]
    );
    assert.equal(settledSplits.length, 2);
    assert.equal(settledSplits[0].amount, -41);
    assert.equal(settledSplits[1].amount, -61.5);
    assert.equal(
      Number((settledSplits[0].amount_base + settledSplits[1].amount_base).toFixed(2)),
      -102.5
    );

    // Ensure syncAll skips pdf/csv connections without throwing!
    await importStatement(db, fx, config, {
      csvContent: "Date,Description,Amount,Currency\n2026-10-01,Test,-10.00,RON",
      bankName: "Salt Bank",
      accountAlias: "Salt RON",
      currency: "RON",
    });
    const allResults = await sync.syncAll({ force: true });
    assert.equal(allResults.length, 1);
    assert.equal(allResults[0].status, "success");
    db.close();
  });

  it("parses real digital PDF statements, strips BT SOLD FINAL ZI subtotals and Revolut Reverted sections, and rejects scanned/invalid PDFs cleanly", async () => {
    // 1. Real PDF binary with BT daily subtotals & Revolut reverted section
    const pdfBuf = buildMinimalPdfBuffer([
      "Account Summary Currency: RON",
      "Opening Balance 2000.00 RON",
      "Date Description Amount Balance",
      "01.11.2026 Mega Image Arad -120.50 1879.50",
      "01.11.2026 SOLD FINAL ZI 1879.50",
      "02.11.2026 RULAJ ZI DEBIT 120.50",
      "05.11.2026 Salary ACME SRL 5000.00 6879.50",
      "10.11.2026 Netflix.com -59.00 6820.50",
      "Closing Balance 6820.50 RON",
      "Reverted transactions",
      "11.11.2026 Reverted Hotel Deposit -999.00 6820.50",
    ]);

    const parsed = await parseStatementPdfBuffer(pdfBuf, { defaultCurrency: "RON" });
    assert.equal(parsed.openingBalance, 2000);
    assert.equal(parsed.closingBalance, 6820.5);
    assert.equal(parsed.transactions.length, 3); // SOLD FINAL ZI, RULAJ ZI, and Reverted all stripped!
    assert.equal(parsed.transactions[0].amount, -120.5);
    assert.equal(parsed.transactions[1].amount, 5000);
    assert.equal(parsed.transactions[2].amount, -59);

    // End-to-end PDF import + reconciliation check
    const { db, fx, config } = createHarness();
    const imp = await importStatement(db, fx, config, {
      fileBuffer: pdfBuf,
      fileName: "bt-nov-2026.pdf",
      bankName: "Banca Transilvania",
      accountAlias: "BT PDF RON",
      currency: "RON",
    });
    assert.equal(imp.fileFormat, "pdf");
    assert.equal(imp.newRows, 3);
    assert.equal(imp.reconciliation.status, "ok");
    assert.equal(imp.reconciliation.difference, 0);

    // 2. Scanned / image-only PDF (0 text items) -> PDF_SCANNED_NO_TEXT
    const blankPdf = buildMinimalPdfBuffer([]);
    await assert.rejects(
      () => parseStatementPdfBuffer(blankPdf),
      (err: unknown) => err instanceof PdfStatementError && err.code === "PDF_SCANNED_NO_TEXT"
    );

    // 3. Invalid non-PDF file -> PDF_INVALID_FORMAT
    await assert.rejects(
      () => parseStatementPdfBuffer(Buffer.from("not a pdf", "utf8")),
      (err: unknown) => err instanceof PdfStatementError && err.code === "PDF_INVALID_FORMAT"
    );

    // 4. Multi-line BT description & unsigned amounts inferred from running balance
    const btLines = parseStatementPdfLines([
      "Sold initial 1000.00 RON",
      "Data Descriere Suma Sold",
      "03.11.2026 Plata POS Lidl Ro 0340 150.00 850.00",
      "Arad Calea Aurel Vlaicu",
      "04.11.2026 Incasare OP Client X 400.00 1250.00",
      "Sold final 1250.00 RON",
    ]);
    assert.equal(btLines.transactions.length, 2);
    assert.equal(btLines.transactions[0].amount, -150);
    assert.ok(btLines.transactions[0].description?.includes("Arad"));
    assert.equal(btLines.transactions[1].amount, 400);
    db.close();
  });
});
