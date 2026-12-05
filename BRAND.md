# bilan Brand Kit

A monochrome, Vercel-inspired private-ledger identity built for a **100% local, strictly read-only** multi-currency finance instrument. *bilan* (Romanian *bilanț*, French/international *bilan* = balance sheet) works naturally in both Romanian and English.

## 1. Brand Personality

- **Genuine, not flashy:** High-contrast black, pure white, and brushed silver inspired by precision engineering instruments (Vercel, Braun, Linear).
- **Zero blue in product chrome:** All navigation, primary CTAs, focus rings, charts, and surfaces stay strictly monochrome. Authentic third-party brand colors are reserved exclusively for real bank logos and AI app logos.
- **Razor-short copy:** Clear 1 to 3 word labels, zero filler paragraphs, tabular numeric alignment everywhere.

## 2. Logo Mark (Double-Entry Ledger Monogram)

A geometric **ledger fold** monogram forming an abstract lowercase `b`: precision interlocking white bars inside an Obsidian (`#0A0A0A`) rounded square with a brushed silver (`#A1A1AA`) corner proof.

```svg
<svg width="28" height="28" viewBox="0 0 28 28" fill="none" xmlns="http://www.w3.org/2000/svg">
  <rect width="28" height="28" rx="6" fill="#0A0A0A"/>
  <rect x="7" y="6" width="3.5" height="16" rx="1" fill="#FFFFFF"/>
  <rect x="10.5" y="13" width="8.5" height="3" rx="1" fill="#FFFFFF"/>
  <rect x="10.5" y="19" width="8.5" height="3" rx="1" fill="#FFFFFF"/>
  <rect x="17.5" y="13" width="3.5" height="9" rx="1" fill="#FFFFFF"/>
  <rect x="19" y="5" width="4" height="4" rx="1" fill="#A1A1AA"/>
</svg>
```

- **Wordmark:** `bilan` set in `Bricolage Grotesque`, weight `700`, tracking `-0.03em`, lowercase.
- **Clear space:** Minimum 8px around the 28px mark.

## 3. Color System (Monochrome Obsidian & Silver)

The setup and ledger UI is dark: obsidian surfaces, silver text, white primary actions.

| Token | Hex | Role |
|---|---|---|
| `--canvas` | `#0A0A0A` | Page background |
| `--surface` | `#0D0D0F` | Cards, tables and panels |
| `--surface-subtle` | `#151517` | Hover rows, raised tiles |
| `--surface-inset` | `#111113` | Inputs, code blocks, dropzones |
| `--primary` | `#FAFAFA` | Primary CTAs and selected segments (text `#0A0A0A`) |
| `--ink` | `#FAFAFA` | Primary text and figures |
| `--ink-soft` | `#D4D4D8` | Outflow amounts, bar fills, secondary values |
| `--muted-ink` | `#A1A1AA` | Secondary labels and metadata |
| `--hairline` | `#1C1C1F` | 1px structural borders |
| `--hairline-strong` | `#2E2E33` | Control borders and hover borders |
| `--warning` | `#E3A008` | Expiring consent / uncategorized warning |
| `--error` | `#EF4444` | Sync failure / exceeded budget alert |

No green "live" dots: live state is said in text (for example the sidebar sub-lines).

## 4. Typography

- **Display, Headings & Hero Figures:** `Bricolage Grotesque` (`600`, `700`), tracking `-0.025em` to `-0.035em`.
- **Body, Controls & Tables:** `Plus Jakarta Sans` (`400`, `500`, `600`) with native system sans fallbacks.
- **Monospace:** `JetBrains Mono` (`400`, `500`) for dates, codes, redirect URLs, and JSON snippets.
- **Numeric Precision:** `font-variant-numeric: tabular-nums` on every balance, currency amount, rate, date, and counter.
- **Icons:** Inline monochrome 24x24 stroke SVGs (zero external icon font dependency; renders identically offline).

## 5. Motion & Feedback

- **Curve:** `cubic-bezier(0.2, 0, 0, 1)` (`140ms-240ms`), honoring `prefers-reduced-motion: reduce`.
- **Landing hero:** the answer to a typed question forms out of dots on a canvas; the loop stops when settled or off-screen. The admin UI has no decorative motion.
- **Notifications:** Dark Obsidian Sonner-style stacked toasts bottom-right (top on mobile), auto-dismissing with hover pause and `aria-live="polite"`.
- **Focus:** High-contrast `:focus-visible` outline (`2px solid #FAFAFA`, `offset: 2px`).
- **Terminal:** `bilan setup` and `bilan gateway` open with the wordmark drawn in braille dots that settle out of scattered dust in under a second, then plain status rows and one `Next` line. Monochrome in the terminal's own foreground, amber only for attention, no balances in scrollback. Motion and colour switch off for pipes, CI, `NO_COLOR` and `BILAN_NO_MOTION`; `sync` and `schedule` print JSON when piped.
