import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { loadConfig } from "../src/config.js";
import { BankDatabase } from "../src/db/database.js";
import {
  detectRecurringExpenses,
  getCashflowReport,
  getOverview,
  queryTransactions,
} from "../src/engine/analytics.js";
import { evaluateBudgets, upsertBudget } from "../src/engine/budgets.js";
import { createRule, tagTransactions } from "../src/engine/rules.js";
import { FxRateService } from "../src/fx/rates.js";
import { EnableBankingProvider } from "../src/providers/enable-banking.js";
import {
  extractLast4,
  formatMaskedAccount,
  redactSensitivePatterns,
} from "../src/security/sanitize.js";
import { createBankMcpContext } from "../src/server.js";

describe("FX Rate Engine & BNR XML Parser", () => {
  it("parses BNR XML including currency multipliers and converts across currencies", () => {
    const db = new BankDatabase(":memory:");
    const fx = new FxRateService(db, false);

    const sampleXml = `<?xml version="1.0" encoding="utf-8"?>
      <DataSet>
        <Body>
          <Cube date="2026-12-04">
            <Rate currency="EUR">4.9780</Rate>
            <Rate currency="GBP">5.9600</Rate>
            <Rate currency="USD">4.6500</Rate>
            <Rate currency="HUF" multiplier="100">1.2400</Rate>
          </Cube>
        </Body>
      </DataSet>`;

    const parsed = fx.parseBnrXml(sampleXml);
    assert.equal(parsed.date, "2026-12-04");
    assert.equal(parsed.rates.get("EUR"), 4.978);
    assert.equal(parsed.rates.get("GBP"), 5.96);
    assert.equal(parsed.rates.get("HUF"), 0.0124);

    // Offline fallback conversion + triangulation
    const gbpToRon = fx.convert(100, "GBP", "RON");
    assert.ok(gbpToRon.amount > 500 && gbpToRon.amount < 700);
    const gbpToEur = fx.convert(100, "GBP", "EUR");
    assert.ok(gbpToEur.amount > 100 && gbpToEur.amount < 140);

    db.close();
  });
});

describe("Security Sanitization", () => {
  it("masks IBANs to last 4 chars and redacts embedded IBANs/cards in descriptions", () => {
    assert.equal(formatMaskedAccount(extractLast4("RO49AAAA1B31007593844821")), "****4821");
    assert.equal(
      redactSensitivePatterns("Transfer catre RO49AAAA1B31007593844821 card 4111-2222-3333-4444"),
      "Transfer catre RO49****4821 card 4111-****-****-4444"
    );
  });
});

describe("Enable Banking JWT RS256 Signing", () => {
  it("generates a cryptographically valid RS256 JWT with kid, iss, aud", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bank-mcp-jwt-"));
    const keyPath = path.join(tmpDir, "test.pem");
    const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", {
      modulusLength: 2048,
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
    });
    fs.writeFileSync(keyPath, privateKey, { mode: 0o600 });

    const provider = new EnableBankingProvider({
      appId: "app-uuid-1234",
      privateKeyPath: keyPath,
      redirectUri: "http://localhost:8787/callback",
      apiBaseUrl: "https://api.enablebanking.com",
    });

    const jwt = provider.createJwt(600);
    const parts = jwt.split(".");
    assert.equal(parts.length, 3);

    const header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    assert.equal(header.alg, "RS256");
    assert.equal(header.kid, "app-uuid-1234");
    assert.equal(payload.iss, "enablebanking.com");
    assert.equal(payload.aud, "api.enablebanking.com");

    const verifier = crypto.createVerify("RSA-SHA256");
    verifier.update(`${parts[0]}.${parts[1]}`);
    verifier.end();
    assert.equal(verifier.verify(publicKey, Buffer.from(parts[2], "base64url")), true);

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
});

describe("Sync, Cross-Currency Transfers, Rules, Budgets & Analytics", () => {
  it("runs full multi-currency pipeline idempotently and evaluates budgets & recurring items", async () => {
    const config = loadConfig({ dbPath: ":memory:", baseCurrency: "RON" });
    const db = new BankDatabase(":memory:");
    const ctx = createBankMcpContext(config, db, { allowNetworkFx: false });

    const seeded = await ctx.syncService.seedDemoData();
    assert.equal(seeded.connectionsSeeded, 5);
    assert.ok(seeded.rulesSeeded >= 8);
    assert.ok(seeded.budgetsSeeded >= 4);

    // Re-sync must be idempotent (0 newly added transactions)
    const resync = await ctx.syncService.syncAll({ force: true, daysBack: 95 });
    const totalAddedOnResync = resync.reduce((s, r) => s + r.transactionsAdded, 0);
    assert.equal(totalAddedOnResync, 0);

    // Cross-currency internal transfer (BT RON -> Revolut EUR) should be detected
    const transfers = queryTransactions(db, { search: "Revolut" }).transactions.filter(
      (t) => t.isInternalTransfer
    );
    assert.ok(transfers.length >= 2, "Expected BT RON <-> Revolut EUR transfer pairs");

    // Overview returns net worth in RON across RON, EUR, USD, GBP
    const overview = getOverview(db, ctx.fx, "RON");
    assert.equal(overview.accounts.length, 6);
    assert.ok(overview.netWorthBase > 80_000);
    assert.ok("RON" in overview.byCurrency);
    assert.ok("EUR" in overview.byCurrency);
    assert.ok("USD" in overview.byCurrency);
    assert.ok("GBP" in overview.byCurrency);
    // Monzo consent alert (8 days left)
    assert.ok(overview.alerts.some((a) => a.message.includes("Monzo")));

    // Uncategorized queue finds unknown merchant, AI tags it, and re-sync preserves manual/AI tag
    const uncat = queryTransactions(db, { onlyUncategorized: true });
    assert.ok(uncat.transactions.length >= 1);
    const targetTx = uncat.transactions[0];
    const tagRes = tagTransactions(db, [
      {
        transactionId: targetTx.id,
        category: "Design & Home",
        addTags: ["studio", "home"],
        notes: "Tested tag persistence",
        source: "ai",
      },
    ]);
    assert.equal(tagRes.updated, 1);

    await ctx.syncService.syncAll({ force: true, daysBack: 95 });
    const reloaded = queryTransactions(db, { search: targetTx.merchant ?? "" }).transactions.find(
      (t) => t.id === targetTx.id
    );
    assert.equal(reloaded?.category, "Design & Home");
    assert.deepEqual(reloaded?.tags, ["home", "studio"]);

    // Custom EUR budget targeting a tag evaluates cleanly in RON
    upsertBudget(
      db,
      {
        name: "Home Projects EUR",
        targetType: "tag",
        targetValue: "home",
        monthlyLimit: 100,
        currency: "EUR",
      },
      "RON"
    );
    const budgets = evaluateBudgets(db, ctx.fx, "RON");
    const homeBudget = budgets.find((b) => b.name === "Home Projects EUR");
    assert.ok(homeBudget);
    assert.ok(homeBudget!.monthlyLimitBase !== null && homeBudget!.monthlyLimitBase > 450);
    assert.ok(homeBudget!.spentBase > 0);

    // Custom rule creation
    const rule = createRule(db, {
      name: "Test Rule",
      matchMerchant: "STUDIO NORD",
      setCategory: "Interior",
      addTags: ["decor"],
    });
    assert.ok(rule.id > 0);

    // Cashflow & Recurring
    const cashflow = getCashflowReport(db, "RON", { months: 3 });
    assert.ok(cashflow.monthly.length >= 2);
    assert.ok(cashflow.totals.incomeBase > 0);
    assert.ok(cashflow.totals.expensesBase > 0);

    const recurring = detectRecurringExpenses(db, "RON", 6);
    assert.ok(
      recurring.items.some((r) => r.merchant.toUpperCase().includes("NETFLIX")),
      "Expected Netflix recurring subscription"
    );
    assert.ok(recurring.totalEstimatedMonthlyBase > 0);

    // CSV import (European semicolon + comma decimal format)
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bank-mcp-csv-"));
    const csvPath = path.join(tmpDir, "salt.csv");
    fs.writeFileSync(
      csvPath,
      [
        "Data;Beneficiar;Detalii;Suma;Valuta",
        "02.12.2026;MEGA IMAGE;Cumparaturi;-155,40;RON",
        "03.12.2026;CLIENT UK;Invoice payment;450,00;EUR",
      ].join("\n"),
      "utf8"
    );
    const csvRes = await ctx.syncService.importCsv({
      filePath: csvPath,
      bankName: "Salt Bank",
      accountAlias: "Salt Bank RON",
      currency: "RON",
      currentBalance: 3200,
    });
    assert.equal(csvRes.added, 2);

    // Romanian BT-style CSV with metadata preamble + separate Debit/Credit columns
    const btCsvPath = path.join(tmpDir, "bt-extras.csv");
    fs.writeFileSync(
      btCsvPath,
      [
        "Extras de cont Banca Transilvania",
        "Titular: Test User",
        "Valuta: RON",
        "Data tranzactie;Data valuta;Descriere;Debit;Credit",
        "01.12.2026;01.12.2026;POS MEGA IMAGE BUCURESTI;215,50;",
        "02.12.2026;02.12.2026;Incasare salariu;;12000,00",
      ].join("\n"),
      "utf8"
    );
    const btRes = await ctx.syncService.importCsv({
      filePath: btCsvPath,
      bankName: "Banca Transilvania",
      accountAlias: "BT Personal RON",
      currency: "RON",
      currentBalance: 11784.5,
    });
    assert.equal(btRes.added, 2);
    const btTxs = queryTransactions(db, { bankName: "Banca Transilvania" }).transactions;
    assert.ok(btTxs.some((t) => t.amount === -215.5));
    assert.ok(btTxs.some((t) => t.amount === 12000));
    fs.rmSync(tmpDir, { recursive: true, force: true });

    db.close();
  });
});

describe("MCP Server End-to-End (Stdio Transport)", () => {
  it("lists all tools and executes overview -> budgets over MCP protocol on a seeded ledger", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bank-mcp-e2e-"));
    const dbPath = path.join(tmpDir, "e2e.db");
    const serverEntry = path.resolve(
      process.cwd(),
      "dist/src/index.js"
    );

    // Seed the ledger in-process first: the server itself has no demo entry point
    {
      const seedDb = new BankDatabase(dbPath);
      const seedCtx = createBankMcpContext(
        loadConfig({ dbPath, baseCurrency: "RON" }),
        seedDb,
        { allowNetworkFx: false }
      );
      await seedCtx.syncService.seedDemoData();
      seedCtx.authServer.close();
      seedDb.close();
    }

    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [serverEntry],
      env: {
        ...process.env,
        DB_PATH: dbPath,
        BASE_CURRENCY: "RON",
      },
      stderr: "pipe",
    });

    const client = new Client({ name: "bilan-test-client", version: "1.0.0" });
    await client.connect(transport);

    try {
      const { tools } = await client.listTools();
      const names = new Set(tools.map((t) => t.name));
      for (const expected of [
        "overview",
        "list_accounts",
        "transactions",
        "cashflow",
        "recurring",
        "list_uncategorized",
        "budget_status",
        "tag_transactions",
        "manage_rules",
        "manage_budgets",
        "sync_status",
        "sync_now",
        "start_bank_connect",
      ]) {
        assert.ok(names.has(expected), `Missing MCP tool: ${expected}`);
      }
      // Demo data is not part of the product: no agent can load or clear it
      assert.equal(names.has("seed_demo_data"), false);
      assert.equal(names.has("clear_demo_data"), false);

      const overviewCall = await client.callTool({ name: "overview", arguments: {} });
      const overviewText = (overviewCall.content as Array<{ text: string }>)[0].text;
      const overview = JSON.parse(overviewText);
      assert.equal(overview.baseCurrency, "RON");
      assert.equal(overview.accounts.length, 6);
      assert.ok(overview.netWorthBase > 0);

      const budgetCall = await client.callTool({ name: "budget_status", arguments: {} });
      const budgets = JSON.parse((budgetCall.content as Array<{ text: string }>)[0].text);
      assert.ok(budgets.budgets.length >= 5);
    } finally {
      await client.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
