import crypto from "node:crypto";
import type { AccountRow, ConnectionRow } from "../db/database.js";

export interface AvailableBank {
  name: string;
  country: string;
  logo?: string;
  maxConsentSeconds: number;
  psuTypes: string[];
}

export const ACCOUNT_TYPES = [
  "checking",
  "cash",
  "pocket",
  "savings",
  "investment",
  "card",
  "loan",
  "other",
] as const;

export type AccountType = (typeof ACCOUNT_TYPES)[number];

export interface NormalizedAccount {
  ibanFingerprint?: string | null;
  externalId: string;
  identificationHash?: string | null;
  bankName: string;
  defaultAlias: string;
  accountType: AccountType;
  ibanLast4: string | null;
  currency: string;
  /** `null` means provider returned no balance snapshot (preserve existing stored balance). */
  balance: number | null;
  availableBalance: number | null;
}

export interface NormalizedTransaction {
  party?: import("./party.js").Party;
  externalId: string | null;
  bookingDate: string; // YYYY-MM-DD
  valueDate: string | null;
  amount: number; // signed: negative = debit/expense, positive = credit/income
  currency: string;
  merchantName: string | null;
  description: string | null;
  status: "booked" | "pending";
}

export interface BankProvider {
  readonly name: string;
  fetchAccounts(connection: ConnectionRow): Promise<NormalizedAccount[]>;
  fetchTransactions(
    connection: ConnectionRow,
    account: AccountRow,
    dateFrom: string,
    dateTo?: string,
    /** Report a shorter bank-approved window before reconciling vanished pending rows. */
    onRangeStart?: (actualFrom: string) => void
  ): Promise<NormalizedTransaction[]>;
}

/**
 * Generates a deterministic, idempotent local transaction ID so re-syncing
 * never creates duplicate transactions even if a bank omits `transaction_id`,
 * while preserving genuine identical same-day payments via `occurrenceIndex`.
 */
export function buildDeterministicTxId(
  accountId: string,
  tx: NormalizedTransaction,
  occurrenceIndex = 0
): string {
  const cleanExternalId = tx.externalId?.trim();
  if (cleanExternalId) {
    return `${accountId}::${cleanExternalId}`;
  }
  const parts = [
    accountId,
    tx.bookingDate,
    tx.amount.toFixed(2),
    tx.currency.toUpperCase(),
    (tx.merchantName ?? "").trim().toLowerCase(),
    (tx.description ?? "").trim().toLowerCase(),
  ];
  if (occurrenceIndex > 0) {
    parts.push(`#${occurrenceIndex}`);
  }
  const fingerprint = parts.join("|");
  const hash = crypto.createHash("sha256").update(fingerprint).digest("hex").slice(0, 20);
  return `${accountId}::h_${hash}`;
}
