# Contributing to bilan

Contributions are welcome — especially new regional bank/broker providers, CSV presets, and starter categorization rules!

## Adding a New Bank or Broker Provider

All data sources implement the `BankProvider` interface in `src/providers/types.ts`:

```ts
export interface BankProvider {
  readonly name: string;
  fetchAccounts(connection: ConnectionRow): Promise<NormalizedAccount[]>;
  fetchTransactions(
    connection: ConnectionRow,
    account: AccountRow,
    dateFrom: string,
    dateTo?: string
  ): Promise<NormalizedTransaction[]>;
}
```

### Great provider ideas for PRs
- **SimpleFIN Bridge** (US & Canada — single setup token, ~1.50 USD/mo)
- **Monzo Personal OAuth** (UK native API)
- **Wise Personal API Token** (global read-only token without 180-day re-auth)
- **Interactive Brokers (IBKR) Flex Query** / **Trading212** (investment portfolios)
- **Bank-specific CSV/OFX/MT940 presets**

## Development Workflow

```bash
npm install
npm test
npm run setup -- --no-open
```

Please ensure:
- Strict TypeScript compilation passes (`npm run build`).
- All unit and E2E MCP stdio tests pass (`npm test`).
- Never print debug logs to `stdout` in the MCP server path (use `console.error` so MCP JSON-RPC stdio remains pure).
- Never log private keys, raw IBANs, or bank credentials.
