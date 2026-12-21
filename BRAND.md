# bilan Brand Kit

Bilan is a local ledger for personal and business finances. The product name is set in lowercase in the wordmark.

## 1. Product and website

- Use plain action labels. Keep the current workspace and page visible while people work.
- Put the overview, recent transactions and everyday tasks first. Keep setup and optional AI connections available on demand.
- Use the left navigation on desktop and a bottom bar on narrow screens. Keep secondary destinations in More.
- The public site uses the same wordmark and balance artwork with a bilingual demo. All examples use fictional data.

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

## 3. Color and layout

The app uses white surfaces on a pale canvas. Dark panels highlight balances and report totals. Use the guilloche in `docs/assets/guilloche.svg` as a decorative background only. Keep the text legible without it. The public website also follows the device’s dark mode preference.

| Token | Hex | Role |
|---|---|---|
| `--canvas` | `#F9F9FA` | App background |
| `--surface` | `#FFFFFF` | Cards, navigation and inputs |
| `--surface-subtle` | `#F4F4F5` | Hovered rows and secondary controls |
| `--ink`, `--obsidian` | `#141416` | Primary text, actions and selected navigation |
| `--muted-ink` | `#606067` | Secondary labels |
| `--hairline` | `#E5E5E8` | Dividers |
| `--hairline-strong` | `#C8C8CE` | Control borders |
| `--error` | `#DC2626` | Errors and financial warnings |

Use color sparingly for warnings, bank logos and AI app icons. Pair status colors with text.

## 4. Typography and icons

- Use **Bricolage Grotesque** for headings, the wordmark and prominent amounts. Use **Plus Jakarta Sans** for body text and controls.
- Serve both variable families, including Romanian characters, from `docs/assets/fonts/`. Include their license files in distributions.
- Use tabular numerals for money and counters. Keep the currency visible beside amounts.
- Use inline monochrome SVGs for controls. Give icon-only buttons accessible names.

## 5. Motion and feedback

- Keep transitions short and honor `prefers-reduced-motion`. The website demo changes when someone adjusts a control.
- Show a visible focus outline for keyboard navigation. Restore focus after closing an inspector or dialog.
- Give immediate feedback for actions. Keep the result of a statement preview visible until the user edits or confirms it.
- In the terminal, keep balances out of scrollback. Disable motion and color for pipes, CI, `NO_COLOR` and `BILAN_NO_MOTION`. The sync and schedule commands print JSON when piped.
