import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
  addDebt,
  computeDebtAmortization,
  getMonthlyOutgoings,
  listDebts,
  matchDebtPayments,
  updateDebt,
  updateDebtBalance,
} from "../src/engine/debts.js";
import {
  addTrial,
  getSubscriptionTotal,
  getUpcomingCharges,
  listSubscriptions,
  refreshSubscriptions,
  reviewSubscription,
} from "../src/engine/subscriptions.js";
import { loadConfig } from "../src/config.js";
import { BankDatabase } from "../src/db/database.js";
import {
  acknowledgeAlert,
  listFinancialAlerts,
  resolveAlertByDedupKey,
  upsertFinancialAlert,
} from "../src/engine/alerts.js";
import {
  getCashflowReport,
  getEntityPeriodBreakdown,
  getMoneyFlowReport,
  getOverview,
  queryTransactions,
} from "../src/engine/analytics.js";
import { evaluateBudgets, upsertBudget } from "../src/engine/budgets.js";
import {
  addCashPayment,
  deleteCashEntry,
  ensureCashWalletAccount,
  getCashBalance,
  reconcileCashBalance,
  syncBankCashMovements,
} from "../src/engine/cash.js";
import {
  assignAccountEntity,
  createEntity,
  deleteEntity,
  updateEntity,
} from "../src/engine/entities.js";
import { formatTransactionsCsv } from "../src/engine/export.js";
import { markTransaction } from "../src/engine/marking.js";
import {
  isAtmWithdrawal,
  isLikelyPersonTransfer,
  isProcessorPayout,
  merchantsMatchForDedup,
  normalizeMerchant,
} from "../src/engine/merchants.js";
import { computeRefundAttribution } from "../src/engine/refunds.js";
import { applyRules, createRule, seedStarterRulesIfEmpty, tagTransactions } from "../src/engine/rules.js";
import { importStatement } from "../src/engine/statement-import.js";
import { createAgentToken } from "../src/engine/tokens.js";
import { McpHttpGateway } from "../src/gateway/mcp-http.js";
import {
  parseStatementPdfBuffer,
  parseStatementPdfLines,
  PdfStatementError,
} from "../src/providers/pdf-import.js";
import type { BankProvider, NormalizedAccount, NormalizedTransaction } from "../src/providers/types.js";
import { createBankMcpContext } from "../src/server.js";
import { SyncService } from "../src/engine/sync.js";
import { FxRateService } from "../src/fx/rates.js";
import { SetupWizardServer } from "../src/wizard/server.js";
import { expandOccurrencesInWindow } from "../src/utils/dates.js";

async function createHttpClient(mcpUrl: string, token: string): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  const client = new Client({ name: "adversarial-test-agent", version: "1.0.0" });
  await client.connect(transport);
  return client;
}

describe("Adversarial Pre-Push Fixes Regression Suite", () => {
  it("C1/H1/H2/H3: enforces entity isolation, budget ownership, hidden accounts, user_locked protection & HTTP 429 rate limits", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bilan-adv-sec-"));
    const dbPath = path.join(tmpDir, "data", "bilan.db");
    const config = loadConfig({ homeDir: tmpDir, dbPath, baseCurrency: "RON" });
    const db = new BankDatabase(dbPath);
    const ctx = createBankMcpContext(config, db, { allowNetworkFx: false });
    const gateway = new McpHttpGateway({ getContext: () => ctx, port: 0 });

    try {
      await ctx.syncService.seedDemoData();
      const biz = createEntity(db, {
        name: "Acme SRL",
        kind: "business",
        country: "RO",
        currency: "RON",
      });

      const accounts = db.all<{ id: string; connection_id: string; entity_id: string }>(
        `SELECT id, connection_id, entity_id FROM accounts ORDER BY id ASC`
      );
      assert.ok(accounts.length >= 3);
      const bizAcc = accounts[0];
      const hiddenBizAcc = accounts[1];
      const personalAcc = accounts.find((a) => a.connection_id !== bizAcc.connection_id) ?? accounts[2];

      assignAccountEntity(db, bizAcc.id, biz.id);
      assignAccountEntity(db, hiddenBizAcc.id, biz.id);
      db.run(`UPDATE accounts SET hidden = 1 WHERE id = ?`, [hiddenBizAcc.id]);

      // Put a sync error on personal's connection to ensure biz overview does NOT leak it
      db.run(`UPDATE connections SET last_error = 'SECRET_PERSONAL_SYNC_ERR' WHERE id = ?`, [
        personalAcc.connection_id,
      ]);

      // Create a budget on personal that biz token will attempt to hijack via ON CONFLICT(name)
      upsertBudget(
        db,
        {
          name: "Shared Name Budget",
          targetType: "total",
          monthlyLimit: 5000,
          currency: "RON",
          entityId: "personal",
        },
        "RON"
      );

      // Lock a biz transaction with user_locked=1 and mark one as person transfer
      const bizTx = db.get<{ id: string }>(
        `SELECT id FROM transactions WHERE account_id = ? LIMIT 1`,
        [bizAcc.id]
      )!;
      markTransaction(db, { transactionId: bizTx.id, category: "Software", note: "User confirmed" });

      const bizTx2 = db.get<{ id: string }>(
        `SELECT id FROM transactions WHERE account_id = ? AND id != ? LIMIT 1`,
        [bizAcc.id, bizTx.id]
      )!;
      db.run(`UPDATE transactions SET is_person_transfer = 1, user_locked = 0 WHERE id = ?`, [bizTx2.id]);

      const status = await gateway.start();
      const bizRwKey = createAgentToken(db, {
        name: "BizBot",
        scope: "read_write",
        entityScope: biz.id,
      });

      const client = await createHttpClient(status.localMcpUrl, bizRwKey.plaintext);
      try {
        // 1. manage_rules list/create/delete blocked for entity-locked tokens; overwriteManual blocked remotely
        const listRulesRes = await client.callTool({
          name: "manage_rules",
          arguments: { action: "list" },
        });
        assert.equal(listRulesRes.isError, true);

        const createRuleRes = await client.callTool({
          name: "manage_rules",
          arguments: {
            action: "create",
            rule: { name: "Evil", minAmount: 0, setInternalTransfer: true },
          },
        });
        assert.equal(createRuleRes.isError, true);

        const overwriteRes = await client.callTool({
          name: "manage_rules",
          arguments: { action: "apply", overwriteManual: true },
        });
        assert.equal(overwriteRes.isError, true);

        // 2. manage_budgets per-entity uniqueness: biz gets its OWN isolated "Shared Name Budget",
        //    personal's remains untouched at 5000, and biz cannot delete personal's budget by ID or name!
        const ownBudget = await client.callTool({
          name: "manage_budgets",
          arguments: {
            action: "upsert",
            budget: {
              name: "Shared Name Budget",
              targetType: "total",
              monthlyLimit: 99999,
            },
          },
        });
        assert.notEqual(ownBudget.isError, true);
        const personalBudget = db.get<{ id: number; entity_id: string; monthly_limit: number }>(
          `SELECT id, entity_id, monthly_limit FROM budgets WHERE name = 'Shared Name Budget' AND entity_id = 'personal'`
        )!;
        assert.equal(personalBudget.entity_id, "personal");
        assert.equal(personalBudget.monthly_limit, 5000);

        const delPersonalById = await client.callTool({
          name: "manage_budgets",
          arguments: { action: "delete", nameOrId: String(personalBudget.id) },
        });
        assert.equal(delPersonalById.isError, true);
        const delOwnByName = await client.callTool({
          name: "manage_budgets",
          arguments: { action: "delete", nameOrId: "Shared Name Budget" },
        });
        assert.notEqual(delOwnByName.isError, true);
        const stillPersonal = db.get<{ monthly_limit: number }>(
          `SELECT monthly_limit FROM budgets WHERE id = ?`,
          [personalBudget.id]
        );
        assert.equal(stillPersonal?.monthly_limit, 5000, "Personal budget must survive biz deleting its own same-named budget");

        // 3. overview does NOT leak personal connection errors or hidden accounts
        const ovRes = await client.callTool({ name: "overview", arguments: {} });
        const ovText = (ovRes.content as Array<{ text: string }>)[0].text;
        assert.equal(ovText.includes("SECRET_PERSONAL_SYNC_ERR"), false);
        const ovJson = JSON.parse(ovText) as { hiddenAccounts: unknown[]; accounts: Array<{ id: string }> };
        assert.equal(ovJson.hiddenAccounts.length, 0);
        assert.equal(ovJson.accounts.some((a) => a.id === hiddenBizAcc.id), false);

        // 4. list_accounts ignores includeHidden=true and transactions blocks reading hidden accountId
        const accRes = await client.callTool({
          name: "list_accounts",
          arguments: { includeHidden: true },
        });
        const accJson = JSON.parse((accRes.content as Array<{ text: string }>)[0].text) as {
          accounts: Array<{ id: string }>;
        };
        assert.equal(accJson.accounts.some((a) => a.id === hiddenBizAcc.id), false);

        const hiddenTxRes = await client.callTool({
          name: "transactions",
          arguments: { accountId: hiddenBizAcc.id },
        });
        const hiddenTxJson = JSON.parse(
          (hiddenTxRes.content as Array<{ text: string }>)[0].text
        ) as { transactions: unknown[] };
        assert.equal(hiddenTxJson.transactions.length, 0);

        // 5. sync_now blocks out-of-scope connectionId
        if (personalAcc.connection_id !== bizAcc.connection_id) {
          const syncBlocked = await client.callTool({
            name: "sync_now",
            arguments: { connectionId: personalAcc.connection_id, force: true },
          });
          assert.equal(syncBlocked.isError, true);
        }

        // 6. mark_transaction remotely cannot overwrite user_locked=1 or flip isPersonTransfer
        const overwriteLocked = await client.callTool({
          name: "mark_transaction",
          arguments: { id: bizTx.id, category: "Hacked" },
        });
        assert.equal(overwriteLocked.isError, true);

        const flipP2P = await client.callTool({
          name: "mark_transaction",
          arguments: { id: bizTx2.id, isPersonTransfer: false },
        });
        assert.equal(flipP2P.isError, true);
      } finally {
        await client.close();
      }

      // 7. External Origin does NOT get wildcard CORS; >30 bad auth attempts hit real HTTP 429
      const corsRes = await fetch(`http://127.0.0.1:${status.port}/health`, {
        headers: { Origin: "https://evil.example" },
      });
      assert.equal(corsRes.headers.get("access-control-allow-origin"), null);

      let saw429 = false;
      for (let i = 0; i < 35; i++) {
        const r = await fetch(status.localMcpUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer bilan_sk_wrong_key_attempt_" + i,
          },
          body: "{}",
        });
        if (r.status === 429) {
          saw429 = true;
          assert.equal(r.headers.get("retry-after"), "60");
          break;
        }
      }
      assert.equal(saw429, true, "Brute-force invalid Bearer tokens must trigger HTTP 429");
    } finally {
      await gateway.stop();
      ctx.authServer.close();
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("C2/H4: blocks ReDoS regexes, closes P2P rule guard bypasses, and fixes starter rule false positives + diacritics", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bilan-adv-rules-"));
    const db = new BankDatabase(path.join(tmpDir, "bilan.db"));

    try {
      const now = db.nowIso();
      db.run(
        `INSERT INTO connections (id, provider, bank_name, country, status, default_entity_id, created_at, updated_at)
         VALUES ('conn:1', 'enable_banking', 'BT', 'RO', 'active', 'personal', ?, ?)`,
        [now, now]
      );
      db.run(
        `INSERT INTO accounts (id, connection_id, external_id, bank_name, alias, currency, balance, entity_id, created_at, updated_at)
         VALUES ('acc:1', 'conn:1', 'ext:1', 'BT', 'Main RON', 'RON', 5000, 'personal', ?, ?)`,
        [now, now]
      );

      // ReDoS patterns must be rejected immediately
      for (const evil of ["/(a|a)+$/", "/((a+))+/", "/(a?){25}a{25}/"]) {
        assert.throws(
          () =>
            createRule(db, {
              name: "ReDoS",
              matchDescription: evil,
              setCategory: "Shopping",
            }),
          /unsafe|nested|quantified|wildcard/i,
          `Expected ReDoS pattern ${evil} to be rejected`
        );
      }

      // Insert P2P transfer to Eliza + non-housing P2P to Laurentiu + Romanian diacritic rent + starter false-positive traps
      const rows = [
        ["tx:eliza", -150, "ELIZA MOLER", "Eliza Moler", "eliza moler", "To ELIZA MOLER", 1],
        ["tx:laur", -250, "LAURENTIU POPESCU", "Laurentiu Popescu", "laurentiu popescu", "To Laurentiu Popescu", 1],
        ["tx:rent", -2200, "IONEL PROPRIETAR", "Ionel Proprietar", "ionel proprietar", "Întreținere decembrie bloc", 1],
        ["tx:paws", -80, "HAPPY PAWS PET SHOP", "Happy Paws Pet Shop", "happy paws pet shop", "POS Happy Paws Pet Shop", 0],
        ["tx:auberge", -140, "AUBERGE RESTAURANT", "Auberge Restaurant", "auberge restaurant", "POS Auberge Restaurant", 0],
        ["tx:refinv", 300, "CLOUD VENDOR", "Cloud Vendor", "cloud vendor", "Refund Invoice #1234", 0],
      ] as const;

      for (const [id, amt, m, cm, mk, desc, isP2P] of rows) {
        db.run(
          `INSERT INTO transactions (
            id, account_id, external_id, booking_date, amount, currency, amount_base, base_currency,
            merchant_name, cleaned_merchant, merchant_key, description, status, is_person_transfer, created_at, updated_at
          ) VALUES (?, 'acc:1', ?, '2026-11-10', ?, 'RON', ?, 'RON', ?, ?, ?, ?, 'booked', ?, ?, ?)`,
          [id, id, amt, amt, m, cm, mk, desc, isP2P, now, now]
        );
      }

      // Bypass attempts targeting Eliza via matchDescription only or wildcard regex must NOT auto-categorize Eliza
      assert.throws(() =>
        createRule(db, {
          name: "Bypass 1",
          matchDescription: "ELIZA",
          setCategory: "Shopping",
          forPersonTransfer: true,
        })
      );
      assert.throws(() =>
        createRule(db, {
          name: "Bypass 2",
          matchDescription: "To ELIZA",
          setCategory: "Shopping",
          forPersonTransfer: true,
        })
      );
      assert.throws(() =>
        createRule(db, {
          name: "Bypass 3",
          matchDescription: "/.*/",
          setCategory: "Shopping",
          forPersonTransfer: true,
        })
      );

      // Even without forPersonTransfer=true, creating a matchDescription="ELIZA" rule is rejected because it targets Eliza's P2P row
      assert.throws(() =>
        createRule(db, { name: "Silent bypass", matchDescription: "ELIZA", setCategory: "Shopping" })
      );
      seedStarterRulesIfEmpty(db);
      applyRules(db);

      const getCat = (id: string) =>
        db.get<{ category: string | null }>(`SELECT category FROM transactions WHERE id = ?`, [id])?.category;

      assert.equal(getCat("tx:eliza"), null, "P2P to Eliza must stay uncategorized");
      assert.equal(getCat("tx:laur"), null, "Laurentiu Popescu must NOT match 'rent' in Housing & Rent");
      assert.equal(getCat("tx:rent"), "Housing", "Romanian diacritics 'Întreținere' must match Housing & Rent");
      assert.equal(getCat("tx:paws"), null, "Happy Paws must NOT match AWS");
      assert.equal(getCat("tx:auberge"), null, "Auberge Restaurant must NOT match Uber");
      assert.equal(getCat("tx:refinv"), null, "Refund Invoice must NOT match Salary/Income");
    } finally {
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("C3/C4/H7/H8: wires refund netting across reports/budgets, fixes split/cross-month refunds, CSV splits, queryTotals & moneyFlow", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bilan-adv-fin-"));
    const db = new BankDatabase(path.join(tmpDir, "bilan.db"));
    const fx = new FxRateService(db, false);

    try {
      const now = db.nowIso();
      db.run(
        `INSERT INTO connections (id, provider, bank_name, country, status, default_entity_id, created_at, updated_at)
         VALUES ('conn:1', 'enable_banking', 'ING', 'RO', 'active', 'personal', ?, ?)`,
        [now, now]
      );
      db.run(
        `INSERT INTO accounts (id, connection_id, external_id, bank_name, alias, currency, balance, entity_id, created_at, updated_at)
         VALUES ('acc:1', 'conn:1', 'ext:1', 'ING', 'Main', 'RON', 10000, 'personal', ?, ?)`,
        [now, now]
      );

      // 1. Cross-month Zara test: May 25 (-200 kept), Jun 2 (-200), Jun 4 (+200 refund) -> total refund offset MUST be 200 (not 400!)
      const insertTx = (
        id: string,
        date: string,
        amount: number,
        merchant: string,
        key: string,
        category: string | null,
        extra: { source?: string } = {}
      ) => {
        db.run(
          `INSERT INTO transactions (
            id, account_id, external_id, booking_date, amount, currency, amount_base, base_currency,
            merchant_name, cleaned_merchant, merchant_key, description, category, status,
            source, created_at, updated_at
          ) VALUES (?, 'acc:1', ?, ?, ?, 'RON', ?, 'RON', ?, ?, ?, ?, ?, 'booked', ?, ?, ?)`,
          [
            id,
            id,
            date,
            amount,
            amount,
            merchant,
            merchant,
            key,
            merchant,
            category,
            extra.source ?? "open_banking",
            now,
            now,
          ]
        );
      };

      insertTx("tx:zara-may", "2026-05-25", -200, "Zara", "zara", "Shopping");
      insertTx("tx:zara-jun", "2026-06-02", -200, "Zara", "zara", "Shopping");
      insertTx("tx:zara-ref", "2026-06-04", 200, "Zara", "zara", null);

      const mayRef = computeRefundAttribution(db, { dateFrom: "2026-05-01", dateTo: "2026-05-31" });
      const junRef = computeRefundAttribution(db, { dateFrom: "2026-06-01", dateTo: "2026-06-30" });
      const totalOffsetAcrossMonths =
        (mayRef.offsetByMonth.get("2026-05") ?? 0) + (junRef.offsetByMonth.get("2026-06") ?? 0);
      assert.equal(totalOffsetAcrossMonths, 200, "Symmetric refund window must never double-count across months");

      // 2. Custom business income categorized as "Professional Services" / "Dividends" must NOT be classified as refund!
      insertTx("tx:client-fee", "2026-06-10", 3500, "Client Co", "client co", "Professional Services");
      insertTx("tx:dividends", "2026-06-11", 1200, "Brokerage", "brokerage", "Dividends");
      // Non-cashflow inflow (case-insensitive check in v_transaction_lines) must be excluded from BOTH cashflow AND moneyFlow
      insertTx("tx:gift", "2026-06-12", 500, "Birthday Gift", "birthday gift", "cash received (non-income)");

      // 3. Split debit -1200 (Groceries -400 + Shopping -800) + eMAG refund +800 -> Shopping gets offset, NOT Groceries!
      insertTx("tx:emag-split", "2026-06-15", -1200, "eMAG", "emag", null);
      markTransaction(db, {
        transactionId: "tx:emag-split",
        splits: [
          { category: "Groceries", amount: 400 },
          { category: "Shopping", amount: 800 },
        ],
      });
      insertTx("tx:emag-ref", "2026-06-18", 800, "eMAG", "emag", null);

      // Verify cashflow report nets refunds AND keeps Professional Services + Dividends as income
      const cf = getCashflowReport(db, "RON", { dateFrom: "2026-06-01", dateTo: "2026-06-30" });
      assert.equal(cf.totals.incomeBase, 4700, "Income = 3500 Professional Services + 1200 Dividends (refunds & gift excluded)");
      // June debits: Zara 200 + eMAG 1200 = 1400; refunds attributed to June: Zara 200 + eMAG 800 = 1000 -> net 400!
      assert.equal(cf.totals.expensesBase, 400, "Net June expenses must be 400 RON (Groceries portion)");
      const grocCat = cf.expensesByCategory.find((c) => c.category === "Groceries");
      assert.equal(grocCat?.spentBase, 400, "Groceries split must NOT be wiped by Shopping's 800 RON refund");

      // Verify budgets use refund-netted expenses
      upsertBudget(
        db,
        { name: "June Groceries", targetType: "category", targetValue: "Groceries", monthlyLimit: 500, currency: "RON" },
        "RON"
      );
      upsertBudget(
        db,
        { name: "June Total", targetType: "total", monthlyLimit: 1000, currency: "RON" },
        "RON"
      );
      const budgets = evaluateBudgets(db, fx, "RON", "2026-06");
      assert.equal(budgets.find((b) => b.name === "June Groceries")?.spentBase, 400);
      assert.equal(budgets.find((b) => b.name === "June Total")?.spentBase, 400);

      // Verify getEntityPeriodBreakdown also nets refunds
      const entBd = getEntityPeriodBreakdown(db, { dateFrom: "2026-06-01", dateTo: "2026-06-30" });
      assert.equal(entBd[0].incomeBase, 4700);
      assert.equal(entBd[0].expensesBase, 400);

      // Verify queryTransactions({ category: 'Groceries' }) reports 400 (NOT 1200) and CSV expands splits!
      const qGroc = queryTransactions(db, { category: "Groceries", dateFrom: "2026-06-01", dateTo: "2026-06-30" });
      assert.equal(qGroc.outflowBase, 400);
      const qAll = queryTransactions(db, { dateFrom: "2026-06-15", dateTo: "2026-06-15" });
      const csv = formatTransactionsCsv(qAll.transactions);
      assert.ok(csv.includes("Groceries") && csv.includes("-400.00"), "CSV must expand Groceries split row");
      assert.ok(csv.includes("Shopping") && csv.includes("-800.00"), "CSV must expand Shopping split row");
      assert.equal(csv.includes("Uncategorized"), false, "Split transaction must never export as Uncategorized");

      // Verify getMoneyFlowReport excludes is_non_cashflow_inflow
      const mf = getMoneyFlowReport(db, fx, "RON", { dateFrom: "2026-06-01", dateTo: "2026-06-30" });
      // External inflows in moneyFlow exclude tx:gift (500), so <= 5700 (not 6200)
      assert.equal(mf.totals.externalInflowBase, 5700);

      // Verify H7: cannot split an internal transfer, and unmarking clears 'Internal Transfer' category
      insertTx("tx:int", "2026-06-20", -100, "Transfer", "transfer", "Internal Transfer");
      db.run(`UPDATE transactions SET is_internal_transfer = 1 WHERE id = 'tx:int'`);
      assert.throws(() =>
        markTransaction(db, {
          transactionId: "tx:int",
          splits: [
            { category: "A", amount: 50 },
            { category: "B", amount: 50 },
          ],
        })
      );
      markTransaction(db, { transactionId: "tx:int", isInternalTransfer: false });
      const unmarked = db.get<{ category: string | null; is_internal_transfer: number }>(
        `SELECT category, is_internal_transfer FROM transactions WHERE id = 'tx:int'`
      )!;
      assert.equal(unmarked.is_internal_transfer, 0);
      assert.equal(unmarked.category, null, "Unmarking internal transfer must clear stale 'Internal Transfer' category");
    } finally {
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("C5/C6/C7/H13: hardens PDF parser (amounts, 3-col, signs, 2-line, size cap) and merchant dedup/P2P accuracy", async () => {
    // 1. Merchant dedup false-positive traps
    assert.equal(merchantsMatchForDedup("PLATA CARD DEDEMAN", null, "PLATA CARD ALTEX", null), false);
    assert.equal(merchantsMatchForDedup("Plata POS Bakery", null, "Plata POS Pharmacy", null), false);
    assert.equal(merchantsMatchForDedup("TRANSFER CATRE ION", null, "TRANSFER CATRE MARIA", null), false);
    assert.equal(merchantsMatchForDedup("Uber", null, "Auberge Restaurant", null), false);
    assert.equal(merchantsMatchForDedup("Digi", null, "DigitalOcean", null), false);
    assert.equal(merchantsMatchForDedup("Καφέ Αθήνα", null, "Φαρμακείο Θεσσαλονίκη", null), false);

    // 2. Normalization & P2P fixes
    const altex = normalizeMerchant("ALTEX.RO BUCURESTI", null);
    assert.equal(altex.merchantKey, "altex");
    const booking1 = normalizeMerchant("BOOKING.COM AMSTERDAM", null);
    const booking2 = normalizeMerchant(booking1.cleanedMerchant, null);
    assert.equal(booking2.cleanedMerchant, booking1.cleanedMerchant, "normalizeMerchant must be idempotent");

    const p2pBrand = normalizeMerchant("ELIZA MOLER", "To ELIZA M | kaufland");
    assert.equal(p2pBrand.merchantKey, "eliza moler", "Brand in P2P memo must not hijack recipient name");

    assert.equal(
      isLikelyPersonTransfer({
        merchantName: "ELIZA MOLER",
        description: "Transfer catre Eliza - bani să iei paine",
        amount: -50,
      }),
      true,
      "Romanian 'să' must not be mistaken for corporate 'S.A.'"
    );
    assert.equal(
      isLikelyPersonTransfer({
        merchantName: "JOHN SMITH",
        description: "To John Smith if you need extra for dinner at restaurant",
        amount: -80,
      }),
      true,
      "English 'if' and 'restaurant' in memo must not cancel P2P"
    );
    assert.equal(isProcessorPayout("STRIPE *NOTION", "Card payment STRIPE *NOTION"), false);
    assert.equal(isAtmWithdrawal(-10, "BCR", "INTEROGARE SOLD ATM BCR"), false);
    assert.equal(isAtmWithdrawal(-10, "ATM MILANO", "POS ATM MILANO"), false);
    assert.equal(isAtmWithdrawal(-500, "BCR", "Retragere ATM BCR comision 0.00 RON"), true);

    // 3. PDF line parser financial accuracy
    const parsed = parseStatementPdfLines([
      "Currency: RON",
      "Opening Balance 2000 RON",
      "04.11.2026 POS Lidl 340 150.00 1850.00",
      "05.11.2026 Salary ACME 0.00 5000.00 6850.00",
      "06.11.2026 Revolut Coffee \u221245.00",
      "07.11.2026 Tax Fee (120.50)",
      "08.11.2026 Utility Bill 80.00-",
      "09.11.2026 POS Amazon 20.00 EUR -100.00 RON",
      "10.11.2026 BT Two Line Merchant",
      "Details line -33.25",
      "11.11.2026 REF PAYMENT -50.00",
    ]);

    assert.equal(parsed.openingBalance, 2000);
    const byDesc = (sub: string) =>
      parsed.transactions.find((t) => (t.description ?? "").includes(sub));

    assert.equal(byDesc("Lidl 340")?.amount, -150, "Store ID 340 must NOT glue into 150.00 as 340,150");
    assert.equal(byDesc("Salary ACME")?.amount, 5000, "3-column 0.00 debit / 5000.00 credit must capture +5000");
    assert.equal(byDesc("Revolut Coffee")?.amount, -45, "Unicode minus must parse negative");
    assert.equal(byDesc("Tax Fee")?.amount, -120.5, "Accounting parentheses must parse negative");
    assert.equal(byDesc("Utility Bill")?.amount, -80, "Trailing minus must parse negative");
    assert.equal(byDesc("Amazon")?.amount, -100, "Foreign currency in description must not hijack local amount");
    assert.equal(byDesc("Amazon")?.currency, "RON");
    assert.equal(byDesc("BT Two Line")?.amount, -33.25, "BT 2-line transaction must parse cleanly");
    assert.equal(byDesc("REF PAYMENT")?.externalId, null, "Plain word 'PAYMENT' must not be captured as externalId");

    // 4. Unsigned first row without opening balance must NOT fabricate openingBalance
    const unsignedOnly = parseStatementPdfLines([
      "01.11.2026 Store A 150.00 850.00",
      "02.11.2026 Store B 50.00 800.00",
    ]);
    assert.equal(unsignedOnly.openingBalance, null);

    // 5. PDF size DoS cap
    const huge = Buffer.alloc(15 * 1024 * 1024 + 10);
    await assert.rejects(
      () => parseStatementPdfBuffer(huge),
      (err: unknown) => err instanceof PdfStatementError && err.code === "PDF_INVALID_FORMAT"
    );
  });

  it("C8/C9/C10/H5/H9/H10/H11: protects Cash Wallet, Sync re-sync/splits/cross-bank order, entity-scoped PII-redacted alerts & user_version", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bilan-adv-core-"));
    const dbPath = path.join(tmpDir, "bilan.db");
    const config = loadConfig({ homeDir: tmpDir, dbPath, baseCurrency: "RON" });
    const db = new BankDatabase(dbPath);
    const fx = new FxRateService(db, false);

    try {
      // H5: PRAGMA user_version migrated atomically (v7 excludes card funding from income)
      const uv = db.get<{ user_version: number }>(`PRAGMA user_version`)?.user_version;
      assert.equal(uv, 7);

      // C8: Cash Wallet cannot be moved across entities via updateEntity or imported via importStatement
      const biz = createEntity(db, { name: "CashBiz", kind: "business", country: "RO", currency: "RON" });
      const bizCash = ensureCashWalletAccount(db, biz.id, "RON");
      updateEntity(db, biz.id, { accountIds: [] });
      const stillBiz = db.get<{ entity_id: string }>(`SELECT entity_id FROM accounts WHERE id = ?`, [bizCash.id])!;
      assert.equal(stillBiz.entity_id, biz.id, "updateEntity(accountIds: []) must never move Cash Wallet to personal");

      await assert.rejects(
        () =>
          importStatement(db, fx, config, {
            accountId: bizCash.id,
            csvContent: "Date,Amount,Description\n2026-11-01,-50,Test\n",
          }),
        /Cash Wallet/i
      );

      // H11: Pre-opening backdated cash payment does NOT corrupt post-opening physical balance
      reconcileCashBalance(db, fx, "RON", {
        countedBalance: 500,
        currency: "RON",
        entityId: "personal",
        isOpeningBalance: true,
        date: "2026-11-10",
      });
      addCashPayment(db, fx, "RON", {
        amount: 75,
        category: "Groceries",
        date: "2026-11-05",
        currency: "RON",
        entityId: "personal",
      });
      const balAfterPreOpening = getCashBalance(db, fx, "RON", { entity: "personal" });
      assert.equal(balAfterPreOpening.wallets[0].balance, 500, "Pre-opening backdated payment must not reduce post-opening balance");

      // H10: ATM pairing -> deleteCashEntry locks bank leg (no zombie) + unmark reverses cash leg (no phantom income)
      const now = db.nowIso();
      db.run(
        `INSERT INTO connections (id, provider, bank_name, country, status, default_entity_id, created_at, updated_at)
         VALUES ('conn:bank', 'enable_banking', 'BT', 'RO', 'active', 'personal', ?, ?)`,
        [now, now]
      );
      db.run(
        `INSERT INTO accounts (id, connection_id, external_id, bank_name, alias, currency, balance, entity_id, created_at, updated_at)
         VALUES ('acc:bank', 'conn:bank', 'ext:b', 'BT', 'BT RON', 'RON', 5000, 'personal', ?, ?)`,
        [now, now]
      );
      db.run(
        `INSERT INTO transactions (
          id, account_id, external_id, booking_date, amount, currency, amount_base, base_currency,
          merchant_name, cleaned_merchant, merchant_key, description, status, source, created_at, updated_at
        ) VALUES
          ('tx:atm1', 'acc:bank', 'atm1', '2026-11-12', -200, 'RON', -200, 'RON', 'ATM BT', 'Atm Bt', 'atm bt', 'Retragere numerar ATM BT', 'booked', 'open_banking', ?, ?),
          ('tx:atm2', 'acc:bank', 'atm2', '2026-11-13', -300, 'RON', -300, 'RON', 'ATM BT', 'Atm Bt', 'atm bt', 'Retragere numerar ATM BT', 'booked', 'open_banking', ?, ?)`,
        [now, now, now, now]
      );

      syncBankCashMovements(db, fx, "RON");
      assert.equal(getCashBalance(db, fx, "RON", { entity: "personal" }).wallets[0].balance, 1000);

      // Delete cash leg of atm1 -> bank leg gets user_locked=1 so re-running syncBankCashMovements does NOT recreate it
      const atm1Pair = db.get<{ transfer_pair_id: string }>(
        `SELECT transfer_pair_id FROM transactions WHERE id = 'tx:atm1'`
      )!.transfer_pair_id;
      deleteCashEntry(db, atm1Pair);
      syncBankCashMovements(db, fx, "RON");
      assert.equal(getCashBalance(db, fx, "RON", { entity: "personal" }).wallets[0].balance, 800);

      // Unmarking atm2 as internal transfer removes its paired cash leg cleanly (zero phantom income!)
      markTransaction(db, { transactionId: "tx:atm2", isInternalTransfer: false });
      assert.equal(getCashBalance(db, fx, "RON", { entity: "personal" }).wallets[0].balance, 500);
      const orphanCash = db.get<{ cnt: number }>(
        `SELECT COUNT(*) AS cnt FROM transactions WHERE source = 'cash' AND amount = 300 AND is_internal_transfer = 0`
      )!.cnt;
      assert.equal(orphanCash, 0, "Unmarking paired bank ATM leg must never leave a phantom +300 cash income row");

      // C10: Cross-entity dedup_key isolation, PII redaction, and auto-resolved reopen vs user-dismissed suppression
      const a1 = upsertFinancialAlert(db, {
        kind: "price_increase",
        entityId: "personal",
        title: "Charge on RO49AAAA1B31007593840000",
        message: "Card 4532-1234-5678-9012 charged more",
        dedupKey: "shared:key:1",
        metadata: { iban: "RO49AAAA1B31007593840000" },
      });
      const a2 = upsertFinancialAlert(db, {
        kind: "price_increase",
        entityId: biz.id,
        title: "Biz alert",
        message: "Separate entity message",
        dedupKey: "shared:key:1",
      });
      assert.notEqual(a1.id, a2.id, "Same dedup_key in two entities must create two isolated alerts");
      assert.equal(a1.title.includes("RO49AAAA1B31007593840000"), false, "IBAN in alert title must be redacted");
      assert.equal(a1.message.includes("4532-1234-5678-9012"), false, "Card PAN in alert message must be redacted");

      // Auto-resolve -> reopens on recurrence
      resolveAlertByDedupKey(db, "shared:key:1", "personal");
      const reopened = upsertFinancialAlert(db, {
        kind: "price_increase",
        entityId: "personal",
        title: "Recurred",
        message: "Happened again",
        dedupKey: "shared:key:1",
      });
      assert.equal(reopened.status, "open", "Auto-resolved alert must reopen on recurrence");

      // User dismiss -> stays suppressed on recurrence
      acknowledgeAlert(db, a2.id, "dismissed");
      const stillDismissed = upsertFinancialAlert(db, {
        kind: "price_increase",
        entityId: biz.id,
        title: "Recurred biz",
        message: "Should stay dismissed",
        dedupKey: "shared:key:1",
      });
      assert.equal(stillDismissed.status, "dismissed", "User-dismissed alert must remain suppressed");

      // C9 + H9: Sync re-sync preserves cleaned_merchant/P2P on null fields, reconciles split native amounts, and runs cross-bank transfers before rules
      let syncPhase = 1;
      const fakeProvider: BankProvider = {
        name: "enable_banking",
        async fetchAccounts(): Promise<NormalizedAccount[]> {
          return [
            {
              externalId: "ext:sync1",
              bankName: "FakeBank",
              defaultAlias: "Checking",
              ibanLast4: "1234",
              currency: "RON",
              balance: 1000,
              availableBalance: 1000,
              accountType: "checking",
            },
          ];
        },
        async fetchTransactions(): Promise<NormalizedTransaction[]> {
          if (syncPhase === 1) {
            return [
              {
                externalId: "sync-p2p",
                bookingDate: "2026-11-15",
                valueDate: "2026-11-15",
                amount: -100,
                currency: "RON",
                merchantName: "MARIA IONESCU",
                description: "Transfer catre Maria Ionescu",
                status: "booked",
              },
              {
                externalId: "sync-split",
                bookingDate: "2026-11-15",
                valueDate: "2026-11-15",
                amount: -100,
                currency: "RON",
                merchantName: "EMAG",
                description: "POS EMAG",
                status: "booked",
              },
            ];
          }
          // Phase 2: bank omits merchantName/description AND settles split tx at -120!
          return [
            {
              externalId: "sync-p2p",
              bookingDate: "2026-11-15",
              valueDate: "2026-11-15",
              amount: -100,
              currency: "RON",
              merchantName: null,
              description: null,
              status: "booked",
            },
            {
              externalId: "sync-split",
              bookingDate: "2026-11-15",
              valueDate: "2026-11-15",
              amount: -120,
              currency: "RON",
              merchantName: "EMAG",
              description: "POS EMAG",
              status: "booked",
            },
          ];
        },
      };

      const syncService = new SyncService(db, fx, config, [fakeProvider]);
      db.run(
        `INSERT INTO connections (id, provider, bank_name, country, status, default_entity_id, created_at, updated_at)
         VALUES ('conn:fake', 'enable_banking', 'FakeBank', 'RO', 'active', 'personal', ?, ?)`,
        [now, now]
      );
      await syncService.syncConnection("conn:fake", { force: true });

      const splitTxId = db.get<{ id: string }>(
        `SELECT id FROM transactions WHERE external_id = 'sync-split'`
      )!.id;
      markTransaction(db, {
        transactionId: splitTxId,
        splits: [
          { category: "Groceries", amount: 40 },
          { category: "Shopping", amount: 60 },
        ],
      });

      syncPhase = 2;
      await syncService.syncConnection("conn:fake", { force: true });

      const p2pAfter = db.get<{ cleaned_merchant: string; is_person_transfer: number }>(
        `SELECT cleaned_merchant, is_person_transfer FROM transactions WHERE external_id = 'sync-p2p'`
      )!;
      assert.equal(p2pAfter.cleaned_merchant, "Maria Ionescu", "Null re-sync must preserve cleaned_merchant");
      assert.equal(p2pAfter.is_person_transfer, 1, "Null re-sync must preserve is_person_transfer");

      const splitSum = db.get<{ s_amt: number; s_base: number }>(
        `SELECT ROUND(SUM(amount), 2) AS s_amt, ROUND(SUM(amount_base), 2) AS s_base
         FROM transaction_splits WHERE transaction_id = ?`,
        [splitTxId]
      )!;
      assert.equal(splitSum.s_amt, -120, "Settlement amount change must reconcile split native amounts");
      assert.equal(splitSum.s_base, -120, "Settlement amount change must reconcile split base amounts");

      // Verify dates.ts expandOccurrencesInWindow respects explicit dueDay & never infinite-loops
      const occ = expandOccurrencesInWindow({
        startDate: "2020-01-05",
        cadence: "monthly",
        windowStart: "2026-11-01",
        windowEnd: "2027-01-31",
        dueDay: 15,
      });
      assert.deepEqual(occ, ["2026-11-15", "2026-12-15", "2027-01-15"]);

      // Verify deleteEntity keeps personal cash opening cutoff intact
      reconcileCashBalance(db, fx, "RON", {
        countedBalance: 100,
        currency: "RON",
        entityId: biz.id,
        isOpeningBalance: true,
        date: "2026-12-01",
      });
      deleteEntity(db, biz.id);
      const openingDates = db.all<{ booking_date: string }>(
        `SELECT booking_date FROM transactions WHERE account_id = 'cash:personal:RON' AND source = 'cash_opening'`
      );
      assert.deepEqual(
        openingDates.map((r) => r.booking_date),
        ["2026-11-10"],
        "Deleting business entity must not overwrite personal opening cutoff"
      );

      // Verify listFinancialAlerts works cleanly
      assert.ok(listFinancialAlerts(db, { status: "all" }).length >= 1);
    } finally {
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("C4/Medium Wizard HTTP: preserves splits on note edit, rolls back atomic P2P rule failures, counts v_transaction_lines in /api/status, and maps PdfStatementError to 4xx", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bilan-adv-wiz-"));
    const wizard = new SetupWizardServer({
      dbPath: "./data/bilan.db",
      port: 0,
      gatewayPort: 0,
      homeDir: tmpDir,
      allowNetworkFx: false,
      enableHttpsCallback: false,
      enableGateway: false,
      skipLaunchctl: true,
    });

    try {
      const started = await wizard.start();
      const headers = {
        "X-Bilan-Token": wizard.token,
        "Content-Type": "application/json",
      };

      // Seed a split tx, a P2P tx, and a regular uncategorized merchant tx via CSV import
      const impRes = await fetch(`${started.url}/api/import-statement`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          bankName: "TestBank",
          accountAlias: "Main",
          currency: "RON",
          csvContent:
            "Date,Amount,Merchant,Description\n2026-11-10,-1200,eMAG,POS eMAG\n2026-11-11,-200,ELIZA MOLER,Transfer catre Eliza Moler\n2026-11-12,-45,Local Bakery,POS Local Bakery\n",
        }),
      });
      assert.equal(impRes.status, 200);

      // Inspect transactions
      const txListRes = await fetch(`${started.url}/api/transactions`, { headers });
      const txList = (await txListRes.json()) as {
        transactions: Array<{ id: string; merchant: string }>;
      };
      const emagTx = txList.transactions.find((t) => t.merchant.includes("eMAG"))!;
      const elizaTx = txList.transactions.find((t) => t.merchant.includes("ELIZA"))!;

      // Split eMAG directly via DB (simulating MCP mark_transaction)
      const dbDirect = new BankDatabase(path.join(tmpDir, "data", "bilan.db"));
      try {
        markTransaction(dbDirect, {
          transactionId: emagTx.id,
          splits: [
            { category: "Groceries", amount: 400 },
            { category: "Shopping", amount: 800 },
          ],
        });
      } finally {
        dbDirect.close();
      }

      // 1. GET /api/status counts globalUncategorizedCount from v_transaction_lines (neither split eMAG nor P2P Eliza inflates it; only Local Bakery = 1!)
      const statusRes = await fetch(`${started.url}/api/status`, { headers });
      const statusJson = (await statusRes.json()) as { globalUncategorizedCount: number };
      assert.equal(
        statusJson.globalUncategorizedCount,
        1,
        "Only Local Bakery is uncategorized in v_transaction_lines; split eMAG and P2P Eliza must NOT inflate globalUncategorizedCount"
      );

      // 2. Updating note on split tx without category preserves transaction_splits!
      const noteEdit = await fetch(`${started.url}/api/transactions/update`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          transactionId: emagTx.id,
          notes: "Keep my splits please",
          tags: ["receipt-checked"],
        }),
      });
      assert.equal(noteEdit.status, 200);
      const afterEdit = (await (await fetch(`${started.url}/api/transactions`, { headers })).json()) as {
        transactions: Array<{ id: string; notes: string | null; splits?: unknown[] }>;
      };
      const emagAfter = afterEdit.transactions.find((t) => t.id === emagTx.id)!;
      assert.equal(emagAfter.notes, "Keep my splits please");
      assert.equal(emagAfter.splits?.length, 2, "Editing notes via wizard API must preserve existing splits");

      // 3. Invalid PDF returns 400/422 with structured code (NOT 500)
      const badPdf = await fetch(`${started.url}/api/import-statement`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          bankName: "TestBank",
          accountAlias: "Main",
          currency: "RON",
          pdfBase64: Buffer.from("not-a-pdf-at-all").toString("base64"),
        }),
      });
      assert.ok(badPdf.status === 400 || badPdf.status === 422, `Expected 4xx for invalid PDF, got ${badPdf.status}`);
      const badPdfJson = (await badPdf.json()) as { code?: string };
      assert.equal(badPdfJson.code, "PDF_INVALID_FORMAT");

      // 4. Non-string runtime types return 400 (NOT 500 crash)
      const badTypes = await fetch(`${started.url}/api/import-reviews/resolve`, {
        method: "POST",
        headers,
        body: JSON.stringify({ reviewId: "not-a-number", action: "import" }),
      });
      assert.equal(badTypes.status, 400);

      // 5. Atomic rollback: POST /api/transactions/update with a rejected P2P createRule must NOT leave Eliza partially mutated!
      const atomicFail = await fetch(`${started.url}/api/transactions/update`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          transactionId: elizaTx.id,
          category: "Shopping",
          createRule: { matchMerchant: "ELIZA MOLER" },
        }),
      });
      assert.equal(atomicFail.status, 400);
      const afterAtomic = (await (await fetch(`${started.url}/api/transactions`, { headers })).json()) as {
        transactions: Array<{ id: string; category: string | null }>;
      };
      const elizaAfter = afterAtomic.transactions.find((t) => t.id === elizaTx.id)!;
      assert.equal(
        elizaAfter.category,
        null,
        "Failed P2P rule creation must atomically roll back the transaction category edit"
      );

      // 6. Phase 4 & 5 Wizard HTTP validation: bad JSON null, bogus cadence/action/currency/dates/entity return 400/404 (never 500!)
      const nullBody = await fetch(`${started.url}/api/trials`, {
        method: "POST",
        headers,
        body: "null",
      });
      assert.equal(nullBody.status, 400);

      const bogusCadenceTrial = await fetch(`${started.url}/api/trials`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          service: "Cursor",
          endDate: "2026-12-20",
          priceAfter: 20,
          cadence: "bogus_cadence",
        }),
      });
      assert.equal(bogusCadenceTrial.status, 400);

      const badEntityTrial = await fetch(`${started.url}/api/trials`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          service: "Cursor",
          endDate: "2026-12-20",
          priceAfter: 20,
          entity: "NonExistentCorp",
        }),
      });
      assert.equal(badEntityTrial.status, 404);

      const badDebtDate = await fetch(`${started.url}/api/debts/save`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          lender: "BT Leasing",
          balanceLeft: 5000,
          balanceAsOfDate: "2026-02-30",
        }),
      });
      assert.equal(badDebtDate.status, 400);

      const badDebtEntity = await fetch(`${started.url}/api/debts/save`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          lender: "BT Leasing",
          balanceLeft: 5000,
          entity: "GhostCompany",
        }),
      });
      assert.equal(badDebtEntity.status, 404);
    } finally {
      await wizard.stop();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("Phase 4 Subscriptions Adversarial: retail trial guard, weekly backfill no-dup, historical backfill, refunded/one-off exclusion, cross-FX card switch, exact annualization & reactivate", () => {
    const db = new BankDatabase(":memory:");
    const fx = new FxRateService(db, false);
    const now = db.nowIso();

    db.run(
      `INSERT INTO connections (id, provider, bank_name, country, status, default_entity_id, created_at, updated_at)
       VALUES ('conn_p4', 'enable_banking', 'Revolut', 'RO', 'active', 'personal', ?, ?)`,
      [now, now]
    );
    db.run(
      `INSERT INTO accounts (id, connection_id, entity_id, external_id, bank_name, alias, account_type, currency, balance, hidden, created_at, updated_at)
       VALUES
         ('acc_ron', 'conn_p4', 'personal', 'e1', 'Revolut', 'Main RON', 'checking', 'RON', 10000, 0, ?, ?),
         ('acc_gbp', 'conn_p4', 'personal', 'e2', 'Revolut', 'Main GBP', 'checking', 'GBP', 2000, 0, ?, ?),
         ('acc_eur', 'conn_p4', 'personal', 'e3', 'Revolut', 'Main EUR', 'checking', 'EUR', 2000, 0, ?, ?),
         ('acc_hid', 'conn_p4', 'personal', 'e4', 'SecretBank', 'Secret Vault', 'checking', 'RON', 5000, 1, ?, ?)`,
      [now, now, now, now, now, now, now, now]
    );
    db.run(
      `INSERT OR REPLACE INTO fx_rates (rate_date, from_currency, to_currency, rate, source, fetched_at)
       VALUES
         ('2026-01-01', 'EUR', 'RON', 5.0, 'test', ?),
         ('2026-01-01', 'RON', 'EUR', 0.2, 'test', ?),
         ('2026-01-01', 'GBP', 'EUR', 1.2, 'test', ?),
         ('2026-01-01', 'EUR', 'GBP', 0.8333, 'test', ?),
         ('2026-01-01', 'GBP', 'RON', 6.0, 'test', ?)`,
      [now, now, now, now, now]
    );

    const addTx = (
      id: string,
      accountId: string,
      date: string,
      amount: number,
      currency: string,
      merchant: string,
      opts: { category?: string | null; isOneOff?: number } = {}
    ) => {
      const norm = normalizeMerchant(merchant, merchant);
      const amountBase = currency === "RON" ? amount : currency === "EUR" ? amount * 5 : amount * 6;
      db.run(
        `INSERT INTO transactions (
          id, account_id, booking_date, amount, currency, amount_base, base_currency, fx_rate,
          merchant_name, cleaned_merchant, merchant_key, description, status, category,
          is_one_off, source, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'RON', 1, ?, ?, ?, ?, 'booked', ?, ?, 'open_banking', ?, ?)`,
        [
          id,
          accountId,
          date,
          amount,
          currency,
          amountBase,
          merchant,
          norm.cleanedMerchant,
          norm.merchantKey,
          merchant,
          opts.category ?? null,
          opts.isOneOff ?? 0,
          now,
          now,
        ]
      );
    };

    // 1. Retail small + large Lidl purchases must NEVER become an active trial_converted subscription!
    addTx("lidl_small", "acc_ron", "2026-09-01", -5.0, "RON", "LIDL RO 340", { category: "Groceries" });
    addTx("lidl_big", "acc_ron", "2026-09-12", -180.0, "RON", "LIDL RO 340", { category: "Groceries" });

    // 2. Backfill auth + weekly series (1 EUR -> 15, 15, 15) must create ONE weekly sub, NOT two duplicates!
    addTx("wk_auth", "acc_eur", "2026-09-01", -1.0, "EUR", "WeeklySaaS");
    addTx("wk_1", "acc_eur", "2026-09-08", -15.0, "EUR", "WeeklySaaS");
    addTx("wk_2", "acc_eur", "2026-09-15", -15.0, "EUR", "WeeklySaaS");
    addTx("wk_3", "acc_eur", "2026-09-22", -15.0, "EUR", "WeeklySaaS");

    // 3. Refunded annual purchase + is_one_off=1 must NOT trigger subscriptions
    addTx("ref_deb", "acc_eur", "2026-09-10", -120.0, "EUR", "Adobe Annual");
    addTx("ref_crd", "acc_eur", "2026-09-12", 120.0, "EUR", "Adobe Annual");
    addTx("oneoff_deb", "acc_eur", "2026-09-10", -200.0, "EUR", "JetBrains Annual", { isOneOff: 1 });

    // 4. Cross-currency card switch: 10 GBP x2 -> 12 EUR x2 -> ZERO false price_increase alerts!
    addTx("sw1", "acc_gbp", "2026-07-10", -10.0, "GBP", "SwitchApp");
    addTx("sw2", "acc_gbp", "2026-08-10", -10.0, "GBP", "SwitchApp");

    // 5. Exact annualization test: 100 RON/year plan
    addTx("yr1", "acc_ron", "2025-09-15", -100.0, "RON", "DomainReg");
    addTx("yr2", "acc_ron", "2026-09-15", -100.0, "RON", "DomainReg");

    refreshSubscriptions(db, fx, "RON", { asOfDate: "2026-09-25" });

    const subsSept = listSubscriptions(db, fx, "RON", { asOfDate: "2026-09-25" }).subscriptions;
    assert.equal(subsSept.some((s) => s.merchantKey === "lidl"), false, "Retail Lidl must not trigger Stage 3");
    assert.equal(subsSept.some((s) => s.merchantKey === "adobe"), false, "Refunded Adobe must be excluded");
    assert.equal(subsSept.some((s) => s.merchantKey === "jetbrains"), false, "One-off JetBrains must be excluded");

    const weeklySubs = subsSept.filter((s) => s.merchantKey === "weeklysaas");
    assert.equal(weeklySubs.length, 1, "Auth + weekly backfill must create 1 subscription, not 2");
    assert.equal(weeklySubs[0].cadence, "weekly");

    // Confirm yearly DomainReg and check exact 100.00 annual total (zero 99.96 rounding drift!)
    const domSub = subsSept.find((s) => s.merchantKey === "domainreg")!;
    reviewSubscription(db, { id: domSub.id, action: "confirm" });
    const domListed = listSubscriptions(db, fx, "RON", { asOfDate: "2026-09-25" }).subscriptions.find(
      (s) => s.id === domSub.id
    )!;
    assert.equal(domListed.annualEquivalentBase, 100.0, "100 RON/yr must annualize to 100.00, not 99.96");

    // Cross-currency card switch to EUR in Sep & Oct -> NO false price_increase alert!
    addTx("sw3", "acc_eur", "2026-09-10", -12.0, "EUR", "SwitchApp");
    refreshSubscriptions(db, fx, "RON", { asOfDate: "2026-09-25" });
    addTx("sw4", "acc_eur", "2026-10-10", -12.0, "EUR", "SwitchApp");
    refreshSubscriptions(db, fx, "RON", { asOfDate: "2026-10-15" });
    assert.equal(
      listFinancialAlerts(db, { kind: "price_increase" }).some((a) => a.title.includes("SwitchApp")),
      false,
      "Identical renewal after cross-currency card switch must NOT fire false price_increase"
    );

    // Historical backfill (older charges imported AFTER recent Open Banking window) must attach without duplicating!
    addTx("sw0", "acc_gbp", "2026-06-10", -10.0, "GBP", "SwitchApp");
    refreshSubscriptions(db, fx, "RON", { asOfDate: "2026-10-15" });
    assert.equal(
      listSubscriptions(db, fx, "RON", { asOfDate: "2026-10-15" }).subscriptions.filter(
        (s) => s.merchantKey === "switchapp"
      ).length,
      1,
      "Historical backfill must attach without spawning a duplicate subscription"
    );

    // Reactivate must step stale nextExpectedDate forward so next refreshSubscriptions does NOT revert it!
    const wkId = weeklySubs[0].id;
    refreshSubscriptions(db, fx, "RON", { asOfDate: "2026-11-15" });
    const cancelledWk = listSubscriptions(db, fx, "RON", { asOfDate: "2026-11-15" }).subscriptions.find(
      (s) => s.id === wkId
    )!;
    assert.equal(cancelledWk.status, "possibly_cancelled");
    reviewSubscription(db, { id: wkId, action: "reactivate" });
    refreshSubscriptions(db, fx, "RON", { asOfDate: "2026-11-15" });
    const reactivatedWk = listSubscriptions(db, fx, "RON", { asOfDate: "2026-11-15" }).subscriptions.find(
      (s) => s.id === wkId
    )!;
    assert.equal(reactivatedWk.status, "active", "Reactivated subscription must stay active on next refresh");

    // Verify getSubscriptionTotal works cleanly & hidden-account trial cannot leak alerts
    const hiddenTrial = addTrial(db, fx, "RON", {
      service: "HiddenService",
      endDate: "2026-11-17",
      priceAfter: 30,
      currency: "RON",
      accountId: "acc_hid",
      asOfDate: "2026-11-15",
    });
    assert.equal(
      listFinancialAlerts(db, { status: "all" }).some((a) => a.relatedId === hiddenTrial.id),
      false,
      "Alerts for subscriptions on hidden accounts must be suppressed"
    );
    assert.ok(getSubscriptionTotal(db, fx, "RON", { asOfDate: "2026-11-15" }).totalAnnualBase > 0);
    db.close();
  });

  it("Phase 5 Debts Adversarial: backdated override replay, extra-payment daily interest proration, multi-debt scoring, short-name guard, upcoming balance cap, hidden isolation & zero monthly_outgoings double-count", () => {
    const db = new BankDatabase(":memory:");
    const fx = new FxRateService(db, false);
    const now = db.nowIso();

    const biz = createEntity(db, { name: "BizDebt", kind: "business", country: "RO", currency: "RON" });
    db.run(
      `INSERT INTO connections (id, provider, bank_name, country, status, default_entity_id, created_at, updated_at)
       VALUES ('conn_p5', 'enable_banking', 'BT', 'RO', 'active', 'personal', ?, ?)`,
      [now, now]
    );
    db.run(
      `INSERT INTO accounts (id, connection_id, entity_id, external_id, bank_name, alias, account_type, currency, balance, hidden, created_at, updated_at)
       VALUES
         ('acc_p', 'conn_p5', 'personal', 'p1', 'BT', 'Personal Checking', 'checking', 'RON', 20000, 0, ?, ?),
         ('acc_cc', 'conn_p5', 'personal', 'p2', 'BT', 'BT Credit Card', 'card', 'RON', -3000, 0, ?, ?),
         ('acc_hid', 'conn_p5', 'personal', 'p3', 'BT', 'Hidden Acc', 'checking', 'RON', 5000, 1, ?, ?),
         ('acc_biz', 'conn_p5', ?, 'b1', 'BT', 'Biz Checking', 'checking', 'RON', 10000, 0, ?, ?)`,
      [now, now, now, now, now, now, biz.id, now, now]
    );

    const addTx = (
      id: string,
      accountId: string,
      date: string,
      amount: number,
      merchant: string,
      desc: string,
      category: string | null = null
    ) => {
      const norm = normalizeMerchant(merchant, desc);
      db.run(
        `INSERT INTO transactions (
          id, account_id, booking_date, amount, currency, amount_base, base_currency, fx_rate,
          merchant_name, cleaned_merchant, merchant_key, description, status, category,
          source, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'RON', ?, 'RON', 1, ?, ?, ?, ?, 'booked', ?, 'open_banking', ?, ?)`,
        [id, accountId, date, amount, amount, merchant, norm.cleanedMerchant, norm.merchantKey, desc, category, now, now]
      );
    };

    // 1. Cross-entity paying account rejected; duplicate active linkedLiabilityAccountId rejected
    assert.throws(() =>
      addDebt(db, fx, "RON", {
        lender: "CrossEnt",
        debtType: "loan",
        balanceLeft: 1000,
        accountId: "acc_biz",
        entityId: "personal",
      })
    );

    const ccDebt = addDebt(db, fx, "RON", {
      lender: "BT Star Card",
      debtType: "credit_card",
      balanceLeft: 3000,
      currency: "RON",
      interestRateApr: 24,
      monthlyPayment: null,
      linkedLiabilityAccountId: "acc_cc",
      balanceAsOfDate: "2026-04-30",
      asOfDate: "2026-05-01",
    });
    assert.throws(() =>
      addDebt(db, fx, "RON", {
        lender: "Duplicate CC",
        debtType: "credit_card",
        balanceLeft: 1000,
        linkedLiabilityAccountId: "acc_cc",
        entityId: "personal",
      })
    );

    // Retail refund on CC ("RAMBURSARE POS EMAG") must NOT reduce debt balance!
    addTx("cc_ref", "acc_cc", "2026-05-05", 400, "EMAG", "RAMBURSARE POS EMAG");
    matchDebtPayments(db, fx, { asOfDate: "2026-05-10" });
    assert.equal(
      listDebts(db, fx, "RON", { asOfDate: "2026-05-10" }).debts.find((d) => d.id === ccDebt.id)?.balanceLeft,
      3000,
      "Retail refund on credit card must NOT be matched as debt repayment"
    );

    // 2. Same-month extra payment proration: regular 500 RON on May 5 + extra 200 RON on May 6 (1 day later!)
    const loan = addDebt(db, fx, "RON", {
      lender: "Alpha Leasing",
      debtType: "leasing",
      balanceLeft: 10000,
      currency: "RON",
      interestRateApr: 12, // 1% monthly = 100 RON/mo
      monthlyPayment: 500,
      dueDay: 5,
      accountId: "acc_p",
      balanceAsOfDate: "2026-04-30",
      asOfDate: "2026-05-01",
    });
    addTx("l_pay1", "acc_p", "2026-05-05", -500, "ALPHA LEASING", "Plata rata Alpha Leasing");
    // Extra flexible payment on a flexible card (4 x 100 RON in May) reduces principal instead of 100% interest
    addTx("cc_pay1", "acc_cc", "2026-05-06", 100, "BT", "Credit card payment received");
    addTx("cc_pay2", "acc_cc", "2026-05-07", 100, "BT", "Credit card payment received");
    addTx("cc_pay3", "acc_cc", "2026-05-08", 100, "BT", "Credit card payment received");
    addTx("cc_pay4", "acc_cc", "2026-05-09", 100, "BT", "Credit card payment received");
    matchDebtPayments(db, fx, { asOfDate: "2026-05-12" });

    const ccAfter = listDebts(db, fx, "RON", { asOfDate: "2026-05-12" }).debts.find((d) => d.id === ccDebt.id)!;
    assert.ok(ccAfter.balanceLeft < 2630, `Flexible card 4x100 RON in 4 days must reduce principal substantially, got ${ccAfter.balanceLeft}`);

    // 3. Backdated statement override via updateDebtBalance replays May 5 payment (500 RON) cleanly and can clear notes!
    const replayed = updateDebtBalance(db, fx, "RON", {
      id: loan.id,
      balanceLeft: 9800,
      asOfDate: "2026-05-01",
      notes: null,
    });
    assert.equal(replayed.notes, null);
    // 9800 @ 12% APR -> 98 interest -> 402 principal -> 9398!
    assert.equal(replayed.balanceLeft, 9398, "Backdated balance override must replay May 5 payment against new authoritative balance");

    // 4. Short lender name "BT" must NOT steal retail "PLATA POS BT PAY MEGA IMAGE"
    const btDebt = addDebt(db, fx, "RON", {
      lender: "BT",
      debtType: "loan",
      balanceLeft: 2000,
      monthlyPayment: null,
      accountId: "acc_p",
      balanceAsOfDate: "2026-05-01",
      asOfDate: "2026-05-01",
    });
    addTx("mega_bt", "acc_p", "2026-05-10", -120, "MEGA IMAGE", "PLATA POS BT PAY MEGA IMAGE");
    matchDebtPayments(db, fx, { asOfDate: "2026-05-12" });
    assert.equal(
      listDebts(db, fx, "RON", { asOfDate: "2026-05-12" }).debts.find((d) => d.id === btDebt.id)?.balanceLeft,
      2000,
      "Generic short lender 'BT' must not steal POS Mega Image payment"
    );

    // 5. Multi-debt scoring: two debts at "Unicredit Leasing" (400 vs 450) match their own payment without stealing!
    const d400 = addDebt(db, fx, "RON", {
      lender: "Unicredit Leasing",
      debtType: "leasing",
      balanceLeft: 4000,
      monthlyPayment: 400,
      dueDay: 5,
      accountId: "acc_p",
      balanceAsOfDate: "2026-05-01",
      asOfDate: "2026-05-01",
    });
    const d450 = addDebt(db, fx, "RON", {
      lender: "Unicredit Leasing",
      debtType: "leasing",
      balanceLeft: 4500,
      monthlyPayment: 450,
      dueDay: 20,
      accountId: "acc_p",
      balanceAsOfDate: "2026-05-01",
      asOfDate: "2026-05-01",
    });
    addTx("uni_400", "acc_p", "2026-05-05", -400, "UNICREDIT LEASING", "Rata 1");
    addTx("uni_450", "acc_p", "2026-05-20", -450, "UNICREDIT LEASING", "Rata 2");
    matchDebtPayments(db, fx, { asOfDate: "2026-05-25" });
    const listAfterUni = listDebts(db, fx, "RON", { asOfDate: "2026-05-25" }).debts;
    assert.equal(listAfterUni.find((d) => d.id === d400.id)?.balanceLeft, 3600);
    assert.equal(listAfterUni.find((d) => d.id === d450.id)?.balanceLeft, 4050);

    // 6. getUpcomingCharges(365) caps final debt payment by balance_left & respects hidden accounts!
    const tinyDebt = addDebt(db, fx, "RON", {
      lender: "TinyLoan",
      debtType: "loan",
      balanceLeft: 100,
      interestRateApr: 0,
      monthlyPayment: 500,
      dueDay: 15,
      accountId: "acc_p",
      balanceAsOfDate: "2026-05-01",
      asOfDate: "2026-05-01",
    });
    const hiddenDebt = addDebt(db, fx, "RON", {
      lender: "HiddenLoan",
      debtType: "loan",
      balanceLeft: 5000,
      monthlyPayment: 500,
      dueDay: 15,
      accountId: "acc_hid",
      balanceAsOfDate: "2026-05-01",
      asOfDate: "2026-05-01",
    });
    const up = getUpcomingCharges(db, fx, "RON", { days: 365, asOfDate: "2026-06-01" });
    const tinyCharges = up.charges.filter((c) => c.id === tinyDebt.id);
    assert.equal(tinyCharges.length, 1, "Debt with 100 balance left must emit only 1 upcoming charge, not 12");
    assert.equal(tinyCharges[0].amountNative, 100);
    assert.equal(up.charges.some((c) => c.id === hiddenDebt.id), false, "Hidden-account debt must not leak in upcoming_charges");
    assert.equal(listDebts(db, fx, "RON").debts.some((d) => d.id === hiddenDebt.id), false, "Hidden-account debt must not leak in listDebts");

    // 7. 600-month cap returns null (not truncated 600/interest) & monthly_outgoings excludes pre-asOfDate mortgage from otherFixedBills
    const capped = computeDebtAmortization({
      balanceLeft: 1_000_000,
      interestRateApr: 1,
      monthlyPayment: 1000,
      dueDay: 10,
      asOfDate: "2026-05-01",
    });
    assert.equal(capped.paymentsLeft, null);
    assert.equal(capped.interestRemaining, null);

    // Historical mortgage debits categorized as "Housing" BEFORE balance_as_of_date must NOT double-count in monthly_outgoings!
    addTx("mort_feb", "acc_p", "2026-02-10", -2000, "RAIFFEISEN MORTGAGE", "Rata credit ipotecar", "Housing");
    addTx("mort_mar", "acc_p", "2026-03-10", -2000, "RAIFFEISEN MORTGAGE", "Rata credit ipotecar", "Housing");
    addTx("mort_apr", "acc_p", "2026-04-10", -2000, "RAIFFEISEN MORTGAGE", "Rata credit ipotecar", "Housing");
    addTx("util_feb", "acc_p", "2026-02-15", -300, "ENGIE", "Factura gaz", "Utilities & Telecom");
    addTx("util_mar", "acc_p", "2026-03-15", -300, "ENGIE", "Factura gaz", "Utilities & Telecom");
    addTx("util_apr", "acc_p", "2026-04-15", -300, "ENGIE", "Factura gaz", "Utilities & Telecom");
    addDebt(db, fx, "RON", {
      lender: "Raiffeisen Mortgage",
      debtType: "loan",
      balanceLeft: 200000,
      monthlyPayment: 2000,
      dueDay: 10,
      accountId: "acc_p",
      balanceAsOfDate: "2026-05-01",
      asOfDate: "2026-05-01",
    });
    const outgoings = getMonthlyOutgoings(db, fx, "RON", { asOfDate: "2026-05-15" });
    assert.equal(
      outgoings.breakdown.otherFixedBills.categories.some((c) => c.category.toLowerCase() === "housing"),
      false,
      "Historical pre-balanceAsOfDate mortgage payments must NOT double-count in otherFixedBills"
    );

    // 8. Moving account across entities via assignAccountEntity clears cross-entity debt link!
    assignAccountEntity(db, "acc_p", biz.id);
    const loanAfterMove = db.get<{ account_id: string | null }>(`SELECT account_id FROM debts WHERE id = ?`, [loan.id])!;
    assert.equal(loanAfterMove.account_id, null, "Moving paying account to another entity must clear stale cross-entity debt link");

    // Verify updateDebt rejects NaN dueDay & negative APR
    assert.throws(() => updateDebt(db, fx, "RON", loan.id, { dueDay: Number.NaN }));
    assert.throws(() => updateDebt(db, fx, "RON", loan.id, { interestRateApr: -5 }));

    db.close();
  });
});
