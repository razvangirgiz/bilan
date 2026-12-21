import { FxRateService } from "../src/fx/rates.js";
import { loadConfig } from "../src/config.js";
import { SyncService } from "../src/engine/sync.js";
import assert from "node:assert/strict";
import { it } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BankDatabase, type TransactionRow } from "../src/db/database.js";
import { normalizeMerchant, isAtmWithdrawal, isLikelyPersonTransfer } from "../src/engine/merchants.js";
import {
  applyRules,
  createRule,
  listRules,
  ruleMatchesTransaction,
  seedStarterRulesIfEmpty,
} from "../src/engine/rules.js";
import { detectInternalTransfers } from "../src/engine/transfers.js";
import {
  getEntityPeriodBreakdown,
  getMoneyFlowReport,
  getOverview,
  queryTransactions,
} from "../src/engine/analytics.js";
import { getSurvivalView } from "../src/engine/survival.js";
import { listUnmarkedTransfers, markTransaction } from "../src/engine/marking.js";
import { buildWeeklyBriefingPayload } from "../src/engine/briefing.js";
import { listSubscriptions, refreshSubscriptions } from "../src/engine/subscriptions.js";
import { saveParty } from "../src/engine/destinations.js";
import { computeRefundAttribution } from "../src/engine/refunds.js";
import { partyFromBank } from "../src/providers/party.js";

function fixture(path = ":memory:") {
  const db = new BankDatabase(path);
  db.db.exec(`
    INSERT INTO connections(id,provider,bank_name,country,created_at,updated_at)
      VALUES('m','monzo','Monzo','GB','',''), ('r','enable_banking','Revolut','RO','','');
    INSERT INTO accounts(id,connection_id,external_id,bank_name,alias,account_type,currency,created_at,updated_at)
      VALUES('main','m','main','Monzo','Main','checking','GBP','',''),
            ('flex','m','flex','Monzo','Flex','card','GBP','',''),
            ('revo','r','revo','Revolut','Revo','checking','RON','',''),
            ('p','r','p','Revolut','Pocket','pocket','RON','',''),
            ('s','r','s','Revolut','Saving','savings','RON','','');
  `);
  function tx(
    id: string,
    account: string,
    amount: number,
    merchant: string,
    desc: string,
    date = "2026-11-10",
    ref: string | null = null
  ) {
    const norm = normalizeMerchant(merchant, desc);
    const person = isLikelyPersonTransfer({ merchantName: merchant, description: desc });
    db.run(
      `INSERT INTO transactions(id, account_id, amount, amount_base, currency, merchant_name,
      cleaned_merchant, merchant_key, description, booking_date, external_id, is_person_transfer, created_at, updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,'','')`,
      [
        id,
        account,
        amount,
        amount,
        ["s", "p", "revo"].includes(account) ? "RON" : "GBP",
        merchant,
        norm.cleanedMerchant,
        norm.merchantKey,
        desc,
        date,
        ref,
        Number(person),
      ]
    );
  }
  const get = (id: string) => db.get<TransactionRow>("SELECT * FROM transactions WHERE id=?", [id])!;
  return { db, tx, get };
}

it("keeps brands in Flex summaries out of merchant rules, subscriptions and spending", () => {
  const { db, tx, get } = fixture();
  seedStarterRulesIfEmpty(db);
  for (const [i, prefix] of ["Early", "Extra", "Monthly"].entries()) {
    const memo = prefix + " payment towards Starbucks, Anthropic, OpenAI, Vodafone and 10 more";
    const date = ["2026-09-10", "2026-10-10", "2026-11-10"][i];
    tx("d" + i, "main", -40, "Flex", memo, date);
    tx("c" + i, "flex", 40, "Flex", memo, date);
  }
  assert.equal(get("d0").merchant_key, "flex");
  assert.ok(!listRules(db).some((rule) => ruleMatchesTransaction(rule, get("d0"))));
  applyRules(db);
  assert.equal(get("d0").category, null);
  refreshSubscriptions(db, new FxRateService(db, false), "GBP", { asOfDate: "2026-11-11" });
  assert.equal(db.all("SELECT * FROM subscriptions").length, 0);
  const oldRule = listRules(db).find((r) => r.name === "Subscriptions & Cloud")!;
  db.run(
    "UPDATE transactions SET category=?,categorized_by=?,merchant_key='openai',cleaned_merchant='OpenAI' WHERE id='d0'",
    [oldRule.set_category, "rule:" + oldRule.id]
  );
  tx("real", "flex", -20, "OpenAI", "Card payment");
  assert.equal(detectInternalTransfers(db).pairsMatched, 3);
  assert.equal(get("d0").transfer_pair_id, "c0");
  assert.equal(get("d0").merchant_key, "flex");
  applyRules(db);
  assert.equal(get("real").category, "Subscriptions & Software");
  assert.equal(queryTransactions(db, {}).outflowBase, 20);
  assert.equal(detectInternalTransfers(db).pairsMatched, 0);
  db.close();
});

it("never guesses Flex pairs from amount alone or overrides manual choices", () => {
  const { db, tx, get } = fixture();
  const memo = "Early payment towards Spotify";
  tx("d", "main", -20, "Flex", memo);
  tx("a", "flex", 20, "Shop", "Refund");
  tx("b", "revo", 20, "Flex", memo);
  assert.equal(detectInternalTransfers(db).pairsMatched, 0);
  tx("c", "flex", 20, "Flex", memo);
  db.run("UPDATE transactions SET category='Travel',categorized_by='manual',user_locked=1 WHERE id='d'");
  assert.equal(detectInternalTransfers(db).pairsMatched, 0);
  assert.equal(get("d").category, "Travel");
  db.close();
});

it("fills in only unambiguous links between already internal AI marks without replacing their classification", () => {
  const { db, tx, get } = fixture();
  const memo = "Monthly payment towards Netflix";
  tx("d", "main", -15, "Flex", memo);
  tx("c", "flex", 15, "Flex", memo);
  tx("other", "flex", 15, "Flex", memo);
  tx("partial", "main", -25, "Flex", memo);
  tx("locked", "main", -35, "Flex", memo);
  tx("kept", "flex", 35, "Flex", memo);
  db.run("UPDATE transactions SET is_internal_transfer=1,category='Internal Transfer',categorized_by='ai',notes='keep'");
  db.run("UPDATE transactions SET user_locked=1 WHERE id='locked'");
  tx("external", "flex", 25, "Flex", memo);
  assert.equal(detectInternalTransfers(db).pairsMatched, 0);
  db.run("DELETE FROM transactions WHERE id='other'");
  assert.equal(detectInternalTransfers(db).pairsMatched, 1);
  assert.equal(get("d").transfer_pair_id, "c");
  assert.equal(get("c").transfer_pair_id, "d");
  assert.equal(get("external").is_internal_transfer, 0);
  assert.equal(get("locked").transfer_pair_id, null);
  const changes = () => db.get<{ n: number }>("SELECT total_changes() AS n")!.n;
  const previous = changes();
  assert.equal(detectInternalTransfers(db).pairsMatched, 0);
  assert.equal(changes(), previous);
  db.run("UPDATE transactions SET amount=16 WHERE id='c'");
  assert.equal(detectInternalTransfers(db).pairsMatched, 0);
  for (const id of ["d", "c", "partial", "kept", "locked"]) {
    const t = get(id);
    assert.equal(t.transfer_pair_id, null);
    assert.equal(t.is_internal_transfer, 1);
    assert.equal(t.categorized_by, "ai");
    assert.equal(t.category, "Internal Transfer");
    assert.equal(t.notes, "keep");
  }
  db.close();
});

it("shows a previously tagged cross-bank movement once and retains the original mark on disconnect", () => {
  const { db, tx, get } = fixture();
  tx("d", "main", -80, "John-Doe Smith", "Faster Payment");
  tx("c", "revo", 80, "John Doe Smith", "Sent from Revolut");
  db.run("UPDATE transactions SET currency='GBP', is_internal_transfer=1,category='Internal Transfer',categorized_by='ai'");
  const fx = new FxRateService(db, false);
  const report = () => getMoneyFlowReport(db, fx, "GBP", { dateFrom: "2026-11-01", dateTo: "2026-11-30" });
  assert.equal(report().deduplication.manualInternalLegs, 2);
  assert.equal(detectInternalTransfers(db).pairsMatched, 1);
  assert.equal(report().corridors.length, 1);
  assert.equal(report().deduplication.pairedMovements, 1);
  assert.equal(report().deduplication.manualInternalLegs, 0);
  new SyncService(db, fx, loadConfig({ dbPath: ":memory:" }), []).deleteConnection("m");
  assert.equal(get("c").transfer_pair_id, null);
  assert.equal(get("c").is_internal_transfer, 1);
  assert.equal(get("c").category, "Internal Transfer");
  assert.equal(report().totals.externalInflowBase, 0);
  db.close();
});

it("pairs only the Flex refund sweep, keeping the real refund matched to the original purchase", () => {
  const { db, tx, get } = fixture();
  seedStarterRulesIfEmpty(db);
  const memo = "Refunded (Flex) | Starbucks";
  tx("purchase", "flex", -25, "Starbucks", "Card payment", "2026-10-25");
  tx("refund", "flex", 25, "Starbucks", "Refund");
  tx("out", "flex", -25, "Starbucks", memo);
  tx("in", "main", 25, "Flex", memo);
  assert.equal(
    listRules(db).some((rule) => ruleMatchesTransaction(rule, get("out"))),
    false
  );
  applyRules(db);
  assert.equal(get("out").category, null);
  assert.notEqual(get("out").merchant_key, "starbucks");
  const old = listRules(db).find((r) => r.set_category === "Dining & Coffee")!;
  db.run("UPDATE transactions SET category=?,categorized_by=?,merchant_key='starbucks' WHERE id='out'", [
    old.set_category,
    "rule:" + old.id,
  ]);
  assert.equal(detectInternalTransfers(db).pairsMatched, 1);
  applyRules(db);
  assert.equal(get("out").transfer_pair_id, "in");
  assert.equal(get("in").transfer_pair_id, "out");
  assert.equal(get("refund").is_internal_transfer, 0);
  const ref = computeRefundAttribution(db, { dateFrom: "2026-10-01", dateTo: "2026-11-30" });
  assert.deepEqual(
    ref.matches.map((m) => [m.refundTransactionId, m.matchedDebitId, m.appliedOffsetBase]),
    [["refund", "purchase", 25]]
  );
  assert.equal(detectInternalTransfers(db).pairsMatched, 0);
  db.close();
});

it("keeps unmatched Flex sweeps separate from refunds, other banks and user edits", () => {
  const { db, tx, get } = fixture();
  const memo = "Refunded (Flex) | OpenAI";
  tx("out", "flex", -20, "Flex", memo);
  tx("other", "revo", 20, "Flex", memo);
  tx("regular", "main", 20, "OpenAI", "Refund");
  tx("next", "main", 20, "Flex", memo, "2026-11-11");
  db.run("UPDATE transactions SET currency='GBP' WHERE id='other'");
  assert.equal(detectInternalTransfers(db).pairsMatched, 0);
  tx("locked", "main", 20, "Flex", memo);
  db.run("UPDATE transactions SET category='Manual',user_locked=1 WHERE id='locked'");
  assert.equal(detectInternalTransfers(db).pairsMatched, 0);
  assert.equal(get("locked").category, "Manual");
  db.close();
});

it("recognizes organisations, spaced legal forms and short merchant names without losing personal transfers", () => {
  const fp = (merchantName: string) =>
    isLikelyPersonTransfer({ merchantName, description: "Faster Payment" });
  for (const name of [
    "CHARITY FOR SHELTER",
    "HELP AND RESCUE",
    "Fundatia pentru copii",
    "ACME S R L",
    "ACME S A",
    "Green Services",
    "Asociatia din Oradea",
    "Shelter Trust",
    "Global Solutions",
  ]) {
    assert.equal(fp(name), false, name);
  }
  assert.equal(fp("Maria Popescu"), true);
  assert.equal(fp("John-Doe Smith"), true);
  assert.equal(normalizeMerchant("ACME FOODS S R L").merchantKey, "acme foods");
  assert.equal(normalizeMerchant("ACME FOODS S A").merchantKey, "acme foods");
  assert.equal(normalizeMerchant("CHARITY FOR SHELTER").cleanedMerchant, "Charity for Shelter");
  assert.equal(normalizeMerchant("THE SHELTER").cleanedMerchant, "The Shelter");
  assert.equal(normalizeMerchant("P&O FERRIES").cleanedMerchant, "P&O Ferries");
  assert.equal(normalizeMerchant("FB ORADEA").merchantKey, "fb oradea");
  assert.equal(normalizeMerchant("DRM CLUJ BF1 C3").merchantKey, "drm cluj");
  assert.equal(normalizeMerchant("LOCAL MARKET CLUJ BF1 C3").merchantKey, "local market");
});

it("refreshes historical merchant fields and ignored plan keys on v6 upgrade without changing user decisions", t => {
  const dir = mkdtempSync(join(tmpdir(), "bilan-v6-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "test.db");
  const { db: old, tx } = fixture(path);
  tx("first", "main", -15, "ACME FOODS S R L", "Card payment", "2024-01-03");
  tx("next", "main", -15, "ACME FOODS S R L", "Card payment", "2024-02-03");
  tx("org", "main", -20, "CHARITY FOR SHELTER", "Faster Payment", "2024-02-05");
  tx("kept", "main", -20, "CHARITY FOR SHELTER", "Faster Payment", "2024-02-06");
  tx("memo", "main", -80, "Flex", "Early payment towards OpenAI", "2024-03-01");
  old.db.exec(`
    UPDATE transactions SET cleaned_merchant='Acme Foods S R L', merchant_key='acme foods s r l'
      WHERE id IN ('first','next');
    UPDATE transactions SET is_person_transfer=1, cleaned_merchant='Charity FOR Shelter' WHERE id IN ('org','kept');
    UPDATE transactions SET user_locked=1, categorized_by='manual', category='Personal', notes='keep' WHERE id='kept';
    UPDATE transactions SET is_internal_transfer=1, categorized_by='ai', cleaned_merchant='OpenAI',
      merchant_key='openai' WHERE id='memo';
    INSERT INTO subscriptions(id,account_id,merchant_clean,merchant_key,amount_native,currency,cadence,status,
      source,user_note,created_at,updated_at)
    VALUES('ignore','main','Acme Foods S R L','acme foods s r l',15,'GBP','monthly','ignored','detected','keep','','');
    INSERT INTO subscription_transactions SELECT 'ignore',id,-amount,booking_date FROM transactions
      WHERE id IN ('first','next');
    PRAGMA user_version=6;
  `);
  old.close();
  const db = new BankDatabase(path);
  const get = (id: string) => db.get<TransactionRow>("SELECT * FROM transactions WHERE id=?", [id])!;
  assert.equal(get("org").is_person_transfer, 0);
  assert.equal(get("org").cleaned_merchant, "Charity for Shelter");
  assert.equal(get("kept").is_person_transfer, 1);
  assert.equal(get("kept").category, "Personal");
  assert.equal(get("kept").notes, "keep");
  assert.equal(get("memo").merchant_key, "flex");
  assert.equal(get("memo").is_internal_transfer, 1);
  assert.equal(get("memo").description, "Early payment towards OpenAI");
  assert.equal(get("first").merchant_name, "ACME FOODS S R L");
  assert.equal(get("first").merchant_key, "acme foods");
  const plan = db.get<Record<string,string>>("SELECT * FROM subscriptions WHERE id='ignore'")!;
  assert.equal(plan.merchant_key, "acme foods");
  assert.equal(plan.merchant_clean, "Acme Foods");
  assert.equal(plan.status, "ignored");
  assert.equal(plan.user_note, "keep");
  assert.equal(db.all("PRAGMA foreign_key_check").length, 0);
  db.close();
});

it("preserves reactivated monthly plans from before the confirmation marker without promoting other detections", t => {
  const dir = mkdtempSync(join(tmpdir(), "bilan-reactivated-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "test.db");
  const { db: old, tx } = fixture(path);
  for (const [id, status, due] of [
    ["rolled", "active", "2027-01-10"],
    ["normal", "active", "2026-11-10"],
    ["pending", "pending_confirmation", "2027-01-10"],
    ["ignored", "ignored", "2027-01-10"],
  ]) {
    tx(id, "main", -15, id, "Monthly plan", "2026-10-10");
    old.run(
      `INSERT INTO subscriptions(id,account_id,merchant_clean,merchant_key,amount_native,currency,cadence,status,
        source,detection_reason,last_charge_date,next_expected_date,created_at,updated_at)
       VALUES(?,'main',?,?,15,'GBP','monthly',?,'detected','monthly_recurring','2026-10-10',?,'','')`,
      [id, id, id, status, due]
    );
    old.run("INSERT INTO subscription_transactions VALUES(?,?,15,'2026-10-10')", [id, id]);
  }
  old.db.exec("PRAGMA user_version=6");
  old.close();
  const db = new BankDatabase(path);
  assert.deepEqual(
    db.all<{ id: string }>("SELECT id FROM subscriptions WHERE detection_reason='user_confirmed'").map(s => s.id),
    ["rolled"]
  );
  db.close();
});

it("keeps a legacy two-charge confirmation without promoting pending, unreviewed or auto-scored plans", t => {
  const dir = mkdtempSync(join(tmpdir(), "bilan-confirmed-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "test.db");
  const { db: old, tx } = fixture(path);
  const asOfDate = "2026-12-12";
  for (const id of ["confirmed", "unresolved", "netflix", "pending", "mismatch", "info"]) {
    for (const month of id === "netflix" ? ["10", "11", "12"] : ["11", "12"]) {
      tx(id + month, "main", -15, id, "Monthly plan", "2026-" + month + "-10");
    }
  }
  refreshSubscriptions(old, new FxRateService(old, false), "GBP", { asOfDate });
  assert.equal(old.all("SELECT id FROM subscriptions").length, 6);
  // An older review client set active and resolved the request without
  // changing the detection reason. A later sync can also resolve requests.
  old.db.exec(`
    UPDATE subscriptions SET status='active', updated_at=datetime(created_at, '+1 minute')
      WHERE merchant_key!='pending';
    UPDATE financial_alerts SET status='resolved', severity='action_required',
      resolved_at=datetime(created_at, '+1 minute')
      WHERE kind='new_subscription' AND related_id IN (
        SELECT id FROM subscriptions WHERE merchant_key!='unresolved'
      );
    UPDATE financial_alerts SET severity='info'
      WHERE related_id IN (SELECT id FROM subscriptions WHERE merchant_key='info');
    UPDATE transactions SET account_id='flex' WHERE id='mismatch11';
    PRAGMA user_version=6;
  `);
  old.close();
  const db = new BankDatabase(path);
  const fx = new FxRateService(db, false);
  const confirmed = () => db.all<{ merchant_key: string }>(
    "SELECT merchant_key FROM subscriptions WHERE detection_reason='user_confirmed'"
  ).map(row => row.merchant_key);
  assert.deepEqual(confirmed(), ["confirmed"]);
  const active = () => listSubscriptions(db, fx, "GBP", { asOfDate, status: "active" })
    .subscriptions.map(s => s.merchantKey).sort();
  assert.deepEqual(active(), ["confirmed", "netflix"]);
  refreshSubscriptions(db, fx, "GBP", { asOfDate });
  assert.deepEqual(active(), ["confirmed", "netflix"]);
  assert.deepEqual(confirmed(), ["confirmed"]);
  db.close();
});

it("uses the bank reference to distinguish two same-amount pocket movements, and abstains on conflicts", () => {
  const { db, tx, get } = fixture();
  const ref = "4ac06169-4f20-4da6-a044-121a5cb84206";
  tx("d", "revo", -100, "To RON", "To RON", undefined, ref);
  tx("c", "p", 100, "To RON", "To RON MB:" + ref, undefined, ref);
  tx("unrelated", "s", 100, "To RON", "To RON Short savings");
  assert.equal(detectInternalTransfers(db).pairsMatched, 1);
  assert.equal(get("d").transfer_pair_id, "c");
  assert.equal(get("unrelated").is_internal_transfer, 0);
  db.run("UPDATE transactions SET external_id=? WHERE id='unrelated'", [ref]);
  assert.equal(detectInternalTransfers(db).pairsMatched, 0);
  assert.equal(get("d").is_internal_transfer, 0);
  saveParty(db, "d", partyFromBank(null, "BRDEROBU"));
  db.run("DELETE FROM transactions WHERE id='unrelated'");
  assert.equal(detectInternalTransfers(db).pairsMatched, 0);
  db.close();
});

it("recognizes paired savings descriptions without hiding unrelated spending", () => {
  const { db, tx, get } = fixture();
  tx("d", "s", -60, "To RON", "To RON Short savings");
  tx("c", "revo", 60, "To RON", "To RON");
  tx("purchase", "revo", -40, "Market", "POS");
  tx("interest", "s", 40, "Interest", "Credit");
  tx("person", "revo", -25, "Bob", "To Bob");
  tx("other", "p", 25, "Dan", "To Dan");
  assert.equal(detectInternalTransfers(db).pairsMatched, 1);
  assert.equal(get("c").transfer_pair_id, "d");
  assert.equal(get("purchase").is_internal_transfer, 0);
  assert.equal(get("person").is_internal_transfer, 0);
  db.close();
});

it("requires transfer cues, normalized personal names on both sides and compatible FX for cross-bank pairs", () => {
  const { db, tx, get } = fixture();
  tx("d", "revo", -600, "John-Doe Smith", "Sent from Revolut");
  tx("c", "main", 100, "John Doe Smith", "Faster Payment");
  db.run("UPDATE transactions SET amount_base=590 WHERE id='c'");
  assert.equal(detectInternalTransfers(db).pairsMatched, 1);
  assert.equal(listUnmarkedTransfers(db, {}).totalUnmarked, 0);
  db.run("UPDATE transactions SET amount_base=500 WHERE id='c'");
  detectInternalTransfers(db);
  assert.equal(get("d").is_internal_transfer, 0);
  db.run("UPDATE transactions SET amount_base=590,merchant_name='Jane Doe' WHERE id='c'");
  assert.equal(detectInternalTransfers(db).pairsMatched, 0);
  db.run("UPDATE transactions SET merchant_name='John Doe Smith',description='Card refund' WHERE id='c'");
  assert.equal(detectInternalTransfers(db).pairsMatched, 0);
  db.close();
});

it("pairs Faster Payments with a matching Payment from segment, but not a conflicting payer or a card purchase", () => {
  const { db, tx, get } = fixture();
  tx("out", "main", -80, "John-Doe Smith", "Faster Payment");
  tx("in", "revo", 80, "John Doe Smith", "John Doe Smith | Payment from John-Doe Smith");
  db.run("UPDATE transactions SET currency='GBP' WHERE id='in'");
  assert.equal(detectInternalTransfers(db).pairsMatched, 1);
  assert.equal(get("out").transfer_pair_id, "in");
  assert.equal(detectInternalTransfers(db).pairsMatched, 0);
  db.run("UPDATE transactions SET description='John Doe Smith | Payment from Mary Jones' WHERE id='in'");
  detectInternalTransfers(db);
  assert.equal(get("out").is_internal_transfer, 0);
  assert.equal(get("in").is_internal_transfer, 0);
  db.run("UPDATE transactions SET description='Payment from John Doe Smith' WHERE id='in'");
  db.run("UPDATE transactions SET description='Card payment' WHERE id='out'");
  assert.equal(detectInternalTransfers(db).pairsMatched, 0);
  db.close();
});

it("excludes card funding from income while keeping real credits and ATM fees", () => {
  const { db, tx } = fixture();
  tx("a", "revo", 60, "John Doe", "Apple Pay Top-Up by *1234");
  tx("b", "revo", 30, "Card Top Up", "Card Top-Up");
  tx("c", "revo", 200, "Payroll", "Salary top-up");
  assert.equal(queryTransactions(db, {}).inflowBase, 200);
  assert.ok(isAtmWithdrawal(-40, "John Doe", "Cash at 123 High Street"));
  assert.ok(!isAtmWithdrawal(40, "John Doe", "Cash at 123 High Street"));
  assert.ok(!isAtmWithdrawal(-2, "John Doe", "Cash at 123 High Street fee"));
  db.close();
});

it("leaves zero checks in history under the service, outside queues and counts", () => {
  const { db, tx } = fixture();
  tx("zero", "revo", 0, "John Doe", "Google *temporary Hold");
  tx("real", "revo", -1, "New Vendor", "Purchase");
  const history = queryTransactions(db, {});
  assert.equal(history.totalMatches, 2);
  assert.equal(history.uncategorizedCount, 1);
  assert.equal(history.transactions.find((t) => t.id === "zero")?.merchant, "Google *temporary Hold");
  const queue = queryTransactions(db, { onlyUncategorized: true });
  assert.equal(queue.totalMatches, 1);
  assert.deepEqual(
    queue.transactions.map((t) => t.id),
    ["real"]
  );
  assert.equal(
    buildWeeklyBriefingPayload(db, null, "GBP", { asOfDate: "2026-11-12" }).sections.actionItems
      .uncategorizedTransactionsCount,
    1
  );
  db.close();
});

it("removes matched refunds from every review count before pagination, keeping raw history and unmatched credits", () => {
  const { db, tx, get } = fixture();
  const fx = new FxRateService(db, false);
  tx("purchase", "revo", -90, "Google *YouTubePremium", "Purchase", "2026-10-30");
  markTransaction(db, {
    transactionId: "purchase",
    splits: [
      { category: "Subscriptions & Software", amount: 60 },
      { category: "Education", amount: 30 },
    ],
  });
  tx("refund", "revo", 60, "John Doe", "Refund from Google *youtubepremium", "2026-11-03");
  tx("oversize", "revo", 60, "John Doe", "Refund from Google *youtubepremium", "2026-11-04");
  tx("unrelated", "main", 20, "Unknown", "Reimbursement", "2026-11-02");
  tx("check", "revo", 0, "John Doe", "Card verification", "2026-11-01");
  const range = { entity: "personal", dateFrom: "2026-11-01", dateTo: "2026-11-30" };
  assert.deepEqual([...computeRefundAttribution(db, range).refundTransactionIds], ["refund"]);
  const before = db.get("SELECT total_changes() AS cnt");
  const queue = queryTransactions(db, { ...range, onlyUncategorized: true, limit: 1, offset: 1 });
  assert.equal(queue.totalMatches, 2);
  assert.equal(queue.uncategorizedCount, 2);
  assert.deepEqual(
    queue.transactions.map((t) => t.id),
    ["unrelated"]
  );
  const history = queryTransactions(db, range);
  assert.equal(history.totalMatches, 4);
  assert.equal(history.uncategorizedCount, 2);
  assert.ok(history.transactions.some((t) => t.id === "refund"));
  assert.equal(get("refund").category, null);
  assert.equal(getEntityPeriodBreakdown(db, range)[0].uncategorizedCount, 2);
  const brief = buildWeeklyBriefingPayload(db, fx, "RON", { entity: "personal", asOfDate: "2026-11-15" });
  assert.equal(brief.sections.actionItems.uncategorizedTransactionsCount, 2);
  assert.ok(
    getOverview(db, fx, "RON").alerts.some((a) =>
      a.message.startsWith("2 transaction(s) are uncategorized")
    )
  );
  assert.deepEqual(db.get("SELECT total_changes() AS cnt"), before);
  db.run("UPDATE transactions SET is_internal_transfer=1 WHERE id='purchase'");
  assert.equal(queryTransactions(db, { ...range, onlyUncategorized: true }).totalMatches, 3);
  db.close();
});

it("never hides a credit on the strength of a pending, hidden, personal or cross-entity debit", () => {
  const { db, tx } = fixture();
  tx("credit", "revo", 30, "Zara", "Refund", "2026-11-12");
  tx("original", "p", -30, "Zara", "POS", "2026-11-11");
  db.run("UPDATE transactions SET category='Shopping' WHERE id='original'");
  const isRefund = () =>
    computeRefundAttribution(db, { dateFrom: "2026-11-01", dateTo: "2026-11-30" }).refundTransactionIds.has(
      "credit"
    );
  db.run("UPDATE transactions SET is_person_transfer=1 WHERE id='original'");
  assert.equal(isRefund(), false);
  db.run("UPDATE transactions SET is_person_transfer=0 WHERE id='original'");
  const count = () =>
    queryTransactions(db, { entity: "personal", onlyUncategorized: true, direction: "credit" })
      .totalMatches;
  assert.equal(count(), 0);
  db.run("UPDATE transactions SET status='pending' WHERE id='original'");
  assert.equal(count(), 1);
  db.run("UPDATE transactions SET status='booked',is_person_transfer=1 WHERE id='original'");
  assert.equal(count(), 1);
  db.run("UPDATE transactions SET is_person_transfer=0 WHERE id='original'");
  db.run("UPDATE accounts SET hidden=1 WHERE id='p'");
  assert.equal(count(), 1);
  db.run(
    "INSERT INTO entities(id,name,kind,created_at,updated_at) VALUES('co','Company','business','','')"
  );
  db.run("UPDATE accounts SET hidden=0,entity_id='co' WHERE id='p'");
  assert.equal(count(), 1);
  db.close();
});

it("does not mistake generic payment descriptions for names on unrelated bank transfers", () => {
  const { db, tx } = fixture();
  tx("d", "main", -80, "Faster Payment", "Faster Payment");
  tx("c", "revo", 80, "Faster Payment", "Faster Payment");
  db.run("UPDATE transactions SET currency='GBP' WHERE id='c'");
  assert.equal(detectInternalTransfers(db).pairsMatched, 0);
  db.close();
});

it("includes manual and rule bucket allocations once alongside automatic pairs", () => {
  const { db, tx } = fixture();
  const fx = new FxRateService(db, false);
  db.db.exec(`
    INSERT INTO entities(id,name,kind,created_at,updated_at) VALUES('co','Company','business','','');
    INSERT INTO accounts(id,connection_id,entity_id,external_id,bank_name,alias,account_type,currency,created_at,updated_at)
      VALUES('fund','r','personal','f','Test','Fund','investment','RON','',''),
            ('loan','r','personal','l','Test','Loan','loan','RON','',''),
            ('co','r','co','co','Test','Company','pocket','RON','',''),
            ('hidden','r','personal','h','Test','Hidden','pocket','RON','','');
    UPDATE accounts SET hidden=1 WHERE id='hidden';
  `);
  tx("paired-out", "revo", -100, "To RON", "To RON");
  tx("paired-in", "p", 100, "To RON", "To RON");
  assert.equal(detectInternalTransfers(db).pairsMatched, 1);
  for (const [id, account, amount] of [
    ["save", "s", 600],
    ["hub", "revo", -600],
    ["invest", "fund", 40],
    ["repay", "loan", 60],
    ["outside", "co", 1000],
    ["hidden", "hidden", 2000],
  ] as const) {
    tx(id, account, amount, "Transfer", "User choice");
    markTransaction(db, { transactionId: id, isInternalTransfer: true });
  }
  tx("return", "s", -600, "Return", "Release savings");
  createRule(db, {
    name: "Savings release",
    matchDescription: "Release savings",
    setInternalTransfer: true,
  });
  assert.equal(applyRules(db).matched, 1);
  tx("oct", "p", 70, "Transfer", "User choice", "2026-10-10");
  markTransaction(db, { transactionId: "oct", isInternalTransfer: true });
  const report = getMoneyFlowReport(db, fx, "RON", {
    entity: "personal",
    dateFrom: "2026-11-01",
    dateTo: "2026-11-30",
  });
  const savings = report.buckets.find((b) => b.id === "s")!;
  assert.deepEqual([savings.fundedFromHubBase, savings.returnedToHubBase], [600, 600]);
  assert.deepEqual(report.monthlyAllocations, [
    {
      month: "2026-11",
      toPocketsBase: 100,
      toSavingsBase: 600,
      toInvestmentsBase: 40,
      toLoansBase: 60,
      returnedToCheckingBase: 600,
      netParkedBase: 200,
    },
  ]);
  assert.equal(report.corridors.length, 1);
  assert.equal(report.deduplication.pairedMovements, 1);
  db.close();
});

it("shows booked card debt and overdrafts without treating unused credit as cash or a monthly bill", () => {
  const { db } = fixture();
  const fx = new FxRateService(db, false);
  db.db.exec(`
    UPDATE accounts SET currency='GBP';
    UPDATE accounts SET balance=80 WHERE id='main';
    UPDATE accounts SET balance=-2800,available_balance=3200 WHERE id='flex';
    UPDATE accounts SET balance=-20,available_balance=980 WHERE id='revo';
    UPDATE accounts SET balance=500 WHERE id='s';
  `);
  const survival = () => getSurvivalView(db, fx, "GBP");
  const view = survival();
  assert.deepEqual(view.availableMoney, {
    liquidAvailableBase: 80,
    savingsBase: 500,
    totalWithSavingsBase: 580,
    cardDebtBase: 2800,
    overdraftBase: 20,
    netLiquidAfterCardsBase: -2720,
    netLiquidAfterCardsAndOverdraftsBase: -2740,
  });
  assert.equal(view.monthlyCosts.currentMonthlySpendBase, 0);
  const overview = () => getOverview(db, fx, "GBP");
  assert.equal(overview().netWorthBase, -2240);
  assert.ok(overview().byBank.every((row) => row.sharePct === null));
  assert.ok(overview().byRole.every((row) => row.sharePct === null));
  db.run("UPDATE accounts SET balance=3000 WHERE id='main'");
  assert.ok(overview().byRole.every((row) => row.sharePct === null));
  db.run("UPDATE accounts SET hidden=1 WHERE id IN ('flex','revo')");
  assert.equal(overview().byRole.find((r) => r.role === "checking")?.sharePct, 85.7);
  assert.deepEqual(survival().availableMoney, {
    liquidAvailableBase: 3000,
    savingsBase: 500,
    totalWithSavingsBase: 3500,
    cardDebtBase: 0,
    overdraftBase: 0,
    netLiquidAfterCardsBase: 3000,
    netLiquidAfterCardsAndOverdraftsBase: 3000,
  });
  db.close();
});
