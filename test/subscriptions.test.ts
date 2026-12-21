import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createBankMcpServer, type BankMcpContext } from "../src/server.js";
import { reconcileEmailEvidence, type EmailEvidence } from "../src/engine/email-evidence.js";

import { BankDatabase } from "../src/db/database.js";
import { listFinancialAlerts } from "../src/engine/alerts.js";
import { detectRecurringExpenses } from "../src/engine/analytics.js";
import { getSurvivalView } from "../src/engine/survival.js";
import { createEntity, deleteEntity } from "../src/engine/entities.js";
import { normalizeMerchant } from "../src/engine/merchants.js";
import {
  addTrial,
  getSubscriptionTotal,
  getUpcomingCharges,
  listRenewals,
  listSubscriptions,
  purgeOrphanDetectedSubscriptions,
  reconcileSubscriptionsAfterDelete,
  refreshSubscriptions,
  reviewSubscription,
  setSubscriptionReminder,
} from "../src/engine/subscriptions.js";
import { FxRateService } from "../src/fx/rates.js";

function seedBaseFixtures(db: BankDatabase) {
  const now = db.nowIso();
  db.run(
    `INSERT INTO connections (id, provider, bank_name, country, status, default_entity_id, created_at, updated_at)
     VALUES ('conn_rev', 'enable_banking', 'Revolut', 'RO', 'active', 'personal', ?, ?)`,
    [now, now]
  );
  db.run(
    `INSERT INTO accounts (id, connection_id, entity_id, external_id, bank_name, alias, account_type, currency, balance, created_at, updated_at)
     VALUES
       ('acc_ron', 'conn_rev', 'personal', 'ext_ron', 'Revolut', 'Revolut RON', 'checking', 'RON', 10000, ?, ?),
       ('acc_ron_2', 'conn_rev', 'personal', 'ext_ron_2', 'BT', 'BT RON', 'checking', 'RON', 5000, ?, ?),
       ('acc_eur', 'conn_rev', 'personal', 'ext_eur', 'Revolut', 'Revolut EUR', 'checking', 'EUR', 2000, ?, ?),
       ('acc_sav', 'conn_rev', 'personal', 'ext_sav', 'Revolut', 'Savings Vault', 'savings', 'RON', 8000, ?, ?)`,
    [now, now, now, now, now, now, now, now]
  );
  // Seed deterministic FX rates
  db.run(
    `INSERT OR REPLACE INTO fx_rates (rate_date, from_currency, to_currency, rate, source, fetched_at)
     VALUES
       ('2026-01-01', 'EUR', 'RON', 5.0, 'test', ?),
       ('2026-01-01', 'RON', 'EUR', 0.2, 'test', ?),
       ('2026-01-01', 'USD', 'RON', 4.6, 'test', ?),
       ('2026-01-01', 'USD', 'EUR', 0.92, 'test', ?)`,
    [now, now, now, now]
  );
}

function insertTx(
  db: BankDatabase,
  tx: {
    id: string;
    accountId: string;
    date: string;
    amount: number;
    currency: string;
    merchant: string;
    description?: string;
    category?: string | null;
    isInternal?: number;
    status?: string;
  }
) {
  const now = db.nowIso();
  const norm = normalizeMerchant(tx.merchant, tx.description ?? null);
  const amountBase =
    tx.currency === "RON"
      ? tx.amount
      : tx.currency === "EUR"
        ? tx.amount * 5.0
        : tx.amount * 4.6;
  db.run(
    `INSERT INTO transactions (
      id, account_id, booking_date, amount, currency, amount_base, base_currency, fx_rate,
      merchant_name, cleaned_merchant, merchant_key, description, status, category,
      is_internal_transfer, source, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'RON', ?, ?, ?, ?, ?, ?, ?, ?, 'open_banking', ?, ?)`,
    [
      tx.id,
      tx.accountId,
      tx.date,
      tx.amount,
      tx.currency,
      amountBase,
      tx.currency === "RON" ? 1 : 5,
      tx.merchant,
      norm.cleanedMerchant,
      norm.merchantKey,
      tx.description ?? tx.merchant,
      tx.status ?? "booked",
      tx.category ?? null,
      tx.isInternal ?? 0,
      now,
      now,
    ]
  );
}

describe("Phase 4: Subscriptions, Free Trials, Reminders & All 5 Alerts", () => {
  it("Suite 1: real merchant chaos, Apple.com/bill multi-tier same-day safety, and retail weekly guard", () => {
    const db = new BankDatabase(":memory:");
    seedBaseFixtures(db);
    const fx = new FxRateService(db, false);

    // Apple.com/bill TWO distinct plans (4.99 EUR & 99.00 EUR) BOTH renewing on the 15th!
    insertTx(db, { id: "ap1a", accountId: "acc_eur", date: "2026-09-15", amount: -4.99, currency: "EUR", merchant: "APPLE.COM/BILL" });
    insertTx(db, { id: "ap1b", accountId: "acc_eur", date: "2026-09-15", amount: -99.0, currency: "EUR", merchant: "APPLE.COM/BILL" });
    insertTx(db, { id: "ap2a", accountId: "acc_eur", date: "2026-10-15", amount: -4.99, currency: "EUR", merchant: "APPLE.COM/BILL" });
    insertTx(db, { id: "ap2b", accountId: "acc_eur", date: "2026-10-15", amount: -99.0, currency: "EUR", merchant: "APPLE.COM/BILL" });

    // Google One vs YouTube Premium stay distinct
    insertTx(db, { id: "g1", accountId: "acc_ron", date: "2026-09-10", amount: -9.99, currency: "RON", merchant: "Google *google*one 14m" });
    insertTx(db, { id: "g2", accountId: "acc_ron", date: "2026-10-10", amount: -9.99, currency: "RON", merchant: "Google *google*one 14m" });
    insertTx(db, { id: "yt1", accountId: "acc_ron", date: "2026-09-12", amount: -29.0, currency: "RON", merchant: "Google*youtubepremium" });
    insertTx(db, { id: "yt2", accountId: "acc_ron", date: "2026-10-12", amount: -29.0, currency: "RON", merchant: "Google*youtubepremium" });

    // Payu*vodafone.ro
    insertTx(db, { id: "vf1", accountId: "acc_ron", date: "2026-09-20", amount: -55.0, currency: "RON", merchant: "Payu*vodafone.ro", category: "Utilities & Telecom" });
    insertTx(db, { id: "vf2", accountId: "acc_ron", date: "2026-10-20", amount: -55.0, currency: "RON", merchant: "VODAFONE ROMANIA", category: "Utilities & Telecom" });

    // Saturday groceries (Lidl) & fuel (OMV) — varying amounts -> MUST NOT trigger weekly subscriptions!
    const saturdays = ["2026-09-19", "2026-09-26", "2026-10-03", "2026-10-10", "2026-10-17"];
    const lidlAmts = [-182.5, -195.2, -176.8, -190.4, -188.0];
    const omvAmts = [-250.0, -262.0, -245.0, -258.0, -249.0];
    saturdays.forEach((d, idx) => {
      insertTx(db, { id: `lidl_${idx}`, accountId: "acc_ron", date: d, amount: lidlAmts[idx], currency: "RON", merchant: `Lidl Ro 034${idx}`, category: "Groceries" });
      insertTx(db, { id: `omv_${idx}`, accountId: "acc_ron", date: d, amount: omvAmts[idx], currency: "RON", merchant: `Omv 154${idx}`, category: "Transport" });
    });

    // Stripe payout & savings account debit -> MUST be excluded!
    insertTx(db, { id: "stp1", accountId: "acc_ron", date: "2026-09-15", amount: -1000, currency: "RON", merchant: "Stripe Payout" });
    insertTx(db, { id: "stp2", accountId: "acc_ron", date: "2026-10-15", amount: -1000, currency: "RON", merchant: "Stripe Payout" });
    insertTx(db, { id: "sav1", accountId: "acc_sav", date: "2026-09-15", amount: -500, currency: "RON", merchant: "Auto Vault Fee" });
    insertTx(db, { id: "sav2", accountId: "acc_sav", date: "2026-10-15", amount: -500, currency: "RON", merchant: "Auto Vault Fee" });

    refreshSubscriptions(db, fx, "RON", { asOfDate: "2026-10-25" });

    const listed = listSubscriptions(db, fx, "RON", { asOfDate: "2026-10-25" });
    const appleSubs = listed.subscriptions.filter((s) => s.merchantKey === "apple.com/bill");
    assert.equal(appleSubs.length, 2, "Expected 2 distinct Apple.com/bill subscriptions");
    assert.deepEqual(
      appleSubs.map((s) => s.amountNative).sort((a, b) => a - b),
      [4.99, 99.0]
    );

    assert.ok(listed.subscriptions.some((s) => s.merchant === "Google One"));
    assert.ok(listed.subscriptions.some((s) => s.merchant === "YouTube Premium"));
    assert.ok(listed.subscriptions.some((s) => s.merchant === "Vodafone"));
    assert.equal(listed.subscriptions.some((s) => s.merchantKey === "lidl"), false);
    assert.equal(listed.subscriptions.some((s) => s.merchantKey === "omv"), false);
    assert.equal(listed.subscriptions.some((s) => s.merchantKey.includes("stripe")), false);
    assert.equal(listed.subscriptions.some((s) => s.accountId === "acc_sav"), false);

    // Month 3 arrives with BOTH Apple.com/bill renewals on Nov 15 (99.00 listed before 4.99!) — ZERO cross-stealing!
    insertTx(db, { id: "ap3b", accountId: "acc_eur", date: "2026-11-15", amount: -99.0, currency: "EUR", merchant: "APPLE.COM/BILL" });
    insertTx(db, { id: "ap3a", accountId: "acc_eur", date: "2026-11-15", amount: -4.99, currency: "EUR", merchant: "APPLE.COM/BILL" });
    refreshSubscriptions(db, fx, "RON", { asOfDate: "2026-11-16" });

    const afterNov = listSubscriptions(db, fx, "RON", { asOfDate: "2026-11-16" }).subscriptions.filter(
      (s) => s.merchantKey === "apple.com/bill"
    );
    assert.equal(afterNov.length, 2);
    for (const ap of afterNov) {
      assert.equal(ap.occurrences, 3);
      assert.equal(ap.lastChargeDate, "2026-11-15");
      assert.equal(ap.nextExpectedDate, "2026-12-15");
    }
    const priceAlerts = listFinancialAlerts(db, { kind: "price_increase" });
    assert.equal(priceAlerts.length, 0, "Apple.com/bill siblings must not false-trigger price_increase");
  });

  it("Suite 2: backfill price hike merge, Feb 28 -> Mar 31 clamping, trials, card switch vs duplicate, cancelled recovery, yearly confirmation", () => {
    const db = new BankDatabase(":memory:");
    seedBaseFixtures(db);
    const fx = new FxRateService(db, false);

    // 1. Backfill Netflix: 49, 49 -> 65, 65 (temporal-disjoint price-hike merge!)
    insertTx(db, { id: "nf1", accountId: "acc_ron", date: "2026-07-15", amount: -49.0, currency: "RON", merchant: "NETFLIX.COM" });
    insertTx(db, { id: "nf2", accountId: "acc_ron", date: "2026-08-15", amount: -49.0, currency: "RON", merchant: "NETFLIX.COM" });
    insertTx(db, { id: "nf3", accountId: "acc_ron", date: "2026-09-15", amount: -65.0, currency: "RON", merchant: "NETFLIX.COM" });
    insertTx(db, { id: "nf4", accountId: "acc_ron", date: "2026-10-15", amount: -65.0, currency: "RON", merchant: "NETFLIX.COM" });

    // 2. Feb 28 -> Mar 31 anchor clamping (Jan 31 + Feb 28 -> nextExpectedDate MUST be Mar 31)
    insertTx(db, { id: "cl1", accountId: "acc_ron", date: "2026-01-31", amount: -40.0, currency: "RON", merchant: "Cloudflare" });
    insertTx(db, { id: "cl2", accountId: "acc_ron", date: "2026-02-28", amount: -40.0, currency: "RON", merchant: "Cloudflare" });

    // 3. Single-occurrence annual candidate (JetBrains 249 EUR -> pending_confirmation)
    insertTx(db, { id: "jb1", accountId: "acc_eur", date: "2026-10-01", amount: -249.0, currency: "EUR", merchant: "JetBrains", description: "JetBrains All Products Pack Annual" });

    // 4. Auth-to-full-charge conversion (1 EUR auth -> 14 days later -> 19.99 EUR charge)
    insertTx(db, { id: "au1", accountId: "acc_eur", date: "2026-10-01", amount: -1.0, currency: "EUR", merchant: "Linear" });
    insertTx(db, { id: "au2", accountId: "acc_eur", date: "2026-10-15", amount: -19.99, currency: "EUR", merchant: "Linear" });

    // 5. Duplicate Spotify on TWO different cards during the SAME billing cycle
    insertTx(db, { id: "sp1a", accountId: "acc_ron", date: "2026-09-10", amount: -26.0, currency: "RON", merchant: "SPOTIFY" });
    insertTx(db, { id: "sp2a", accountId: "acc_ron", date: "2026-10-10", amount: -26.0, currency: "RON", merchant: "SPOTIFY" });
    insertTx(db, { id: "sp1b", accountId: "acc_ron_2", date: "2026-09-12", amount: -26.0, currency: "RON", merchant: "SPOTIFY" });
    insertTx(db, { id: "sp2b", accountId: "acc_ron_2", date: "2026-10-12", amount: -26.0, currency: "RON", merchant: "SPOTIFY" });

    // 6. Notion on Card 1 (will card-switch to Card 2 in November — NO duplicate alert!)
    insertTx(db, { id: "no1", accountId: "acc_ron", date: "2026-09-10", amount: -50.0, currency: "RON", merchant: "Notion" });
    insertTx(db, { id: "no2", accountId: "acc_ron", date: "2026-10-10", amount: -50.0, currency: "RON", merchant: "Notion" });

    // Run as of March 5 first to verify Cloudflare Feb 28 -> Mar 31 clamping
    refreshSubscriptions(db, fx, "RON", { asOfDate: "2026-03-05" });
    const cf = listSubscriptions(db, fx, "RON", { asOfDate: "2026-03-05" }).subscriptions.find(
      (s) => s.merchantKey === "cloudflare"
    );
    assert.ok(cf);
    assert.equal(cf.nextExpectedDate, "2026-03-31", "Feb 28 after Jan 31 must clamp forward to Mar 31");

    // This two-payment plan must be confirmed before testing cancellation/recovery.
    assert.equal(cf.status, "pending_confirmation");
    reviewSubscription(db, {id: cf.id, action: "confirm"});

    // Advance to Oct 20 (Cloudflare becomes possibly_cancelled; all Oct items evaluated)
    refreshSubscriptions(db, fx, "RON", { asOfDate: "2026-10-20" });
    const subsOct = listSubscriptions(db, fx, "RON", { asOfDate: "2026-10-20" }).subscriptions;

    // Verify Netflix merged into 1 subscription with 4 linked charges + price_increase alert
    const netflixSubs = subsOct.filter((s) => s.merchantKey === "netflix");
    assert.equal(netflixSubs.length, 1, "Backfill price hike should merge into 1 Netflix subscription");
    assert.equal(netflixSubs[0].occurrences, 4);
    assert.equal(netflixSubs[0].amountNative, 65.0);
    assert.ok(
      listFinancialAlerts(db, { kind: "price_increase" }).some((a) => a.relatedId === netflixSubs[0].id),
      "Expected price_increase alert for Netflix 49 -> 65"
    );

    // Verify JetBrains single-occurrence annual -> pending_confirmation + action_required alert
    const jb = subsOct.find((s) => s.merchantKey === "jetbrains");
    assert.ok(jb);
    assert.equal(jb.cadence, "yearly");
    assert.equal(jb.status, "pending_confirmation");
    assert.equal(jb.detectionReason, "single_possible_annual");
    assert.ok(
      listFinancialAlerts(db, { kind: "new_subscription" }).some(
        (a) => a.relatedId === jb.id && a.severity === "action_required"
      )
    );

    // Confirming JetBrains clears the pending alert!
    reviewSubscription(db, { id: jb.id, action: "confirm", note: "IDE suite for dev work" });
    assert.equal(
      listFinancialAlerts(db, { kind: "new_subscription" }).some((a) => a.relatedId === jb.id),
      false,
      "Confirming yearly sub must auto-resolve its open new_subscription alert"
    );

    // Verify Linear auth-to-full-charge -> trial_converted alert
    const linear = subsOct.find((s) => s.merchantKey === "linear");
    assert.ok(linear);
    assert.equal(linear.amountNative, 19.99);
    assert.ok(
      listFinancialAlerts(db, { kind: "trial_converted" }).some((a) => a.relatedId === linear.id)
    );

    // Verify Spotify duplicate_service alert
    const dupAlerts = listFinancialAlerts(db, { kind: "duplicate_service" });
    assert.ok(dupAlerts.some((a) => a.title.toLowerCase().includes("spotify")));

    // Verify Cloudflare transitioned to possibly_cancelled, then recovers when a new charge lands!
    const cfCancelled = subsOct.find((s) => s.merchantKey === "cloudflare");
    assert.equal(cfCancelled?.status, "possibly_cancelled");
    insertTx(db, { id: "cl3", accountId: "acc_ron", date: "2026-10-21", amount: -40.0, currency: "RON", merchant: "Cloudflare" });
    refreshSubscriptions(db, fx, "RON", { asOfDate: "2026-10-22" });
    const cfRecovered = listSubscriptions(db, fx, "RON", { asOfDate: "2026-10-22" }).subscriptions.find(
      (s) => s.merchantKey === "cloudflare"
    );
    assert.equal(cfRecovered?.status, "active");

    // Verify Notion switches cleanly to Card 2 on Nov 10 with ZERO duplicate_service alert!
    insertTx(db, { id: "no3", accountId: "acc_ron_2", date: "2026-11-10", amount: -50.0, currency: "RON", merchant: "Notion" });
    refreshSubscriptions(db, fx, "RON", { asOfDate: "2026-11-11" });
    const notionSubs = listSubscriptions(db, fx, "RON", { asOfDate: "2026-11-11" }).subscriptions.filter(
      (s) => s.merchantKey === "notion"
    );
    assert.equal(notionSubs.length, 1);
    assert.equal(notionSubs[0].accountId, "acc_ron_2", "Card switch must move Notion to acc_ron_2");
    assert.equal(
      listFinancialAlerts(db, { kind: "duplicate_service" }).some((a) =>
        a.title.toLowerCase().includes("notion")
      ),
      false,
      "Card switch must NOT trigger duplicate_service alert"
    );

    // Manual Free Trial -> reminder 3d before -> converts when charge appears!
    const trial = addTrial(db, fx, "RON", {
      service: "Cursor Pro",
      endDate: "2026-11-13",
      priceAfter: 20,
      currency: "EUR",
      accountId: "acc_eur",
      note: "Testing AI editor",
      asOfDate: "2026-11-11",
    });
    assert.equal(trial.status, "trial");
    assert.equal(trial.daysLeft, 2);
    // Reminder should already have fired (2 <= 3)
    assert.ok(
      listFinancialAlerts(db, { kind: "renewal_reminder" }).some((a) => a.relatedId === trial.id),
      "Trial ending in 2 days must emit renewal_reminder"
    );

    // Check renewals() sorts soonest first and includes userNote
    const renewals = listRenewals(db, fx, "RON", { asOfDate: "2026-11-11" });
    const cursorRenewal = renewals.renewals.find((r) => r.id === trial.id);
    assert.ok(cursorRenewal);
    assert.equal(cursorRenewal.kind, "trial");
    assert.equal(cursorRenewal.userNote, "Testing AI editor");
    assert.equal(cursorRenewal.reminderDueNow, true);

    // First real charge for Cursor arrives on Nov 13 -> trial converts to active subscription!
    insertTx(db, { id: "cur1", accountId: "acc_eur", date: "2026-11-13", amount: -20.0, currency: "EUR", merchant: "Cursor.sh" });
    refreshSubscriptions(db, fx, "RON", { asOfDate: "2026-11-14" });
    const converted = listSubscriptions(db, fx, "RON", { asOfDate: "2026-11-14" }).subscriptions.find(
      (s) => s.id === trial.id
    );
    assert.equal(converted?.status, "active");
    assert.equal(converted?.nextExpectedDate, "2026-12-13");
    assert.ok(
      listFinancialAlerts(db, { kind: "trial_converted" }).some((a) => a.relatedId === trial.id)
    );

    // Month 2 renewal for Cursor.sh links onto the SAME converted subscription!
    insertTx(db, { id: "cur2", accountId: "acc_eur", date: "2026-12-13", amount: -20.0, currency: "EUR", merchant: "Cursor.sh" });
    refreshSubscriptions(db, fx, "RON", { asOfDate: "2026-12-14" });
    const cursorMonth2 = listSubscriptions(db, fx, "RON", { asOfDate: "2026-12-14" }).subscriptions.filter(
      (s) => s.merchantKey === "cursor"
    );
    assert.equal(cursorMonth2.length, 1);
    assert.equal(cursorMonth2[0].id, trial.id);
    assert.equal(cursorMonth2[0].occurrences, 2);
    assert.equal(cursorMonth2[0].nextExpectedDate, "2027-01-13");

    // Turning off reminder via setSubscriptionReminder(id, null) clears open reminder alerts
    setSubscriptionReminder(db, converted!.id, null);
    const updatedAfterOff = listSubscriptions(db, fx, "RON", { asOfDate: "2026-11-14" }).subscriptions.find(
      (s) => s.id === converted!.id
    );
    assert.equal(updatedAfterOff?.reminderDaysBefore, null);
  });

  it("Suite 13 (part 1) & lifecycle: multi-occurrence upcoming_charges(90), Personal/Business split, deleteEntity & orphan cleanup", () => {
    const db = new BankDatabase(":memory:");
    seedBaseFixtures(db);
    const fx = new FxRateService(db, false);

    const biz = createEntity(db, { name: "Acme SRL", kind: "business", country: "RO", currency: "RON" });
    const now = db.nowIso();
    db.run(
      `INSERT INTO accounts (id, connection_id, entity_id, external_id, bank_name, alias, account_type, currency, balance, created_at, updated_at)
       VALUES ('acc_biz', 'conn_rev', ?, 'ext_biz', 'Revolut', 'Acme RON', 'checking', 'RON', 15000, ?, ?)`,
      [biz.id, now, now]
    );

    // Monthly 50 RON on the 10th (Personal)
    insertTx(db, { id: "m1", accountId: "acc_ron", date: "2026-10-10", amount: -50.0, currency: "RON", merchant: "Netflix" });
    insertTx(db, { id: "m2", accountId: "acc_ron", date: "2026-11-10", amount: -50.0, currency: "RON", merchant: "Netflix" });

    // Weekly 30 RON on Wednesdays (Business) — 3 occurrences needed for weekly
    insertTx(db, { id: "w1", accountId: "acc_biz", date: "2026-11-11", amount: -30.0, currency: "RON", merchant: "SaaS Weekly Box" });
    insertTx(db, { id: "w2", accountId: "acc_biz", date: "2026-11-18", amount: -30.0, currency: "RON", merchant: "SaaS Weekly Box" });
    insertTx(db, { id: "w3", accountId: "acc_biz", date: "2026-11-25", amount: -30.0, currency: "RON", merchant: "SaaS Weekly Box" });

    refreshSubscriptions(db, fx, "RON", { asOfDate: "2026-12-01" });

    const plans = listSubscriptions(db, fx, "RON", {asOfDate: "2026-12-01"}).subscriptions;
    assert.equal(plans.length, 2);
    for (const plan of plans) {
      assert.equal(plan.status, "pending_confirmation");
      reviewSubscription(db, {id: plan.id, action: "confirm"});
    }
    // upcoming_charges(90) from 2026-12-01 -> 2027-03-01:
    // Monthly (Dec 10, Jan 10, Feb 10) = 3 * 50 = 150 RON
    // Weekly (Dec 2,9,16,23,30, Jan 6,13,20,27, Feb 3,10,17,24) = 13 * 30 = 390 RON
    // Total = 540 RON!
    const upcoming = getUpcomingCharges(db, fx, "RON", { days: 90, asOfDate: "2026-12-01" });
    assert.equal(upcoming.chargeCount, 16);
    assert.equal(upcoming.totalExpectedBase, 540);

    // Personal vs Business split in subscription_total
    const totals = getSubscriptionTotal(db, fx, "RON", { asOfDate: "2026-12-01" });
    assert.equal(totals.personal.count, 1);
    assert.equal(totals.personal.monthlyBase, 50);
    assert.equal(totals.business.count, 1);
    assert.equal(totals.business.monthlyBase, 130); // 30 * 52 / 12 = 130
    assert.equal(totals.totalMonthlyBase, 180);

    // Legacy detectRecurringExpenses delegates cleanly to M5
    const legacy = detectRecurringExpenses(db, "RON", 6, undefined, fx);
    assert.equal(legacy.recurringCount, 2);
    assert.equal(legacy.totalEstimatedMonthlyBase, 180);

    // deleteEntity('Acme SRL') reassigns Business subscription safely to Personal (no FK crash!)
    deleteEntity(db, biz.id);
    const afterDel = listSubscriptions(db, fx, "RON", { asOfDate: "2026-12-01" });
    assert.equal(afterDel.count, 2);
    assert.ok(afterDel.subscriptions.every((s) => s.entityId === "personal"));

    // Deleting transactions and calling purgeOrphanDetectedSubscriptions cleans orphan detected subs
    db.run(`DELETE FROM transactions WHERE account_id = 'acc_biz'`);
    const purged = purgeOrphanDetectedSubscriptions(db);
    assert.equal(purged, 1);
    assert.equal(listSubscriptions(db, fx, "RON", { asOfDate: "2026-12-01" }).count, 1);
  });
});

describe("Recurring payment confidence", () => {
  function setup() {
    const db = new BankDatabase(":memory:");
    seedBaseFixtures(db);
    const fx = new FxRateService(db, false);
    const asOfDate = "2026-12-18";
    const pay = (merchant: string, date: string, amount: number, accountId = "acc_ron") =>
      insertTx(db, {id: merchant + date + accountId, accountId, date, amount,
        currency: accountId === "acc_eur" ? "EUR" : "RON", merchant});
    const sync = () => refreshSubscriptions(db, fx, "RON", {asOfDate});
    const list = () => listSubscriptions(db, fx, "RON", {asOfDate}).subscriptions;
    const total = () => getSubscriptionTotal(db, fx, "RON", {asOfDate}).totalMonthlyBase;
    return {db, fx, pay, sync, list, total};
  }

  it("removes a coincidental 28-day pair when another card has off-cycle purchases, including before sync", () => {
    const {db, fx, pay, sync, list, total} = setup();
    pay("Test Bistro", "2026-10-26", -12, "acc_eur");
    pay("Test Bistro", "2026-11-23", -12, "acc_eur");
    sync();
    assert.equal(list()[0].confidenceScore, 40);
    assert.equal(list()[0].status, "pending_confirmation");
    assert.equal(total(), 0);
    assert.equal(detectRecurringExpenses(db, "RON", 6, undefined, fx).totalEstimatedMonthlyBase, 0);
    db.run("UPDATE subscriptions SET status='active', detection_reason='monthly_recurring'");
    pay("Test Bistro", "2026-10-07", -75);
    pay("Test Bistro", "2026-12-07", -110);
    assert.equal(list().length, 0);
    assert.equal(total(), 0);
    assert.equal(db.get<{status:string}>("SELECT status FROM subscriptions")?.status, "active");
    sync();
    sync();
    assert.equal(list().length, 0);
    assert.equal(listFinancialAlerts(db, {kind:"new_subscription"}).length, 0);
    assert.equal(db.get<{n:number}>("SELECT COUNT(*) AS n FROM transactions")?.n, 4);
  });

  it("rejects a low score on first detection and keeps card history scoped by entity", () => {
    const {db, pay, sync, list} = setup();
    pay("Test Bistro", "2026-10-26", -12, "acc_eur");
    pay("Test Bistro", "2026-11-23", -12, "acc_eur");
    pay("Test Bistro", "2026-12-07", -110);
    sync();
    assert.equal(db.get<{n:number}>("SELECT COUNT(*) AS n FROM subscriptions")?.n, 0);
    const biz = createEntity(db, {name:"Test Ltd", kind:"business", country:"RO", currency:"RON"});
    db.run("UPDATE accounts SET entity_id=? WHERE id='acc_ron'", [biz.id]);
    sync();
    assert.equal(list()[0].confidenceScore, 40);
  });

  it("promotes a known merchant on the third charge and resolves its review alert", () => {
    const {db, pay, sync, list, total} = setup();
    pay("Netflix", "2026-10-14", -45);
    pay("Netflix", "2026-11-14", -45);
    sync();
    assert.equal(list()[0].confidenceScore, 65);
    assert.equal(total(), 0);
    assert.ok(listFinancialAlerts(db, {kind:"new_subscription"}).some(a => a.title.includes("monthly")));
    pay("Netflix", "2026-12-14", -45);
    sync();
    assert.equal(list()[0].confidenceScore, 90);
    assert.equal(total(), 45);
    assert.equal(listFinancialAlerts(db, {kind:"new_subscription"}).length, 0);
  });

  it("retains explicit confirmation, including legacy resolved reviews", () => {
    const {db, pay, sync, list, total} = setup();
    pay("Member Club", "2026-10-26", -50);
    pay("Member Club", "2026-11-23", -50);
    sync();
    reviewSubscription(db, {id:list()[0].id, action:"confirm"});
    pay("Member Club", "2026-12-07", -90, "acc_eur");
    sync();
    assert.equal(total(), 50);
    db.run("UPDATE subscriptions SET detection_reason='monthly_recurring'");
    sync();
    assert.equal(total(), 50);
  });

  it("does not mistake another monthly plan on a different card for irregular purchases", () => {
    const {pay, sync, list} = setup();
    pay("Google One", "2026-11-06", -10);
    pay("Google One", "2026-12-04", -10);
    pay("Google One", "2026-11-12", -3, "acc_eur");
    pay("Google One", "2026-12-11", -25, "acc_eur");
    sync();
    assert.ok(list().some(s => s.amountNative === 10 && s.confidenceScore === 65));
  });
});

describe("Email receipt reconciliation", () => {
  const asOf = "2026-09-20";
  const receipt = {ref:"r1", sent:"2026-09-10", kind:"receipt" as const,
    billed:{amount:50, currency:"EUR"}};
  const item = {plan:"work", product:"Demo", merchant:"OpenAI", documents:[receipt]};
  function setup() {
    const db = new BankDatabase(":memory:");
    seedBaseFixtures(db);
    const fx = new FxRateService(db, false);
    const pay = (id:string, options: Partial<Parameters<typeof insertTx>[1]> = {}) =>
      insertTx(db, {id, accountId:"acc_eur", amount:-50, currency:"EUR", date:receipt.sent,
        merchant:"OpenAI *ChatGPT Subscr", ...options});
    const report = (emailEvidence:EmailEvidence = [item], entity="personal", accountId?:string) =>
      listSubscriptions(db, fx, "RON", {entity, accountId, emailEvidence, asOfDate:asOf}).emailReview!.plans;
    return {db,fx,pay,report};
  }

  it("finds omitted products without inventing annual cadence or changing the ledger", () => {
    const {db,fx,pay,report} = setup();
    pay("ordinary");
    refreshSubscriptions(db,fx,"RON",{asOfDate:asOf});
    assert.equal(listSubscriptions(db,fx,"RON",{asOfDate:asOf}).count,0);
    db.run("PRAGMA query_only=ON");
    const result = report()[0];
    assert.equal(result.documents[0].match,"matched");
    assert.equal(result.documents[0].cadence,undefined);
    assert.equal(result.renewal.state,"unknown");
    assert.equal(getSubscriptionTotal(db,fx,"RON",{asOfDate:asOf}).totalMonthlyBase,0);
  });

  it("matches an explicit annual receipt to an existing detection, never a second subscription", () => {
    const {db,fx,pay,report} = setup();
    pay("annual",{description:"Annual plan"});
    refreshSubscriptions(db,fx,"RON",{asOfDate:asOf});
    const id = listSubscriptions(db,fx,"RON",{asOfDate:asOf}).subscriptions[0].id;
    const r = report([{...item,documents:[{...receipt,cadence:"yearly"}]}])[0].documents[0];
    assert.ok("bank" in r && r.bank?.subscriptionId === id);
    reviewSubscription(db,{id,action:"ignore"});
    assert.equal(report()[0].documents[0].match,"unmatched");
  });

  it("requires one visible entity, respects account selection, excludes hidden, pending, transfers and refunds", () => {
    const {db,pay,report} = setup();
    assert.throws(()=>report([item],"all"),/one entity/);
    pay("a",{status:"pending"});
    pay("b",{isInternal:1});
    pay("c",{accountId:"acc_ron_2"});
    db.run("UPDATE accounts SET hidden=1 WHERE id='acc_ron_2'");
    pay("d"); pay("refund",{amount:50,date:"2026-09-11"});
    assert.equal(report()[0].documents[0].match,"unmatched");
    pay("e",{date:"2026-09-12"});
    assert.equal(report([item],"personal","acc_ron")[0].documents[0].match,"unmatched");
    assert.equal(report()[0].documents[0].match,"matched");
  });

  it("treats a known conversion differently from an approximate cross-currency match", () => {
    const {pay,report} = setup();
    pay("a",{amount:-250,currency:"RON",accountId:"acc_ron"});
    assert.equal(report()[0].documents[0].match,"review_fx");
    const exact = {...receipt,settled:{amount:250,currency:"RON"}};
    assert.equal(report([{...item,documents:[exact]}])[0].documents[0].match,"matched");
    const wrong = {...receipt,settled:{amount:251,currency:"RON"}};
    assert.equal(report([{...item,documents:[wrong]}])[0].documents[0].match,"unmatched");
  });

  it("refuses ambiguous amounts in both directions and deduplicates replayed documents", () => {
    const {pay,report} = setup();
    pay("a");
    const docs = report([{...item,documents:[receipt,receipt]}])[0].documents;
    assert.equal(docs.length,1);
    assert.equal(docs[0].match,"matched");
    const other = {...item,plan:"other",documents:[{...receipt,ref:"r2"}]};
    for (const result of report([other,item])) assert.equal(result.documents[0].match,"ambiguous");
    pay("b");
    assert.equal(report()[0].documents[0].match,"ambiguous");
  });

  it("does not apply an opt-out to a different contract at the same merchant", () => {
    const {report} = setup();
    const on = {...receipt,autoRenew:"on" as const,renewOn:"2026-10-10",periodEnd:"2026-10-10"};
    const off = {ref:"n1",sent:"2026-09-14",kind:"notice" as const,autoRenew:"off" as const};
    const a = {...item,documents:[off,on]};
    const b = {...item,plan:"different",documents:[{...on,ref:"r2"}]};
    const plans = report([a,b]);
    assert.equal(plans[0].renewal.state,"off");
    assert.equal(plans[0].documents[0].periodEnd,on.periodEnd);
    assert.equal(plans[1].renewal.state,"on");
    assert.equal(report([{...a,documents:[on,{...off,sent:on.sent}]}])[0].renewal.state,"conflict");
  });

  it("never treats an invoice delayed by three weeks as an exact match", () => {
    const {pay,report} = setup();
    pay("later");
    const old = {...receipt,sent:"2026-08-20"};
    assert.equal(report([{...item,documents:[old]}])[0].documents[0].match,"unmatched");
    assert.equal(report([{...item,documents:[{...old,kind:"invoice"}]}])[0].documents[0].match,"review_late");
  });

  it("rejects raw mail, impossible dates, contradictory IDs and cadence on partial charges", () => {
    const check = (d:object) => reconcileEmailEvidence([{...item,documents:[receipt,{...receipt,...d}]}],[],null,asOf);
    for(const d of [{body:"private"},{sent:"2026-02-29"},{sent:"2026-09-21"},
      {ref:"adjust",kind:"adjustment",cadence:"yearly"},{billed:{amount:-5,currency:"EUR"}},
      {periodEnd:"2026-10-12"},{ref:"on",autoRenew:"off",renewOn:"2026-10-01"}]) {
      assert.throws(()=>check(d));
    }
  });

  it("does not match brand substrings in evidence or bank names", () => {
    const {pay,report} = setup();
    pay("other",{merchant:"Not OpenAI Store"});
    assert.equal(report([{...item,merchant:"Fake OpenAI"}])[0].documents[0].match,"unmatched");
    assert.equal(report()[0].documents[0].match,"review_alias");
  });

  it("distinguishes a proposed renewal date from auto-renewal and outdated notices", () => {
    const {report} = setup();
    const notice = {kind:"notice" as const, ref:"n",sent:"2026-09-10",renewOn:"2026-10-10"};
    assert.equal(report([{...item,documents:[notice]}])[0].renewal.state,"scheduled");
    const old = {...notice,renewOn:undefined,autoRenew:"on" as const,periodEnd:"2026-09-14"};
    assert.equal(report([{...item,documents:[old]}])[0].renewal.state,"outdated");
    const off = {...notice,ref:"m",autoRenew:"off" as const,renewOn:undefined};
    assert.equal(report([{...item,documents:[off,notice]}])[0].renewal.state,"conflict");
  });

  it("does not assign a later cycle to an old unpaid invoice", () => {
    const {pay,report} = setup();
    pay("next");
    const old = {...receipt,kind:"invoice" as const,sent:"2026-08-10",periodEnd:"2026-09-10"};
    assert.equal(report([{...item,documents:[old]}])[0].documents[0].match,"unmatched");
    const fresh = {...receipt,kind:"invoice" as const};
    assert.equal(report([{...item,documents:[fresh]}])[0].documents[0].match,"review_invoice");
  });

  it("uses only refunds booked by the date of the requested report", () => {
    const {pay, report} = setup();
    pay("order");
    pay("later-refund", {amount:50, date:"2026-09-21"});
    assert.equal(report()[0].documents[0].match, "matched");
  });

  it("does not suppress the other card's charge when only the newer card got refunded", () => {
    const {pay, report} = setup();
    const card = (accountId: string) => report([item], "personal", accountId)[0].documents[0].match;
    pay("first", {date:"2026-09-09"});
    pay("second", {accountId:"acc_ron_2"});
    pay("refund", {amount:50, accountId:"acc_ron_2", date:"2026-09-11"});
    assert.equal(card("acc_eur"), "matched");
    assert.equal(card("acc_ron_2"), "unmatched");
  });

  it("uses the nearest equal charge on the same account and consumes each refund once", () => {
    const {pay, report} = setup();
    pay("prev", {date:"2026-08-10"});
    pay("current");
    pay("refund", {amount:50, date:"2026-09-11"});
    const old = {...receipt, sent:"2026-08-10", ref:"old"};
    const docs = report([{...item, documents:[old, receipt]}])[0].documents;
    assert.deepEqual(docs.map(d => d.match), ["matched", "unmatched"]);
  });

  it("a delayed receipt does not re-enable a cancelled plan", () => {
    const {report} = setup();
    const delayed = {...receipt, chargedOn:"2026-09-08", autoRenew:"on" as const};
    const cancel = {ref:"no", kind:"notice" as const, sent:"2026-09-09", autoRenew:"off" as const};
    for (const documents of [[cancel, delayed], [delayed, cancel]]) {
      const result = report([{...item, documents}])[0].renewal;
      assert.equal(result.state, "off");
      assert.deepEqual(result.sources, ["no"]);
    }
  });

  it("respects ignored plans on other cards but not unrelated price tiers", () => {
    const {db,fx,pay,report} = setup();
    pay("first", {date:"2026-07-10"});
    pay("second", {date:"2026-08-10"});
    refreshSubscriptions(db,fx,"RON",{asOfDate:"2026-08-12"});
    const id = listSubscriptions(db,fx,"RON",{asOfDate:"2026-08-12"}).subscriptions[0].id;
    reviewSubscription(db,{id,action:"ignore"});
    pay("later", {accountId:"acc_ron_2"});
    pay("other", {accountId:"acc_ron_2", amount:-90});
    const more = {...receipt, ref:"price2", billed:{amount:90,currency:"EUR"}};
    const docs = report([{...item, documents:[receipt,more]}])[0].documents;
    assert.equal(docs.find(d => d.ref === receipt.ref)?.match, "unmatched");
    assert.equal(docs.find(d => d.ref === more.ref)?.match, "matched");
  });

  it("reuses a legacy price-only candidate on monthly evidence without losing notes or duplicating the charge", () => {
    const {db,fx,pay,report} = setup();
    pay("first", {date:"2026-08-10",description:"Annual plan"});
    const refresh = () => refreshSubscriptions(db,fx,"RON",{asOfDate:asOf});
    const list = () => listSubscriptions(db,fx,"RON",{asOfDate:asOf}).subscriptions;
    refresh();
    const id = list()[0].id;
    reviewSubscription(db,{id,action:"set_note",note:"demo"});
    db.run("UPDATE transactions SET description='OpenAI' WHERE id='first'");
    assert.equal(list().length,0);
    refresh();
    assert.equal(listFinancialAlerts(db,{kind:"new_subscription"}).length,0);
    pay("next");
    refresh();
    refresh();
    assert.deepEqual(list().map(s=>[s.id,s.cadence,s.occurrences,s.userNote,s.status]),
      [[id,"monthly",2,"demo","pending_confirmation"]]);
    const d = report()[0].documents[0];
    assert.ok("bank" in d && d.bank?.subscriptionId === id);
    const alerts = listFinancialAlerts(db,{kind:"new_subscription"});
    assert.equal(alerts.length,1);
    assert.match(alerts[0].title,/monthly/);
  });

  it("never reclassifies a user-confirmed annual payment after a bank label changes", () => {
    const {db,fx,pay} = setup();
    const refresh = () => refreshSubscriptions(db,fx,"RON",{asOfDate:asOf});
    const list = () => listSubscriptions(db,fx,"RON",{asOfDate:asOf}).subscriptions;
    pay("first", {date:"2026-08-10",description:"Annual plan"});
    refresh();
    const id = list()[0].id;
    reviewSubscription(db,{id,action:"confirm"});
    db.run("UPDATE transactions SET description='OpenAI' WHERE id='first'");
    pay("next");
    refresh();
    assert.deepEqual(list().map(s=>[s.id,s.cadence,s.status]), [[id,"yearly","active"]]);
  });

  it("enforces the MCP entity lock even with another requested entity and has zero writes", async () => {
    const {db,fx,pay} = setup();
    const biz = createEntity(db,{name:"Demo Business",kind:"business",country:"RO",currency:"RON"});
    db.run("UPDATE accounts SET entity_id=? WHERE id='acc_eur'",[biz.id]);
    pay("business-only");
    const server = createBankMcpServer({db,fx,config:{baseCurrency:"RON"}} as BankMcpContext,
      {transport:"stdio",scope:"read_only",entityScope:"personal"});
    const client = new Client({name:"test",version:"1"});
    const [a,b]=InMemoryTransport.createLinkedPair();
    db.run("PRAGMA query_only=ON");
    try {
      await server.connect(b);
      await client.connect(a);
      const out = await client.callTool({name:"list_subscriptions",arguments:{entity:biz.id,emailEvidence:[item]}});
      assert.ok(!out.isError);
      const r = JSON.parse((out.content as {text:string}[])[0].text);
      assert.equal(r.emailReview.plans[0].documents[0].match,"unmatched");
    } finally { await client.close(); await server.close(); db.close(); }
  });
});

describe("Subscription evidence and continuity across billing changes", () => {
  function fixture() {
    const db = new BankDatabase(":memory:");
    seedBaseFixtures(db);
    const fx = new FxRateService(db, false);
    const pay = (
      merchant: string,
      date: string,
      amount: number,
      accountId = "acc_eur",
      description = merchant
    ) =>
      insertTx(db, {
        id: merchant + date + accountId,
        accountId,
        date,
        amount: -amount,
        merchant,
        description,
        currency: accountId === "acc_eur" ? "EUR" : "RON",
      });
    const sync = (asOfDate = "2026-12-20") => refreshSubscriptions(db, fx, "RON", { asOfDate });
    const list = (asOfDate = "2026-12-20") => listSubscriptions(db, fx, "RON", { asOfDate }).subscriptions;
    return { db, fx, pay, sync, list };
  }

  it("rejects physical terminals, fuel and cafes and requires trial evidence even without a category", () => {
    const { db, pay, sync, list } = fixture();
    for (const shop of [
      "Shell UK",
      "Jet",
      "Total Station",
      "TOTAL",
      "Master Diesel",
      "Buna Caffè",
      "Best Burgers",
      "Chicken Spot",
      "Local Market BF1 C2",
      "Example SRL Bucuresti",
      "BP 112",
    ]) {
      pay(shop, "2026-09-10", 1);
      pay(shop, "2026-10-10", 9);
      pay(shop, "2026-11-10", 10);
      pay(shop, "2026-12-10", 12);
    }
    pay("Unknown Shop", "2026-12-01", 1);
    pay("Unknown Shop", "2026-12-15", 10);
    pay("Linear", "2026-12-01", 1);
    pay("Linear", "2026-12-15", 10);
    pay("JetBrains", "2026-12-01", 1);
    pay("JetBrains", "2026-12-15", 20);
    sync();
    sync();
    assert.deepEqual(
      list()
        .map((s) => s.merchantKey)
        .sort(),
      ["jetbrains", "linear"]
    );
    assert.equal(listFinancialAlerts(db, { kind: "trial_converted" }).length, 2);
    assert.equal(listFinancialAlerts(db, { kind: "price_increase" }).length, 0);
    db.close();
  });

  it("avoids backfilled trial warnings and closes stale price and conversion alerts while retaining reviews", () => {
    const { db, pay, sync, list } = fixture();
    pay("Linear", "2026-01-02", 1);
    pay("Linear", "2026-01-16", 10);
    pay("Netflix", "2026-03-05", 10);
    pay("Netflix", "2026-04-05", 10);
    pay("Netflix", "2026-05-05", 15);
    sync("2026-05-10");
    assert.equal(listFinancialAlerts(db, { kind: "trial_converted" }).length, 0);
    assert.equal(listFinancialAlerts(db, { kind: "price_increase" }).length, 1);
    pay("Notion", "2026-05-01", 1);
    pay("Notion", "2026-05-16", 20);
    sync("2026-05-18");
    assert.equal(listFinancialAlerts(db, { kind: "trial_converted" }).length, 1);
    sync();
    sync();
    assert.equal(listFinancialAlerts(db, { kind: "price_increase" }).length, 0);
    assert.equal(listFinancialAlerts(db, { kind: "trial_converted" }).length, 0);
    assert.equal(list().filter((s) => s.status === "possibly_cancelled").length, 3);
    db.close();
  });

  it("accepts an isolated 38-day shift in a long monthly plan without accepting sparse schedules", () => {
    const { db, pay, sync, list } = fixture();
    for (let i = 0; i < 15; i++) {
      const month = new Date(Date.UTC(2025, 9 + i, 1)).toISOString().slice(0, 7);
      pay("Account Plan", month + (i < 8 ? "-09" : "-16"), 3);
    }
    for (const date of ["2026-08-09", "2026-09-16", "2026-10-28", "2026-12-12"]) pay("Irregular", date, 3);
    sync();
    const [plan] = list();
    assert.equal(list().length, 1);
    assert.equal(plan.cadence, "monthly");
    assert.equal(plan.occurrences, 15);
    assert.equal(plan.nextExpectedDate, "2027-01-16");
    db.close();
  });

  it("recognizes a stable monthly run after old gaps without reviving an irregular or interrupted series", () => {
    const { db, pay, sync, list } = fixture();
    const dates = ["2025-01-03", "2025-05-04", "2025-07-04", "2026-03-03", "2026-04-03",
      "2026-05-03", "2026-06-03", "2026-07-03", "2026-08-03", "2026-09-10", "2026-10-10",
      "2026-11-10", "2026-12-10"];
    for (const date of dates) {
      pay("Account Plan", date, 4);
      pay("Frequent Shop", date, 4);
      if (date < "2026-10-01" || date === "2026-12-10") pay("Interrupted", date, 4);
    }
    pay("Frequent Shop", "2026-07-15", 4);
    db.run("UPDATE transactions SET category='Subscriptions & Software'");
    sync();
    const [plan] = list();
    assert.equal(list().length, 1);
    assert.equal(plan.merchantKey, "account plan");
    assert.equal(plan.cadence, "monthly");
    assert.equal(plan.status, "active");
    assert.equal(plan.occurrences, dates.length);
    assert.equal(plan.nextExpectedDate, "2027-01-10");
    sync();
    assert.deepEqual(list().map(s => s.id), [plan.id]);
    db.close();
  });

  it("recovers a known monthly subscription after a missed cycle and a 30% converted price change", () => {
    const { db, pay, sync, list } = fixture();
    for (const month of ["07", "08", "09"]) pay("Hetzner", "2026-" + month + "-08", 10);
    sync("2026-10-25");
    const old = list("2026-10-25")[0];
    assert.equal(old.status, "possibly_cancelled");
    pay("Hetzner", "2026-11-08", 65, "acc_ron");
    pay("Hetzner", "2026-12-08", 66, "acc_ron");
    assert.equal(sync().cardSwitches, 1);
    sync();
    const [plan] = list();
    assert.equal(list().length, 1);
    assert.equal(plan.id, old.id);
    assert.equal(plan.status, "active");
    assert.equal(plan.occurrences, 5);
    assert.equal(plan.currency, "RON");
    assert.equal(plan.amountNative, 66);
    assert.equal(plan.nextExpectedDate, "2027-01-08");
    const view = getSurvivalView(db, new FxRateService(db, false), "RON", { asOfDate: "2026-12-20" });
    assert.equal(view.monthlyCosts.currentMonthlySpendBase, 66);
    assert.equal(listFinancialAlerts(db, { kind: "price_increase" }).length, 0);
    assert.equal(listFinancialAlerts(db, { kind: "duplicate_service" }).length, 0);
    db.close();
  });

  it("finds a card switch that was imported after a monthly reminder rolled forward", () => {
    const { db, pay, sync, list } = fixture();
    pay("Vodafone", "2026-09-10", 10);
    pay("Vodafone", "2026-10-10", 10);
    sync("2026-11-25");
    const id = list()[0].id;
    reviewSubscription(db, { id, action: "reactivate", note: "Keep" });
    // Reactivation advances the reminder past the missing bank statement.
    db.run("UPDATE subscriptions SET next_expected_date='2027-01-10' WHERE id=?", [id]);
    pay("Vodafone", "2026-11-30", 42, "acc_ron");
    assert.equal(sync().cardSwitches, 1);
    assert.equal(sync().cardSwitches, 0);
    assert.deepEqual(list().map(s => [s.id, s.status, s.userNote, s.occurrences, s.currency, s.nextExpectedDate]),
      [[id, "active", "Keep", 3, "RON", "2026-12-30"]]);
    db.close();
  });

  it("attaches a final payment on another card on the first import even with unrelated older charges", () => {
    const { db, pay, sync, list } = fixture();
    pay("Vodafone", "2026-02-01", 2, "acc_ron_2");
    pay("Vodafone", "2026-09-10", 10);
    pay("Vodafone", "2026-10-10", 10);
    pay("Vodafone", "2026-11-30", 42, "acc_ron");
    sync();
    const plans = list();
    assert.equal(plans.length, 1);
    assert.equal(plans[0].occurrences, 3);
    assert.equal(plans[0].accountId, "acc_ron");
    assert.equal(plans[0].currency, "RON");
    assert.equal(plans[0].lastChargeDate, "2026-11-30");
    sync();
    assert.deepEqual(list(), plans);
    db.close();
  });

  it("keeps the normal grace period for new payments near an advanced reminder", () => {
    const { db, pay, sync, list } = fixture();
    pay("Vodafone", "2026-03-10", 10);
    pay("Vodafone", "2026-04-10", 10);
    sync("2026-11-25");
    const id = list()[0].id;
    reviewSubscription(db, { id, action: "reactivate" });
    db.run("UPDATE subscriptions SET next_expected_date='2026-12-10' WHERE id=?", [id]);
    pay("Vodafone", "2026-12-08", 42, "acc_ron");
    assert.equal(sync().cardSwitches, 1);
    assert.equal(list()[0].lastChargeDate, "2026-12-08");
    db.close();
  });

  it("uses the last card's amount and date in the initial subscription alert", () => {
    const { db, pay, sync } = fixture();
    pay("Vodafone", "2026-02-01", 2, "acc_ron_2");
    for (const month of ["08", "09", "10"]) pay("Vodafone", "2026-" + month + "-10", 10);
    pay("Vodafone", "2026-11-10", 42, "acc_ron");
    sync("2026-11-11");
    const [alert] = listFinancialAlerts(db, { kind: "new_subscription" });
    assert.match(alert.message, /42\.00 RON/);
    assert.match(alert.message, /2026-12-10/);
    db.close();
  });

  it("links alternating monthly cards on backfill and after successive switches", () => {
    const { db, pay, sync, list } = fixture();
    pay("Vodafone", "2026-07-12", 10);
    pay("Vodafone", "2026-08-12", 55, "acc_ron");
    pay("Vodafone", "2026-09-12", 11);
    pay("Vodafone", "2026-10-12", 58, "acc_ron");
    sync("2026-10-14");
    const initial = list("2026-10-14");
    assert.equal(initial.length, 1);
    assert.equal(initial[0].occurrences, 4);
    pay("Vodafone", "2026-11-12", 12);
    pay("Vodafone", "2026-12-12", 60, "acc_ron");
    sync();
    sync();
    assert.equal(list().length, 1);
    assert.equal(list()[0].id, initial[0].id);
    assert.equal(list()[0].occurrences, 6);
    assert.equal(list()[0].accountId, "acc_ron");
    assert.equal(listFinancialAlerts(db, { kind: "duplicate_service" }).length, 0);
    db.close();
  });

  it("keeps overlapping or ambiguous plans independent and does not infer a 3-cycle recovery", () => {
    const { db, pay, sync, list } = fixture();
    for (const month of ["05", "06", "07"]) pay("OpenAI", "2026-" + month + "-10", 10);
    sync("2026-08-25");
    pay("OpenAI", "2026-11-10", 60, "acc_ron");
    pay("OpenAI", "2026-12-10", 60, "acc_ron");
    for (const month of ["10", "11", "12"]) {
      pay("Spotify", "2026-" + month + "-02", 10);
      pay("Spotify", "2026-" + month + "-03", 50, "acc_ron");
    }
    sync();
    sync();
    assert.equal(list().filter((s) => s.merchantKey === "openai").length, 2);
    assert.equal(list().filter((s) => s.merchantKey === "spotify").length, 2);
    assert.equal(listFinancialAlerts(db, { kind: "duplicate_service" }).length, 1);
    db.close();
  });

  it("does not mistake an add-on just before the regular renewal for a price change", () => {
    const { db, pay, sync, list } = fixture();
    for (const month of ["08", "09", "10"]) pay("GitHub", "2026-" + month + "-10", 10);
    sync("2026-10-12");
    pay("GitHub", "2026-11-06", 20);
    pay("GitHub", "2026-11-10", 10);
    sync("2026-11-12");
    assert.equal(list("2026-11-12")[0].amountNative, 10);
    assert.equal(listFinancialAlerts(db, { kind: "price_increase" }).length, 0);
    db.close();
  });

  it("retains a legacy guess's notes while changing both account and price currency together", () => {
    const { db, pay, sync, list } = fixture();
    pay("Notion", "2026-10-10", 10);
    db.run(`INSERT INTO subscriptions(id,account_id,merchant_clean,merchant_key,amount_native,currency,
      cadence,status,detection_reason,user_note,created_at,updated_at)
      VALUES('guess','acc_eur','Notion','notion',10,'EUR','yearly','pending_confirmation',
        'single_possible_annual','keep','','')`);
    db.run(`INSERT INTO subscription_transactions SELECT 'guess',id,10,booking_date FROM transactions`);
    pay("Notion", "2026-11-10", 50, "acc_ron");
    pay("Notion", "2026-12-10", 51, "acc_ron");
    sync();
    sync();
    assert.equal(list().length, 1);
    const plan = list()[0];
    assert.deepEqual(
      [plan.id, plan.accountId, plan.amountNative, plan.currency, plan.userNote],
      ["guess", "acc_ron", 51, "RON", "keep"]
    );
    db.close();
  });

  it("does not combine competing target cards or an ignored price tier into an existing plan", () => {
    const { db, pay, sync, list } = fixture();
    for (const month of ["08", "09", "10"]) pay("Adobe", "2026-" + month + "-10", 10);
    sync("2026-10-15");
    pay("Adobe", "2026-11-10", 50, "acc_ron");
    pay("Adobe", "2026-11-12", 52, "acc_ron_2");
    assert.equal(sync("2026-11-15").cardSwitches, 0);
    assert.equal(list("2026-11-15")[0].accountId, "acc_eur");
    reviewSubscription(db, { id: list("2026-11-15")[0].id, action: "ignore" });
    pay("Adobe", "2026-12-10", 10);
    sync();
    assert.equal(list().length, 0);
    db.close();
  });

  it("suppresses previously detected retail trials without discarding user confirmations", () => {
    const { db, pay, sync, list } = fixture();
    pay("Linear", "2026-12-01", 1);
    pay("Linear", "2026-12-15", 10);
    sync();
    const id = list()[0].id;
    db.run(
      "UPDATE transactions SET merchant_name='Shell',cleaned_merchant='Shell',merchant_key='shell',description='Shell'"
    );
    db.run("UPDATE subscriptions SET merchant_clean='Shell',merchant_key='shell'");
    assert.equal(list().length, 0);
    sync();
    sync();
    assert.equal(listFinancialAlerts(db, { kind: "trial_converted" }).length, 0);
    reviewSubscription(db, { id, action: "confirm" });
    sync();
    assert.equal(list()[0].status, "active");
    db.close();
  });

  it("restores the original account and currency after the new card charge is removed", () => {
    for (const remove of ["delete", "reclassify"]) {
      const { db, pay, sync, list } = fixture();
      for (const month of ["08", "09", "10"]) pay("Notion", "2026-" + month + "-10", 10);
      pay("Notion", "2026-11-10", 55, "acc_ron");
      sync("2026-11-12");
      assert.equal(list("2026-11-12")[0].currency, "RON");
      if (remove === "delete") {
        db.run("DELETE FROM accounts WHERE id='acc_ron'");
        reconcileSubscriptionsAfterDelete(db);
      } else {
        db.run("UPDATE transactions SET is_internal_transfer=1 WHERE account_id='acc_ron'");
        sync("2026-11-12");
      }
      const plan = list("2026-11-12")[0];
      assert.deepEqual(
        [plan.accountId, plan.amountNative, plan.currency, plan.occurrences],
        ["acc_eur", 10, "EUR", 3]
      );
      db.close();
    }
  });
});
