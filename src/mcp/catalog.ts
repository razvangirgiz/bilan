import { z } from "zod";
import { emailEvidenceSchema } from "../engine/email-evidence.js";
import { ACCOUNT_TYPES } from "../providers/types.js";
import { formatLocalDate, isValidIsoDate } from "../utils/dates.js";

const entity = z.string().trim().min(1).optional().describe("id:<ID>, name, country, personal, business or all.");
const day = z.string().refine(isValidIsoDate, "Use a real date in YYYY-MM-DD format.");
const summary = z.enum(["summary", "full"]).optional();
const page = {
  detail: z.enum(["summary", "compact", "full"]).optional().describe("Totals only, short rows or all fields."),
  offset: z.number().int().nonnegative().optional().describe("Use nextOffset from the last page."),
};

function dateRange(input: { dateFrom?: string; dateTo?: string }) {
  return !input.dateFrom || !input.dateTo || input.dateFrom <= input.dateTo;
}
const rangeIssue = { path: ["dateTo"], message: "dateTo must be on or after dateFrom." };

// Static by construction. A request never contributes a token, workspace or ledger
// value to a description. Build only the schemas the client lists or calls.
export const catalog = {
  overview: () => ({
    title: "Financial Overview",
    description:
      "Start here for balances, this month, alerts and workspace IDs. Use detail=summary for a quick answer.",
    inputSchema: z.strictObject({
      detail: summary,
      entity,
    }),
    annotations: { readOnlyHint: true, openWorldHint: true },
  }),
  list_accounts: () => ({
    title: "List Accounts",
    description:
      "Account IDs, aliases, balances and timestamps. Use detail=summary to omit metadata.",
    inputSchema: z.strictObject({
      detail: summary,
      includeHidden: z
        .boolean()
        .optional()
        .describe("Include accounts marked hidden (default false)."),
      entity,
    }),
    annotations: { readOnlyHint: true, openWorldHint: true },
  }),
  transactions: () => ({
    title: "Search Transactions",
    description:
      "Find payments. Use detail=summary for totals across all matches, compact to browse, transactionId to inspect. Use cashflow for refund-adjusted spending.",
    inputSchema: z.strictObject({
      transactionId: z.string().trim().min(1).optional().describe("One payment by ID. Returns full details by default."),
      dateFrom: day.optional().describe("Inclusive YYYY-MM-DD."),
      dateTo: day.optional().describe("Inclusive YYYY-MM-DD."),
      entity,
      accountId: z.string().trim().min(1).optional(),
      bankName: z.string().trim().min(1).optional().describe("Partial bank name."),
      category: z.string().trim().min(1).optional().describe("Exact category. Only matching split lines count."),
      tag: z.string().trim().min(1).optional(),
      search: z.string().trim().min(1).optional().describe("Merchant, description, notes or counterparty."),
      direction: z.enum(["debit", "credit"]).optional(),
      minAmountBase: z.number().nonnegative().optional().describe("Min absolute payment in base currency."),
      maxAmountBase: z.number().nonnegative().optional().describe("Max absolute payment in base currency."),
      includeInternalTransfers: z.boolean().optional().describe("Default true. Cashflow totals exclude internal transfers."),
      limit: z.number().int().min(1).max(250).optional(),
      ...page,
    }).refine(dateRange, rangeIssue).refine(
      input => input.minAmountBase === undefined || input.maxAmountBase === undefined ||
        input.minAmountBase <= input.maxAmountBase,
      { path: ["maxAmountBase"], message: "maxAmountBase must be at least minAmountBase." }
    ),
    annotations: { readOnlyHint: true, openWorldHint: false },
  }),
  cashflow: () => ({
    title: "Cashflow Report",
    description:
      "Refund-adjusted income, expenses and savings by month. Full adds categories, merchants and internal flows.",
    inputSchema: z.strictObject({
      entity,
      months: z.number().int().min(1).max(24).optional().describe("Recent months including this one. Default 3."),
      dateFrom: day.optional().describe("Inclusive YYYY-MM-DD."),
      dateTo: day.optional().describe("Inclusive YYYY-MM-DD."),
      detail: summary,
    }).refine(input => dateRange({ ...input, dateTo: input.dateTo ?? formatLocalDate() }), rangeIssue).refine(
      input => input.months === undefined || !input.dateFrom,
      { path: ["months"], message: "Choose months or an explicit dateFrom." }
    ),
    annotations: { readOnlyHint: true, openWorldHint: false },
  }),
  recurring: () => ({
    title: "Recurring Expenses & Subscriptions",
    description:
      "Detect recurring expenses and estimate monthly and yearly cost. For tracked plans use list_subscriptions.",
    inputSchema: z.strictObject({
      monthsBack: z
        .number()
        .int()
        .min(2)
        .max(24)
        .optional()
        .describe("How many months of history to analyze (default 6)."),
      entity,
    }),
    annotations: { readOnlyHint: true, openWorldHint: false },
  }),
  list_uncategorized: () => ({
    title: "Uncategorized Transactions Queue",
    description:
      "Review payments without a category, excluding internal transfers and matched refunds.",
    inputSchema: z.strictObject({
      limit: z.number().int().min(1).max(100).optional(),
      ...page,
      entity,
    }),
    annotations: { readOnlyHint: true, openWorldHint: false },
  }),
  budget_status: () => ({
    title: "Monthly Budget Status",
    description:
      "Monthly limits, spending and warnings by category, tag and overall.",
    inputSchema: z.strictObject({
      month: z
        .string()
        .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
        .optional()
        .describe("Month to evaluate in YYYY-MM format (defaults to current month)."),
      entity,
    }),
    annotations: { readOnlyHint: true, openWorldHint: true },
  }),
  sync_status: () => ({
    title: "Bank Connections & Sync Status",
    description:
      "Bank consent, last sync and errors. Use detail=full for recent runs. Does not sync.",
    inputSchema: z.strictObject({ detail: summary }),
    annotations: { readOnlyHint: true, openWorldHint: false },
  }),
  unmarked_transfers: () => ({
    title: "List Unmarked Transfers to People",
    description:
      "Unclassified transfers to people. Ask the user about their purpose before categorizing.",
    inputSchema: z.strictObject({
      entity,
      limit: z.number().int().min(1).max(200).optional().describe("Max items to return (default 50)."),
    }),
    annotations: { readOnlyHint: true },
  }),
  list_alerts: () => ({
    title: "List Financial Alerts",
    description:
      "Find alerts by status or kind across bills, spending, income, plans and statement reviews.",
    inputSchema: z.strictObject({
      entity,
      status: z.enum(["open", "acknowledged", "dismissed", "all"]).optional().describe("Default 'open'."),
      kind: z
        .enum([
          "new_subscription",
          "price_increase",
          "trial_converted",
          "renewal_reminder",
          "duplicate_service",
          "debt_missed_payment",
          "debt_amount_changed",
          "category_drift",
          "income_drop",
          "wish_affordable",
          "import_balance_mismatch",
          "import_needs_review",
        ])
        .optional(),
      limit: z.number().int().min(1).max(200).optional(),
    }),
    annotations: { readOnlyHint: true },
  }),
  list_import_reviews: () => ({
    title: "List Statement Near-Match Review Queue",
    description:
      "Returns statement upload rows that were near matches (same amount, 2-3 days apart or differing description) waiting for user review instead of being imported or dropped.",
    inputSchema: z.strictObject({
      entity,
      accountId: z.string().optional(),
      status: z.enum(["pending", "all"]).optional().describe("Default 'pending'."),
      limit: z.number().int().min(1).max(200).optional(),
    }),
    annotations: { readOnlyHint: true },
  }),
  cash_balance: () => ({
    title: "Cash Wallet Balance & Recent Entries",
    description:
      "Cash wallets with converted balances, recent entries, transfers and count adjustments.",
    inputSchema: z.strictObject({
      entity,
      currency: z.string().length(3).optional(),
      limit: z.number().int().min(1).max(100).optional(),
    }),
    annotations: { readOnlyHint: true },
  }),
  list_subscriptions: () => ({
    title: "List Subscriptions & Free Trials",
    description:
      "Tracked subscriptions and trials. For email reconciliation use authorized receipt and notice facts for one entity. Never send message bodies or credentials. Only unique exact charges match.",
    inputSchema: z.strictObject({
      emailEvidence: emailEvidenceSchema.optional().describe("Group by contract, not vendor. Include the latest notices. No status filter."),
      status: z
        .enum(["active", "pending_confirmation", "possibly_cancelled", "ignored", "trial", "all"])
        .optional()
        .describe("Status filter (defaults to all non-ignored subscriptions & trials)."),
      accountId: z.string().optional().describe("Filter by account ID."),
      entity,
    }),
    annotations: { readOnlyHint: true },
  }),
  subscription_total: () => ({
    title: "Total Monthly & Annual Subscription Spend",
    description:
      "Monthly and annual cost of active subscriptions by workspace.",
    inputSchema: z.strictObject({
      entity,
    }),
    annotations: { readOnlyHint: true },
  }),
  upcoming_charges: () => ({
    title: "Upcoming Recurring Charges",
    description:
      "Subscriptions, ending trials and debt payments due in the next N days.",
    inputSchema: z.strictObject({
      days: z.number().int().min(1).max(365).optional().describe("Lookahead window in days (default 30)."),
      entity,
    }),
    annotations: { readOnlyHint: true },
  }),
  renewals: () => ({
    title: "Renewal Countdown (Subscriptions & Trials)",
    description:
      "Upcoming renewals, trials and pending annual plans ordered by due date.",
    inputSchema: z.strictObject({
      entity,
      includePending: z.boolean().optional().describe("Include yearly plans awaiting confirmation (default true)."),
    }),
    annotations: { readOnlyHint: true },
  }),
  debts: () => ({
    title: "List Debts & Amortization Schedule",
    description:
      "Debt balances, payments, expected payoff dates and interest in base currency.",
    inputSchema: z.strictObject({
      entity,
      includePaidOff: z.boolean().optional().describe("Include paid-off debts (default false)."),
    }),
    annotations: { readOnlyHint: true },
  }),
  monthly_outgoings: () => ({
    title: "Total Monthly Outgoings (Zero-Overlap)",
    description:
      "Monthly subscriptions, incremental debt payments and fixed bills without overlapping credit card charges.",
    inputSchema: z.strictObject({
      entity,
    }),
    annotations: { readOnlyHint: true },
  }),
  spending_pattern: () => ({
    title: "Spending Patterns, Category Drift & Income Baselines",
    description:
      "Compare spending with complete months, isolate one-offs and flag category drift or income drops.",
    inputSchema: z.strictObject({
      months: z.number().int().min(2).max(24).optional().describe("Baseline window in complete months (default 6)."),
      entity,
    }),
    annotations: { readOnlyHint: true },
  }),
  survival_view: () => ({
    title: "Survival View & Ordered Cut List",
    description:
      "Essential monthly costs, cash runway and an ordered list of cuts with potential savings.",
    inputSchema: z.strictObject({
      entity,
    }),
    annotations: { readOnlyHint: true },
  }),
  wishlist: () => ({
    title: "Wish List & Affordability Waterfall",
    description:
      "Planned purchases with coverage, estimated affordable dates and possible matching transactions.",
    inputSchema: z.strictObject({
      entity,
      includeClosed: z.boolean().optional().describe("Include bought and cancelled items (default false)."),
    }),
    annotations: { readOnlyHint: true },
  }),
  can_afford: () => ({
    title: "Can I Afford This Purchase?",
    description:
      "Check one workspace against cash, reserve and bills. Follow decision, reason and issues. Ask about gaps for needs_info.",
    inputSchema: z.strictObject({
      amount: z.number().positive().describe("Purchase amount."),
      currency: z.string().length(3).optional().describe("Currency code (defaults to base currency)."),
      entity,
    }),
    annotations: { readOnlyHint: true },
  }),
  cashflow_forecast: () => ({
    title: "Daily Cash Forecast",
    description:
      "Project cash by workspace. Check status, reserve and account shortfalls. Transfers are hypothetical within one workspace only.",
    inputSchema: z.strictObject({
      entity,
      days: z.number().int().min(1).max(30).optional().describe("Number of future dates. Defaults to 30. Today is separate."),
      detail: z.enum(["summary", "daily", "events"]).optional().describe("Risks and totals, daily balances or all movements."),
      transfers: z.array(z.strictObject({
        date: day.describe("Future date in YYYY-MM-DD format."),
        fromAccountId: z.string().min(1),
        toAccountId: z.string().min(1),
        amount: z.number().positive().describe("Positive amount in the accounts' shared currency."),
      })).max(60).optional(),
    }),
    annotations: { readOnlyHint: true },
  }),
  weekly_briefing: () => ({
    title: "Weekly Financial Briefing",
    description:
      "Weekly spending, income changes, dues, forecast, wishlist and actions. Marks delivered with write access.",
    inputSchema: z.strictObject({
      entity,
    }),
    annotations: { readOnlyHint: true },
  }),
  manage_entities: () => ({
    title: "Manage Personal & Business Entities",
    description:
      "List, create, update or delete personal and business workspaces and link accounts.",
    inputSchema: z.strictObject({
      action: z.enum(["list", "create", "update", "delete"]),
      entityIdOrName: z
        .string()
        .optional()
        .describe("Target entity ID or name for 'update' or 'delete'."),
      name: z.string().min(1).max(60).optional().describe("Entity name (e.g. 'Acme UK Ltd', 'Firma RO SRL')."),
      kind: z.enum(["personal", "business"]).optional().describe("Default 'business' for new entities."),
      country: z
        .string()
        .max(40)
        .nullable()
        .optional()
        .describe("Jurisdiction country code or name (e.g. 'RO', 'GB' / 'UK', 'US')."),
      currency: z
        .string()
        .length(3)
        .nullable()
        .optional()
        .describe("Optional primary reporting currency for this entity (e.g. 'GBP', 'RON', 'EUR')."),
      color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().describe("Optional hex accent color (e.g. '#27272A')."),
      taxId: z.string().max(40).nullable().optional().describe("Optional CUI / VAT / company registration number."),
      notes: z
        .string()
        .max(1000)
        .nullable()
        .optional()
        .describe("Free-text context for AI agents (e.g. activity, tax regime, which accounts/banks belong here)."),
      accountIds: z
        .array(z.string())
        .optional()
        .describe("Optional list of account IDs to link to this entity."),
    }),
    annotations: { readOnlyHint: false, destructiveHint: true },
  }),
  update_account: () => ({
    title: "Update Account Settings",
    description:
      "Edit alias, workspace, role, primary status, notes, net worth inclusion or visibility.",
    inputSchema: z.strictObject({
      accountId: z.string().describe("Account ID from list_accounts."),
      alias: z.string().min(1).max(80).optional().describe("New friendly name."),
      entityId: z
        .string()
        .optional()
        .describe("Entity ID or name (e.g. 'personal' or 'Acme SRL') to link this account to."),
      accountType: z
        .enum(ACCOUNT_TYPES)
        .optional()
        .describe("Account role: checking (main flow), pocket (bills/sinking fund), savings (vault/deposit), investment (portfolio), card, loan, or other."),
      isPrimary: z
        .boolean()
        .optional()
        .describe("Mark as a primary cashflow hub account where income enters and daily spending leaves."),
      notes: z
        .string()
        .max(300)
        .nullable()
        .optional()
        .describe("Short note about this account's purpose (e.g. 'Dedicated pocket for monthly bank loan installment')."),
      includeInNetWorth: z.boolean().optional(),
      hidden: z.boolean().optional(),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  }),
  tag_transactions: () => ({
    title: "Categorize & Tag Transactions",
    description:
      "Bulk edit categories, tags, notes and internal flags. Manual edits survive future syncs.",
    inputSchema: z.strictObject({
      updates: z
        .array(
          z.strictObject({
            transactionId: z.string().describe("Transaction ID."),
            category: z
              .string()
              .nullable()
              .optional()
              .describe("Category name (e.g. 'Groceries', 'Dining & Coffee', 'Travel')."),
            addTags: z
              .array(z.string())
              .optional()
              .describe("Tags to append (e.g. ['vacation', 'london'])."),
            replaceTags: z
              .array(z.string())
              .optional()
              .describe("Replaces all existing tags on this transaction."),
            notes: z.string().nullable().optional().describe("Personal note."),
            isInternalTransfer: z
              .boolean()
              .optional()
              .describe("Mark true to exclude from income/expense/budget totals."),
          })
        )
        .min(1)
        .max(100),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  }),
  own_destinations: () => ({
    title: "Review own bank transfers",
    description: "Only after explicit user approval: confirm_once for one booked transaction, remember for all eligible transfers with the same verified account identifier within this entity. Never infer ownership from a name, bank or amount. Use a nickname only. Use forget with registrationId, forget_once with transactionId.",
    inputSchema: z.strictObject({
      action: z.enum(["list", "confirm_once", "remember", "forget", "forget_once"]),
      entity: z.string().optional(),
      transactionId: z.string().optional(),
      registrationId: z.string().optional(),
      label: z.string().max(40).optional(),
      confirmed: z.boolean().optional(),
    }),
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  }),
  mark_transaction: () => ({
    title: "Mark or Split a Single Transaction",
    description:
      "Marks a single transaction with a user-confirmed category and note, OR splits one payment across multiple categories (amounts must sum to the transaction total). Applies strictly to that one transaction and locks it (user_locked=1) so automatic categorization and later imports never overwrite it.",
    inputSchema: z.strictObject({
      id: z.string().min(1).describe("Transaction ID."),
      category: z
        .string()
        .nullable()
        .optional()
        .describe("Single category name (omit when using splits; pass null to clear)."),
      note: z.string().nullable().optional().describe("Optional note explaining what the payment was for."),
      splits: z
        .array(
          z.strictObject({
            category: z.string().min(1).describe("Category for this portion."),
            amount: z.number().positive().describe("Positive amount in the transaction's native currency."),
            note: z.string().nullable().optional().describe("Optional note for this split line."),
          })
        )
        .min(2)
        .max(20)
        .optional()
        .describe("Split one transaction across 2-20 categories. Positive amounts must sum to abs(transaction.amount)."),
      isInternalTransfer: z.boolean().optional(),
      isPersonTransfer: z
        .boolean()
        .optional()
        .describe("Override whether this transaction is classified as a transfer to a person."),
      isOneOff: z
        .boolean()
        .optional()
        .describe("Mark true to isolate as a large one-off payment in spending baselines."),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  }),
  acknowledge_alert: () => ({
    title: "Acknowledge or Dismiss Alert",
    description: "Marks an open financial alert as acknowledged or dismissed.",
    inputSchema: z.strictObject({
      id: z.string().min(1).describe("Alert ID (e.g. 'alert_...')."),
      status: z.enum(["acknowledged", "dismissed"]).optional().describe("Default 'acknowledged'."),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  }),
  manage_rules: () => ({
    title: "Manage Auto-Categorization Rules",
    description:
      "List, create, delete, or re-apply deterministic rules that automatically assign categories, tags, or internal-transfer flags during every sync. Supports plain substring match or /regex/i patterns.",
    inputSchema: z.strictObject({
      action: z.enum(["list", "create", "delete", "apply"]),
      ruleId: z.number().int().optional().describe("Required for 'delete'."),
      overwriteManual: z
        .boolean()
        .optional()
        .describe("For 'apply': if true, re-evaluates even previously categorized rows (default false)."),
      rule: z
        .strictObject({
          name: z.string().min(1),
          priority: z.number().int().optional().describe("Lower runs first (default 100)."),
          matchMerchant: z.string().nullable().optional().describe("Substring or /regex/i."),
          matchDescription: z.string().nullable().optional().describe("Substring or /regex/i."),
          matchAccountId: z.string().nullable().optional(),
          matchDirection: z.enum(["debit", "credit", "any"]).optional(),
          minAmount: z.number().nullable().optional(),
          maxAmount: z.number().nullable().optional(),
          matchDayOfMonth: z
            .number()
            .int()
            .min(1)
            .max(31)
            .nullable()
            .optional()
            .describe("Fixed day of month (1..31, matched with ±dayTolerance days). Required with fixed amount for person-transfer rules without a reference keyword."),
          dayTolerance: z.number().int().min(0).max(3).optional().describe("Day-of-month tolerance (0-3, default 2)."),
          forPersonTransfer: z.boolean().optional(),
          setCategory: z.string().nullable().optional(),
          addTags: z.array(z.string()).optional(),
          setInternalTransfer: z.boolean().nullable().optional(),
        })
        .optional()
        .describe("Required for 'create'."),
    }),
    annotations: { readOnlyHint: false, destructiveHint: true },
  }),
  manage_budgets: () => ({
    title: "Manage Monthly Budgets",
    description:
      "List, create/update ('upsert'), or delete monthly spending budgets targeting a category, a tag, or total monthly spending. Budgets can be defined in any currency and automatically aggregate multi-currency spending.",
    inputSchema: z.strictObject({
      action: z.enum(["list", "upsert", "delete"]),
      nameOrId: z.string().optional().describe("Budget name or numeric ID for 'delete'."),
      budget: z
        .strictObject({
          name: z.string().min(1).describe("Unique budget name (e.g. 'Groceries')."),
          targetType: z.enum(["category", "tag", "total"]),
          targetValue: z
            .string()
            .nullable()
            .optional()
            .describe("Category or tag name (omit for 'total')."),
          monthlyLimit: z.number().positive().describe("Monthly spending limit."),
          currency: z.string().length(3).optional().describe("3-letter currency (default base currency)."),
          alertThresholdPct: z.number().int().min(10).max(100).optional().describe("Warning threshold % (default 80)."),
          entityId: z
            .string()
            .nullable()
            .optional()
            .describe("Optional entity ID or name to scope this budget (omit for all entities)."),
          enabled: z.boolean().optional(),
        })
        .optional()
        .describe("Required for 'upsert'."),
    }),
    annotations: { readOnlyHint: false, destructiveHint: true },
  }),
  add_cash_payment: () => ({
    title: "Record Cash Payment",
    description:
      "Records something paid in cash in the Cash Wallet (lowers cash balance and counts in spending everywhere like a card payment).",
    inputSchema: z.strictObject({
      amount: z.number().positive().describe("Positive amount paid in cash."),
      category: z.string().min(1).describe("Spending category (e.g. 'Dining & Coffee', 'Groceries', 'Health')."),
      note: z.string().nullable().optional().describe("What was paid for."),
      date: z.string().optional().describe("ISO date YYYY-MM-DD (defaults to today)."),
      currency: z.string().length(3).optional().describe("3-letter currency (defaults to base currency)."),
      entity: z.string().optional().describe("Optional entity ID or name (defaults to personal or token scope)."),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false },
  }),
  add_cash_received: () => ({
    title: "Record Cash Received",
    description:
      "Records cash received with its origin/source (e.g. client paying in cash, sale, or gift). Counts as income when isIncome is true (default), or excluded from income when isIncome=false.",
    inputSchema: z.strictObject({
      amount: z.number().positive().describe("Positive cash amount received."),
      source: z.string().min(1).describe("Where the cash came from (e.g. 'Client cash payment', 'Used bike sale', 'Birthday gift')."),
      note: z.string().nullable().optional(),
      isIncome: z.boolean().optional().describe("True if real income (default true); set false for gifts/reimbursements."),
      date: z.string().optional().describe("ISO date YYYY-MM-DD (defaults to today)."),
      currency: z.string().length(3).optional(),
      entity: z.string().optional(),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false },
  }),
  reconcile_cash_balance: () => ({
    title: "Reconcile Cash Wallet by Counting Cash in Hand",
    description:
      "Sets initial opening cash balance (on fresh wallet or with isOpeningBalance=true, zero phantom income) OR corrects mid-stream balance from physical cash count (shortfall recorded as uncategorized cash spending; overage excluded from income).",
    inputSchema: z.strictObject({
      countedBalance: z.number().min(0).describe("Actual cash counted in hand."),
      currency: z.string().length(3).optional(),
      entity: z.string().optional(),
      isOpeningBalance: z.boolean().optional(),
      date: z.string().optional(),
      note: z.string().nullable().optional(),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false },
  }),
  link_cash_transfer: () => ({
    title: "Pair Bank ATM Withdrawal or Cash Deposit With Cash Wallet",
    description:
      "Links a bank transaction (including foreign-currency ATM withdrawals) to the Cash Wallet as a zero-sum internal transfer so nothing is double-counted.",
    inputSchema: z.strictObject({
      transactionId: z.string().min(1),
      cashAmount: z.number().positive().optional().describe("Actual cash received/deposited if different currency (e.g. 100 EUR from a -515 RON ATM debit)."),
      cashCurrency: z.string().length(3).optional(),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false },
  }),
  delete_cash_entry: () => ({
    title: "Delete Mistyped Cash Wallet Entry",
    description: "Deletes a Cash Wallet entry and atomically reverses its impact on the Cash Wallet balance.",
    inputSchema: z.strictObject({
      transactionId: z.string().min(1),
    }),
    annotations: { readOnlyHint: false, destructiveHint: true },
  }),
  resolve_import_review: () => ({
    title: "Resolve Statement Review Item",
    description:
      "Resolves a pending near-match statement upload item by either importing it as a new transaction ('import') or skipping it as a confirmed duplicate ('skip'). Automatically re-runs statement balance reconciliation once the last item is resolved.",
    inputSchema: z.strictObject({
      reviewId: z.number().int().positive().describe("Review queue item ID from list_import_reviews."),
      action: z.enum(["import", "skip"]),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false },
  }),
  review_subscription: () => ({
    title: "Confirm, Ignore, Retag or Annotate Subscription",
    description:
      "Updates a detected or manual subscription: 'confirm' (marks pending yearly plan active and resolves alert), 'ignore' (hides false positive permanently), 'retag' (moves Personal/Business entity, category, or cadence), 'set_note' (records why it is kept), 'reactivate', or 'delete'.",
    inputSchema: z.strictObject({
      id: z.string().min(1).describe("Subscription ID (e.g. 'sub_...')."),
      action: z.enum(["confirm", "ignore", "retag", "set_note", "reactivate", "delete"]),
      entity: z.string().optional().describe("New entity ID/name when retagging."),
      category: z.string().nullable().optional().describe("Category name when retagging."),
      cadence: z.enum(["weekly", "monthly", "quarterly", "yearly"]).optional(),
      note: z.string().max(300).nullable().optional().describe("Short note explaining why this subscription is kept."),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  }),
  add_trial: () => ({
    title: "Record a Free Trial",
    description:
      "Records a free trial manually (since trials leave no initial charge), with end date, price it converts to, account/card, and reminder before expiry (default 3 days). Automatically converts into a normal subscription when the first real charge appears.",
    inputSchema: z.strictObject({
      service: z.string().min(1).max(120).describe("Service name (e.g. 'Cursor Pro', 'Adobe Creative Cloud')."),
      endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("Trial end date (YYYY-MM-DD)."),
      priceAfter: z.number().min(0.01).describe("Price it converts to after the trial ends."),
      currency: z.string().length(3).optional().describe("3-letter currency code (defaults to account currency or base currency)."),
      cadence: z.enum(["weekly", "monthly", "quarterly", "yearly"]).optional().describe("Billing cadence after conversion (default 'monthly')."),
      accountId: z.string().optional().describe("Optional account/card ID that will be charged."),
      entity: z.string().optional().describe("Entity ID or name (default 'personal', or locked token entity)."),
      reminderDaysBefore: z.number().int().min(0).max(60).nullable().optional().describe("Days before endDate to remind (default 3; pass null to disable)."),
      note: z.string().max(300).nullable().optional().describe("Note on why you started the trial."),
      category: z.string().max(80).nullable().optional(),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false },
  }),
  set_reminder: () => ({
    title: "Configure Subscription or Trial Reminder",
    description:
      "Changes how many days before renewal a subscription or free trial triggers a reminder (default 3 days, 7 for yearly), or disables the reminder by passing daysBefore=null.",
    inputSchema: z.strictObject({
      id: z.string().min(1).describe("Subscription or trial ID (e.g. 'sub_...')."),
      daysBefore: z
        .number()
        .int()
        .min(0)
        .max(60)
        .nullable()
        .describe("Days before due date to remind (0-60), or null to turn reminders off."),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  }),
  add_debt: () => ({
    title: "Record a Debt (Loan, Leasing, Credit Card, BNPL or Person)",
    description:
      "Records a debt manually so repayments in bank data are matched automatically and the balance decays over time. Use accountId for the checking account or funding pocket (e.g. Revolut Loan Pocket) that pays the lender; use linkedLiabilityAccountId strictly for a true connected liability account ('card' or negative-balance 'loan').",
    inputSchema: z.strictObject({
      lender: z.string().min(1).max(120).describe("Lender or person name (e.g. 'BT Leasing', 'ING Credit', 'Andrei Popescu')."),
      debtType: z.enum(["loan", "leasing", "credit_card", "bnpl", "person"]).optional().describe("Default 'loan'."),
      balance: z.number().min(0).describe("Current remaining balance left to pay."),
      originalAmount: z.number().positive().optional().describe("Original borrowed amount (defaults to balance)."),
      currency: z.string().length(3).optional().describe("Debt currency (e.g. EUR, RON; defaults to base currency)."),
      rate: z.number().min(0).max(200).optional().describe("Annual interest rate APR in % (e.g. 7.5 for 7.5%; default 0)."),
      rateType: z.enum(["fixed", "variable"]).optional().describe("Default 'fixed'."),
      monthlyPayment: z.number().positive().nullable().optional().describe("Scheduled monthly repayment (omit or null for flexible/person debts)."),
      dueDay: z.number().int().min(1).max(31).nullable().optional().describe("Day of month due (1-31; omit or null for flexible debts)."),
      accountId: z.string().nullable().optional().describe("Checking account or funding pocket ID that pays this debt."),
      linkedLiabilityAccountId: z.string().nullable().optional().describe("Strictly for connected liability account ('card' or 'loan' account_type)."),
      entity: z.string().optional().describe("Entity ID or name (default 'personal' or locked token entity)."),
      startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
      endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
      balanceAsOfDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Date the balance applies to (YYYY-MM-DD; defaults to today). Repayments strictly after this date reduce the balance."),
      priority: z.enum(["essential", "important", "nice_to_have"]).optional().describe("Default 'essential'."),
      notes: z.string().max(400).nullable().optional(),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false },
  }),
  update_debt_balance: () => ({
    title: "Override Debt Balance From Statement",
    description:
      "Replaces the calculated debt balance with the authoritative figure from a lender statement and resets balance_as_of_date.",
    inputSchema: z.strictObject({
      id: z.string().min(1).describe("Debt ID (e.g. 'debt_...')."),
      balance: z.number().min(0).describe("Authoritative remaining balance from the lender statement."),
      asOfDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Statement date (defaults to today)."),
      notes: z.string().max(400).nullable().optional(),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  }),
  update_debt: () => ({
    title: "Update Debt Terms",
    description: "Updates interest rate, monthly payment, due day, accounts, status, priority, or notes on a tracked debt.",
    inputSchema: z.strictObject({
      id: z.string().min(1),
      lender: z.string().min(1).max(120).optional(),
      debtType: z.enum(["loan", "leasing", "credit_card", "bnpl", "person"]).optional(),
      originalAmount: z.number().positive().optional(),
      rate: z.number().min(0).max(200).optional(),
      rateType: z.enum(["fixed", "variable"]).optional(),
      monthlyPayment: z.number().positive().nullable().optional(),
      dueDay: z.number().int().min(1).max(31).nullable().optional(),
      accountId: z.string().nullable().optional(),
      linkedLiabilityAccountId: z.string().nullable().optional(),
      entity: z.string().optional(),
      startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
      endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
      status: z.enum(["active", "paid_off"]).optional(),
      priority: z.enum(["essential", "important", "nice_to_have"]).optional(),
      notes: z.string().max(400).nullable().optional(),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  }),
  delete_debt: () => ({
    title: "Delete Tracked Debt",
    description: "Deletes a debt record and resolves its open alerts.",
    inputSchema: z.strictObject({
      id: z.string().min(1),
    }),
    annotations: { readOnlyHint: false, destructiveHint: true },
  }),
  set_priority: () => ({
    title: "Set Expense or Category Priority",
    description:
      "Assigns an expense priority ('essential', 'important', or 'nice_to_have' / 'nice to have') to a subscription ('sub_...'), a debt ('debt_...'), or a spending category name (e.g. 'Groceries', 'Dining & Coffee').",
    inputSchema: z.strictObject({
      id: z.string().min(1).describe("Subscription ID ('sub_...'), debt ID ('debt_...'), or category name."),
      priority: z
        .enum(["essential", "important", "nice_to_have", "nice to have"])
        .describe("Priority tier."),
      entity: z.string().optional().describe("Entity scope for category priorities (default 'personal' or locked token entity)."),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  }),
  add_wish: () => ({
    title: "Add Planned Purchase to Wish List",
    description:
      "Adds an item to the wish list with price, currency, priority rank (1 = highest), optional target date, link, and note. Free money is allocated in priority order without moving any funds.",
    inputSchema: z.strictObject({
      name: z.string().min(1).max(140).describe("Item name (e.g. 'MacBook Pro M4', 'Sony WH-1000XM5')."),
      price: z.number().positive(),
      currency: z.string().length(3).optional().describe("3-letter currency code (defaults to base currency)."),
      priority: z.number().int().min(1).max(9999).optional().describe("Lower number = higher priority (default 100)."),
      targetDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
      link: z.string().max(500).nullable().optional(),
      note: z.string().max(400).nullable().optional(),
      entity: z.string().optional().describe("Entity ID or name (default 'personal' or locked token entity)."),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false },
  }),
  update_wish: () => ({
    title: "Update, Mark Bought or Cancel Wish Item",
    description:
      "Updates a wish list item's price, priority, target date, note, or status ('saving', 'bought', 'cancelled').",
    inputSchema: z.strictObject({
      id: z.string().min(1).describe("Wish ID (e.g. 'wish_...')."),
      name: z.string().min(1).max(140).optional(),
      price: z.number().positive().optional(),
      currency: z.string().length(3).optional(),
      priority: z.number().int().min(1).max(9999).optional(),
      targetDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
      link: z.string().max(500).nullable().optional(),
      note: z.string().max(400).nullable().optional(),
      status: z.enum(["saving", "affordable", "bought", "cancelled"]).optional(),
      boughtTransactionId: z.string().nullable().optional(),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  }),
  configure_planning: () => ({
    title: "Configure Safety Buffer, Payday & Available Cash Accounts",
    description:
      "Set the safety buffer, payday and cash overrides. With the user's confirmation, record a single card statement with the remaining amount in card currency and its due date. This creates no recurring payment or bank transfer.",
    inputSchema: z.strictObject({
      entity: z.string().optional().describe("Entity ID or name (default 'personal' or locked token entity)."),
      safetyBufferAmount: z.number().min(0).optional(),
      safetyBufferCurrency: z.string().length(3).optional(),
      expectedPaydayDay: z.number().int().min(1).max(31).nullable().optional(),
      cardStatement: z.strictObject({
        paymentAccountId: z.string().min(1).nullable().optional().describe("Optional cash account in this workspace from which you expect to pay this statement."),
        accountId: z.string().min(1),
        amountDue: z.number().nonnegative(),
        dueDate: z.string().length(10),
      }).optional(),
      accountCashOverrides: z
        .array(
          z.strictObject({
            accountId: z.string().min(1),
            includeInAvailableCash: z.boolean().nullable(),
          })
        )
        .optional(),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  }),
  sync_now: () => ({
    title: "Sync Bank Accounts Now",
    description:
      "Refreshes FX rates (BNR/ECB) and syncs balances and transactions for all active bank connections (or one specific connectionId), respecting the PSD2 rate-limit guard unless force=true.",
    inputSchema: z.strictObject({
      connectionId: z.string().optional().describe("Optional specific connection ID to sync."),
      force: z.boolean().optional().describe("Bypass PSD2 minimum sync interval guard (default false)."),
      daysBack: z.number().int().min(1).max(365).optional().describe("Number of days to fetch."),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  }),
  list_supported_banks: () => ({
    title: "List Supported Banks (Enable Banking)",
    description:
      "Searches Enable Banking's live list of EU/UK PSD2 banks (ASPSPs) by 2-letter country code (e.g. 'RO', 'GB', 'LT', 'BE') and optional name filter.",
    inputSchema: z.strictObject({
      country: z.string().length(2).optional().describe("ISO 2-letter country code (e.g. RO, GB, LT, BE)."),
      search: z.string().optional().describe("Bank name filter (e.g. 'Transilvania', 'ING', 'Revolut', 'Wise', 'Monzo')."),
    }),
    annotations: { readOnlyHint: true, openWorldHint: true },
  }),
  start_bank_connect: () => ({
    title: "Connect a Real Bank Account (PSD2)",
    description:
      "Starts a PSD2 Strong Customer Authentication (SCA) link for a bank via Enable Banking and spins up a temporary localhost callback server (5 min window). Give the returned authUrl to the user to approve in their banking app (BT Pay, Home'Bank, Monzo, Revolut, Wise). Read-only AISP access only.",
    inputSchema: z.strictObject({
      bankName: z.string().describe("Exact bank name from list_supported_banks."),
      country: z.string().length(2).describe("2-letter ISO country code (e.g. RO, GB, LT, BE)."),
      entityId: z
        .string()
        .optional()
        .describe("Entity ID or name to link the connected accounts to (default 'personal')."),
      psuType: z.enum(["personal", "business"]).optional().describe("Defaults to 'business' if entityId is a business entity, else 'personal'."),
      consentDays: z.number().int().min(1).max(180).optional().describe("Desired consent duration in days (capped by bank max)."),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  }),
  complete_bank_connect: () => ({
    title: "Complete Bank Connection (Paste Callback URL or Code)",
    description:
      "Completes an Enable Banking PSD2 authorization when using an https:// redirect URI (Production mode). Pass the full redirected URL from the browser address bar (containing ?code=...) or the raw authorization code.",
    inputSchema: z.strictObject({
      callbackUrlOrCode: z
        .string()
        .min(4)
        .describe("Full redirect URL (e.g. https://localhost:8787/callback?code=...&state=...) or raw code."),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  }),
  import_statement: () => ({
    title: "Import Bank Statement (CSV or PDF) With Deduplication",
    description:
      "Preview with dryRun before importing CSV, TSV or PDF from the imports directory. Deduplicates against bank history and queues uncertain matches for review.",
    inputSchema: z.strictObject({
      filePath: z
        .string()
        .describe("Filename or path inside `<BILAN_HOME>/imports` (.csv, .tsv, or .pdf; strictly sandboxed)."),
      accountId: z
        .string()
        .optional()
        .describe("Existing account ID to backfill history into (recommended when bank is already connected)."),
      bankName: z.string().optional().describe("Required only when creating a new standalone account without accountId."),
      accountAlias: z.string().optional().describe("Required only when creating a new standalone account without accountId."),
      currency: z.string().length(3).optional().describe("Default 3-letter currency code (inferred from accountId when provided)."),
      currentBalance: z.number().optional(),
      entityId: z.string().optional(),
      password: z.string().optional().describe("Optional password for encrypted PDF statements."),
      openingBalance: z.number().optional().describe("Optional explicit opening balance for reconciliation."),
      closingBalance: z.number().optional().describe("Optional explicit closing balance for reconciliation."),
      dryRun: z.boolean().optional().describe("Preview dedup & reconciliation counts without writing to DB."),
      dateColumn: z.string().optional(),
      amountColumn: z.string().optional(),
      debitColumn: z.string().optional(),
      creditColumn: z.string().optional(),
      currencyColumn: z.string().optional(),
      merchantColumn: z.string().optional(),
      descriptionColumn: z.string().optional(),
      delimiter: z.string().max(1).optional(),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false },
  }),
  import_csv: () => ({
    title: "Import CSV Bank/Broker Statement",
    description:
      "Imports transactions from a CSV statement located inside `<BILAN_HOME>/imports` into an existing account (pass accountId) or a new standalone account.",
    inputSchema: z.strictObject({
      filePath: z
        .string()
        .describe("Filename or path inside `<BILAN_HOME>/imports` (strictly sandboxed to the imports directory)."),
      accountId: z.string().optional().describe("Optional existing account ID to backfill with full 1-to-1 deduplication."),
      bankName: z.string().describe("Institution name (e.g. 'IBKR', 'Salt Bank', 'XTB')."),
      accountAlias: z.string().describe("Friendly account alias (e.g. 'Salt Bank RON')."),
      currency: z.string().length(3).describe("Default 3-letter currency code (e.g. RON, EUR, GBP, USD)."),
      currentBalance: z.number().optional().describe("Optional current balance to record on the account."),
      entityId: z
        .string()
        .optional()
        .describe("Entity ID or name to link this imported account to (default 'personal')."),
      dateColumn: z.string().optional(),
      amountColumn: z.string().optional(),
      debitColumn: z.string().optional(),
      creditColumn: z.string().optional(),
      currencyColumn: z.string().optional(),
      merchantColumn: z.string().optional(),
      descriptionColumn: z.string().optional(),
      delimiter: z.string().max(1).optional(),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false },
  }),
};
