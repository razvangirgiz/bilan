#!/usr/bin/env node
import { loadConfig } from "../config.js";
import {
  type AutoSyncStatus,
  disableAutoSync,
  enableAutoSync,
  getAutoSyncStatus,
  normalizePreset,
} from "../setup/autosync.js";
import { heading, line, paint, table, termCaps, tildify } from "./term.js";

/** Terminal view of the schedule; pipes and --json keep the raw status object. */
function report(status: AutoSyncStatus, argv: string[]): void {
  if (!termCaps().tty || argv.includes("--json")) {
    console.log(JSON.stringify(status, null, 2));
    return;
  }
  heading("auto-sync");
  if (!status.supported) {
    line("Background auto-sync needs macOS.");
    line(`${paint.mute("Next")}  Use cron instead: ${paint.dim(status.cronHint)}`);
    line();
    return;
  }
  if (!status.enabled) {
    line("Off. Your banks sync only when you ask.");
    line(`${paint.mute("Next")}  ${paint.ink("bilan schedule enable 2x")} syncs twice a day`);
    line();
    return;
  }
  const next = status.nextRunAt
    ? new Date(status.nextRunAt).toLocaleString("en-GB", {
        weekday: "short",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "not scheduled";
  const rows = table([
    { mark: "ok", cells: [paint.mute("Schedule"), status.scheduleLabel] },
    { mark: status.loaded ? "ok" : "warn", cells: [paint.mute("Next run"), status.loaded ? next : paint.warn("not loaded: run bilan schedule enable again")] },
    { mark: "idle", cells: [paint.mute("Log"), paint.dim(tildify(status.logPath))] },
  ]);
  for (const row of rows) line(row);
  line();
}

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
    report(getAutoSyncStatus({ homeDir: config.homeDir }), argv);
    return;
  }

  if (action === "enable" || action === "on") {
    const flagPreset = parsePresetFlag(argv.slice(1));
    const positionalPreset = argv[1] && !argv[1].startsWith("--") ? argv[1] : undefined;
    const preset = normalizePreset(flagPreset ?? positionalPreset ?? "2x");
    const status = enableAutoSync(preset, { homeDir: config.homeDir });
    report(status, argv);
    return;
  }

  if (action === "disable" || action === "off") {
    const status = disableAutoSync({ homeDir: config.homeDir });
    report(status, argv);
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
