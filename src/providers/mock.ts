import type { AccountRow, ConnectionRow } from "../db/database.js";
import { addDaysLocal, formatLocalDate } from "../utils/dates.js";
import type {
  BankProvider,
  NormalizedAccount,
  NormalizedTransaction,
} from "./types.js";

function dateDaysAgo(daysAgo: number): string {
  return addDaysLocal(-daysAgo);
}

function dateInMonth(monthsBack: number, dayOfMonth: number): string {
  const now = new Date();
  const target = new Date(now.getFullYear(), now.getMonth() - monthsBack, 1);
  const maxDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  const safeDay = Math.min(dayOfMonth, maxDay);
  // Don't generate future dates in current month
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const candidate = new Date(target.getFullYear(), target.getMonth(), safeDay);
  if (candidate > today) {
    return formatLocalDate(today);
  }
  return formatLocalDate(candidate);
}

/**
 * Realistic multi-currency demo provider mirroring Romanian + UK personal banking:
 * BT (RON), ING (RON), Revolut (EUR), Wise (USD), Monzo (GBP).
 */
export class MockBankProvider implements BankProvider {
  public readonly name = "mock";

  getDemoConnections(): Array<{
    id: string;
    bankName: string;
    country: string;
    consentDaysRemaining: number;
  }> {
    return [
      { id: "mock:bt", bankName: "Banca Transilvania", country: "RO", consentDaysRemaining: 145 },
      { id: "mock:ing", bankName: "ING Bank Romania", country: "RO", consentDaysRemaining: 112 },
      { id: "mock:revolut", bankName: "Revolut", country: "LT", consentDaysRemaining: 74 },
      { id: "mock:wise", bankName: "Wise", country: "BE", consentDaysRemaining: 88 },
      { id: "mock:monzo", bankName: "Monzo", country: "GB", consentDaysRemaining: 8 },
    ];
  }

  async fetchAccounts(connection: ConnectionRow): Promise<NormalizedAccount[]> {
    switch (connection.id) {
      case "mock:bt":
        return [
          {
            externalId: "bt-ron-main",
            bankName: "Banca Transilvania",
            defaultAlias: "BT RON Principal",
            accountType: "checking",
            ibanLast4: "4821",
            currency: "RON",
            balance: 18450.35,
            availableBalance: 18120.35,
          },
        ];
      case "mock:ing":
        return [
          {
            externalId: "ing-ron-daily",
            bankName: "ING Bank Romania",
            defaultAlias: "ING RON Zi cu Zi",
            accountType: "checking",
            ibanLast4: "9034",
            currency: "RON",
            balance: 6240.8,
            availableBalance: 6240.8,
          },
          {
            externalId: "ing-ron-savings",
            bankName: "ING Bank Romania",
            defaultAlias: "ING RON Economii",
            accountType: "savings",
            ibanLast4: "9035",
            currency: "RON",
            balance: 42500.0,
            availableBalance: 42500.0,
          },
        ];
      case "mock:revolut":
        return [
          {
            externalId: "rev-eur-main",
            bankName: "Revolut",
            defaultAlias: "Revolut EUR",
            accountType: "checking",
            ibanLast4: "7712",
            currency: "EUR",
            balance: 1640.5,
            availableBalance: 1640.5,
          },
        ];
      case "mock:wise":
        return [
          {
            externalId: "wise-usd-main",
            bankName: "Wise",
            defaultAlias: "Wise USD",
            accountType: "checking",
            ibanLast4: "3109",
            currency: "USD",
            balance: 2850.0,
            availableBalance: 2850.0,
          },
        ];
      case "mock:monzo":
        return [
          {
            externalId: "monzo-gbp-main",
            bankName: "Monzo",
            defaultAlias: "Monzo GBP",
            accountType: "checking",
            ibanLast4: "6402",
            currency: "GBP",
            balance: 1125.4,
            availableBalance: 1125.4,
          },
        ];
      default:
        return [];
    }
  }

  async fetchTransactions(
    _connection: ConnectionRow,
    account: AccountRow,
    dateFrom: string,
    dateTo?: string
  ): Promise<NormalizedTransaction[]> {
    const all = this.generateForAccount(account.external_id);
    const upper = dateTo ?? "9999-12-31";
    return all.filter((tx) => tx.bookingDate >= dateFrom && tx.bookingDate <= upper);
  }

  private generateForAccount(externalId: string): NormalizedTransaction[] {
    const txs: NormalizedTransaction[] = [];

    if (externalId === "bt-ron-main") {
      for (const m of [2, 1, 0]) {
        txs.push(
          {
            externalId: `bt-sal-${m}`,
            bookingDate: dateInMonth(m, 1),
            valueDate: dateInMonth(m, 1),
            amount: 16500,
            currency: "RON",
            merchantName: "ACME TECH SRL",
            description: "Salariu lunar transfer bancar",
            status: "booked",
          },
          {
            externalId: `bt-rent-${m}`,
            bookingDate: dateInMonth(m, 2),
            valueDate: dateInMonth(m, 2),
            amount: -3200,
            currency: "RON",
            merchantName: "Popescu Andrei",
            description: "Chirie apartament Bucuresti",
            status: "booked",
          },
          {
            externalId: `bt-engie-${m}`,
            bookingDate: dateInMonth(m, 3),
            valueDate: dateInMonth(m, 3),
            amount: -(310 + m * 35),
            currency: "RON",
            merchantName: "ENGIE ROMANIA",
            description: "Plata factura gaze naturale",
            status: "booked",
          },
          {
            externalId: `bt-mega-${m}-1`,
            bookingDate: dateInMonth(m, 2),
            valueDate: dateInMonth(m, 2),
            amount: -(245.6 + m * 12),
            currency: "RON",
            merchantName: "MEGA IMAGE BUCURESTI",
            description: "POS MEGA IMAGE 0412 BUCURESTI RO",
            status: "booked",
          },
          {
            externalId: `bt-rev-topup-${m}`,
            bookingDate: dateInMonth(m, 3),
            valueDate: dateInMonth(m, 3),
            amount: -2500.0, // ~500 EUR internal transfer to Revolut EUR
            currency: "RON",
            merchantName: "Revolut",
            description: "Top-up Revolut card *4821",
            status: "booked",
          }
        );
      }
      // Extra recent items in current month + an uncategorized merchant
      txs.push(
        {
          externalId: "bt-kaufland-recent",
          bookingDate: dateDaysAgo(2),
          valueDate: dateDaysAgo(2),
          amount: -412.9,
          currency: "RON",
          merchantName: "KAUFLAND ROMANIA",
          description: "POS KAUFLAND BUCURESTI",
          status: "booked",
        },
        {
          externalId: "bt-emag-recent",
          bookingDate: dateDaysAgo(4),
          valueDate: dateDaysAgo(4),
          amount: -689.0,
          currency: "RON",
          merchantName: "EMAG.RO",
          description: "Comanda online eMAG accesorii birou",
          status: "booked",
        },
        {
          externalId: "bt-unknown-recent",
          bookingDate: dateDaysAgo(1),
          valueDate: dateDaysAgo(1),
          amount: -185.0,
          currency: "RON",
          merchantName: "STUDIO NORD CONCEPT SRL",
          description: "POS STUDIO NORD CONCEPT",
          status: "booked",
        }
      );
    } else if (externalId === "ing-ron-daily") {
      for (const m of [2, 1, 0]) {
        txs.push(
          {
            externalId: `ing-digi-${m}`,
            bookingDate: dateInMonth(m, 3),
            valueDate: dateInMonth(m, 3),
            amount: -95.0,
            currency: "RON",
            merchantName: "DIGI ROMANIA",
            description: "Factura internet fibra si mobil",
            status: "booked",
          },
          {
            externalId: `ing-lidl-${m}`,
            bookingDate: dateInMonth(m, 2),
            valueDate: dateInMonth(m, 2),
            amount: -(318.4 + m * 15),
            currency: "RON",
            merchantName: "LIDL ROMANIA",
            description: "Cumparaturi POS LIDL",
            status: "booked",
          },
          {
            externalId: `ing-glovo-${m}`,
            bookingDate: dateInMonth(m, 4),
            valueDate: dateInMonth(m, 4),
            amount: -(134.5 + m * 8),
            currency: "RON",
            merchantName: "GLOVO",
            description: "GLOVO*BUCURESTI",
            status: "booked",
          },
          {
            externalId: `ing-bolt-${m}`,
            bookingDate: dateInMonth(m, 4),
            valueDate: dateInMonth(m, 4),
            amount: -48.5,
            currency: "RON",
            merchantName: "BOLT.EU",
            description: "BOLT.EU/O/261204",
            status: "booked",
          }
        );
      }
      txs.push(
        {
          externalId: "ing-omv-recent",
          bookingDate: dateDaysAgo(3),
          valueDate: dateDaysAgo(3),
          amount: -320.0,
          currency: "RON",
          merchantName: "OMV PETROM",
          description: "POS OMV STATIA 114 CARBURANT",
          status: "booked",
        },
        {
          externalId: "ing-coffee-unknown",
          bookingDate: dateDaysAgo(1),
          valueDate: dateDaysAgo(1),
          amount: -42.0,
          currency: "RON",
          merchantName: "ORIGO COFFEE ROASTERS",
          description: "POS ORIGO BUCURESTI",
          status: "booked",
        }
      );
    } else if (externalId === "rev-eur-main") {
      for (const m of [2, 1, 0]) {
        txs.push(
          {
            externalId: `rev-topup-in-${m}`,
            bookingDate: dateInMonth(m, 3),
            valueDate: dateInMonth(m, 3),
            amount: 500.0, // Matches BT RON -2488.50 internal transfer!
            currency: "EUR",
            merchantName: "Top-Up by BT",
            description: "Card top-up from BT *4821",
            status: "booked",
          },
          {
            externalId: `rev-netflix-${m}`,
            bookingDate: dateInMonth(m, 2),
            valueDate: dateInMonth(m, 2),
            amount: -11.99,
            currency: "EUR",
            merchantName: "NETFLIX.COM",
            description: "Netflix monthly subscription",
            status: "booked",
          },
          {
            externalId: `rev-spotify-${m}`,
            bookingDate: dateInMonth(m, 3),
            valueDate: dateInMonth(m, 3),
            amount: -6.99,
            currency: "EUR",
            merchantName: "SPOTIFY",
            description: "Spotify Premium",
            status: "booked",
          },
          {
            externalId: `rev-openai-${m}`,
            bookingDate: dateInMonth(m, 4),
            valueDate: dateInMonth(m, 4),
            amount: -20.0,
            currency: "EUR",
            merchantName: "OPENAI",
            description: "ChatGPT Plus subscription",
            status: "booked",
          }
        );
      }
      txs.push({
        externalId: "rev-wizz-recent",
        bookingDate: dateDaysAgo(5),
        valueDate: dateDaysAgo(5),
        amount: -129.5,
        currency: "EUR",
        merchantName: "WIZZ AIR",
        description: "WIZZ AIR OTP-LTN flight ticket",
        status: "booked",
      });
    } else if (externalId === "wise-usd-main") {
      for (const m of [2, 1, 0]) {
        txs.push(
          {
            externalId: `wise-client-${m}`,
            bookingDate: dateInMonth(m, 2),
            valueDate: dateInMonth(m, 2),
            amount: 1200.0,
            currency: "USD",
            merchantName: "NORTHSTAR LABS INC",
            description: "Consulting retainer invoice",
            status: "booked",
          },
          {
            externalId: `wise-aws-${m}`,
            bookingDate: dateInMonth(m, 3),
            valueDate: dateInMonth(m, 3),
            amount: -38.4,
            currency: "USD",
            merchantName: "AMAZON WEB SERVICES",
            description: "AWS cloud hosting monthly bill",
            status: "booked",
          }
        );
      }
    } else if (externalId === "monzo-gbp-main") {
      for (const m of [2, 1, 0]) {
        txs.push(
          {
            externalId: `monzo-tesco-${m}`,
            bookingDate: dateInMonth(m, 2),
            valueDate: dateInMonth(m, 2),
            amount: -(46.8 + m * 5),
            currency: "GBP",
            merchantName: "TESCO STORES",
            description: "Tesco Express London",
            status: "booked",
          },
          {
            externalId: `monzo-tfl-${m}`,
            bookingDate: dateInMonth(m, 3),
            valueDate: dateInMonth(m, 3),
            amount: -14.2,
            currency: "GBP",
            merchantName: "TFL TRAVEL CHARGE",
            description: "Transport for London contactless",
            status: "booked",
          },
          {
            externalId: `monzo-giffgaff-${m}`,
            bookingDate: dateInMonth(m, 4),
            valueDate: dateInMonth(m, 4),
            amount: -10.0,
            currency: "GBP",
            merchantName: "GIFFGAFF",
            description: "UK mobile SIM plan",
            status: "booked",
          }
        );
      }
      txs.push({
        externalId: "monzo-pret-recent",
        bookingDate: dateDaysAgo(2),
        valueDate: dateDaysAgo(2),
        amount: -8.95,
        currency: "GBP",
        merchantName: "PRET A MANGER",
        description: "Pret A Manger Canary Wharf",
        status: "booked",
      });
    }

    return txs;
  }
}
