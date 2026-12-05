# bilan Brand Kit

A monochrome, Vercel-inspired private-ledger identity built for a **100% local, strictly read-only** multi-currency finance instrument. *bilan* (Romanian *bilanț*, French/international *bilan* = balance sheet) works naturally in both Romanian and English.

## 1. Brand Personality

- **Genuine, not flashy:** High-contrast black, pure white, and brushed silver inspired by precision engineering instruments (Vercel, Braun, Linear).
- **Zero blue in product chrome:** All navigation, primary CTAs, focus rings, charts, and surfaces stay strictly monochrome. Authentic third-party brand colors are reserved exclusively for real bank logos and AI app logos.
- **Razor-short copy:** Clear 1 to 3 word labels, zero filler paragraphs, tabular numeric alignment everywhere.

## 2. Logo Mark (Counterweight `b` Monogram)

A sculptural geometric lowercase `b` constructed on a `64×64` master grid (outer bowl radius `R=18`, inner counter `r=7.5`, uniform `10.5u` stem and ring thickness) sliced cleanly at `45°` through its optical center (`5.2u` channel) into two counterbalanced halves: banks flowing into a single balanced ledger.

Standalone assets live in `docs/assets/logo-mark.svg` (Obsidian `#0A0A0A`), `docs/assets/logo-mark-light.svg` (White `#FFFFFF`), and `docs/assets/logo-icon.svg` (Obsidian squircle app icon).

```svg
<svg width="64" height="64" viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg">
  <rect width="64" height="64" rx="14" fill="#0A0A0A"/>
  <g transform="translate(6.4 6.4) scale(0.8)">
    <path d="M 14 10 Q 14 8 16 8 H 22.5 Q 24.5 8 24.5 10 V 21.64 A 18 18 0 0 1 42.75 23.57 L 35.13 31.19 A 7.5 7.5 0 0 0 25.19 41.13 L 17.57 48.75 A 18 18 0 0 1 14 38 Z" fill="#FFFFFF"/>
    <path d="M 46.43 27.25 A 18 18 0 0 1 21.25 52.43 L 28.87 44.81 A 7.5 7.5 0 0 0 38.81 34.87 Z" fill="#FFFFFF"/>
  </g>
</svg>
```

- **Wordmark:** `bilan` set in `Bricolage Grotesque`, weight `700`, tracking `-0.03em`, lowercase.
- **Clear space:** Minimum 20% padding inside the squircle container (`translate(6.4 6.4) scale(0.8)` on `64×64`), and minimum `8px` around lockups.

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
