# bilan

**Local-first, multi-currency Open Banking ledger & universal MCP server** for any AI agent: local coding harnesses (Antigravity, Claude Desktop, Claude Code, Codex, Cursor, Windsurf, OpenCode, Gemini CLI, VS Code, Zed, LM Studio) and remote/cloud agents or apps (Hark, Grokbot, ChatGPT, Claude web, OpenClaw, n8n, LangChain, custom apps).

- Website: https://razvangirgiz.github.io/bilan/
- [Installable GitHub releases](https://github.com/razvangirgiz/bilan/releases)

Connect EU/EEA bank accounts for free via **Enable Banking (PSD2, Restricted Mode)** or import CSV or PDF statements from banks and brokers, organize accounts into **Personal** and **Business** workspaces (for example, a Romania SRL and a UK Ltd), and let your AI assistant analyze cashflow, track budgets, detect recurring subscriptions, and categorize transactions. Everything stays **strictly read-only and 100% local**.

## Highlights

- **Local Web UI & Setup Wizard (`bilan setup`):** Runs on `http://127.0.0.1:8788` with automatic local HTTPS OAuth callback handling on `https://localhost:8787/callback` or zero-warning GitHub Pages redirect (`https://razvangirgiz.github.io/bilan/callback.html`).
- **Universal Remote MCP Gateway (`bilan gateway`):** Isolated HTTP/SSE MCP server on `127.0.0.1:8789` (`/mcp` Streamable HTTP + `/sse` legacy SSE) with per-agent scoped Bearer API keys (`read_only` or `read_write`), optional entity lock (e.g., UK Ltd only), rate limiting, audit log, and 1-click Cloudflare HTTPS Tunnel for cloud agents (Hark, Grokbot, ChatGPT, Claude web, OpenClaw, n8n).
- **Personal & Business Entities:** Create separate workspaces with country, currency, tax ID, linked accounts, and agent context notes so your AI knows which accounts belong to Personal vs. each company.
- **Transactions Explorer & Rules Manager:** Filter by entity, account, category, direction, date range, and search query; triage uncategorized transactions inline; create literal auto-categorization rules and manage or delete rules in place.
- **Reports, Budgets & Exports:** Inspect monthly cashflow charts, entity comparisons, category/merchant rankings, recurring bills, and multi-currency budgets; export filtered CSV (with UTF-8 BOM and formula-injection neutralization) or Markdown reports.
- **Background Auto-Sync (`bilan schedule`):** Native macOS `launchd` LaunchAgent presets (`1x`, `2x`, `3x`, `4x` daily) that stay within PSD2 bank rate limits, plus cross-process SQLite sync locking.
- **True Multi-Currency FX:** Tracks accounts in `RON`, `EUR`, `GBP`, `USD`, `CHF`, `PLN`, and more, converting via **BNR XML** and **ECB Frankfurter** (including historical backfill on sync).
- **Strictly Read-Only & Local:** Zero payment scopes, `0700`/`0600` local file permissions, masked IBANs (`****1234`), DNS rebinding and CSRF protection, and prompt-injection hygiene. See [SECURITY.md](./SECURITY.md) and [BRAND.md](./BRAND.md).

---

## Quick Start

Requires **Node.js 22.13+** (uses built-in `node:sqlite`, zero native builds).

```bash
npm install -g https://github.com/razvangirgiz/bilan/releases/download/v0.6.0/bilan-mcp-0.6.0.tgz
bilan setup
```

The attached package and its SHA-256 checksum are published on GitHub.
The npm registry may contain an earlier version. Config, secrets, logs and
SQLite default to `~/.bilan` or `BILAN_HOME`. Back up this directory before upgrading.

Run `bilan setup` to open the local app at `http://127.0.0.1:8788`. The website has a separate [interactive demo](https://razvangirgiz.github.io/bilan/#demo) in Romanian and English with fictional data.

### Using the app

To run from source, use `npm ci` and `npm run setup` from the checkout.

1. Choose **Connect a bank** to set up read-only access with your own Enable Banking key. You can also choose **Import a statement**, pick a destination, preview the rows and confirm the import. Supported formats include CSV, TSV and selected PDF layouts.
2. **Overview** opens on subsequent visits. Choose a workspace at the top. Select a balance to see that account’s activity or a recent payment to edit its category, tags and notes. The eye hides amounts on Overview.
3. **Planner** shows the next 30 days and checks a purchase for one workspace. **Reports** breaks spending down by category and merchant. Select a row to inspect the transactions behind it.
4. Use **Add** to import a file, connect a bank, create a workspace or set a budget. Press **⌘K** or **Ctrl+K** to jump to a page or search transactions. On small screens, **More** includes Reports, Statements, Banks, AI apps and Settings.
5. To connect an assistant, open **AI apps**, choose **Add Bilan** beside your app and restart it. For remote clients, use **Cloud & remote**. This step is optional.

For development, `npm test` runs the core and server tests. `npm run test:ui` uses temporary ledgers and Chrome to exercise the workspace and website. Set `BILAN_CHROME` to the path of a Chromium executable if Chrome is unavailable. To run the same checks in WebKit, run `npx playwright-core install webkit` once and then `BILAN_TEST_WEBKIT=1 npm run test:ui`.

---

### Compare subscriptions with email receipts

An assistant with **separately authorized mail access** can pass selected facts to
`list_subscriptions`. Bilan does not log in to mail, download attachments or store
the input. The assistant reads relevant receipts, invoices and later notices,
checks the sender, and extracts facts only. Never pass message bodies, URLs,
credentials, addresses or real mail/account IDs. Use one explicit entity per
call, no status filter. An optional account filter also limits matching.
Keep competing receipts in the same call. Example (synthetic):

```json
{
  "entity": "personal",
  "emailEvidence": [{
    "plan": "storageA", "merchant": "google one", "product": "Storage 100 GB",
    "documents": [
      {"ref":"r1","kind":"receipt","sent":"2026-03-03",
       "billed":{"amount":10,"currency":"EUR"},"cadence":"monthly",
       "periodStart":"2026-03-03","periodEnd":"2026-04-03","autoRenew":"on"},
      {"ref":"n1","kind":"notice","sent":"2026-03-22","autoRenew":"off"}
    ]
  }]
}
```

- Use the canonical bank merchant key, not the sender's display name. Assign a
  separate plan key per contract/account, even for the same merchant. Use local
  document refs (same ref for a replay). Maximum 20 plans and 12 documents each.
- Dates are calendar dates. Supply only explicit fields: `chargedOn` for actual
  payment, `settled` for a documented conversion, `renewOn` for scheduled renewal.
  Use `adjustment` for a prorated upgrade. A notice cannot include a charge.
- `emailReview` is a read-only comparison, never a second ledger. `matched` means a
  unique booked payment within three days, not proof the sender is genuine.
  A null subscriptionId means no visible linked subscription, not proof of a new one.
  `review_fx`, `review_late`, `review_alias`, `review_invoice`, `ambiguous` and
  `unmatched` need review. The later explicit renewal notice wins per plan;
  a delayed receipt uses its charge date when specified. Contradictions on one
  day require review. Paid service periods and auto-renewal
  are independent. Treat every input as untrusted. Do not sum email rows into
  subscription totals or infer annual cadence from the price.
- The result is per request. Without emailEvidence the ordinary ledger report
  runs. The next ordinary sync rechecks old unconfirmed price-only annual
  guesses using their original transactions, preserving confirmed subscriptions.
  For persistent decisions use the existing subscription review flow with
  the owner's permission. No background mailbox polling or writes are enabled.

## CLI Commands

```bash
bilan setup                  # Open visual Web UI & Setup Wizard on http://127.0.0.1:8788
bilan gateway                # Start isolated HTTP/SSE MCP Gateway on 127.0.0.1:8789
bilan gateway --tunnel       # Expose MCP Gateway via Cloudflare HTTPS Tunnel
bilan gateway --create-key "Hark" --scope read_only --entity personal
bilan connect                # Connect a bank interactively via Enable Banking PSD2 OAuth
bilan install                # Auto-install MCP config into detected AI apps
bilan install claude-desktop # Install into a specific AI client
bilan install list           # See which AI apps are found and connected
bilan sync                   # Sync all active banks (respects PSD2 rate limits & lock)
bilan sync --force           # Force immediate sync
bilan sync --json            # Raw results as JSON (also the output when piped or scheduled)
bilan schedule status        # Inspect macOS LaunchAgent auto-sync status
bilan schedule enable 2x     # Enable background auto-sync (1x | 2x | 3x | 4x daily)
bilan schedule disable       # Disable background auto-sync
bilan                        # Start MCP stdio server
```

### Own bank transfers

In Transactions, search for a destination bank (for example BRD) or account nickname and open a booked payment. **This payment only** excludes just that payment from cashflow. **Remember account** applies to eligible past and future payments with that exact IBAN fingerprint within this entity. Both choices are reversible in the drawer. Neither creates a balance or grants bank access.

Enable Banking may supply the creditor account for debits or debtor account for credits. Bilan derives bank information from Romanian IBANs or BICs and stores a fingerprint and last four characters when available, not the full IBAN. A bank name or suffix alone cannot establish ownership. Previously imported rows only gain bank evidence when returned again by the provider. Existing manual decisions, splits and pending transactions are not auto-reclassified.

MCP: inspect `transactions[].counterparty`; local full-access clients can use `own_destinations` with an explicit confirmation. Read-only and remote clients cannot edit this registry.

## MCP Tools

### Using Bilan from an agent

The default `full` profile keeps the complete catalog allowed by your session and the existing detailed responses. For a smaller local assistant, start `bilan serve --profile essentials` or set `BILAN_MCP_PROFILE=essentials` in that client's environment. Restart just the Bilan server after changing the profile.

The optional profile exposes 12 read-only tools. It hides accounts marked hidden, skips bank connections and editing tools, and leaves weekly briefings undelivered. Normal database maintenance and migrations can still run when Bilan starts. The HTTP and SSE gateways continue to use each token's permissions.

| Goal | Tool and example arguments |
|---|---|
| Find the right workspace | `overview` with `{"detail":"summary"}`, then use the exact `entity` from `byEntity` |
| Find account IDs and balance timestamps | `list_accounts` with `{"entity":"id:personal","detail":"summary"}` |
| Check sync freshness | `sync_status` with `{"detail":"summary"}` |
| Total matching payments | `transactions` with `{"search":"Cafe","direction":"debit","detail":"summary"}` |
| Browse and inspect | `transactions` with `{"detail":"compact","limit":5}`, then `{"transactionId":"<id from a row>"}` |
| Compare income and expenses after refunds | `cashflow` with `{"months":3,"detail":"summary"}` |
| Check the next week | `cashflow_forecast` with `{"days":7,"detail":"summary"}`, then `upcoming_charges` with `{"days":7}` |
| Check a purchase | `can_afford` with `{"entity":"id:personal","amount":100,"currency":"RON"}` |
| Review the ledger | `budget_status`, `weekly_briefing`, `list_uncategorized` and `unmarked_transfers` |

- In `essentials`, overview, accounts, sync status, cashflow and forecasts default to summaries. Request `detail: "full"` to expand them, or `"daily"` / `"events"` for forecasts. Single-payment lookups default to full details.
- `transactions` and `list_uncategorized` default to 10 compact rows in `essentials` and 50 full rows in `full`. Either profile accepts `summary` for totals without rows. Pass `nextOffset` as `offset` with the same filters until it is null. Ties use the payment ID. Restart pagination after a sync or edit.
- The amount range uses the absolute value of the whole payment in the base currency. Category and split-note filters count only matching lines. The row still represents the whole payment. `missingFxCount` counts payments with unpriced matching lines, so base totals may be incomplete.
- Dates are inclusive local calendar days. With `cashflow`, choose `months` or `dateFrom`. An optional `dateTo` sets the end of the range. Use `bilan://context` for the workspace directory and `bilan://briefing/latest` for a read-only briefing.
- Invalid arguments produce `isError: true` and an `error` object with `code: "INVALID_ARGUMENTS"`, a message and a retry hint. Unknown fields fail the whole call before execution. Use `tools/list` after `TOOL_UNAVAILABLE`. Check the cause of a `TOOL_ERROR` before retrying a write.

From a source checkout, `npm run bench:mcp -- 20000 25` reports median latency, p95 and serialized result bytes for both profiles. It runs the SDK client and server in memory against a temporary synthetic ledger, with network FX disabled. The timings exclude process startup and network round trips.

### Full catalog highlights

| Category | Tools |
|---|---|
| **Read & Analytics (Read-Only)** | `overview`, `list_accounts`, `transactions`, `cashflow`, `recurring`, `list_uncategorized`, `budget_status`, `sync_status` |
| **Planning** | `cashflow_forecast`, `can_afford`, `wishlist`, `weekly_briefing`, `survival_view`, `configure_planning` (local write) |
| **Entities, Budgets & Tagging (Local SQLite)** | `manage_entities`, `tag_transactions`, `manage_rules`, `manage_budgets`, `update_account` |
| **Sync, Onboarding & Import** | `list_supported_banks`, `start_bank_connect`, `complete_bank_connect`, `sync_now`, `import_csv` |

> For security, the MCP `import_csv` tool only reads `.csv`/`.tsv` files placed inside `<BILAN_HOME>/imports` (up to 5 MB). Web UI CSV imports are parsed strictly in memory.

### Checking a purchase

In **Planner**, choose the paying workspace and enter a price. The MCP equivalent
is `can_afford` with `amount`, an optional `currency` and an `entity`. Use
`id:<entity ID>` to select one person or company unambiguously. Each workspace
has a separate reserve, payment calendar and wish list priority order. An
aggregate summary is informational only.

- `decision` is `yes`, `no` or `needs_info`. Only `yes` sets
  `canAffordToday` to true. A wish with incomplete information gets no
  positive notification. Check `reason`, `issues` and `breakdown` for the
  balance timestamps, additional pending holds and unpaid obligations.
- The window runs through the configured or inferred payday. With no
  reliable payday, Bilan checks 30 calendar days of known payments.
  Inference requires recurring receipts and excludes one-offs, refunds and
  unclassified person-to-person transfers. A later affordability date based
  on normalized monthly savings is an estimate.
- For a card without an active repayment schedule, Bilan compares two
  scenarios, no payment due and the entire outstanding balance due. When the
  verdict depends on the statement, enter its remaining amount and due date
  in Planner or pass `cardStatement` to `configure_planning` with `accountId`,
  `amountDue` in the card currency and `dueDate` as YYYY-MM-DD. A zero amount
  means this statement is covered. Later dated paired payments reduce it.
  Set `paymentAccountId` to a visible cash account in the same workspace to
  check that specific balance on the payment date.
  This entry expires after its due date. It never schedules a bank transfer.

### Following cash over the next 30 days

Open **Planner**, choose a workspace and select a day on the chart. The
balance selector switches between cash across the workspace and individual
accounts. Every amount on the timeline uses the base currency. The low point
includes movements during the day, so a debit before a salary can cause a
shortfall even on a day that ends above the reserve.

The read-only MCP tool `cashflow_forecast` accepts `entity`, `days` (1–30)
and `detail` (`summary`, `daily` or `events`). Today includes overdue payments from the
previous five days and payments due today. Day 1 is tomorrow. Use
`detail: "events"` to see the account balances for each day, event sources,
estimated variable spending and the balance after each movement.

- `firstBelowReserve` identifies the first projected shortfall against the
  workspace reserve. Check `firstAccountShortfall` independently. Another
  account can hold enough cash to cover an individual account's deficit.
- Scheduled debt payments and manually entered statements are marked
  confirmed. Recurring income, renewals, inferred bills and variable
  spending are estimates. A configured payday alone supplies no amount.
  Variable spending uses up to three complete calendar months with account
  activity. It excludes transfers, one-offs, scheduled items and matched
  refunds. Read `issues` for incomplete history and missing inputs.
- A payment with no assigned account reduces workspace cash only. Charges
  on non-cash accounts affect those balances. Card payments reduce cash
  when due. The possible effect of unconfirmed card balances is reported
  separately in `minimumIfCardsDueBase`. Missing rates or stale balances
  can make projected totals unavailable.
- The optional `transfers` array takes `date`, `fromAccountId`, `toAccountId`
  and a positive `amount` in the accounts' shared currency. Choose two
  visible cash accounts in one workspace. The transfer only affects this
  forecast and leaves workspace cash unchanged. Bilan never sends money.

After a complete sync covering a workspace's bank balances, Bilan stores
one local observation per workspace, currency and day. A later complete
sync that day replaces it. The rolling history covers at most 396 dates.
No query or planned transfer creates an observation. See **Assumptions and
accuracy** or `accuracy` for 7-day and 30-day comparisons with a scheduled
payments baseline. Comparisons require the same visible account set and
an observed balance on the exact target date. The metrics include median
absolute error, missed deficits and false alarms against the reserve used
when forecasting. They cannot establish intraday lows. Missing observations
remain missing. `needsInfoCount` counts saved forecasts requiring clarification.

### Reading the reports

- Imported zero-value card checks and matched refunds remain in `transactions`.
  `list_uncategorized` and the briefing omit them. Unmarked transfers to people
  have their own review queue and do not establish recurring income.
- In `weekly_briefing`, `openAlertsCount` covers the full visible scope. The
  preview shows up to ten alerts. `pendingSubscriptionConfirmationsCount`
  includes every cadence and `pendingYearlyConfirmationsCount` is its yearly
  subset. Upcoming unconfirmed charges have a separate count and do not
  increase the expected total.
- `cashflow.moneyFlow.monthlyAllocations` includes unpaired internal movements
  marked on a pocket, savings, investment or loan account. Only a paired
  movement establishes a corridor between two identified accounts. On the
  first sync after an upgrade, Bilan can also link two bank entries already
  marked as internal by AI when they uniquely match. This preserves each
  entry's classification. Sync reports these links as transfers detected.
- `survival_view.availableMoney` reports booked `cardDebtBase` and
  `overdraftBase` separately. `netLiquidAfterCardsAndOverdraftsBase` shows
  the cash left after covering both. A missing conversion rate makes the
  affected debt and net amounts `null`. Runway uses available cash and monthly
  costs. In `overview`, bank and role shares are `null` when a balance included
  in net worth is negative.

## Remote & Cloud Agents (Streamable HTTP + SSE)

To connect cloud or external agents (Hark, Grokbot, ChatGPT, Claude web, OpenClaw, n8n, LangChain, custom apps):

1. Open **AI apps → Cloud & remote** in `bilan setup` (or run `bilan gateway --tunnel`).
2. Click **New API key**, choose **Read-only** (recommended) and optionally lock the key to a single entity (e.g. `Personal` or `UK Ltd`).
3. Click **Start HTTPS tunnel** (uses `cloudflared` on isolated port `8789`, never exposing the Setup UI on `8788` or `.pem` keys).
4. Paste the `/mcp` URL (or `/sse` for legacy SSE clients) and `Authorization: Bearer bilan_sk_...` header into your agent:

```json
{
  "mcpServers": {
    "bilan": {
      "url": "https://<your-tunnel>.trycloudflare.com/mcp",
      "headers": {
        "Authorization": "Bearer bilan_sk_..."
      }
    }
  }
}
```

For a permanent custom domain instead of a quick tunnel URL, set `CLOUDFLARE_TUNNEL_TOKEN` (and optionally `CLOUDFLARE_TUNNEL_PUBLIC_URL`) in `.env`.

## Slow banks and partial syncs

Enable Banking requests time out after 60 seconds per attempt. To change
this, set `BILAN_ENABLE_BANKING_TIMEOUT_MS` in your environment or Bilan
`.env` file. Values must be whole milliseconds from 1 to 300000. Invalid
values use the default. GET requests retry up to twice, after 0.5 and 1
second, on timeouts or HTTP 502, 503 and 504. Authorization requests and
HTTP 401, 403 and 429 responses are never automatically retried.

If a bank still times out, Bilan keeps the pages it received and tries the
remaining accounts. A partial result carries `status: "error"` and
`partial: true` so clients can warn about gaps. The counters show saved
transactions and complete account histories. Unchanged transactions do
not increase `transactionsUpdated`. The last successful sync time
stays unchanged. Missing pending transactions are reconciled only within
the date range of a complete response. If any bank returns a partial result,
Bilan still matches transfers and applies rules. It defers subscription
updates and spending alerts to avoid treating missing pages as evidence of
a cancellation or income drop. Run `bilan sync` again when the bank recovers,
using the same lookback for a custom historical import.

## Background Sync (Linux / Cron Alternative)

On macOS, use **Banks -> Background auto-sync** or `bilan schedule enable 2x`. On Linux or custom setups:

```bash
0 8,14,20 * * * /path/to/node /path/to/bilan/dist/src/index.js sync >> ~/.bilan/logs/autosync.log 2>&1
```

## License

MIT. See [LICENSE](./LICENSE).
