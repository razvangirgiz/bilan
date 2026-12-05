import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveHomeDir } from "../config.js";
import type { BankDatabase } from "../db/database.js";
import { resolveServerLaunchSpec } from "./clients.js";

export type AutoSyncPresetId = "1x" | "2x" | "3x" | "4x";

export interface AutoSyncTimeSlot {
  hour: number;
  minute: number;
}

export interface AutoSyncPreset {
  id: AutoSyncPresetId;
  label: string;
  description: string;
  times: AutoSyncTimeSlot[];
}

export const AUTOSYNC_LABEL = "dev.bilan.autosync";

export const AUTOSYNC_PRESETS: Record<AutoSyncPresetId, AutoSyncPreset> = {
  "1x": {
    id: "1x",
    label: "1x daily",
    description: "08:00",
    times: [{ hour: 8, minute: 0 }],
  },
  "2x": {
    id: "2x",
    label: "2x daily",
    description: "08:00 · 20:00",
    times: [
      { hour: 8, minute: 0 },
      { hour: 20, minute: 0 },
    ],
  },
  "3x": {
    id: "3x",
    label: "3x daily",
    description: "08:00 · 14:00 · 20:00",
    times: [
      { hour: 8, minute: 0 },
      { hour: 14, minute: 0 },
      { hour: 20, minute: 0 },
    ],
  },
  "4x": {
    id: "4x",
    label: "4x daily",
    description: "07:00 · 12:00 · 17:00 · 22:00 (PSD2 max)",
    times: [
      { hour: 7, minute: 0 },
      { hour: 12, minute: 0 },
      { hour: 17, minute: 0 },
      { hour: 22, minute: 0 },
    ],
  },
};

export interface AutoSyncOptions {
  homeDir?: string;
  userHome?: string;
  platform?: NodeJS.Platform;
  skipLaunchctl?: boolean;
  now?: Date;
}

export interface RecentSyncRun {
  id: number;
  connectionId: string;
  bankName: string;
  startedAt: string;
  finishedAt: string | null;
  status: string;
  accountsSynced: number;
  transactionsAdded: number;
  transactionsUpdated: number;
  errorMessage: string | null;
}

export interface AutoSyncStatus {
  supported: boolean;
  platform: NodeJS.Platform;
  label: string;
  enabled: boolean;
  loaded: boolean;
  preset: AutoSyncPresetId;
  scheduleLabel: string;
  times: string[];
  nextRunAt: string | null;
  plistPath: string;
  logPath: string;
  cronHint: string;
  presets: Array<{ id: AutoSyncPresetId; label: string; description: string }>;
}

function xmlEscape(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function fmtSlot(slot: AutoSyncTimeSlot): string {
  return `${String(slot.hour).padStart(2, "0")}:${String(slot.minute).padStart(2, "0")}`;
}

export function normalizePreset(raw?: string | null): AutoSyncPresetId {
  const clean = (raw ?? "2x").trim().toLowerCase();
  if (clean === "1x" || clean === "2x" || clean === "3x" || clean === "4x") {
    return clean;
  }
  throw new Error(`Invalid autosync preset '${raw}'. Choose one of: 1x, 2x, 3x, 4x.`);
}

export function getLaunchAgentPath(userHome?: string): string {
  return path.join(
    userHome ?? os.homedir(),
    "Library",
    "LaunchAgents",
    `${AUTOSYNC_LABEL}.plist`
  );
}

export function getAutoSyncLogPath(homeDir?: string): string {
  return path.join(resolveHomeDir(homeDir), "logs", "autosync.log");
}

export function computeNextRunIso(
  slots: AutoSyncTimeSlot[],
  now = new Date()
): string | null {
  if (slots.length === 0) return null;
  let best: Date | null = null;
  for (const slot of slots) {
    const candidate = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      slot.hour,
      slot.minute,
      0,
      0
    );
    if (candidate.getTime() <= now.getTime()) {
      candidate.setDate(candidate.getDate() + 1);
    }
    if (!best || candidate.getTime() < best.getTime()) {
      best = candidate;
    }
  }
  return best ? best.toISOString() : null;
}

export function renderLaunchAgentPlist(params: {
  preset: AutoSyncPresetId;
  homeDir?: string;
}): string {
  const preset = AUTOSYNC_PRESETS[params.preset];
  const resolvedHome = resolveHomeDir(params.homeDir);
  const spec = resolveServerLaunchSpec(resolvedHome);
  const logPath = getAutoSyncLogPath(resolvedHome);

  const progArgs = [spec.command, ...spec.args, "sync"]
    .map((a) => `      <string>${xmlEscape(a)}</string>`)
    .join("\n");

  const calIntervals = preset.times
    .map(
      (slot) =>
        `      <dict>\n        <key>Hour</key>\n        <integer>${slot.hour}</integer>\n        <key>Minute</key>\n        <integer>${slot.minute}</integer>\n      </dict>`
    )
    .join("\n");

  const envEntries: Record<string, string> = {
    BILAN_HOME: resolvedHome,
    PATH: process.env.PATH || "/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin",
  };
  const envXml = Object.entries(envEntries)
    .map(
      ([k, v]) =>
        `      <key>${xmlEscape(k)}</key>\n      <string>${xmlEscape(v)}</string>`
    )
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
  <dict>
    <key>Label</key>
    <string>${AUTOSYNC_LABEL}</string>
    <key>ProgramArguments</key>
    <array>
${progArgs}
    </array>
    <key>WorkingDirectory</key>
    <string>${xmlEscape(resolvedHome)}</string>
    <key>EnvironmentVariables</key>
    <dict>
${envXml}
    </dict>
    <key>StartCalendarInterval</key>
    <array>
${calIntervals}
    </array>
    <key>RunAtLoad</key>
    <false/>
    <key>LowPriorityIO</key>
    <true/>
    <key>ProcessType</key>
    <string>Background</string>
    <key>StandardOutPath</key>
    <string>${xmlEscape(logPath)}</string>
    <key>StandardErrorPath</key>
    <string>${xmlEscape(logPath)}</string>
  </dict>
</plist>
`;
}

function parseSlotsFromPlist(xml: string): AutoSyncTimeSlot[] {
  const slots: AutoSyncTimeSlot[] = [];
  const dictRe =
    /<dict>\s*<key>Hour<\/key>\s*<integer>(\d+)<\/integer>\s*<key>Minute<\/key>\s*<integer>(\d+)<\/integer>\s*<\/dict>/g;
  let m: RegExpExecArray | null;
  while ((m = dictRe.exec(xml)) !== null) {
    const hour = Number.parseInt(m[1], 10);
    const minute = Number.parseInt(m[2], 10);
    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      slots.push({ hour, minute });
    }
  }
  return slots;
}

function detectPresetFromSlots(slots: AutoSyncTimeSlot[]): AutoSyncPresetId {
  const sig = slots.map(fmtSlot).sort().join(",");
  for (const preset of Object.values(AUTOSYNC_PRESETS)) {
    if (preset.times.map(fmtSlot).sort().join(",") === sig) {
      return preset.id;
    }
  }
  if (slots.length <= 1) return "1x";
  if (slots.length === 2) return "2x";
  if (slots.length === 3) return "3x";
  return "4x";
}

function getGuiDomain(): string {
  const uid = typeof process.getuid === "function" ? process.getuid() : 501;
  return `gui/${uid}`;
}

let launchctlCache: { loaded: boolean; checkedAt: number } | null = null;
const LAUNCHCTL_CACHE_TTL_MS = 10_000;

function isLaunchAgentLoaded(): boolean {
  const now = Date.now();
  if (launchctlCache && now - launchctlCache.checkedAt < LAUNCHCTL_CACHE_TTL_MS) {
    return launchctlCache.loaded;
  }
  let loaded = false;
  try {
    execFileSync("launchctl", ["print", `${getGuiDomain()}/${AUTOSYNC_LABEL}`], {
      stdio: "ignore",
      timeout: 3000,
    });
    loaded = true;
  } catch {
    loaded = false;
  }
  launchctlCache = { loaded, checkedAt: now };
  return loaded;
}

function loadLaunchAgent(plistPath: string): boolean {
  launchctlCache = null;
  const domain = getGuiDomain();
  try {
    execFileSync("launchctl", ["bootout", `${domain}/${AUTOSYNC_LABEL}`], {
      stdio: "ignore",
      timeout: 3000,
    });
  } catch {
    // Ignore if not currently loaded
  }
  try {
    execFileSync("launchctl", ["bootstrap", domain, plistPath], {
      stdio: "ignore",
      timeout: 5000,
    });
    launchctlCache = { loaded: true, checkedAt: Date.now() };
    return true;
  } catch {
    try {
      execFileSync("launchctl", ["load", "-w", plistPath], {
        stdio: "ignore",
        timeout: 5000,
      });
      launchctlCache = { loaded: true, checkedAt: Date.now() };
      return true;
    } catch {
      launchctlCache = { loaded: false, checkedAt: Date.now() };
      return false;
    }
  }
}

function unloadLaunchAgent(plistPath: string): void {
  launchctlCache = null;
  const domain = getGuiDomain();
  try {
    execFileSync("launchctl", ["bootout", `${domain}/${AUTOSYNC_LABEL}`], {
      stdio: "ignore",
      timeout: 3000,
    });
    launchctlCache = { loaded: false, checkedAt: Date.now() };
    return;
  } catch {
    // Fallback for older macOS launchctl
  }
  try {
    execFileSync("launchctl", ["unload", "-w", plistPath], {
      stdio: "ignore",
      timeout: 3000,
    });
  } catch {
    // Already unloaded
  }
  launchctlCache = { loaded: false, checkedAt: Date.now() };
}

function posixShellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''").replace(/%/g, "\\%")}'`;
}

function buildCronHint(preset: AutoSyncPresetId, homeDir?: string): string {
  const resolvedHome = resolveHomeDir(homeDir);
  const spec = resolveServerLaunchSpec(resolvedHome);
  const hours = AUTOSYNC_PRESETS[preset].times.map((t) => t.hour).join(",");
  return `0 ${hours} * * * BILAN_HOME=${posixShellQuote(resolvedHome)} ${posixShellQuote(spec.command)} ${posixShellQuote(spec.args[0])} sync`;
}

export function getAutoSyncStatus(options: AutoSyncOptions = {}): AutoSyncStatus {
  const platform = options.platform ?? process.platform;
  const supported = platform === "darwin";
  const plistPath = getLaunchAgentPath(options.userHome);
  const logPath = getAutoSyncLogPath(options.homeDir);

  let enabled = false;
  let preset: AutoSyncPresetId = "2x";
  let slots = AUTOSYNC_PRESETS["2x"].times;

  if (supported && fs.existsSync(plistPath)) {
    enabled = true;
    try {
      const xml = fs.readFileSync(plistPath, "utf8");
      const parsed = parseSlotsFromPlist(xml);
      if (parsed.length > 0) {
        slots = parsed;
        preset = detectPresetFromSlots(parsed);
      }
    } catch {
      // Fall back to default preset display
    }
  }

  const loaded =
    supported && enabled
      ? options.skipLaunchctl
        ? true
        : isLaunchAgentLoaded()
      : false;

  const presetDef = AUTOSYNC_PRESETS[preset];
  const times = slots.map(fmtSlot);

  return {
    supported,
    platform,
    label: AUTOSYNC_LABEL,
    enabled,
    loaded,
    preset,
    scheduleLabel: `${presetDef.label} · ${times.join(", ")}`,
    times,
    nextRunAt: enabled ? computeNextRunIso(slots, options.now) : null,
    plistPath,
    logPath,
    cronHint: buildCronHint(preset, options.homeDir),
    presets: Object.values(AUTOSYNC_PRESETS).map((p) => ({
      id: p.id,
      label: p.label,
      description: p.description,
    })),
  };
}

export function enableAutoSync(
  presetInput: AutoSyncPresetId = "2x",
  options: AutoSyncOptions = {}
): AutoSyncStatus {
  const platform = options.platform ?? process.platform;
  if (platform !== "darwin") {
    throw new Error(
      "Automatic LaunchAgent setup is supported on macOS. Use the cron command hint on Linux."
    );
  }
  const preset = normalizePreset(presetInput);
  const plistPath = getLaunchAgentPath(options.userHome);
  const logPath = getAutoSyncLogPath(options.homeDir);

  fs.mkdirSync(path.dirname(plistPath), { recursive: true });
  fs.mkdirSync(path.dirname(logPath), { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(path.dirname(logPath), 0o700);
  } catch {
    // Ignore on Windows
  }
  if (!fs.existsSync(logPath)) {
    fs.writeFileSync(logPath, "", { encoding: "utf8", mode: 0o600 });
  }
  try {
    fs.chmodSync(logPath, 0o600);
  } catch {
    // Ignore on Windows
  }

  const xml = renderLaunchAgentPlist({
    preset,
    homeDir: options.homeDir,
  });
  fs.writeFileSync(plistPath, xml, { encoding: "utf8", mode: 0o600 });
  try {
    fs.chmodSync(plistPath, 0o600);
  } catch {
    // Ignore on Windows
  }

  if (!options.skipLaunchctl) {
    loadLaunchAgent(plistPath);
  }

  return getAutoSyncStatus(options);
}

export function disableAutoSync(options: AutoSyncOptions = {}): AutoSyncStatus {
  const platform = options.platform ?? process.platform;
  const plistPath = getLaunchAgentPath(options.userHome);

  if (platform === "darwin" && fs.existsSync(plistPath)) {
    if (!options.skipLaunchctl) {
      unloadLaunchAgent(plistPath);
    }
    fs.rmSync(plistPath, { force: true });
  }

  return getAutoSyncStatus(options);
}

export function listRecentSyncRuns(
  db: BankDatabase,
  limit = 12
): RecentSyncRun[] {
  const capped = Math.min(Math.max(limit, 1), 50);
  const rows = db.all<{
    id: number;
    connection_id: string;
    bank_name: string | null;
    started_at: string;
    finished_at: string | null;
    status: string;
    accounts_synced: number;
    transactions_added: number;
    transactions_updated: number;
    error_message: string | null;
  }>(
    `SELECT sr.id, sr.connection_id, c.bank_name, sr.started_at, sr.finished_at,
            sr.status, sr.accounts_synced, sr.transactions_added,
            sr.transactions_updated, sr.error_message
     FROM sync_runs sr
     LEFT JOIN connections c ON c.id = sr.connection_id
     ORDER BY sr.id DESC
     LIMIT ?`,
    [capped]
  );

  return rows.map((r) => ({
    id: r.id,
    connectionId: r.connection_id,
    bankName: r.bank_name ?? r.connection_id,
    startedAt: r.started_at,
    finishedAt: r.finished_at,
    status: r.status,
    accountsSynced: r.accounts_synced,
    transactionsAdded: r.transactions_added,
    transactionsUpdated: r.transactions_updated,
    errorMessage: r.error_message,
  }));
}
