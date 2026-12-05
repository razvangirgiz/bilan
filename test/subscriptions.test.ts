import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BankDatabase } from "../src/db/database.js";
import { listFinancialAlerts } from "../src/engine/alerts.js";
import { detectRecurringExpenses } from "../src/engine/analytics.js";
import { createEntity, deleteEntity } from "../src/engine/entities.js";
import { normalizeMerchant } from "../src/engine/merchants.js";
import {
  addTrial,
  getSubscriptionTotal,
  getUpcomingCharges,
  listRenewals,
  listSubscriptions,
  purgeOrphanDetectedSubscriptions,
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
