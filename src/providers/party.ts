import { createHash } from "node:crypto";

export type Party = {
  bank: string | null;
  last4: string | null;
  fingerprint: string | null;
  conflict: boolean;
};

const banks: Record<string, string> = {
  BRDE: "BRD", BTRL: "Banca Transilvania", INGB: "ING", RNCB: "BCR",
  RZBR: "Raiffeisen", BACX: "UniCredit", REVO: "Revolut", CECB: "CEC Bank",
};

function validatedIban(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 80) return null;
  const iban = raw.replace(/\s/g, "").toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return null;
  if (iban.startsWith("RO") && !/^RO\d{2}[A-Z]{4}[A-Z0-9]{16}$/.test(iban)) return null;
  const check = Number(iban.slice(2, 4));
  if (check < 2 || check > 98) return null;
  let remainder = 0;
  for (const c of iban.slice(4) + iban.slice(0, 4)) {
    const n = parseInt(c, 36);
    remainder = (remainder * (n < 10 ? 10 : 100) + n) % 97;
  }
  return remainder === 1 ? iban : null;
}

// Never forward a raw account identifier to storage or MCP.
export function partyFromBank(raw: unknown, agent?: unknown): Party | undefined {
  const iban = validatedIban(raw);
  const bic = typeof agent === "string" ? agent.trim().toUpperCase() : "";
  const validBic = /^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(bic);
  const roCode = iban?.startsWith("RO") ? iban.slice(4, 8) : null;
  if (roCode && validBic && bic.slice(0, 6) !== roCode + "RO") {
    return { bank: null, last4: null, fingerprint: null, conflict: true };
  }
  if (!iban && !validBic) return undefined;
  const code = roCode ?? (validBic && bic.slice(4, 6) === "RO" ? bic.slice(0, 4) : null);
  return {
    bank: code ? banks[code] ?? code : validBic ? bic.slice(0, 8) : null,
    last4: iban?.slice(-4) ?? null,
    fingerprint: iban ? createHash("sha256").update("bilan:iban:v1:" + iban).digest("hex") : null,
    conflict: false,
  };
}
