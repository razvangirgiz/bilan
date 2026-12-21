import { partyFromBank } from "./party.js";
import { setTimeout as delay } from "node:timers/promises";
import { enableBankingTimeoutMs } from "../config.js";
import crypto from "node:crypto";
import fs from "node:fs";
import type { AccountRow, ConnectionRow } from "../db/database.js";
import { extractLast4, sanitizeBankText } from "../security/sanitize.js";
import { addDaysLocal, formatLocalDate, isValidIsoDate } from "../utils/dates.js";
import type {
  AvailableBank,
  BankProvider,
  NormalizedAccount,
  NormalizedTransaction,
} from "./types.js";

export interface EnableBankingConfig {
  appId: string;
  privateKeyPath: string;
  redirectUri: string;
  apiBaseUrl: string;
  timeoutMs?: number;
}

interface EbAspsp {
  name: string;
  country: string;
  logo?: string;
  maximum_consent_validity?: number;
  psu_types?: string[];
}

export interface EbAccountObj {
  uid: string;
  identification_hash?: string | null;
  iban_last4?: string | null;
  account_id?: {
    iban?: string;
    other?: { identification?: string };
  };
  all_account_ids?: Array<{ identification?: string; scheme_name?: string }>;
  currency?: string;
  name?: string;
  details?: string;
  product?: string;
  cash_account_type?: string;
}

export interface SanitizedEbAccountMeta {
  uid: string;
  identification_hash: string | null;
  iban_last4: string | null;
  iban_fingerprint?: string | null;
  currency?: string;
  cash_account_type?: string;
  details?: string;
  product?: string;
}

interface EbSessionResponse {
  session_id?: string;
  accounts?: Array<EbAccountObj | string>;
  accounts_data?: Array<{ uid: string; identification_hash?: string }>;
  aspsp?: { name?: string; country?: string };
  access?: { valid_until?: string };
}

interface EbBalance {
  name?: string;
  balance_amount?: { amount?: string; currency?: string };
  balance_type?: string;
  credit_debit_indicator?: string;
}

interface EbTransaction {
  transaction_id?: string;
  entry_reference?: string;
  booking_date?: string;
  value_date?: string;
  transaction_date?: string;
  transaction_amount?: { amount?: string; currency?: string };
  credit_debit_indicator?: string;
  status?: string;
  creditor_account?: { iban?: string };
  debtor_account?: { iban?: string };
  creditor_agent?: { bic_fi?: string };
  debtor_agent?: { bic_fi?: string };
  creditor?: { name?: string };
  creditor_name?: string;
  debtor?: { name?: string };
  debtor_name?: string;
  remittance_information?: string[] | string | { unstructured?: string[] | string };
  note?: string;
}

function base64Url(input: Buffer | string): string {
  const buf = typeof input === "string" ? Buffer.from(input, "utf8") : input;
  return buf
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function mapAccountType(
  cashType?: string,
  labelHint?: string | null
): NormalizedAccount["accountType"] {
  const code = (cashType ?? "").toUpperCase();
  const hint = (labelHint ?? "").trim();

  if (code === "CARD" || code === "CRDT") return "card";
  if (code === "LOAN") return "loan";

  if (hint) {
    if (/\b(?:invest|trading|etf|crypto|stocks?|broker|portofoli)\b/i.test(hint)) {
      return "investment";
    }
    if (/\b(?:loan|debt|mortgage|credit\s*line|ipotec)\b/i.test(hint)) {
      return "loan";
    }
  }

  if (code === "SVGS") {
    if (
      hint &&
      !/\b(?:economi|savings?|vault|depozit|deposit|rezerv|emergency|fond)\b/i.test(hint)
    ) {
      // Named bank pockets (e.g. Revolut Pockets for bills, loans, goals) default to 'pocket'
      return "pocket";
    }
    return "savings";
  }

  switch (code) {
    case "CACC":
    case "TRAN":
    case "CASH":
      return "checking";
    default:
      return "checking";
  }
}

function normalizeCurrencyCode(raw: string | undefined | null, fallback = "EUR"): string {
  const clean = (raw ?? "").trim().toUpperCase();
  if (/^[A-Z]{3}$/.test(clean)) return clean;
  return fallback;
}

function parseRemittanceInfo(raw: EbTransaction["remittance_information"]): string | null {
  if (!raw) return null;
  if (typeof raw === "string") return sanitizeBankText(raw);
  if (Array.isArray(raw)) return sanitizeBankText(raw.filter(Boolean).join(" | "));
  if (typeof raw === "object" && "unstructured" in raw && raw.unstructured) {
    if (Array.isArray(raw.unstructured)) {
      return sanitizeBankText(raw.unstructured.filter(Boolean).join(" | "));
    }
    return sanitizeBankText(raw.unstructured);
  }
  return null;
}

function parseSignedAmount(amountStr: string | undefined, indicator?: string): number {
  const raw = Number.parseFloat(amountStr ?? "0");
  if (!Number.isFinite(raw)) return 0;
  const upper = (indicator ?? "").toUpperCase();
  if (upper === "DBIT") return -Math.abs(raw);
  if (upper === "CRDT") return Math.abs(raw);
  return raw;
}

function isValidExternalHttpsUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host === "[::1]" ||
      host.endsWith(".local")
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Strips full IBANs and unneeded PII from raw Enable Banking account objects
 * before storing session metadata in local SQLite (`connections.metadata_json`).
 */
export function stripSensitiveAccountMeta(
  rawAccounts: Array<EbAccountObj | string>,
  accountsData?: Array<{ uid: string; identification_hash?: string }>,
  acceptLocalFingerprint = false
): SanitizedEbAccountMeta[] {
  const hashByUid = new Map<string, string>();
  for (const d of accountsData ?? []) {
    if (d?.uid && typeof d.identification_hash === "string" && d.identification_hash.trim()) {
      hashByUid.set(d.uid, d.identification_hash.trim());
    }
  }

  const out: SanitizedEbAccountMeta[] = [];
  for (const item of rawAccounts) {
    if (typeof item === "string") {
      if (!item.trim()) continue;
      out.push({
        uid: item.trim(),
        identification_hash: hashByUid.get(item.trim()) ?? null,
        iban_last4: null,
      });
      continue;
    }
    if (!item || typeof item !== "object" || !item.uid) continue;
    const rawIban =
      item.account_id?.iban ??
      item.account_id?.other?.identification ??
      item.all_account_ids?.[0]?.identification ??
      null;
    const ibanLast4 = extractLast4(rawIban ?? item.iban_last4);
    // Only the second pass (local authorization result or local cache) may
    // reuse a fingerprint. Never trust a provider-supplied digest.
    const localKey = acceptLocalFingerprint && "iban_fingerprint" in item &&
      typeof item.iban_fingerprint === "string" && /^[a-f0-9]{64}$/.test(item.iban_fingerprint)
      ? item.iban_fingerprint : undefined;
    const fingerprint = partyFromBank(rawIban)?.fingerprint ?? localKey;
    const identHash =
      (typeof item.identification_hash === "string" && item.identification_hash.trim()) ||
      hashByUid.get(item.uid) ||
      null;
    const details = sanitizeBankText(item.details, 120) ?? undefined;
    const product = sanitizeBankText(item.product, 120) ?? undefined;
    out.push({
      uid: item.uid,
      identification_hash: identHash,
      iban_last4: ibanLast4,
      ...(fingerprint ? { iban_fingerprint: fingerprint } : {}),
      currency: item.currency ? normalizeCurrencyCode(item.currency) : undefined,
      cash_account_type: item.cash_account_type,
      details,
      product,
    });
  }
  return out;
}

class EnableBankingHttpError extends Error {
  constructor(
    public readonly status: number,
    message: string
  ) {
    super(message);
    this.name = "EnableBankingHttpError";
  }
}

function transientReadError(error: unknown): boolean {
  return (error instanceof Error && error.name === "TimeoutError") ||
    (error instanceof EnableBankingHttpError && [502, 503, 504].includes(error.status));
}

export class IncompleteBalances extends Error {
  constructor(readonly accounts: NormalizedAccount[], readonly missing: number) {
    super(`${missing} balance request(s) failed after retries`);
  }
}

export class IncompleteTransactions extends Error {
  constructor(readonly transactions: NormalizedTransaction[], message: string, readonly canContinue = true) {
    super(message);
  }
}

export interface EnableBankingAppInfo {
  name: string;
  description?: string;
  kid: string;
  environment: string;
  redirect_urls: string[];
  active: boolean;
  countries: string[];
  services: string[];
}

class AccountIdentityConflict extends Error {}

export class EnableBankingProvider implements BankProvider {
  public readonly name = "enable_banking";
  private cachedPrivateKey: string | null = null;

  constructor(private readonly cfg: EnableBankingConfig) {}

  isConfigured(): boolean {
    return Boolean(this.cfg.appId && fs.existsSync(this.cfg.privateKeyPath));
  }

  /**
   * Fetches live application registration metadata (active status, allowed redirect URLs,
   * covered countries, and services) from Enable Banking.
   */
  async getApplicationInfo(): Promise<EnableBankingAppInfo> {
    return this.request<EnableBankingAppInfo>("GET", "/application");
  }

  private getPrivateKey(): string {
    if (!this.cachedPrivateKey) {
      if (!fs.existsSync(this.cfg.privateKeyPath)) {
        throw new Error(
          `Enable Banking private key not found at ${this.cfg.privateKeyPath}. ` +
            `Download your .pem key from https://enablebanking.com Control Panel.`
        );
      }
      this.cachedPrivateKey = fs.readFileSync(this.cfg.privateKeyPath, "utf8");
    }
    return this.cachedPrivateKey;
  }

  /**
   * Signs an RS256 JWT required by Enable Banking API using Node's native crypto.
   */
  createJwt(ttlSeconds = 3600): string {
    if (!this.cfg.appId) {
      throw new Error("ENABLE_BANKING_APP_ID is not configured.");
    }
    const now = Math.floor(Date.now() / 1000);
    const header = {
      typ: "JWT",
      alg: "RS256",
      kid: this.cfg.appId,
    };
    const payload = {
      iss: "enablebanking.com",
      aud: "api.enablebanking.com",
      iat: now,
      exp: now + Math.min(ttlSeconds, 3600),
    };

    const signingInput = `${base64Url(JSON.stringify(header))}.${base64Url(JSON.stringify(payload))}`;
    const signer = crypto.createSign("RSA-SHA256");
    signer.update(signingInput);
    signer.end();
    const signature = signer.sign(this.getPrivateKey());
    return `${signingInput}.${base64Url(signature)}`;
  }

  private async request<T>(
    method: "GET" | "POST" | "DELETE",
    endpoint: string,
    body?: unknown
  ): Promise<T> {
    const url = `${this.cfg.apiBaseUrl.replace(/\/$/, "")}${endpoint}`;
    const timeout = enableBankingTimeoutMs(this.cfg.timeoutMs);
    for (let attempt = 0; ; attempt++) {
      const signal = AbortSignal.timeout(timeout);
      try {
        const response = await fetch(url, {
          method,
          headers: {
            Authorization: `Bearer ${this.createJwt()}`,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal,
        });
        if (!response.ok) {
          // Endpoint paths, continuation keys and error bodies can contain bank identifiers.
          const text = await response.text().catch(() => "");
          const period = response.status === 400 && text.includes("WRONG_TRANSACTIONS_PERIOD") ? " WRONG_TRANSACTIONS_PERIOD" : "";
          throw new EnableBankingHttpError(response.status,
            `Enable Banking API error (${response.status} ${method})${period}`);
        }
        const text = await response.text();
        return text ? (JSON.parse(text) as T) : ({} as T);
      } catch (error) {
        const cause = signal.aborted && !(error instanceof EnableBankingHttpError) ? signal.reason : error;
        if (method !== "GET" || attempt >= 2 || !transientReadError(cause)) throw cause;
        await delay(500 * 2 ** attempt);
      }
    }
  }

  /**
   * Lists supported banks (ASPSPs), optionally filtered by 2-letter ISO country code
   * (e.g. RO, GB, LT, BE) and/or name substring.
   */
  async listBanks(country?: string, search?: string): Promise<AvailableBank[]> {
    const params = new URLSearchParams();
    if (country) params.set("country", country.toUpperCase());
    const qs = params.toString() ? `?${params.toString()}` : "";
    const data = await this.request<EbAspsp[] | { aspsps?: EbAspsp[] }>(
      "GET",
      `/aspsps${qs}`
    );
    const list = Array.isArray(data) ? data : (data.aspsps ?? []);
    const needle = search?.trim().toLowerCase();

    return list
      .filter((b) => !needle || b.name.toLowerCase().includes(needle))
      .map((b) => ({
        name: sanitizeBankText(b.name, 120) ?? b.name,
        country: (b.country ?? "").toUpperCase(),
        logo: b.logo,
        maxConsentSeconds: b.maximum_consent_validity ?? 90 * 86400,
        psuTypes: b.psu_types ?? ["personal"],
      }));
  }

  /**
   * Initiates a PSD2 Strong Customer Authentication (SCA) flow and returns the
   * bank authorization URL that the user opens in their browser/banking app.
   */
  async startAuth(params: {
    bankName: string;
    country: string;
    psuType?: "personal" | "business";
    state: string;
    consentDays?: number;
  }): Promise<{ url: string; validUntil: string }> {
    const country = params.country.toUpperCase();
    let maxSeconds = (params.consentDays ?? 90) * 86400;

    // Query bank's max allowed consent duration so we request the longest valid window
    try {
      const banks = await this.listBanks(country, params.bankName);
      const exact = banks.find(
        (b) => b.name.toLowerCase() === params.bankName.toLowerCase()
      );
      if (exact?.maxConsentSeconds) {
        const bankMax = Math.max(86400, exact.maxConsentSeconds - 300);
        maxSeconds = params.consentDays
          ? Math.min(params.consentDays * 86400, bankMax)
          : Math.min(180 * 86400, bankMax);
      }
    } catch {
      // Keep default 90-day window if lookup fails
    }

    const validUntil = new Date(Date.now() + maxSeconds * 1000).toISOString();
    const res = await this.request<{ url: string }>("POST", "/auth", {
      access: {
        balances: true,
        transactions: true,
        valid_until: validUntil,
      },
      aspsp: {
        name: params.bankName,
        country,
      },
      psu_type: params.psuType ?? "personal",
      redirect_url: this.cfg.redirectUri,
      state: params.state,
    });

    if (!res.url || !isValidExternalHttpsUrl(res.url)) {
      throw new Error("Enable Banking returned an invalid non-HTTPS bank authorization URL.");
    }

    return { url: res.url, validUntil };
  }

  /**
   * Exchanges the redirect `code` from the bank callback for an active Enable Banking session.
   * Strips full IBANs and merges `accounts_data[].identification_hash` for safe persistence.
   */
  async exchangeCode(code: string): Promise<{
    sessionId: string;
    bankName: string;
    country: string;
    validUntil: string | null;
    accounts: SanitizedEbAccountMeta[];
  }> {
    const res = await this.request<EbSessionResponse>("POST", "/sessions", { code });
    const sanitizedAccounts = stripSensitiveAccountMeta(
      res.accounts ?? [],
      res.accounts_data
    );
    return {
      sessionId: res.session_id ?? "",
      bankName: sanitizeBankText(res.aspsp?.name, 120) ?? "Unknown Bank",
      country: (res.aspsp?.country ?? "EU").toUpperCase(),
      validUntil: res.access?.valid_until ?? null,
      accounts: sanitizedAccounts,
    };
  }

  async getSession(sessionId: string): Promise<EbSessionResponse> {
    return this.request<EbSessionResponse>(
      "GET",
      `/sessions/${encodeURIComponent(sessionId)}`
    );
  }

  private async fetchAccountBalance(accountUid: string): Promise<{
    balance: number | null;
    availableBalance: number | null;
    currency: string | null;
  }> {
    const res = await this.request<{ balances?: EbBalance[] }>(
      "GET",
      `/accounts/${encodeURIComponent(accountUid)}/balances`
    );
    const balances = res.balances ?? [];
    if (balances.length === 0) {
      // Never overwrite a real stored balance with 0 if the bank returned no balance entries
      return { balance: null, availableBalance: null, currency: null };
    }

    const pickByType = (types: string[]) =>
      balances.find((b) => types.includes((b.balance_type ?? "").toUpperCase()));

    const booked =
      pickByType(["CLBD", "ITBD", "OPBD", "XPCD"]) ??
      pickByType(["CLAV", "ITAV"]) ??
      balances[0];
    const available = pickByType(["CLAV", "ITAV", "XPCD"]);

    const balance = booked?.balance_amount?.amount !== undefined
      ? parseSignedAmount(booked.balance_amount.amount, booked.credit_debit_indicator)
      : null;
    const availableBalance =
      available?.balance_amount?.amount !== undefined
        ? parseSignedAmount(available.balance_amount.amount, available.credit_debit_indicator)
        : null;

    return {
      balance,
      availableBalance,
      currency: booked?.balance_amount?.currency ?? available?.balance_amount?.currency ?? null,
    };
  }

  async fetchAccounts(connection: ConnectionRow): Promise<NormalizedAccount[]> {
    if (!connection.session_id) {
      throw new Error(`Connection ${connection.id} has no Enable Banking session_id.`);
    }

    // Load sanitized account metadata saved from POST /sessions
    const cachedByUid = new Map<string, SanitizedEbAccountMeta>();
    if (connection.metadata_json) {
      try {
        const meta = JSON.parse(connection.metadata_json) as {
          accounts?: Array<EbAccountObj | string>;
        };
        for (const item of stripSensitiveAccountMeta(meta.accounts ?? [], undefined, true)) {
          if (item.uid) cachedByUid.set(item.uid, item);
        }
      } catch {
        // Ignore malformed metadata
      }
    }

    // Collect active account UIDs from live session (propagate auth/rate-limit errors!)
    const ebAccounts: SanitizedEbAccountMeta[] = [];
    try {
      const session = await this.getSession(connection.session_id);
      const liveSanitized = stripSensitiveAccountMeta(
        session.accounts ?? [],
        session.accounts_data
      );
      for (const live of liveSanitized) {
        const cached = cachedByUid.get(live.uid);
        if (cached && (
          (live.iban_fingerprint && cached.iban_fingerprint && live.iban_fingerprint !== cached.iban_fingerprint) ||
          (live.iban_last4 && cached.iban_last4 && live.iban_last4 !== cached.iban_last4)
        )) {
          throw new AccountIdentityConflict("Enable Banking account identity changed. Review the connection before syncing.");
        }
        ebAccounts.push({
          uid: live.uid,
          identification_hash: live.identification_hash ?? cached?.identification_hash ?? null,
          iban_fingerprint: live.iban_fingerprint ?? cached?.iban_fingerprint,
          iban_last4: live.iban_last4 ?? cached?.iban_last4 ?? null,
          currency: live.currency ?? cached?.currency,
          cash_account_type: live.cash_account_type ?? cached?.cash_account_type,
          details: live.details ?? cached?.details,
          product: live.product ?? cached?.product,
        });
      }
    } catch (error) {
      // Never swallow expired consent (401/403) or rate-limit (429) responses,
      // and never swallow any error when we have no cached accounts to fall back to.
      if (
        (error instanceof EnableBankingHttpError &&
          (error.status === 401 || error.status === 403 || error.status === 429)) ||
        error instanceof AccountIdentityConflict ||
        cachedByUid.size === 0
      ) {
        throw error;
      }
      ebAccounts.push(...cachedByUid.values());
    }

    if (ebAccounts.length === 0) {
      ebAccounts.push(...cachedByUid.values());
    }

    const safeBankName = sanitizeBankText(connection.bank_name, 120) ?? connection.bank_name;
    const normalized: NormalizedAccount[] = [];
    let missingBalances = 0;
    for (const acc of ebAccounts) {
      if (!acc.uid) continue;
      let bal;
      try {
        bal = await this.fetchAccountBalance(acc.uid);
      } catch (error) {
        if (!transientReadError(error)) throw error;
        missingBalances++;
        // Without a currency, even identifying a reconnected account is unsafe.
        if (!acc.currency) continue;
        bal = { balance: null, availableBalance: null, currency: null };
      }
      const last4 = acc.iban_last4 ?? null;
      const currency = normalizeCurrencyCode(acc.currency ?? bal.currency, "EUR");
      const extraLabel = sanitizeBankText(acc.details || acc.product, 80);
      const labelBase = extraLabel
        ? `${safeBankName} ${extraLabel} (${currency})`
        : `${safeBankName} ${currency}`;
      const defaultAlias =
        !extraLabel && last4 ? `${labelBase} (${last4})` : labelBase;

      normalized.push({
        externalId: acc.uid,
        identificationHash: acc.identification_hash ?? null,
        bankName: safeBankName,
        defaultAlias,
        accountType: mapAccountType(acc.cash_account_type, extraLabel),
        ibanLast4: last4,
        ibanFingerprint: acc.iban_fingerprint,
        currency,
        balance: bal.balance,
        availableBalance: bal.availableBalance,
      });
    }

    if (missingBalances) throw new IncompleteBalances(normalized, missingBalances);
    return normalized;
  }

  async fetchTransactions(
    _connection: ConnectionRow,
    account: AccountRow,
    dateFrom: string,
    dateTo?: string,
    onRangeStart?: (actualFrom: string) => void
  ): Promise<NormalizedTransaction[]> {
    const fetchRange = async (from: string): Promise<NormalizedTransaction[]> => {
      const collected: NormalizedTransaction[] = [];
      let continuationKey: string | undefined;
      const seenKeys = new Set<string>();
      const MAX_PAGES = 50;

      for (let page = 0; page < MAX_PAGES; page++) {
        const params = new URLSearchParams({ date_from: from });
        if (dateTo) params.set("date_to", dateTo);
        if (continuationKey) params.set("continuation_key", continuationKey);

        type Page = { transactions?: EbTransaction[]; continuation_key?: string | null };
        let res: Page;
        try {
          res = await this.request<Page>(
            "GET",
            `/accounts/${encodeURIComponent(account.external_id)}/transactions?${params.toString()}`
          );
        } catch (error) {
          const transient = transientReadError(error);
          if (!transient && !collected.length) throw error;
          const reason = error instanceof EnableBankingHttpError ? error.message :
            transient ? "transaction request timed out" : "transaction request failed";
          throw new IncompleteTransactions(collected, reason, transient);
        }

        // A cycling cursor can replay the previous page. Without bank IDs those
        // rows would be counted as additional genuine same-day transactions.
        const nextKey = res.continuation_key?.trim();
        if (nextKey && seenKeys.has(nextKey)) {
          throw new IncompleteTransactions(collected, "incomplete transaction pagination");
        }
        for (const tx of res.transactions ?? []) {
          const rawStatus = (tx.status ?? "").trim().toUpperCase();
          // Skip cancelled, rejected, or informational non-posting entries
          if (
            rawStatus === "CNCL" ||
            rawStatus === "CANC" ||
            rawStatus === "CANCELLED" ||
            rawStatus === "RJCT" ||
            rawStatus === "INFO"
          ) {
            continue;
          }
          const status: "booked" | "pending" =
            rawStatus === "PDNG" || rawStatus.includes("PEND")
              ? "pending"
              : "booked";

          const externalId =
            tx.transaction_id?.trim() || tx.entry_reference?.trim() || null;

          const rawDate = [
            tx.booking_date?.trim(),
            tx.value_date?.trim(),
            tx.transaction_date?.trim(),
          ].find((candidate) => candidate && isValidIsoDate(candidate.slice(0, 10)));

          // Never synthesize `today` for dateless rows without an externalId (would create daily duplicates)
          if (!rawDate && !externalId) {
            continue;
          }
          const bookingDate = rawDate ? rawDate.slice(0, 10) : formatLocalDate();
          const valueDateRaw = tx.value_date?.trim().slice(0, 10);
          const valueDate = valueDateRaw && isValidIsoDate(valueDateRaw) ? valueDateRaw : null;

          const amount = parseSignedAmount(
            tx.transaction_amount?.amount,
            tx.credit_debit_indicator
          );
          const currency = normalizeCurrencyCode(
            tx.transaction_amount?.currency,
            account.currency
          );

          const isDebit = amount < 0;
          const rawMerchant = isDebit
            ? tx.creditor?.name ?? tx.creditor_name ?? tx.debtor?.name ?? tx.debtor_name
            : tx.debtor?.name ?? tx.debtor_name ?? tx.creditor?.name ?? tx.creditor_name;

          const description =
            parseRemittanceInfo(tx.remittance_information) ??
            sanitizeBankText(tx.note);

          collected.push({
            party: isDebit
              ? partyFromBank(tx.creditor_account?.iban, tx.creditor_agent?.bic_fi)
              : partyFromBank(tx.debtor_account?.iban, tx.debtor_agent?.bic_fi),
            externalId,
            bookingDate,
            valueDate,
            amount,
            currency,
            merchantName: sanitizeBankText(rawMerchant, 120),
            description,
            status,
          });
        }

        if (!nextKey) break;
        if (page === MAX_PAGES - 1) {
          throw new IncompleteTransactions(collected, "incomplete transaction pagination");
        }
        seenKeys.add(nextKey);
        continuationKey = nextKey;
      }

      return collected;
    };

    try {
      return await fetchRange(dateFrom);
    } catch (error) {
      // Some banks reject >90 days lookback with WRONG_TRANSACTIONS_PERIOD — retry with 89 days
      const msg = error instanceof Error ? error.message : String(error);
      if (!(error instanceof IncompleteTransactions) && msg.includes("WRONG_TRANSACTIONS_PERIOD")) {
        const fallbackFrom = addDaysLocal(-89);
        if (fallbackFrom > dateFrom) {
          onRangeStart?.(fallbackFrom);
          return fetchRange(fallbackFrom);
        }
      }
      throw error;
    }
  }
}
