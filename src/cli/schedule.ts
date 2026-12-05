#!/usr/bin/env node
import { loadConfig } from "../config.js";
import {
  disableAutoSync,
  enableAutoSync,
  getAutoSyncStatus,
  normalizePreset,
} from "../setup/autosync.js";

function parsePresetFlag(argv: string[]): string | undefined {
  const idx = argv.indexOf("--preset");
  if (idx !== -1 && argv[idx + 1]) return argv[idx + 1];
  const eq = argv.find((a) => a.startsWith("--preset="));
  if (eq) return eq.slice("--preset=".length);
  return undefined;
}

export async function runScheduleCli(argv: string[] = []): Promise<void> {
  const action = (argv[0] ?? "status").toLowerCase();
  const config = loadConfig();

  if (action === "status") {
    console.log(JSON.stringify(getAutoSyncStatus({ homeDir: config.homeDir }), null, 2));
    return;
  }

  if (action === "enable" || action === "on") {
    const flagPreset = parsePresetFlag(argv.slice(1));
    const positionalPreset = argv[1] && !argv[1].startsWith("--") ? argv[1] : undefined;
    const preset = normalizePreset(flagPreset ?? positionalPreset ?? "2x");
    const status = enableAutoSync(preset, { homeDir: config.homeDir });
    console.log(JSON.stringify(status, null, 2));
    return;
  }

  if (action === "disable" || action === "off") {
    const status = disableAutoSync({ homeDir: config.homeDir });
    console.log(JSON.stringify(status, null, 2));
    return;
  }

  console.error(
    "Usage: bilan schedule [status | enable [--preset 1x|2x|3x|4x] | disable]"
  );
  process.exit(1);
}

const isDirectRun =
  process.argv[1]?.endsWith("schedule.ts") || process.argv[1]?.endsWith("schedule.js");
if (isDirectRun) {
  runScheduleCli(process.argv.slice(2)).catch((err) => {
    console.error("[bilan schedule] error:", err);
    process.exit(1);
  });
}
