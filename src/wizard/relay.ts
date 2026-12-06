/**
 * Client side of the bilan relay (relay/worker.js).
 *
 * When a bank approval finishes on another device (usually a phone), the redirect page there
 * cannot reach bilan on 127.0.0.1. It seals the one-time code with a key derived from the
 * approval's random `state` and leaves it in a relay slot named after a hash of that state.
 * bilan, which created the state, is the only other party able to find and open the slot.
 */
import crypto from "node:crypto";

/** The relay bilan uses unless BILAN_RELAY_URL says otherwise; an empty BILAN_RELAY_URL turns it off. */
export const DEFAULT_RELAY_URL = "https://bilan-relay.razvangirgiz.workers.dev";

export interface SealedRelayPayload {
  iv: string;
  ct: string;
}

/** What the redirect page left: the one-time code, or the reason the bank gave for not finishing. */
export type RelayArrival = { code: string } | { error: string; detail: string };

function digest(label: string, state: string): Buffer {
  return crypto.createHash("sha256").update(label + state, "utf8").digest();
}

/** Slot name: a hash of the state, so the relay never learns the state (and so the key). */
export function relaySlotId(state: string): string {
  return digest("bilan-relay-id:", state).toString("hex");
}

/** Opens what the redirect page sealed with WebCrypto AES-GCM (tag appended to the ciphertext). */
export function openRelayPayload(state: string, sealed: SealedRelayPayload): RelayArrival | null {
  try {
    const iv = Buffer.from(sealed.iv, "base64");
    const data = Buffer.from(sealed.ct, "base64");
    if (iv.length !== 12 || data.length <= 16) return null;
    const decipher = crypto.createDecipheriv("aes-256-gcm", digest("bilan-relay-key:", state), iv);
    decipher.setAuthTag(data.subarray(data.length - 16));
    const plain = Buffer.concat([
      decipher.update(data.subarray(0, data.length - 16)),
      decipher.final(),
    ]).toString("utf8");
    const parsed = JSON.parse(plain) as { code?: unknown; error?: unknown; error_description?: unknown };
    if (typeof parsed.code === "string" && parsed.code) return { code: parsed.code };
    if (typeof parsed.error === "string" && parsed.error) {
      const detail = typeof parsed.error_description === "string" ? parsed.error_description : "";
      return { error: parsed.error.slice(0, 80), detail: detail.slice(0, 200) };
    }
    return null;
  } catch {
    return null;
  }
}

/** One read of the slot. Null while nothing has arrived; the relay empties the slot on read. */
export async function takeRelaySlot(relayUrl: string, state: string): Promise<RelayArrival | null> {
  const res = await fetch(`${relayUrl.replace(/\/+$/, "")}/v1/${relaySlotId(state)}`, {
    signal: AbortSignal.timeout(8000),
  });
  if (res.status !== 200) return null;
  const body = (await res.json()) as Partial<SealedRelayPayload>;
  if (typeof body.iv !== "string" || typeof body.ct !== "string") return null;
  return openRelayPayload(state, { iv: body.iv, ct: body.ct });
}
