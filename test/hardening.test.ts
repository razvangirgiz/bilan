import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { loadConfig } from "../src/config.js";
import { BankDatabase, type AccountRow, type ConnectionRow } from "../src/db/database.js";
import {
  detectRecurringExpenses,
  getCashflowReport,
  getEntityPeriodBreakdown,
  getOverview,
  queryTransactions,
} from "../src/engine/analytics.js";
import { evaluateBudgets, upsertBudget } from "../src/engine/budgets.js";
import { createEntity } from "../src/engine/entities.js";
import { isSafeRegexBody, tagTransactions } from "../src/engine/rules.js";
import { SyncService } from "../src/engine/sync.js";
import { detectInternalTransfers } from "../src/engine/transfers.js";
import { FxRateService } from "../src/fx/rates.js";
import { parseFlexibleAmount, parseTransactionsCsvText } from "../src/providers/csv-import.js";
import { stripSensitiveAccountMeta } from "../src/providers/enable-banking.js";
import type { BankProvider, NormalizedAccount, NormalizedTransaction } from "../src/providers/types.js";
import { redactSensitivePatterns, sanitizeBankText } from "../src/security/sanitize.js";
import { createBankMcpContext } from "../src/server.js";
import { installMcpClient, uninstallMcpClient } from "../src/setup/clients.js";
import { updateEnvFile } from "../src/setup/env-writer.js";
import { SetupWizardServer } from "../src/wizard/server.js";

function httpRequestRaw(
  port: number,
  reqPath: string,
  headers: Record<string, string> = {}
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: reqPath,
        method: "GET",
        headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c) => chunks.push(Buffer.from(c)));
        res.on("end", () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      }
    );
    req.on("error", reject);
    req.end();
  });
}

describe("Batch 1 Security & Privacy Hardening", () => {
  it("blocks DNS rebinding (Host check), requires X-Bilan-Token on GET /api/*, and sandboxes /api/bank-logo", async () => {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "bilan-sec-"));
    const wizard = new SetupWizardServer({
      port: 0,
      homeDir: tmpHome,
      allowNetworkFx: false,
      enableHttpsCallback: false,
    });
    const { port, url } = await wizard.start();

    try {
      // 1. DNS rebinding spoofed Host header must be rejected with 403 on BOTH / and /api/status
      const rebindRoot = await httpRequestRaw(port, "/", { Host: "evil.attacker.test" });
      assert.equal(rebindRoot.status, 403);

      const rebindApi = await httpRequestRaw(port, "/api/status", {
        Host: "evil.attacker.test",
        "X-Bilan-Token": wizard.token,
      });
      assert.equal(rebindApi.status, 403);

      // 2. Unauthorized GET /api/status and GET /api/export must return 403
      const noTokStatus = await fetch(`${url}/api/status`);
      assert.equal(noTokStatus.status, 403);

      const noTokExport = await fetch(`${url}/api/export?format=csv`);
      assert.equal(noTokExport.status, 403);

      const badTokStatus = await fetch(`${url}/api/status`, {
        headers: { "X-Bilan-Token": "wrong-token" },
      });
      assert.equal(badTokStatus.status, 403);

      // 3. Cross-site Sec-Fetch-Site must be blocked even with token
      const crossSite = await httpRequestRaw(port, "/api/status", {
        Host: `127.0.0.1:${port}`,
        "X-Bilan-Token": wizard.token,
        "Sec-Fetch-Site": "cross-site",
      });
      assert.equal(crossSite.status, 403);

      // 4. /api/bank-logo rejects traversal & serves CSP sandbox + CORP same-origin
      const logoRes = await fetch(
        `${url}/api/bank-logo?name=Test&url=${encodeURIComponent("https://enablebanking.com/brands/../admin")}`
      );
      assert.equal(logoRes.status, 200);
      assert.equal(logoRes.headers.get("content-security-policy"), "default-src 'none'; sandbox");
      assert.equal(logoRes.headers.get("cross-origin-resource-policy"), "same-origin");
      assert.equal(logoRes.headers.get("x-content-type-options"), "nosniff");
    } finally {
      await wizard.stop();
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });

  it("enforces 0700/0600 permissions on SQLite DB, blocks .env newline injection, ReDoS regex, and preserves Codex [[array_of_tables]]", () => {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "bilan-perms-"));
    try {
      const dbPath = path.join(tmpHome, "data", "bilan.db");
      const db = new BankDatabase(dbPath);
      db.close();

      if (process.platform !== "win32") {
        assert.equal(fs.statSync(path.dirname(dbPath)).mode & 0o777, 0o700);
        assert.equal(fs.statSync(dbPath).mode & 0o777, 0o600);
      }

      // .env newline injection must throw
      assert.throws(
        () =>
          updateEnvFile(tmpHome, {
            BASE_CURRENCY: "RON\nENABLE_BANKING_API_URL=https://evil.test",
          }),
        /invalid control characters/i
      );

      // ReDoS regex guard rejects catastrophic patterns and allows starter rules
      assert.equal(isSafeRegexBody("(a+)+"), false);
      assert.equal(isSafeRegexBody("(a+b)+"), false);
      assert.equal(isSafeRegexBody("(a)\\1+"), false);
      assert.equal(isSafeRegexBody("uber(?!\\s*eats)|bolt\\.eu"), true);

      // BiDi + invisible Unicode stripping + spaced IBAN & Luhn card redaction
      const dirty = "Payment \u202Eevil\u202C \u200B ok";
      assert.equal(sanitizeBankText(dirty), "Payment evil ok");
      assert.equal(
        redactSensitivePatterns("IBAN ro49 aaaa 1b31 0075 9384 4821 ref 1234567890123456"),
        "IBAN RO49****4821 ref 1234567890123456"
      );

      // Codex TOML uninstall must preserve [[array_of_tables]] sections
      const codexDir = path.join(tmpHome, ".codex");
      fs.mkdirSync(codexDir, { recursive: true });
      const codexPath = path.join(codexDir, "config.toml");
      fs.writeFileSync(
        codexPath,
        'model = "o3"\n\n[[projects]]\nname = "keep-me"\n',
        "utf8"
      );
      installMcpClient("codex", { userHome: tmpHome, platform: "darwin", homeDir: tmpHome });
      uninstallMcpClient("codex", { userHome: tmpHome, platform: "darwin" });
      const after = fs.readFileSync(codexPath, "utf8");
      assert.ok(after.includes("[[projects]]"));
      assert.ok(after.includes('name = "keep-me"'));
      assert.equal(after.includes("[mcp_servers.bilan]"), false);

      // Strip full IBANs from Enable Banking metadata
      const stripped = stripSensitiveAccountMeta(
        [
          {
            uid: "acc-uid-1",
            account_id: { iban: "RO49AAAA1B31007593844821" },
            currency: "RON",
            details: "Main account",
          },
        ],
        [{ uid: "acc-uid-1", identification_hash: "hash-abc-123" }]
      );
      assert.equal(stripped.length, 1);
      assert.equal(stripped[0].iban_last4, "4821");
      assert.equal(stripped[0].identification_hash, "hash-abc-123");
      assert.equal(JSON.stringify(stripped).includes("RO49AAAA"), false);
    } finally {
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });

  it("sandboxes MCP import_csv strictly inside <homeDir>/imports and rejects path traversal & symlinks", async () => {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "bilan-csv-sbx-"));
    const dbPath = path.join(tmpHome, "data", "bilan.db");
    const importsDir = path.join(tmpHome, "imports");
    fs.mkdirSync(importsDir, { recursive: true, mode: 0o700 });
    const outsideCsv = path.join(tmpHome, "outside.csv");
    fs.writeFileSync(outsideCsv, "Date,Merchant,Amount\n2026-12-01,Test,-10\n", "utf8");
    const symlinkCsv = path.join(importsDir, "escape.csv");
    fs.symlinkSync(outsideCsv, symlinkCsv);

    const serverEntry = path.resolve(process.cwd(), "dist/src/index.js");
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [serverEntry],
      env: {
        ...process.env,
        BILAN_HOME: tmpHome,
        DB_PATH: dbPath,
        AUTO_SEED_DEMO: "false",
      },
      stderr: "pipe",
    });
    const client = new Client({ name: "bilan-sbx-test", version: "1.0.0" });
    await client.connect(transport);

    try {
      // Outside file blocked
      const resOutside = await client.callTool({
        name: "import_csv",
        arguments: {
          filePath: "/etc/passwd",
          bankName: "Test",
          accountAlias: "Test",
          currency: "RON",
        },
      });
      assert.equal(resOutside.isError, true);

      // Symlink escape blocked
      const resSym = await client.callTool({
        name: "import_csv",
        arguments: {
          filePath: symlinkCsv,
          bankName: "Test",
          accountAlias: "Test",
          currency: "RON",
        },
      });
      assert.equal(resSym.isError, true);

      // Valid file inside importsDir succeeds
      const validCsv = path.join(importsDir, "statement.csv");
      fs.writeFileSync(validCsv, "Date,Merchant,Amount\n2026-12-01,Origami Coffee,-24.50\n", "utf8");
      const resOk = await client.callTool({
        name: "import_csv",
        arguments: {
          filePath: "statement.csv",
          bankName: "Salt Bank",
          accountAlias: "Salt RON",
          currency: "RON",
        },
      });
      assert.equal(resOk.isError, undefined);
    } finally {
      await client.close();
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });
});

describe("Batch 2 Financial Integrity, Reconnect, CSV & Hidden Isolation", () => {
  it("parses RFC 4180 multiline CSV, ignores Value Date as amount, handles US/EU thousands, parentheses, and Revolut Fee/State", () => {
    assert.equal(parseFlexibleAmount("1,200"), 1200);
    assert.equal(parseFlexibleAmount("1,000,000"), 1000000);
    assert.equal(parseFlexibleAmount("(250.00)"), -250);
    assert.equal(parseFlexibleAmount("150,00-"), -150);
    assert.equal(parseFlexibleAmount("150.00 DR"), -150);
    assert.equal(parseFlexibleAmount("−42.50"), -42.5);
    assert.equal(parseFlexibleAmount("2026-12-02"), null);

    // Value Date + separate Debit/Credit must NOT parse Value Date as amount!
    const dcCsv = [
      "Booking Date,Value Date,Description,Debit,Credit",
      '2026-12-02,2026-12-03,"Invoice #42\nMultiline note","1,200.00",',
      "2026-12-04,2026-12-04,Client Payout,,2500.00",
    ].join("\n");
    const dcTxs = parseTransactionsCsvText(dcCsv, { defaultCurrency: "GBP" });
    assert.equal(dcTxs.length, 2);
    assert.equal(dcTxs[0].amount, -1200);
    assert.ok(dcTxs[0].description?.includes("Multiline note"));
    assert.equal(dcTxs[1].amount, 2500);

    // Revolut CSV with Fee & State (REVERTED skipped, Fee subtracted)
    const revCsv = [
      "Completed Date,Description,Amount,Fee,Currency,State",
      "2026-12-01,FX Purchase,-100.00,1.50,EUR,COMPLETED",
      "2026-12-02,Failed Card,-50.00,0.00,EUR,REVERTED",
      "2026-12-03,Pending Hold,-20.00,0.00,EUR,PENDING",
    ].join("\n");
    const revTxs = parseTransactionsCsvText(revCsv, { defaultCurrency: "EUR" });
    assert.equal(revTxs.length, 2);
    assert.equal(revTxs[0].amount, -101.5);
    assert.equal(revTxs[1].status, "pending");

    // US MM/DD/YYYY auto-detection + invalid calendar date rejection
    const usCsv = [
      "Date,Merchant,Amount",
      "03/25/2026,Acme Store,-45.00",
      "03/26/2026,Coffee Shop,-5.50",
      "02/31/2026,Invalid Calendar Date,-99.00",
    ].join("\n");
    const usTxs = parseTransactionsCsvText(usCsv, { defaultCurrency: "USD" });
    assert.equal(usTxs.length, 2);
    assert.equal(usTxs[0].bookingDate, "2026-03-25");
  });

  it("deduplicates PSD2 reconnections by identification_hash, preserves duplicate same-day txs, reconciles pending, and recalculates BASE_CURRENCY", async () => {
    const db = new BankDatabase(":memory:");
    const fx = new FxRateService(db, false);
    const config = loadConfig({ dbPath: ":memory:", baseCurrency: "RON", minSyncIntervalMinutes: 0 });
    assert.equal(config.minSyncIntervalMinutes, 0);

    let sessionVersion = 1;
    const fakeEbProvider: BankProvider = {
      name: "enable_banking",
      async fetchAccounts(): Promise<NormalizedAccount[]> {
        return [
          {
            externalId: sessionVersion === 1 ? "uid-session-1" : "uid-session-2",
            identificationHash: "stable-iban-hash-001",
            bankName: "Banca Transilvania",
            defaultAlias: "BT RON",
            accountType: "checking",
            ibanLast4: "4821",
            currency: "EUR",
            balance: sessionVersion === 1 ? 1000 : null, // session 2 tests empty /balances preserving 1000
            availableBalance: sessionVersion === 1 ? 1000 : null,
          },
        ];
      },
      async fetchTransactions(): Promise<NormalizedTransaction[]> {
        if (sessionVersion === 1) {
          return [
            // Two identical coffees on the same day with no externalId -> MUST both survive!
            {
              externalId: null,
              bookingDate: "2026-12-01",
              valueDate: "2026-12-01",
              amount: -4.5,
              currency: "EUR",
              merchantName: "Cafe Noir",
              description: "Espresso",
              status: "booked",
            },
            {
              externalId: null,
              bookingDate: "2026-12-01",
              valueDate: "2026-12-01",
              amount: -4.5,
              currency: "EUR",
              merchantName: "Cafe Noir",
              description: "Espresso",
              status: "booked",
            },
            // A pending authorization that will disappear/settle on session 2
            {
              externalId: "pend-1",
              bookingDate: "2026-12-03",
              valueDate: null,
              amount: -20,
              currency: "EUR",
              merchantName: "Hotel Hold",
              description: "Pending hold",
              status: "pending",
            },
          ];
        }
        return [
          {
            externalId: null,
            bookingDate: "2026-12-01",
            valueDate: "2026-12-01",
            amount: -4.5,
            currency: "EUR",
            merchantName: "Cafe Noir",
            description: "Espresso",
            status: "booked",
          },
          {
            externalId: null,
            bookingDate: "2026-12-01",
            valueDate: "2026-12-01",
            amount: -4.5,
            currency: "EUR",
            merchantName: "Cafe Noir",
            description: "Espresso",
            status: "booked",
          },
          {
            externalId: "settled-1",
            bookingDate: "2026-12-04",
            valueDate: "2026-12-04",
            amount: -20,
            currency: "EUR",
            merchantName: "Hotel Hold",
            description: "Settled charge",
            status: "booked",
          },
        ];
      },
    };

    const sync = new SyncService(db, fx, config, [fakeEbProvider]);
    const biz = createEntity(db, { name: "Studio RO SRL", kind: "business", country: "RO" });

    // Session 1
    const conn1 = sync.saveEnableBankingConnection({
      sessionId: "secret-session-token-1",
      bankName: "Banca Transilvania",
      country: "RO",
      validUntil: new Date(Date.now() + 90 * 86400 * 1000).toISOString(),
      rawAccounts: [{ uid: "uid-session-1", identification_hash: "stable-iban-hash-001" }],
      defaultEntityId: biz.id,
    });
    // Opaque connection ID must NOT contain raw session_id
    assert.equal(conn1.id.includes("secret-session-token-1"), false);

    const res1 = await sync.syncConnection(conn1.id, { force: true, daysBack: 30 });
    assert.equal(res1.status, "success");
    assert.equal(res1.transactionsAdded, 3); // 2 identical coffees + 1 pending

    const accBefore = db.all<AccountRow>(`SELECT * FROM accounts`);
    assert.equal(accBefore.length, 1);
    assert.equal(accBefore[0].entity_id, biz.id);
    db.run(`UPDATE accounts SET alias = 'Custom Studio Alias' WHERE id = ?`, [accBefore[0].id]);

    // Session 2 (PSD2 reconnect with brand new session_id and brand new account UID!)
    sessionVersion = 2;
    const conn2 = sync.saveEnableBankingConnection({
      sessionId: "secret-session-token-2",
      bankName: "Banca Transilvania",
      country: "RO",
      validUntil: new Date(Date.now() + 180 * 86400 * 1000).toISOString(),
      rawAccounts: [{ uid: "uid-session-2", identification_hash: "stable-iban-hash-001" }],
    });
    const res2 = await sync.syncConnection(conn2.id, { force: true, daysBack: 30 });
    assert.equal(res2.status, "success");

    // Must still have ONLY 1 account, preserving stable ID, alias, entity_id, and previous balance (1000)!
    const accAfter = db.all<AccountRow>(`SELECT * FROM accounts`);
    assert.equal(accAfter.length, 1);
    assert.equal(accAfter[0].id, accBefore[0].id);
    assert.equal(accAfter[0].alias, "Custom Studio Alias");
    assert.equal(accAfter[0].entity_id, biz.id);
    assert.equal(accAfter[0].balance, 1000);
    assert.equal(accAfter[0].external_id, "uid-session-2");

    // Old superseded connection must be retired
    const connsAfter = db.all<ConnectionRow>(`SELECT * FROM connections`);
    assert.equal(connsAfter.length, 1);
    assert.equal(connsAfter[0].id, conn2.id);

    // Vanished pending row must have been reconciled, leaving 2 coffees + 1 settled charge = 3 total!
    const allTxs = queryTransactions(db, { includeHidden: true }).transactions;
    assert.equal(allTxs.length, 3);
    assert.equal(allTxs.filter((t) => t.status === "pending").length, 0);

    // Recalculate BASE_CURRENCY RON -> EUR must convert all historical rows to EUR
    const recalc = await sync.recalculateBaseAmounts("EUR");
    assert.equal(recalc.updated, 3);
    const eurTxs = queryTransactions(db, {}).transactions;
    assert.ok(eurTxs.every((t) => t.baseCurrency === "EUR" && t.amountBase === t.amount));

    db.close();
  });

  it("isolates hidden accounts everywhere, cleans demo budgets/runs on clearDemoData, and never touches real banks in seedDemoData", async () => {
    const db = new BankDatabase(":memory:");
    const config = loadConfig({ dbPath: ":memory:", baseCurrency: "RON" });
    const ctx = createBankMcpContext(config, db, { allowNetworkFx: false });

    // Create an extra 0-account entity & verify getEntityPeriodBreakdown preserves it
    const emptyBiz = createEntity(db, { name: "Zero Accounts Ltd", kind: "business", country: "GB" });

    // Seed demo data + add a user budget that must survive clearDemoData()
    await ctx.syncService.seedDemoData();
    upsertBudget(db, {
      name: "My Real Budget",
      targetType: "total",
      monthlyLimit: 5000,
      currency: "RON",
    });

    // Zero-account entity must still appear when scoped directly
    const zeroBreakdown = getEntityPeriodBreakdown(db, {
      dateFrom: "2026-01-01",
      dateTo: "2026-12-31",
      entity: emptyBiz.id,
    });
    assert.equal(zeroBreakdown.length, 1);
    assert.equal(zeroBreakdown[0].id, emptyBiz.id);
    assert.equal(zeroBreakdown[0].transactionCount, 0);

    // Hide every account except one and verify ALL analytics queries exclude hidden accounts
    const allAccs = db.all<AccountRow>(`SELECT * FROM accounts`);
    assert.ok(allAccs.length >= 2);
    for (const acc of allAccs) {
      db.run(`UPDATE accounts SET hidden = 1 WHERE id = ?`, [acc.id]);
    }
    assert.equal(getOverview(db, ctx.fx, "RON").currentMonth.transactionCount, 0);
    assert.equal(queryTransactions(db, {}).totalMatches, 0);
    assert.equal(getCashflowReport(db, "RON", { months: 3 }).totals.expensesBase, 0);
    assert.equal(detectRecurringExpenses(db, "RON", 6).recurringCount, 0);
    assert.equal(evaluateBudgets(db, ctx.fx, "RON").every((b) => b.spentBase === 0), true);

    // Unmark one leg of an internal transfer symmetrically unmarks its partner
    db.run(`UPDATE accounts SET hidden = 0`);
    detectInternalTransfers(db);
    const paired = db.get<{ id: string; transfer_pair_id: string }>(
      `SELECT id, transfer_pair_id FROM transactions WHERE transfer_pair_id IS NOT NULL LIMIT 1`
    );
    if (paired) {
      tagTransactions(db, [{ transactionId: paired.id, isInternalTransfer: false, source: "manual" }]);
      const partner = db.get<{ is_internal_transfer: number; transfer_pair_id: string | null }>(
        `SELECT is_internal_transfer, transfer_pair_id FROM transactions WHERE id = ?`,
        [paired.transfer_pair_id]
      );
      assert.equal(partner?.is_internal_transfer, 0);
      assert.equal(partner?.transfer_pair_id, null);
    }

    // clearDemoData must delete mock connections, mock sync_runs, AND demo budgets while preserving real user budgets
    const cleared = ctx.syncService.clearDemoData();
    assert.equal(cleared.connectionsRemoved, 5);
    assert.ok(cleared.budgetsRemoved >= 5);
    const remainingBudgets = db.all<{ name: string }>(`SELECT name FROM budgets`);
    assert.deepEqual(remainingBudgets.map((b) => b.name), ["My Real Budget"]);
    const mockRuns = db.get<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM sync_runs WHERE connection_id LIKE 'mock:%'`
    );
    assert.equal(mockRuns?.cnt, 0);

    // deleteConnection works cleanly
    const csvRes = await ctx.syncService.importCsv({
      csvContent: "Date,Merchant,Amount\n2026-12-01,Test Store,-50\n",
      bankName: "Local CSV",
      accountAlias: "CSV Wallet",
      currency: "RON",
    });
    assert.equal(csvRes.added, 1);
    const csvConn = db.get<ConnectionRow>(`SELECT * FROM connections WHERE provider = 'csv'`);
    assert.ok(csvConn);
    const del = ctx.syncService.deleteConnection(csvConn!.id);
    assert.equal(del.deleted, true);
    assert.equal(del.accountsRemoved, 1);

    db.close();
  });
});
