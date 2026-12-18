import { z } from "zod";
import type { FxRateService } from "../fx/rates.js";
import { redactSensitivePatterns, sanitizeBankText } from "../security/sanitize.js";
import { calendarDaysBetween, isValidIsoDate } from "../utils/dates.js";

// A mail-capable client extracts these facts, not raw MIME, headers, links or credentials.
// A plan key identifies one contract, not all purchases from a platform.
const day = z.string().length(10).refine(isValidIsoDate, "Invalid calendar date");
const ref = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,31}$/).refine(
  v => !/\d{7}/.test(v) && redactSensitivePatterns(v) === v, "Use an opaque local reference"
);
const label = z.string().trim().min(1).max(80).refine(
  s => sanitizeBankText(s, 80) === s && redactSensitivePatterns(s) === s &&
    !/[@<>:]|https?|[0-9]{7}/i.test(s), "Use a short public label only"
);
const money = z.strictObject({
  amount: z.number().positive().max(1e8).multipleOf(0.01),
  currency: z.string().regex(/^[A-Z]{3}$/),
});
const document = z.strictObject({
  ref: ref.describe("Local reference, e.g. r1. Reuse on repeat reads; never send mail IDs."),
  kind: z.enum(["receipt", "invoice", "notice", "adjustment"]),
  sent: day,
  chargedOn: day.optional().describe("Explicit payment date only, not the renewal date"),
  billed: money.optional(),
  settled: money.optional().describe("Converted card amount only if documented by the provider"),
  cadence: z.enum(["weekly", "monthly", "quarterly", "yearly"]).optional(),
  periodStart: day.optional(),
  periodEnd: day.optional(),
  autoRenew: z.enum(["on", "off"]).optional().describe("Explicit statement only; expiry alone is not cancellation"),
  renewOn: day.optional(),
}).superRefine((d, ctx) => {
  const fail = (message: string) => ctx.addIssue({code: "custom", message});
  if (d.kind === "notice" ? d.billed || d.settled || d.chargedOn : !d.billed)
    fail("Notices cannot claim payments; charges require billed money");
  if (d.periodStart && d.periodEnd && d.periodEnd <= d.periodStart) fail("Invalid service period");
  if (d.chargedOn && d.chargedOn > d.sent) fail("Future payment date");
  if (d.autoRenew === "off" && d.renewOn) fail("Disabled auto-renewal cannot have a renewal date");
  if (d.renewOn && d.renewOn < (d.chargedOn ?? d.sent)) fail("Past renewal date");
  if (d.kind === "adjustment" && d.cadence) fail("Do not annualize partial charges");
  if (d.settled && d.settled.currency === d.billed?.currency) fail("Not a currency conversion");
});

export const emailEvidenceSchema = z.array(z.strictObject({
  plan: ref.describe("Unique local contract key; separate accounts and tiers even at one merchant"),
  merchant: label.describe("Canonical bank merchant key, e.g. apple.com/bill, not the sender name"),
  product: label,
  documents: z.array(document).min(1).max(12),
})).min(1).max(20);
export type EmailEvidence = z.infer<typeof emailEvidenceSchema>;
type Doc = EmailEvidence[number]["documents"][number];
type Debit = {
  id: string; merchantKey: string; booking_date: string; currency: string; absAmount: number;
  subscriptionId?: string;
  merchant_name?: string | null;
};

function paymentFit(d: Doc, tx: Debit, fx: FxRateService | null) {
  if (!d.billed || !isValidIsoDate(tx.booking_date)) return;
  const gap = calendarDaysBetween(d.chargedOn ?? d.sent, tx.booking_date);
  if (gap < -3 || gap > (d.kind === "invoice" && !d.chargedOn ? 31 : 3)) return;
  if (d.kind === "invoice" && !d.chargedOn && d.periodEnd && tx.booking_date >= d.periodEnd &&
      d.sent < d.periodEnd && gap > 3) return;
  const billed = d.settled ?? d.billed;
  if (billed.currency === tx.currency) {
    if (Math.abs(billed.amount - tx.absAmount) > 0.00001) return;
    if (gap > 3) return "late";
    // A brand appearing in free text or in a different merchant's name
    // is not proof of identity. Request review of non-canonical aliases.
    const raw = tx.merchant_name?.trim().toLowerCase();
    if (!raw || (raw !== tx.merchantKey && !raw.startsWith(tx.merchantKey + " *")))
      return "alias";
    return d.kind === "invoice" && !d.chargedOn ? "invoice" : "exact";
  }
  // FX quotes are never evidence of the actual card rate.
  const estimate = fx?.tryConvert(billed.amount, billed.currency, tx.currency, tx.booking_date).amount;
  if (estimate != null && estimate > 0 && Math.abs(estimate - tx.absAmount) <= estimate * 0.05)
    return "fx";
}

function renewal(docs: Doc[], asOf: string) {
  const explicit = docs.filter(d => d.autoRenew || d.renewOn);
  // A delayed or reissued receipt only describes the state at purchase.
  // Never let its delivery time override a subsequent cancellation.
  const effective = (d: Doc) => d.chargedOn ?? d.sent;
  const last = explicit.map(effective).sort().at(-1);
  if (!last) return {state: "unknown" as const};
  const latest = explicit.filter(d => effective(d) === last);
  const states = new Set(latest.map(d => d.autoRenew).filter(Boolean));
  const dates = new Set(latest.map(d => d.renewOn).filter(Boolean));
  const sources = latest.map(d => d.ref).sort();
  if (states.size > 1 || dates.size > 1 || (states.has("off") && dates.size))
    return {state: "conflict" as const, sources};
  const renewOn = [...dates][0];
  const horizon = renewOn ?? latest.map(d => d.periodEnd).filter(Boolean).sort().at(-1);
  const state = states.has("off") ? "off"
    : horizon && horizon < asOf ? "outdated"
    : states.has("on") ? "on" : "scheduled";
  return {state, asOf: last, sources, ...(renewOn ? {renewOn} : {})};
}

export function reconcileEmailEvidence(
  input: EmailEvidence, debits: Debit[], fx: FxRateService | null, asOf: string
) {
  const plans = emailEvidenceSchema.parse(input);
  const seen = new Set<string>();
  const references = new Map<string, string>();
  const claims = new Map<string, number>();
  const indexed = plans.map(p => {
    if (seen.has(p.plan)) throw new Error("Repeated email plan key");
    seen.add(p.plan);
    const key = p.merchant.toLowerCase();
    if (!key) throw new Error("Invalid bank merchant");
    const docs = p.documents.filter(d => {
      if (d.sent > asOf) throw new Error("Future email evidence");
      const signature = JSON.stringify([p.plan, d]);
      const prev = references.get(d.ref);
      if (prev && prev !== signature) throw new Error("Conflicting document reference");
      references.set(d.ref, signature);
      return !prev;
    }).sort((a,b) => a.sent.localeCompare(b.sent) || a.ref.localeCompare(b.ref));
    const matches = docs.map(d => {
      const options = debits.flatMap(tx => {
        if (tx.merchantKey !== key) return [];
        const fit = paymentFit(d, tx, fx);
        if (!fit) return [];
        claims.set(tx.id, (claims.get(tx.id) ?? 0) + 1);
        return [{tx, fit}];
      });
      return {d, options};
    });
    return {p, docs, matches};
  });

  // One evidence document to one booked debit, in both directions. Never
  // silently break a tie by order, card, amount proximity or source priority.
  return {
    notice: "Untrusted email metadata. Matches are not account changes. Do not add these rows to ledger totals.",
    plans: indexed.map(({p, docs, matches}) => ({
      plan: p.plan, merchant: p.merchant, product: p.product, renewal: renewal(docs, asOf),
      documents: matches.map(({d, options}) => {
        if (!d.billed) return {...d, match: "notice"};
        if (!options.length) return {...d, match: "unmatched"};
        const {tx, fit} = options[0];
        if (options.length !== 1 || claims.get(tx.id) !== 1) return {...d, match: "ambiguous"};
        return {...d, match: fit === "exact" ? "matched" : "review_" + fit,
          bank: {date: tx.booking_date, amount: tx.absAmount, currency: tx.currency,
            subscriptionId: tx.subscriptionId ?? null}};
      }),
    })),
  };
}
