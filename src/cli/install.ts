#!/usr/bin/env node
import {
  SUPPORTED_CLIENT_IDS,
  detectMcpClients,
  installMcpClient,
  type SupportedClientId,
} from "../setup/clients.js";
import { heading, line, paint, table, tildify, type Mark } from "./term.js";

const VALID_CLIENTS: SupportedClientId[] = SUPPORTED_CLIENT_IDS;

export async function runInstallCli(argv: string[] = process.argv.slice(2)): Promise<void> {
  const target = (argv[0] ?? "detected").toLowerCase();
  const clients = detectMcpClients();

  if (target === "list" || target === "status") {
    heading("AI apps");
    const rows = clients.map((c) => {
      const state: { mark: Mark; label: string } = c.installed
        ? { mark: "ok", label: "connected" }
        : c.detected
          ? { mark: "idle", label: paint.mute(`found, run bilan install ${c.id}`) }
          : { mark: "idle", label: paint.dim("not on this machine") };
      return {
        mark: state.mark,
        cells: [
          c.installed || c.detected ? c.name : paint.dim(c.name),
          c.installed ? `${state.label}   ${paint.dim(tildify(c.configPath))}` : state.label,
        ],
      };
    });
    for (const row of table(rows)) line(row);
    line();
    return;
  }

  let toInstall: SupportedClientId[] = [];
  if (target === "all") {
    toInstall = VALID_CLIENTS;
  } else if (target === "detected") {
    toInstall = clients.filter((c) => c.detected).map((c) => c.id);
    if (toInstall.length === 0) {
      heading("install");
      line("No AI app found on this machine.");
      line(`${paint.mute("Next")}  Name one: ${paint.dim(VALID_CLIENTS.join("  "))}`);
      line();
      return;
    }
  } else if (VALID_CLIENTS.includes(target as SupportedClientId)) {
    toInstall = [target as SupportedClientId];
  } else {
    console.error(
      `Unknown client '${target}'. Valid options: detected | all | ${VALID_CLIENTS.join(" | ")}`
    );
    process.exit(1);
  }

  heading("install");
  const nameById = new Map(clients.map((c) => [c.id, c.name]));
  const rows = toInstall.map((id) => {
    const res = installMcpClient(id);
    return {
      mark: "ok" as Mark,
      cells: [
        nameById.get(id) ?? id,
        paint.dim(tildify(res.configPath)),
        res.backupPath ? paint.dim(`backup ${tildify(res.backupPath)}`) : "",
      ],
    };
  });
  for (const row of table(rows)) line(row);
  line();
  line(`${paint.mute("Next")}  Restart the app, then ask it about your money`);
  line();
}

const isDirectRun =
  process.argv[1]?.endsWith("install.ts") || process.argv[1]?.endsWith("install.js");
if (isDirectRun) {
  runInstallCli().catch((err) => {
    console.error("Install failed:", err);
    process.exit(1);
  });
}
