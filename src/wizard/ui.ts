const ICON_PATHS: Record<string, string> = {
  account_balance: '<path d="M3 10h18M5 10v8M10 10v8M14 10v8M19 10v8M2 21h20M12 3l9 5H3l9-5Z"/>',
  account_balance_wallet: '<path d="M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z"/><path d="M16 12h5v4h-5a2 2 0 0 1 0-4Z"/>',
  add: '<path d="M12 5v14M5 12h14"/>',
  arrow_forward: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  auto_fix_high: '<path d="M15 4l5 5L8 21H3v-5L15 4Z"/><path d="M12 7l5 5"/>',
  bar_chart: '<path d="M5 20v-7M12 20V5M19 20v-11"/>',
  bolt: '<path d="M13 2L4 14h7l-1 8 9-12h-7l1-8Z"/>',
  calendar_today: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>',
  check_circle: '<circle cx="12" cy="12" r="9"/><path d="M9 12.5l2 2 4-4.5"/>',
  chevron_left: '<path d="M15 6l-6 6 6 6"/>',
  chevron_right: '<path d="M9 6l6 6-6 6"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  content_copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  delete: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-13M9 7V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3"/>',
  description: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',
  download: '<path d="M12 4v11M8 11l4 4 4-4M4 19h16"/>',
  edit: '<path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4L16.5 3.5Z"/>',
  expand_more: '<path d="M6 9l6 6 6-6"/>',
  history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  menu_book: '<path d="M2 5.5A2.5 2.5 0 0 1 4.5 3H12v18H4.5A2.5 2.5 0 0 0 2 23.5V5.5Z"/><path d="M22 5.5A2.5 2.5 0 0 0 19.5 3H12v18h7.5a2.5 2.5 0 0 1 2.5 2.5V5.5Z"/>',
  open_in_new: '<path d="M14 4h6v6M10 14L20 4M18 13v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  progress_activity: '<path d="M12 3a9 9 0 1 0 9 9"/>',
  public: '<circle cx="12" cy="12" r="9"/><path d="M3.6 9h16.8M3.6 15h16.8M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  receipt_long: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2V3Z"/><path d="M9 8h6M9 12h6M9 16h3"/>',
  schedule: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  smart_toy: '<rect x="4" y="8" width="16" height="11" rx="3"/><path d="M12 4v4M9 13h.01M15 13h.01M9 16h6"/>',
  sync: '<path d="M20 11a8 8 0 0 0-14-5M4 4v4h4M4 13a8 8 0 0 0 14 5M20 20v-4h-4"/>',
  table_view: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M9 4v16"/>',
  tune: '<path d="M4 7h16M4 17h16M9 4v6M15 14v6"/>',
  upload_file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z"/><path d="M12 17v-6M9.5 13.5L12 11l2.5 2.5"/>',
  verified_user: '<path d="M12 3l8 3v6c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10V6l8-3Z"/><path d="M9 12l2 2 4-4"/>',
  vpn_key: '<circle cx="8" cy="12" r="4"/><path d="M12 12h9M17 12v3M20 12v2"/>',
};

function iconSvgInner(name: string): string {
  const path = ICON_PATHS[name] ?? ICON_PATHS.bolt;
  return `<svg viewBox="0 0 24 24" width="100%" height="100%" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
}

function iconSpan(name: string, extraCls = "", extraAttr = ""): string {
  const cls = extraCls ? `ms ${extraCls}` : "ms";
  const attr = extraAttr ? ` ${extraAttr}` : "";
  return `<span class="${cls}"${attr} aria-hidden="true">${iconSvgInner(name)}</span>`;
}

export function renderWizardHtml(params: {
  csrfToken: string;
  localPort: number;
  cspNonce?: string;
}): string {
  const tokenJson = JSON.stringify(params.csrfToken).replace(/</g, "\\u003c");
  const port = params.localPort;
  const nonceAttr = params.cspNonce
    ? ` nonce="${params.cspNonce.replace(/"/g, "")}"`
    : "";
  const dynamicIconsJson = JSON.stringify({
    add: iconSvgInner("add"),
    chevron_left: iconSvgInner("chevron_left"),
    chevron_right: iconSvgInner("chevron_right"),
    close: iconSvgInner("close"),
    delete: iconSvgInner("delete"),
    edit: iconSvgInner("edit"),
    expand_more: iconSvgInner("expand_more"),
    receipt_long: iconSvgInner("receipt_long"),
    tune: iconSvgInner("tune"),
  }).replace(/</g, "\\u003c");

  const faviconSvg = encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#0A0A0A"/><g transform="translate(6.4 6.4) scale(0.8)"><path d="M 14 10 Q 14 8 16 8 H 22.5 Q 24.5 8 24.5 10 V 21.64 A 18 18 0 0 1 42.75 23.57 L 35.13 31.19 A 7.5 7.5 0 0 0 25.19 41.13 L 17.57 48.75 A 18 18 0 0 1 14 38 Z" fill="#FFFFFF"/><path d="M 46.43 27.25 A 18 18 0 0 1 21.25 52.43 L 28.87 44.81 A 7.5 7.5 0 0 0 38.81 34.87 Z" fill="#FFFFFF"/></g></svg>`
  );

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>bilan</title>
  <link rel="icon" type="image/svg+xml" href="data:image/svg+xml,${faviconSvg}" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:wght@600;700&family=Plus+Jakarta+Sans:wght@400;500;600&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet" />
  <style>
    :root {
      --canvas: #fafafa;
      --surface: #ffffff;
      --surface-subtle: #f4f4f5;
      --hairline: #e4e4e7;
      --hairline-strong: #d4d4d8;
      --obsidian: #0a0a0a;
      --on-obsidian: #ffffff;
      --obsidian-muted: #a1a1aa;
      --obsidian-surface: #18181b;
      --on-obsidian-surface: #f4f4f5;
      --ink: #0a0a0a;
      --muted-ink: #71717a;
      --swiss-cobalt: #0a0a0a;
      --on-swiss-cobalt: #ffffff;
      --cobalt-bright: #d4d4d8;
      --cobalt-tint: #f4f4f5;
      --on-cobalt-tint: #0a0a0a;
      --success: #18181b;
      --success-ink: #27272a;
      --success-tint: #f4f4f5;
      --on-success-tint: #0a0a0a;
      --live-dot: #18181b;
      --warning: #52525b;
      --warning-tint: #f4f4f5;
      --on-warning-tint: #18181b;
      --error: #dc2626;
      --error-ink: #b91c1c;
      --error-tint: #fef2f2;
      --on-error-tint: #450a0a;
      --font-display: "Bricolage Grotesque", -apple-system, BlinkMacSystemFont, sans-serif;
      --font-body: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      --font-mono: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
      --r-sm: 4px;
      --r: 6px;
      --r-md: 8px;
      --r-lg: 12px;
      --r-full: 9999px;
      --ease-state: cubic-bezier(0.2, 0, 0, 1);
    }

    * { box-sizing: border-box; }
    ::selection { background: #0a0a0a; color: #ffffff; }
    *:focus-visible { outline: 2px solid #0a0a0a; outline-offset: 2px; }
    ::-webkit-scrollbar { width: 6px; height: 6px; }
    ::-webkit-scrollbar-track { background: transparent; }
    ::-webkit-scrollbar-thumb { background: #e4e4e7; border-radius: 9999px; }
    ::-webkit-scrollbar-thumb:hover { background: #a1a1aa; }
    html, body {
      margin: 0;
      padding: 0;
      min-height: 100%;
      background-color: var(--canvas);
      background-image: radial-gradient(#d4d4d8 1px, transparent 1px);
      background-size: 20px 20px;
      color: var(--ink);
      font-family: var(--font-body);
      font-size: 14px;
      line-height: 20px;
      -webkit-font-smoothing: antialiased;
    }

    body.dot-canvas-ready {
      background-image: none;
    }

    #dotField {
      position: fixed;
      inset: 0;
      width: 100%;
      height: 100%;
      pointer-events: none;
      z-index: 0;
    }

    .ms {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 18px;
      line-height: 1;
      width: 1em;
      height: 1em;
      vertical-align: middle;
      flex-shrink: 0;
    }
    .ms svg {
      width: 100%;
      height: 100%;
      display: block;
    }
    .btn-confirm {
      border-color: var(--error) !important;
      background: var(--error-tint) !important;
      color: var(--error-ink) !important;
    }
    .rules-panel {
      display: none;
      flex-direction: column;
      gap: 12px;
      background: var(--surface);
      border: 1px solid var(--hairline);
      border-radius: var(--r-lg);
      padding: 16px 18px;
    }
    .rules-panel.show { display: flex; }
    .rules-list {
      display: flex;
      flex-direction: column;
      border: 1px solid var(--hairline);
      border-radius: var(--r-md);
      overflow: hidden;
    }
    .rule-item {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 10px 14px;
      border-bottom: 1px solid var(--hairline);
      background: var(--surface);
    }
    .rule-item:last-child { border-bottom: 0; }
    .rule-meta {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
      margin-top: 3px;
    }
    .qr-card img {
      width: 140px;
      height: 140px;
      display: block;
    }

    .tabular { font-variant-numeric: tabular-nums; }
    .mono { font-family: var(--font-mono); font-size: 12px; line-height: 18px; }
    .hidden { display: none !important; }

    /* Top Sticky Bar (Frosted Glass · Vercel / Mercury Craft) */
    .topbar {
      position: sticky;
      top: 0;
      z-index: 30;
      background: rgba(255, 255, 255, 0.86);
      backdrop-filter: blur(16px) saturate(180%);
      -webkit-backdrop-filter: blur(16px) saturate(180%);
      border-bottom: 1px solid rgba(228, 228, 231, 0.92);
      box-shadow: 0 1px 2px rgba(10, 10, 10, 0.03);
    }

    .topbar-inner {
      max-width: 1152px;
      margin: 0 auto;
      padding: 0 16px;
      height: 54px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 14px;
    }

    .top-left {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
      flex-shrink: 0;
    }

    .brand {
      display: inline-flex;
      align-items: center;
      gap: 9px;
      text-decoration: none;
      color: var(--ink);
      border-radius: var(--r);
      white-space: nowrap;
      flex-shrink: 0;
      transition: opacity 120ms ease-out;
    }
    .brand:hover { opacity: 0.85; }
    .brand:focus-visible { outline: 2px solid var(--swiss-cobalt); outline-offset: 2px; }
    .brand-mark {
      display: block;
      border-radius: 7px;
      box-shadow: 0 1px 3px rgba(10, 10, 10, 0.16);
      flex-shrink: 0;
    }
    .brand-word {
      font-family: var(--font-display);
      font-size: 19px;
      line-height: 22px;
      letter-spacing: -0.035em;
      font-weight: 700;
    }

    .top-slash {
      color: var(--hairline-strong);
      flex-shrink: 0;
      display: block;
    }
    .top-crumb {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
    }
    .top-crumb-title {
      font-size: 13px;
      font-weight: 600;
      color: var(--ink);
      letter-spacing: -0.01em;
      white-space: nowrap;
    }
    .top-scope-pill {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 2px 8px;
      border-radius: var(--r-full);
      border: 1px solid var(--hairline);
      background: var(--canvas);
      font-size: 11px;
      font-weight: 600;
      color: #52525b;
      white-space: nowrap;
    }
    .top-scope-dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: #71717a;
      flex-shrink: 0;
    }

    .top-search-btn {
      flex: 0 1 280px;
      height: 34px;
      padding: 0 8px 0 11px;
      border-radius: var(--r-md);
      border: 1px solid var(--hairline);
      background: var(--canvas);
      color: var(--muted-ink);
      display: inline-flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      font-family: var(--font-body);
      font-size: 12.5px;
      cursor: pointer;
      min-width: 0;
      box-shadow: inset 0 1px 1px rgba(10, 10, 10, 0.02);
      transition: border-color 130ms ease-out, background-color 130ms ease-out, color 130ms ease-out, box-shadow 130ms ease-out;
    }
    .top-search-btn:hover {
      background: var(--surface);
      border-color: #a1a1aa;
      color: var(--ink);
      box-shadow: 0 1px 2px rgba(10, 10, 10, 0.04);
    }
    .top-search-left {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      min-width: 0;
      overflow: hidden;
    }
    .top-search-left .ms { font-size: 15px; color: var(--muted-ink); }
    .top-search-placeholder {
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .top-kbd {
      font-family: var(--font-mono);
      font-size: 10px;
      font-weight: 600;
      line-height: 1;
      padding: 3px 5px;
      border-radius: 4px;
      border: 1px solid var(--hairline);
      background: var(--surface);
      color: var(--muted-ink);
      box-shadow: 0 1px 0 var(--hairline);
      flex-shrink: 0;
    }

    .top-right {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
      flex-shrink: 0;
    }

    .top-capsule {
      display: inline-flex;
      align-items: center;
      height: 34px;
      border-radius: var(--r-md);
      border: 1px solid var(--hairline);
      background: var(--surface);
      box-shadow: 0 1px 2px rgba(10, 10, 10, 0.03);
      overflow: hidden;
    }
    .top-status-btn {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      height: 100%;
      padding: 0 11px;
      border: 0;
      background: transparent;
      color: #52525b;
      font-family: var(--font-mono);
      font-size: 11.5px;
      font-weight: 500;
      cursor: pointer;
      white-space: nowrap;
      transition: background-color 120ms ease-out, color 120ms ease-out;
    }
    .top-status-btn:hover { background: var(--canvas); color: var(--ink); }
    .top-local-ico {
      font-size: 13px;
      color: var(--muted-ink);
      flex-shrink: 0;
    }
    .top-status-btn:hover .top-local-ico { color: var(--ink); }
    .top-vsep {
      width: 1px;
      height: 16px;
      background: var(--hairline);
      flex-shrink: 0;
    }
    .top-sync-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 32px;
      height: 100%;
      border: 0;
      background: transparent;
      color: var(--muted-ink);
      cursor: pointer;
      transition: background-color 120ms ease-out, color 120ms ease-out;
    }
    .top-sync-btn:hover:not(:disabled) { background: var(--canvas); color: var(--ink); }
    .top-sync-btn:disabled { opacity: 0.45; cursor: default; }
    .top-sync-btn .ms { font-size: 15px; }
    .top-sync-btn.spinning .ms { animation: topSpin 0.9s linear infinite; }
    @keyframes topSpin { to { transform: rotate(360deg); } }

    .summary-chip {
      display: inline-flex;
      align-items: center;
      gap: 9px;
      height: 34px;
      padding: 0 12px;
      border-radius: var(--r-md);
      background: var(--surface);
      border: 1px solid var(--hairline-strong);
      box-shadow: 0 1px 2px rgba(10, 10, 10, 0.04);
      color: var(--ink);
      cursor: pointer;
      font-family: var(--font-body);
      text-decoration: none;
      white-space: nowrap;
      transition: border-color 140ms ease-out, background-color 140ms ease-out, color 140ms ease-out;
    }
    .summary-chip:hover {
      border-color: var(--obsidian);
      background: var(--obsidian);
      color: var(--on-obsidian);
    }
    .summary-chip:hover .summary-count { color: var(--obsidian-muted); }
    .summary-chip:hover .summary-total { color: var(--on-obsidian); }
    .summary-chip:hover .top-vsep { background: #27272a; }
    .summary-chip:focus-visible { outline: 2px solid var(--swiss-cobalt); outline-offset: 2px; }
    .summary-count { font-family: var(--font-mono); font-size: 11.5px; font-weight: 500; color: var(--muted-ink); transition: color 140ms ease-out; }
    .summary-total { font-size: 13px; font-weight: 700; letter-spacing: -0.015em; color: var(--ink); transition: color 140ms ease-out; }

    @media (max-width: 920px) {
      .top-scope-pill, .top-search-placeholder, .top-kbd { display: none; }
      .top-search-btn { flex: 0 0 auto; width: 34px; padding: 0; justify-content: center; }
    }
    @media (max-width: 640px) {
      .top-slash, .top-crumb, .top-capsule { display: none; }
      .summary-count, .summary-chip .top-vsep { display: none; }
    }

    /* Shell Grid */
    .shell {
      position: relative;
      z-index: 1;
      max-width: 1152px;
      width: 100%;
      margin: 0 auto;
      padding: 18px 16px 48px;
      display: grid;
      grid-template-columns: 208px minmax(0, 1fr);
      gap: 18px;
      align-items: start;
    }

    /* Left Navigation Rail Card */
    .rail-card {
      position: sticky;
      top: 72px;
      background: var(--surface);
      border: 1px solid var(--hairline);
      border-radius: 10px;
      box-shadow: 0 1px 2px rgba(0, 0, 0, 0.03);
      padding: 10px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .nav-group {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .nav-group-lbl {
      padding: 0 10px;
      font-size: 10px;
      line-height: 14px;
      font-weight: 600;
      letter-spacing: 0.7px;
      text-transform: uppercase;
      color: var(--muted-ink);
    }
    .nav-divider {
      height: 1px;
      background: var(--hairline);
      margin: 2px 4px;
    }
    .nav-badge {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 20px;
      height: 18px;
      padding: 0 6px;
      border-radius: var(--r-full);
      background: var(--surface-subtle);
      border: 1px solid var(--hairline);
      color: var(--ink);
      font-size: 11px;
      font-weight: 600;
    }
    .nav-btn[aria-current="page"] .nav-badge {
      background: var(--obsidian-surface);
      border-color: #3f3f46;
      color: var(--on-obsidian);
    }

    .nav-list {
      display: flex;
      flex-direction: column;
      gap: 2px;
    }

    .nav-btn {
      width: 100%;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 7px 10px;
      border-radius: var(--r);
      border: 1px solid transparent;
      background: transparent;
      color: var(--ink);
      font-family: var(--font-body);
      font-size: 13px;
      line-height: 18px;
      font-weight: 600;
      cursor: pointer;
      text-align: left;
      transition: background-color 100ms ease-out, border-color 100ms ease-out, color 100ms ease-out;
    }
    .nav-btn:hover { background: var(--surface-subtle); }
    .nav-btn:focus-visible { outline: 2px solid var(--swiss-cobalt); outline-offset: 1px; }
    .nav-btn .nav-icon { color: var(--muted-ink); }
    .nav-btn .nav-check { color: var(--success-ink); display: none; }
    .nav-btn.done .nav-check { display: inline-block; }

    .nav-btn[aria-current="page"] {
      background: var(--obsidian);
      color: var(--on-obsidian);
      border-color: var(--obsidian);
      box-shadow: 0 1px 2px rgba(0, 0, 0, 0.14);
    }
    .nav-btn[aria-current="page"] .nav-icon { color: var(--on-obsidian); }
    .nav-btn[aria-current="page"] .nav-check { color: var(--obsidian-muted); }

    .nav-left {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
      overflow: hidden;
    }
    .nav-left > span:last-child {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .rail-footer {
      padding: 9px 4px 0;
      border-top: 1px solid var(--hairline);
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 11.5px;
      font-weight: 500;
      color: var(--muted-ink);
    }

    /* Main Column & Modular Cards */
    .main-col {
      min-width: 0;
      max-width: 912px;
    }

    .panel {
      display: none;
      flex-direction: column;
      gap: 12px;
      animation: panel-in 180ms var(--ease-state);
    }
    .panel.active { display: flex; }

    @keyframes panel-in {
      from { opacity: 0; transform: translateY(3px); }
      to { opacity: 1; transform: translateY(0); }
    }

    .page-head {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }

    h1 {
      margin: 0;
      font-family: var(--font-display);
      font-size: 21px;
      line-height: 26px;
      letter-spacing: -0.45px;
      font-weight: 600;
      color: var(--ink);
    }

    h2 {
      margin: 0;
      font-family: var(--font-display);
      font-size: 15px;
      line-height: 20px;
      letter-spacing: -0.2px;
      font-weight: 600;
      color: var(--ink);
    }

    .card {
      background: var(--surface);
      border: 1px solid var(--hairline);
      border-radius: 10px;
      box-shadow: 0 1px 2px rgba(0, 0, 0, 0.025);
      padding: 15px 18px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }

    .card-flush {
      background: var(--surface);
      border: 1px solid var(--hairline);
      border-radius: 10px;
      box-shadow: 0 1px 2px rgba(0, 0, 0, 0.025);
      overflow: hidden;
    }

    .card-head {
      padding: 10px 18px;
      border-bottom: 1px solid var(--hairline);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }

    .row-between {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }

    .icon-box {
      width: 36px;
      height: 36px;
      border-radius: var(--r);
      background: var(--surface-subtle);
      border: 1px solid var(--hairline);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      color: var(--ink);
    }

    .title-md { font-size: 15px; line-height: 20px; letter-spacing: -0.1px; font-weight: 600; color: var(--ink); }
    .body-sm { font-size: 13px; line-height: 18px; color: var(--muted-ink); }
    .label-md { font-size: 12px; line-height: 16px; font-weight: 600; color: var(--ink); }
    .label-sm { font-size: 12px; line-height: 16px; font-weight: 500; color: var(--muted-ink); }

    /* Status Badges (strictly semantic) */
    .status-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 4px 10px;
      border-radius: var(--r-full);
      font-size: 12px;
      line-height: 16px;
      font-weight: 500;
      white-space: nowrap;
    }
    .status-pill.ok { background: var(--success-tint); color: var(--on-success-tint); }
    .status-pill.warn { background: var(--surface-subtle); color: var(--ink); border: 1px solid var(--hairline-strong); }
    .status-pill.err { background: var(--error-tint); color: var(--on-error-tint); }
    .status-pill.neutral { background: var(--surface-subtle); color: var(--muted-ink); border: 1px solid var(--hairline); }

    .btn-count-pill {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 18px;
      height: 16px;
      padding: 0 5px;
      border-radius: var(--r-full);
      background: var(--surface-subtle);
      border: 1px solid var(--hairline);
      color: var(--ink);
      font-family: var(--font-mono);
      font-size: 10px;
      font-weight: 600;
      line-height: 1;
    }
    .btn-active-filter .btn-count-pill {
      background: #27272a;
      border-color: #3f3f46;
      color: #ffffff;
    }

    .dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      display: inline-block;
      flex-shrink: 0;
    }
    .dot.ok { background: var(--live-dot); }
    .dot.warn { background: var(--warning); }
    .dot.err { background: var(--error); }
    .dot.cobalt { background: #71717a; }
    .dot.muted { background: #a1a1aa; }

    /* Buttons */
    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      padding: 8px 16px;
      border-radius: var(--r);
      border: 1px solid var(--hairline);
      background: var(--surface);
      color: var(--ink);
      font-family: var(--font-body);
      font-size: 13px;
      line-height: 18px;
      font-weight: 600;
      cursor: pointer;
      text-decoration: none;
      white-space: nowrap;
      transition: background-color 100ms ease-out, border-color 100ms ease-out, opacity 100ms ease-out;
    }
    .btn:hover:not(:disabled) { background: var(--surface-subtle); border-color: var(--hairline-strong); }
    .btn:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; }
    .btn:disabled { opacity: 0.5; cursor: not-allowed; }

    .btn-sm { padding: 6px 12px; font-size: 12px; line-height: 16px; }

    .btn-obsidian,
    .btn-cobalt {
      background: var(--obsidian);
      border-color: var(--obsidian);
      color: var(--on-obsidian);
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14);
    }
    .btn-obsidian:hover:not(:disabled),
    .btn-cobalt:hover:not(:disabled) { background: #27272a; border-color: #27272a; }

    .btn-dark-ghost {
      background: var(--obsidian-surface);
      border-color: #27272a;
      color: var(--on-obsidian-surface);
    }
    .btn-dark-ghost:hover:not(:disabled) { background: #27272a; border-color: #52525b; }

    /* First-run onboarding: one thing per screen, the agent's eyes as the guide */
    .onb {
      position: fixed;
      inset: 0;
      z-index: 50;
      background: var(--canvas);
      display: flex;
      flex-direction: column;
      overflow-y: auto;
      animation: onbIn 320ms var(--ease-state) both;
    }
    .onb { --eye-white: #ffffff; --eye-ink: #0a0a0a; --eye-line: #0a0a0a; --obsidian-hover: #27272a; --tile: var(--surface); --lid: var(--canvas); }
    @media (prefers-color-scheme: dark) {
      .onb {
        color-scheme: dark;
        --canvas: #0b0b0d;
        --surface: #151518;
        --surface-subtle: #1f1f23;
        --hairline: #27272b;
        --hairline-strong: #3d3d44;
        --obsidian: #fafafa;
        --on-obsidian: #0a0a0a;
        --obsidian-hover: #d4d4d8;
        --ink: #fafafa;
        --muted-ink: #a1a1aa;
        --swiss-cobalt: #fafafa;
        --on-swiss-cobalt: #0a0a0a;
        --cobalt-tint: #1f1f23;
        --on-cobalt-tint: #fafafa;
        --success: #fafafa;
        --success-ink: #e4e4e7;
        --success-tint: #1f1f23;
        --on-success-tint: #fafafa;
        --live-dot: #fafafa;
        --warning: #a1a1aa;
        --warning-tint: #1f1f23;
        --on-warning-tint: #fafafa;
        --error: #f87171;
        --error-ink: #fca5a5;
        --error-tint: #2a1414;
        --on-error-tint: #fecaca;
        --eye-white: #fafafa;
        --eye-line: transparent;
        --lid: #303036;
        --tile: #fafafa;
      }
    }
    .onb { color: var(--ink); }
    .onb-brand svg rect { fill: var(--ink); }
    .onb-brand svg path { fill: var(--canvas); }
    .onb .bank-logo, .onb .client-icon { background: var(--tile); }
    .onb .btn-obsidian:hover:not(:disabled), .onb .btn-cobalt:hover:not(:disabled) { background: var(--obsidian-hover); border-color: var(--obsidian-hover); }
    .onb.leaving { animation: onbOut 260ms var(--ease-state) both; pointer-events: none; }
    @keyframes onbIn { from { opacity: 0; } to { opacity: 1; } }
    @keyframes onbOut { to { opacity: 0; transform: scale(1.012); } }
    .onb-top {
      flex: none;
      display: grid;
      grid-template-columns: 1fr auto 1fr;
      align-items: start;
      gap: 16px;
      padding: 20px 28px 0;
    }
    .onb-brand { display: inline-flex; align-items: center; gap: 9px; font-family: var(--font-display); font-weight: 700; font-size: 19px; letter-spacing: -0.5px; color: var(--ink); }
    .onb-prog { list-style: none; margin: 6px 0 0; padding: 0; display: flex; gap: 6px; width: min(440px, 48vw); }
    .onb-prog li { flex: 1; min-width: 0; }
    .onb-prog i { display: block; height: 3px; border-radius: 2px; background: var(--hairline); overflow: hidden; position: relative; }
    .onb-prog i::after { content: ""; position: absolute; inset: 0; background: var(--obsidian); transform-origin: 0 50%; transform: scaleX(var(--f, 0)); transition: transform 560ms var(--ease-state); }
    .onb-prog span { display: block; margin-top: 7px; font-size: 11.5px; line-height: 16px; font-weight: 600; color: var(--muted-ink); transition: color 200ms ease-out; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .onb-prog li.on span { color: var(--ink); }
    .onb-skip { justify-self: end; border: 0; background: none; padding: 6px 8px; font: inherit; font-size: 13px; font-weight: 600; color: var(--muted-ink); cursor: pointer; border-radius: 8px; }
    .onb-skip:hover { color: var(--ink); background: var(--surface-subtle); }
    .onb-stage { flex: 1; display: flex; flex-direction: column; padding: 24px 24px 40px; }
    .onb-col { width: 100%; max-width: 560px; margin: auto; text-align: center; }

    .onb-eyes { --px: 0; --py: 0.2; --lt: 0; --lb: 0; --ps: 1; --es: 1; --E: 60px; display: inline-flex; gap: 8px; margin-bottom: 22px; }
    .onb-eye { position: relative; width: var(--E); height: var(--E); border-radius: 50%; background: var(--eye-white); overflow: hidden; transform: scale(var(--es)); transition: transform 260ms var(--ease-state); }
    .onb-eye::after { content: ""; position: absolute; inset: 0; border-radius: 50%; box-shadow: inset 0 0 0 2px var(--eye-line); pointer-events: none; }
    .onb-pupil { position: absolute; left: 29%; top: 29%; width: 42%; height: 42%; border-radius: 50%; background: var(--eye-ink); transform: translate(calc(var(--px) * var(--E) * 0.23), calc(var(--py) * var(--E) * 0.23)) scale(var(--ps)); transition: transform 200ms var(--ease-state); }
    .onb-pupil::after { content: ""; position: absolute; left: 17%; top: 15%; width: 27%; height: 27%; border-radius: 50%; background: var(--eye-white); }
    .onb-lid { position: absolute; left: -30%; right: -30%; height: 100%; background: var(--lid); transition: transform 220ms var(--ease-state); }
    .onb-lid.up { top: -100%; border-bottom: 2px solid var(--eye-ink); transform: translateY(calc(var(--lt) * 100%)); }
    .onb-lid.dn { bottom: -100%; border-top: 2px solid var(--eye-ink); border-radius: 50% 50% 0 0 / 40% 40% 0 0; transform: translateY(calc(var(--lb) * -100%)); }
    .onb-eyes[data-mood="happy"] { --lb: var(--happy-lb, 0.5); --ps: 1.08; }
    .onb-eyes[data-mood="happy"] .onb-pupil { translate: 0 var(--happy-shift, 0); }
    .onb-eyes[data-mood="happy"] .onb-lid.dn { left: -6%; right: -6%; border-radius: 50% 50% 0 0 / 70% 70% 0 0; }
    .onb:focus { outline: none; }
    .onb-ic { display: inline-flex; }
    .onb[data-screen="bank"] .onb-eyes, .onb[data-screen="ai"] .onb-eyes { --E: 44px; margin-bottom: 14px; }
    .onb[data-screen="bank"] .onb-piece, .onb[data-screen="ai"] .onb-piece { margin-top: 20px; }
    .onb-eyes[data-mood="wide"] { --es: 1.08; --ps: 0.72; }
    .onb-eyes[data-mood="read"] { --lt: 0.17; }
    .onb-eyes.blink { --lt: 1; }
    .onb-eyes.blink .onb-lid { transition-duration: 90ms; }

    .onb-s { display: none; }
    .onb-s.on { display: block; }
    .onb-s.on > * { animation: onbRise 480ms var(--ease-state) both; }
    .onb-s.on > *:nth-child(2) { animation-delay: 50ms; }
    .onb-s.on > *:nth-child(3) { animation-delay: 100ms; }
    .onb-s.on > *:nth-child(4) { animation-delay: 160ms; }
    .onb-s.on > *:nth-child(5) { animation-delay: 220ms; }
    .onb.back .onb-s.on > * { animation-name: onbRiseBack; }
    @keyframes onbRise { from { opacity: 0; transform: translateX(28px); } to { opacity: 1; transform: none; } }
    @keyframes onbRiseBack { from { opacity: 0; transform: translateX(-28px); } to { opacity: 1; transform: none; } }
    .onb-kicker { font-size: 12.5px; line-height: 18px; font-weight: 600; color: var(--muted-ink); }
    .onb h2 { margin: 6px 0 0; font-family: var(--font-display); font-size: clamp(30px, 4.4vw, 40px); line-height: 1.05; letter-spacing: -1.2px; font-weight: 600; color: var(--ink); }
    .onb-p { margin: 12px auto 0; font-size: 15.5px; line-height: 23px; color: var(--muted-ink); max-width: 46ch; }
    .onb-p strong { color: var(--ink); font-weight: 600; }
    .onb-piece { margin: 26px auto 0; text-align: left; }
    .onb-fine { margin: 14px auto 0; font-size: 13px; line-height: 19px; color: var(--muted-ink); max-width: 52ch; }
    .onb-nav { margin-top: 28px; display: flex; align-items: center; justify-content: center; gap: 10px; min-height: 46px; }
    .onb-next, .onb-open {
      height: 46px; padding: 0 22px; border-radius: 12px; border: 0;
      background: var(--obsidian); color: var(--on-obsidian);
      font-family: var(--font-body); font-weight: 600; font-size: 15px; text-decoration: none;
      display: inline-flex; align-items: center; gap: 8px; cursor: pointer;
      transition: transform 140ms var(--ease-state), background-color 140ms ease-out;
    }
    .onb-next:hover, .onb-open:hover { background: var(--obsidian-hover); }
    .onb-next:active, .onb-open:active { transform: scale(0.97); }
    .onb-back { height: 46px; padding: 0 16px; border-radius: 12px; border: 1px solid var(--hairline-strong); background: var(--surface); font-family: var(--font-body); font-weight: 600; font-size: 14px; color: var(--ink); cursor: pointer; }
    .onb-back:hover { background: var(--surface-subtle); }
    .onb-link { border: 0; background: none; padding: 0; font: inherit; font-weight: 600; color: var(--ink); text-decoration: underline; text-underline-offset: 3px; cursor: pointer; }

    .onb-list { list-style: none; margin: 0 auto; padding: 0; max-width: 400px; border: 1px solid var(--hairline); border-radius: 14px; background: var(--surface); overflow: hidden; }
    .onb-list li { display: flex; align-items: center; gap: 14px; padding: 13px 16px; opacity: 0; animation: onbRow 520ms var(--ease-state) forwards; }
    .onb-list li + li { border-top: 1px solid var(--hairline); }
    .onb-list li:nth-child(1) { animation-delay: 260ms; }
    .onb-list li:nth-child(2) { animation-delay: 380ms; }
    .onb-list li:nth-child(3) { animation-delay: 500ms; }
    .onb-list li > span { flex: none; width: 26px; height: 26px; border-radius: 50%; background: var(--obsidian); color: var(--on-obsidian); display: inline-flex; align-items: center; justify-content: center; font-size: 12.5px; font-weight: 700; }
    .onb-list b { display: block; font-size: 14.5px; line-height: 20px; font-weight: 600; color: var(--ink); }
    .onb-list small { display: block; font-size: 12.5px; line-height: 18px; color: var(--muted-ink); }
    @keyframes onbRow { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }

    /* Small living pictures of what the other site looks like */
    .vg { max-width: 420px; margin: 0 auto; border: 1px solid var(--hairline); border-radius: 14px; background: var(--surface); padding: 14px 16px 16px; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.03), 0 18px 36px -22px rgba(0, 0, 0, 0.22); display: flex; flex-direction: column; gap: 10px; font-size: 13px; color: var(--ink); }
    .vg-bar { display: flex; align-items: center; gap: 5px; font-size: 11.5px; font-weight: 600; color: var(--muted-ink); }
    .vg-bar i { width: 7px; height: 7px; border-radius: 50%; background: var(--hairline-strong); }
    .vg-bar span { margin-left: 6px; }
    .vg-field { height: 38px; border: 1px solid var(--hairline-strong); border-radius: 8px; display: flex; align-items: center; padding: 0 12px; font-family: var(--font-mono); font-size: 13px; }
    .vg-type { display: inline-block; overflow: hidden; white-space: nowrap; width: 0; animation: vgType 8s steps(15, end) infinite; }
    .vg-caret { width: 1.5px; height: 16px; background: var(--ink); margin-left: 1px; animation: vgBlink 1s steps(1) infinite; }
    .vg-go { align-self: flex-start; height: 32px; padding: 0 14px; border-radius: 8px; background: var(--obsidian); color: var(--on-obsidian); font-weight: 600; font-size: 12.5px; display: inline-flex; align-items: center; animation: vgPress 8s infinite; }
    .vg-mail { display: flex; align-items: center; gap: 8px; padding: 9px 12px; border-radius: 8px; background: var(--surface-subtle); border: 1px solid var(--hairline); font-weight: 500; opacity: 0; animation: vgMail 8s infinite; }
    @keyframes vgType { 0%, 6% { width: 0; } 30%, 94% { width: 15ch; } 100% { width: 0; } }
    @keyframes vgBlink { 50% { opacity: 0; } }
    @keyframes vgPress { 0%, 36% { transform: none; } 39% { transform: scale(0.92); } 42%, 100% { transform: none; } }
    @keyframes vgMail { 0%, 44% { opacity: 0; transform: translateY(6px); } 50%, 92% { opacity: 1; transform: none; } 97%, 100% { opacity: 0; } }

    .of { max-width: 520px; margin: 0 auto; border: 1px solid var(--hairline); border-radius: 14px; background: var(--surface); overflow: hidden; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.03), 0 18px 36px -22px rgba(0, 0, 0, 0.22); }
    .of-row { display: grid; grid-template-columns: 118px minmax(0, 1fr) auto; align-items: center; gap: 12px; min-height: 46px; padding: 8px 14px; font-size: 13.5px; opacity: 0; animation: onbRow 480ms var(--ease-state) forwards; }
    .of-row + .of-row { border-top: 1px solid var(--hairline); }
    .of-row:nth-child(1) { animation-delay: 240ms; }
    .of-row:nth-child(2) { animation-delay: 340ms; }
    .of-row:nth-child(3) { animation-delay: 440ms; }
    .of-row:nth-child(4) { animation-delay: 540ms; }
    .of-row:nth-child(5) { animation-delay: 640ms; }
    .of-row > span { font-size: 12.5px; color: var(--muted-ink); }
    @media (min-width: 780px) { .of-wide { max-width: none; margin: 0 -70px; } }
    @media (max-height: 780px) {
      .onb-stage { padding: 12px 24px 24px; }
      .onb-eyes, .onb[data-screen="bank"] .onb-eyes, .onb[data-screen="ai"] .onb-eyes { --E: 40px; margin-bottom: 10px; }
      .onb h2 { font-size: 30px; }
      .onb-piece, .onb[data-screen="bank"] .onb-piece, .onb[data-screen="ai"] .onb-piece { margin-top: 18px; }
      .onb-nav { margin-top: 18px; }
      .of-step { padding: 12px 18px; }
    }
    .of-wide .of-row { grid-template-columns: 148px minmax(0, 1fr) auto; }
    .of-wide .of-row:nth-child(6) { animation-delay: 740ms; }
    .of-step { display: grid; grid-template-columns: 26px minmax(0, 1fr); gap: 14px; padding: 16px 18px; opacity: 0; animation: onbRow 480ms var(--ease-state) 240ms forwards; }
    .of-step + .of-step { border-top: 1px solid var(--hairline); animation-delay: 380ms; }
    .of-n { width: 26px; height: 26px; border-radius: 50%; background: var(--obsidian); color: var(--on-obsidian); display: inline-flex; align-items: center; justify-content: center; font-size: 12.5px; font-weight: 700; }
    .of-step small { display: block; font-size: 12.5px; line-height: 18px; color: var(--muted-ink); margin: 3px 0 8px; }
    .of-step p { margin: 9px 0 0; font-size: 13px; line-height: 19px; color: var(--muted-ink); }
    .of-radio { display: flex; align-items: flex-start; gap: 9px; font-size: 14px; line-height: 20px; font-weight: 600; color: var(--ink); }
    .of-radio i { position: relative; flex: none; width: 16px; height: 16px; margin-top: 2px; border-radius: 50%; border: 1.5px solid var(--ink); }
    .of-radio i::after { content: ""; position: absolute; inset: 3px; border-radius: 50%; background: var(--ink); transform: scale(0); animation: ofDot 420ms var(--ease-state) 1100ms forwards; }
    @keyframes ofDot { to { transform: none; } }
    .of-row b { font-weight: 600; }
    .of-row b.soft { font-weight: 500; color: var(--muted-ink); }
    .of-row code { font-family: var(--font-mono); font-size: 12px; overflow-wrap: anywhere; }
    .of-seg { display: inline-flex; padding: 2px; border-radius: 8px; background: var(--surface-subtle); border: 1px solid var(--hairline); }
    .of-seg em { font-style: normal; font-size: 12.5px; font-weight: 600; padding: 3px 10px; border-radius: 6px; color: var(--muted-ink); }
    .of-seg em.sel { animation: ofPick 520ms var(--ease-state) 900ms forwards; }
    @keyframes ofPick { to { background: var(--obsidian); color: var(--on-obsidian); } }

    .vg-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; font-weight: 600; font-size: 14px; }
    .vg-pill { position: relative; width: 74px; height: 22px; flex: none; }
    .vg-pill em { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; border-radius: 11px; font-style: normal; font-size: 11.5px; font-weight: 600; }
    .vg-pill .a { background: var(--surface-subtle); border: 1px solid var(--hairline-strong); color: var(--muted-ink); animation: vgOff 9s infinite; }
    .vg-pill .b { background: var(--obsidian); color: var(--on-obsidian); opacity: 0; animation: vgOn 9s infinite; }
    .vg-act { align-self: flex-start; height: 32px; padding: 0 12px; border-radius: 8px; border: 1px solid var(--hairline-strong); font-weight: 600; font-size: 12.5px; display: inline-flex; align-items: center; animation: vgPress2 9s infinite; }
    .vg-acc { display: flex; align-items: center; gap: 9px; padding: 8px 10px; border: 1px solid var(--hairline); border-radius: 8px; font-weight: 500; opacity: 0; animation: vgAcc 9s infinite; }
    .vg-acc i { position: relative; width: 16px; height: 16px; border-radius: 5px; border: 1.5px solid var(--hairline-strong); flex: none; }
    .vg-acc i::after { content: ""; position: absolute; left: 4px; top: 1px; width: 4px; height: 8px; border: solid var(--on-obsidian); border-width: 0 2px 2px 0; transform: rotate(45deg); }
    .vg-acc.one i { animation: vgTick1 9s infinite; }
    .vg-acc.two i { animation: vgTick2 9s infinite; }
    @keyframes vgPress2 { 0%, 10% { transform: none; background: transparent; } 13% { transform: scale(0.94); background: var(--surface-subtle); } 17%, 100% { transform: none; background: transparent; } }
    @keyframes vgAcc { 0%, 18% { opacity: 0; transform: translateY(6px); } 24%, 94% { opacity: 1; transform: none; } 100% { opacity: 0; } }
    @keyframes vgTick1 { 0%, 34% { background: transparent; border-color: var(--hairline-strong); } 38%, 94% { background: var(--obsidian); border-color: var(--obsidian); } 100% { background: transparent; border-color: var(--hairline-strong); } }
    @keyframes vgTick2 { 0%, 46% { background: transparent; border-color: var(--hairline-strong); } 50%, 94% { background: var(--obsidian); border-color: var(--obsidian); } 100% { background: transparent; border-color: var(--hairline-strong); } }
    @keyframes vgOn { 0%, 60% { opacity: 0; transform: scale(0.9); } 66%, 94% { opacity: 1; transform: none; } 100% { opacity: 0; } }
    @keyframes vgOff { 0%, 60% { opacity: 1; } 66%, 94% { opacity: 0; } 100% { opacity: 1; } }

    /* The real controls, borrowed from the admin while a screen needs them */
    .onb .dropzone { padding: 46px 24px; border-radius: 16px; background: var(--surface); }
    .onb .dropzone .dropzone-circle { animation: onbBob 2.6s ease-in-out infinite; }
    @keyframes onbBob { 50% { transform: translateY(-5px); } }
    .onb-note { margin: 12px auto 0; padding: 10px 14px; border-radius: 10px; border: 1px solid var(--hairline-strong); background: var(--surface); font-size: 13px; line-height: 19px; color: var(--ink); display: flex; align-items: center; justify-content: space-between; gap: 12px; text-align: left; }
    .onb .approval-drawer.phone { display: none; }
    .onb-note-btns { display: inline-flex; gap: 6px; flex: none; }
    .onb-qr { width: fit-content; margin: 0 auto; padding: 16px 16px 12px; border: 1px solid var(--hairline); border-radius: 18px; background: var(--surface); box-shadow: 0 1px 2px rgba(0, 0, 0, 0.03), 0 18px 36px -22px rgba(0, 0, 0, 0.22); display: flex; flex-direction: column; align-items: center; gap: 12px; }
    .onb-qr-code { width: 208px; height: 208px; padding: 10px; border-radius: 10px; background: #ffffff; }
    .onb-qr-code img { width: 100%; height: 100%; display: block; }
    .onb-qr-wait { display: inline-flex; align-items: center; gap: 8px; max-width: 228px; font-size: 13px; line-height: 18px; font-weight: 600; color: var(--muted-ink); text-align: center; }
    @media (max-height: 780px) { .onb-qr-code { width: 168px; height: 168px; } }
    .onb #bankTabPsd2 { border: 0; box-shadow: none; background: transparent; padding: 0; gap: 10px; }
    .onb #bankTabPsd2 > div:first-child, .onb .onb-hide { display: none; }
    .onb #bankTabPsd2 .grid-2 { grid-template-columns: 170px minmax(0, 1fr); }
    .onb .bank-list { background: var(--surface); max-height: max(150px, min(320px, calc(100svh - 500px))); }
    .onb #clientsCard { max-height: max(240px, calc(100svh - 400px)); overflow-y: auto; }
    .onb #clientsCard .card-head { display: none; }
    .onb-prompts { max-width: 440px; margin: 0 auto; display: flex; flex-direction: column; gap: 6px; }
    .onb-prompts button { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 11px 14px; border: 1px solid var(--hairline); border-radius: 12px; background: var(--surface); font-family: var(--font-body); font-size: 14px; color: var(--ink); cursor: pointer; text-align: left; opacity: 0; animation: onbRow 520ms var(--ease-state) forwards; }
    .onb-prompts button:nth-child(1) { animation-delay: 300ms; }
    .onb-prompts button:nth-child(2) { animation-delay: 420ms; }
    .onb-prompts button:nth-child(3) { animation-delay: 540ms; }
    .onb-prompts button:hover { border-color: var(--hairline-strong); }
    .onb-prompts .ms { color: var(--muted-ink); flex: none; }
    @media (max-width: 640px) {
      .onb-top { grid-template-columns: auto 1fr; padding: 16px 18px 0; }
      .onb-prog { grid-column: 1 / -1; grid-row: 2; width: 100%; }
      .onb-eyes { --E: 48px; margin-bottom: 14px; }
      .of-row, .of-wide .of-row { grid-template-columns: minmax(0, 1fr) auto; row-gap: 2px; }
      .of-row > span { grid-column: 1 / -1; }
    }
    @media (prefers-reduced-motion: reduce) {
      .onb, .onb * { animation: none !important; transition: none !important; }
      .onb-list li, .of-row, .of-step, .onb-prompts button, .vg-mail, .vg-acc { opacity: 1; }
      .of-radio i::after { transform: none; }
      .vg-type { width: 15ch; }
      .of-seg em.sel { background: var(--obsidian); color: var(--on-obsidian); }
      .vg-pill .a { opacity: 0; } .vg-pill .b { opacity: 1; }
      .vg-acc i { background: var(--obsidian); border-color: var(--obsidian); }
    }

    /* Guided setup: what to do now, on every screen, until bilan works end to end */
    .rail-card.setup-first #navSetupGroup { order: -2; }
    .rail-card.setup-first .nav-divider { order: -1; }
    .setup-guide {
      background: var(--surface);
      border: 1px solid var(--hairline-strong);
      border-radius: 10px;
      box-shadow: 0 1px 2px rgba(0, 0, 0, 0.03);
      margin-bottom: 12px;
      overflow: hidden;
    }
    .sg-main {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px 20px;
      padding: 14px 18px;
    }
    .sg-text { min-width: 0; flex: 1 1 320px; }
    .sg-kicker { font-size: 12px; line-height: 16px; font-weight: 600; color: var(--muted-ink); }
    .sg-title { margin-top: 2px; font-family: var(--font-display); font-size: 17px; line-height: 22px; letter-spacing: -0.3px; font-weight: 600; color: var(--ink); }
    .sg-sub { margin-top: 3px; font-size: 13px; line-height: 19px; color: var(--muted-ink); max-width: 62ch; }
    .sg-actions { display: flex; align-items: center; gap: 8px; flex: none; }
    .sg-steps {
      list-style: none;
      margin: 0;
      padding: 0;
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      border-top: 1px solid var(--hairline);
      margin-top: -1px;
      background: var(--surface-subtle);
    }
    .sg-steps li { min-width: 0; }
    .sg-steps li + li { border-left: 1px solid var(--hairline); }
    .sg-steps button {
      width: 100%;
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 9px 18px;
      border: 0;
      background: transparent;
      font-family: var(--font-body);
      font-size: 12.5px;
      line-height: 18px;
      font-weight: 500;
      color: var(--muted-ink);
      cursor: pointer;
      text-align: left;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .sg-steps button:hover { color: var(--ink); }
    .sg-num {
      flex: none;
      width: 18px;
      height: 18px;
      border-radius: 50%;
      border: 1px solid var(--hairline-strong);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 11px;
      font-weight: 600;
      background: var(--surface);
      color: var(--muted-ink);
    }
    .sg-steps li.now button { color: var(--ink); font-weight: 600; background: var(--surface); }
    .sg-steps li.now .sg-num { background: var(--obsidian); border-color: var(--obsidian); color: var(--on-obsidian); }
    .sg-steps li.done button { color: var(--ink); }
    .sg-steps li.done .sg-num { background: var(--surface-subtle); color: var(--ink); }
    .sg-prompts { display: flex; flex-direction: column; gap: 6px; padding: 0 18px 14px; }
    .sg-prompts button {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 8px 12px;
      border: 1px solid var(--hairline);
      border-radius: var(--r);
      background: var(--surface-subtle);
      font-family: var(--font-body);
      font-size: 13px;
      color: var(--ink);
      cursor: pointer;
      text-align: left;
    }
    .sg-prompts button:hover { border-color: var(--hairline-strong); }
    .sg-prompts .ms { color: var(--muted-ink); flex: none; }

    /* The key walkthrough: every step visible, in order, in plain words */
    .walk { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; counter-reset: walk; }
    .walk > li {
      counter-increment: walk;
      position: relative;
      padding: 12px 0 12px 34px;
      border-top: 1px solid var(--hairline);
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .walk > li:first-child { border-top: 0; padding-top: 2px; }
    .walk > li::before {
      content: counter(walk);
      position: absolute;
      left: 0;
      top: 12px;
      width: 22px;
      height: 22px;
      border-radius: 50%;
      background: var(--surface-subtle);
      border: 1px solid var(--hairline);
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 12px;
      font-weight: 600;
      color: var(--ink);
    }
    .walk > li:first-child::before { top: 2px; }
    .walk-h { font-size: 13.5px; line-height: 20px; font-weight: 600; color: var(--ink); }
    .walk-p { font-size: 13px; line-height: 19px; color: var(--muted-ink); max-width: 68ch; }
    .walk-p strong { color: var(--ink); font-weight: 600; }
    .walk .btn { align-self: flex-start; }
    .guide-body a.btn-obsidian { color: var(--on-obsidian); text-decoration: none; }
    .walk .copy-bar { max-width: 560px; }
    details.adv { border-top: 1px solid var(--hairline); padding-top: 10px; }
    details.adv > summary { cursor: pointer; font-size: 12.5px; font-weight: 600; color: var(--muted-ink); list-style: none; display: inline-flex; align-items: center; gap: 4px; }
    details.adv > summary::-webkit-details-marker { display: none; }
    details.adv > summary:hover { color: var(--ink); }
    details.adv[open] > summary .ms { transform: rotate(180deg); }
    details.adv > .adv-body { margin-top: 10px; display: flex; flex-direction: column; gap: 12px; }
    .link-btn { border: 0; background: none; padding: 0; font: inherit; font-weight: 600; color: var(--ink); text-decoration: underline; text-underline-offset: 2px; cursor: pointer; }
    @media (max-width: 720px) {
      .sg-steps { grid-template-columns: 1fr; }
      .sg-steps li + li { border-left: 0; border-top: 1px solid var(--hairline); }
    }

    /* Collapsible Guide */
    details.guide-card {
      background: var(--surface);
      border: 1px solid var(--hairline);
      border-radius: var(--r-md);
      overflow: hidden;
    }
    details.guide-card summary {
      padding: 12px 24px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      cursor: pointer;
      list-style: none;
      font-size: 13px;
      font-weight: 600;
      color: var(--ink);
      transition: background-color 100ms ease-out;
    }
    details.guide-card summary::-webkit-details-marker { display: none; }
    details.guide-card summary:hover { background: var(--surface-subtle); }
    details.guide-card[open] .guide-chev { transform: rotate(180deg); }
    .guide-chev { transition: transform 150ms ease-out; color: var(--muted-ink); }
    .guide-body {
      padding: 12px 24px 18px;
      border-top: 1px solid var(--hairline);
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .guide-body ol {
      margin: 0;
      padding-left: 18px;
      display: flex;
      flex-direction: column;
      gap: 5px;
      font-size: 13px;
      color: var(--ink);
    }
    .guide-body a { color: var(--swiss-cobalt); text-decoration: none; font-weight: 500; }
    .guide-body a:hover { text-decoration: underline; }
    .copy-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 8px 12px;
      background: var(--surface-subtle);
      border: 1px solid var(--hairline);
      border-radius: var(--r);
    }

    /* Dropzone */
    .dropzone {
      border: 2px dashed var(--hairline);
      border-radius: var(--r-md);
      background: var(--surface-subtle);
      padding: 24px;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      text-align: center;
      gap: 8px;
      cursor: pointer;
      transition: border-color 120ms ease-out, background-color 120ms ease-out;
    }
    .dropzone:hover, .dropzone.dragover {
      border-color: var(--swiss-cobalt);
      background: var(--cobalt-tint);
    }
    .dropzone:focus-visible { outline: 2px solid var(--swiss-cobalt); outline-offset: 2px; }
    .dropzone-circle {
      width: 40px;
      height: 40px;
      border-radius: 50%;
      background: var(--surface);
      border: 1px solid var(--hairline);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      color: var(--swiss-cobalt);
    }

    /* Forms & Controls */
    #plForecast { min-width:0; gap:16px; scroll-margin-top:72px; }
    #plForecast[hidden], #fcTimeline[hidden] { display:none; }
    #plForecast .field { min-width:0; flex:1 1 152px; }
    #plForecast select { max-width:100%; min-width:0; }
    .fc-head { display:flex; flex-wrap:wrap; gap:10px; align-items:end; }
    .fc-intro { flex:2 1 244px; min-width:0; }
    .fc-intro h2 { margin:0 0 4px; }
    .fc-totals { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:12px; }
    .fc-totals > div { min-width:0; display:grid; gap:4px; }
    .fc-totals strong { font:600 19px/1.2 var(--font-display); letter-spacing:-.4px; overflow-wrap:anywhere; }
    .fc-totals .label-sm { font-size:11.5px; }
    #fcNotice { padding:10px 12px; font-size:13px; line-height:1.55; border-left:3px solid var(--ink);
      border-radius:0 var(--r) var(--r) 0; background:var(--surface-subtle); overflow-wrap:anywhere; }
    #fcNotice:empty { display:none; }
    #fcNotice.risk { border-color:var(--error); background:var(--error-tint); color:var(--on-error-tint); }
    #fcChart { min-width:0; position:relative; height:166px; margin-top:10px; }
    #fcChart svg { cursor:crosshair; width:100%; height:100%; display:block; overflow:visible; }
    #fcChart line,#fcChart path { vector-effect:non-scaling-stroke; }
    .fc-axis, .fc-key, .fc-day-head, .fc-payment { display:flex; align-items:center; gap:10px; }
    .fc-axis,.fc-payment { justify-content:space-between; }
    .fc-axis { margin:4px 0 14px; padding-left:40px; }
    .fc-key { gap:16px; flex-wrap:wrap; }
    .fc-key span::before { content:""; border-top:2px solid var(--ink); width:18px; display:inline-block; margin:0 6px 3px 0; }
    .fc-key span.fc-min::before { border-color:var(--error); border-top-style:dashed; }
    .fc-key span.fc-dip::before { border-color:var(--error); border-top-style:solid; width:6px; }
    .fc-key span.fc-base::before { border-color:var(--muted-ink); border-top-style:dotted; }
    .fc-day-head { flex-wrap:wrap; margin-top:16px; padding-top:14px; border-top:1px solid var(--hairline); }
    .fc-day-head select { flex:1 1 145px; width:auto; min-width:0; max-width:192px; }
    .fc-day-head strong { margin-left:auto; }
    .fc-payment { padding-top:10px; gap:12px; font-size:13px; }
    .fc-payment > div:first-child { overflow-wrap:anywhere; }
    .fc-payment > div:last-child { white-space:nowrap; text-align:right; }
    .fc-payment small { display:block; color:var(--muted-ink); font-size:12px; margin-top:4px; }
    #fcMethods { border-top:1px solid var(--hairline); padding-top:12px; line-height:1.6; overflow-wrap:anywhere; }
    #fcMethods summary { cursor:pointer; font-weight:600; color:var(--ink); }
    #fcMethods p { margin:8px 0 0; }
    @media(max-width:600px){
      .fc-totals { gap:8px; }
      .fc-totals strong { font-size:15px; }
      #fcChart { height:126px; }
      .fc-day-head strong { flex-basis:100%; margin-left:0; }
      .fc-key { gap:10px; font-size:11px; }
      #plForecast .field { flex-basis:126px; }
    }
    .pl-form { display:flex; flex-wrap:wrap; gap:12px; align-items:end; }
    .pl-form .field { min-width:0; flex:1 1 144px; }
    .pl-form input[type="date"] { min-width:0; height:36px; border:1px solid var(--hairline);
      border-radius:var(--r); padding:0 10px; font:inherit; background:var(--surface); color:var(--ink); }
    #plCardBox { padding-top:12px; border-top:1px solid var(--hairline); }
    #plCardBox h3 { margin:0 0 6px; font-size:14px; }
    #plCardBox .pl-form { margin-top:10px; }
    #plVerdict:not(:empty) { color:var(--ink); background:var(--surface-subtle); padding:12px; border-radius:var(--r); }
    .grid-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
    .grid-3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; align-items: end; }
    .grid-4 { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }

    .field {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    input[type="text"],
    input[type="url"],
    input[type="search"],
    input[type="number"],
    select {
      width: 100%;
      height: 36px;
      padding: 0 12px;
      background: var(--surface);
      border: 1px solid var(--hairline);
      border-radius: var(--r);
      font-family: var(--font-body);
      font-size: 13px;
      color: var(--ink);
      transition: border-color 100ms ease-out, box-shadow 100ms ease-out;
    }
    input.mono { font-family: var(--font-mono); font-size: 12px; }
    input:focus, select:focus {
      outline: none;
      border-color: var(--swiss-cobalt);
      box-shadow: 0 0 0 1px var(--swiss-cobalt);
    }

    .search-wrap {
      position: relative;
      display: flex;
      align-items: center;
    }
    .search-wrap .ms {
      position: absolute;
      left: 10px;
      color: var(--muted-ink);
      pointer-events: none;
    }
    .search-wrap input { padding-left: 34px; }

    .form-footer {
      padding-top: 14px;
      border-top: 1px solid var(--hairline);
      display: flex;
      align-items: center;
      justify-content: flex-end;
      gap: 8px;
    }

    /* Segmented Controls */
    .segmented {
      display: inline-flex;
      padding: 3px;
      background: var(--surface);
      border: 1px solid var(--hairline);
      border-radius: var(--r);
    }
    .segmented button {
      border: 0;
      background: transparent;
      padding: 5px 14px;
      border-radius: var(--r-sm);
      font-family: var(--font-body);
      font-size: 12px;
      font-weight: 600;
      color: var(--muted-ink);
      cursor: pointer;
      transition: background-color 100ms ease-out, color 100ms ease-out;
    }
    .segmented button[aria-selected="true"] {
      background: var(--obsidian);
      color: var(--on-obsidian);
    }

    .acct-toggle {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      padding: 3px;
      height: 36px;
      background: var(--surface-subtle);
      border: 1px solid var(--hairline);
      border-radius: var(--r);
    }
    .acct-toggle button {
      border: 1px solid transparent;
      background: transparent;
      border-radius: var(--r-sm);
      font-family: var(--font-body);
      font-size: 12px;
      font-weight: 600;
      color: var(--muted-ink);
      cursor: pointer;
      transition: background-color 100ms ease-out, color 100ms ease-out, border-color 100ms ease-out;
    }
    .acct-toggle button[aria-pressed="true"] {
      background: var(--surface);
      border-color: var(--hairline);
      color: var(--ink);
    }

    /* Bank List */
    .bank-list {
      border: 1px solid var(--hairline);
      border-radius: var(--r-md);
      max-height: 292px;
      overflow-y: auto;
    }
    .bank-row {
      padding: 12px 16px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      background: var(--surface);
      border-bottom: 1px solid var(--hairline);
      transition: background-color 100ms ease-out;
    }
    .bank-row:last-child { border-bottom: 0; }
    .bank-row:hover { background: var(--surface-subtle); }

    .bank-logo {
      width: 36px;
      height: 36px;
      border-radius: var(--r);
      background: var(--surface);
      border: 1px solid var(--hairline);
      box-shadow: 0 1px 2px rgba(11, 19, 32, 0.04);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      overflow: hidden;
      padding: 4px;
    }
    .bank-logo.sm { width: 32px; height: 32px; border-radius: 7px; padding: 3px; }
    .bank-logo.xs { width: 24px; height: 24px; border-radius: 5px; padding: 2px; }
    .bank-logo.png { padding: 2px; }
    .bank-logo img {
      width: 100%;
      height: 100%;
      object-fit: contain;
      display: block;
    }
    .bank-logo svg {
      width: 100%;
      height: 100%;
      display: block;
    }
    .bank-cell {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
    }

    /* Inline Approval Drawer */
    .approval-drawer {
      border: 1px solid var(--swiss-cobalt);
      background: var(--cobalt-tint);
      border-radius: var(--r-md);
      padding: 16px;
      display: none;
      flex-direction: column;
      gap: 12px;
    }
    .approval-drawer.show { display: flex; }
    .approval-drawer.phone .drawer-grid { grid-template-columns: 168px minmax(0, 1fr); }
    .approval-drawer.phone .qr-card { width: 168px; height: 168px; background: #ffffff; }
    .approval-drawer.phone .qr-card img { width: 100%; height: 100%; }
    .approval-drawer.phone #openAuthTabBtn { background: var(--surface); color: var(--ink); border-color: var(--hairline-strong); }

    .drawer-grid {
      display: grid;
      grid-template-columns: 116px minmax(0, 1fr);
      gap: 16px;
      align-items: center;
    }

    .qr-card {
      width: 116px;
      height: 116px;
      background: var(--surface);
      border: 1px solid var(--hairline);
      border-radius: var(--r);
      padding: 8px;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .qr-card svg { width: 100%; height: 100%; display: block; }

    /* Tables */
    .table-wrap { width: 100%; overflow-x: auto; -webkit-overflow-scrolling: touch; }
    table { width: 100%; border-collapse: collapse; text-align: left; }
    thead tr { background: var(--surface-subtle); border-bottom: 1px solid var(--hairline); }
    th {
      padding: 10px 16px;
      font-size: 11px;
      line-height: 16px;
      font-weight: 600;
      letter-spacing: 0.05em;
      text-transform: uppercase;
      color: var(--muted-ink);
      white-space: nowrap;
    }
    th:first-child, td:first-child { padding-left: 24px; }
    th:last-child, td:last-child { padding-right: 24px; }
    tbody tr { border-bottom: 1px solid var(--hairline); transition: background-color 100ms ease-out; }
    tbody tr:last-child { border-bottom: 0; }
    tbody tr:hover { background: var(--surface-subtle); }
    td { padding: 12px 16px; vertical-align: middle; }
    .num { text-align: right; white-space: nowrap; }

    /* AI Apps Rows */
    .client-row {
      padding: 16px 24px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      border-bottom: 1px solid var(--hairline);
    }
    .client-row:last-child { border-bottom: 0; }
    .client-icon {
      width: 40px;
      height: 40px;
      border-radius: var(--r);
      background: var(--surface);
      border: 1px solid var(--hairline);
      box-shadow: 0 1px 2px rgba(11, 19, 32, 0.04);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .client-icon svg { display: block; }
    .more-clients {
      border-top: 1px solid var(--hairline);
    }
    .more-clients summary {
      list-style: none;
      cursor: pointer;
      padding: 13px 24px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      background: var(--surface-subtle);
      color: var(--muted-ink);
      font-size: 13px;
      font-weight: 600;
      user-select: none;
      transition: background-color 100ms ease-out, color 100ms ease-out;
    }
    .more-clients summary::-webkit-details-marker { display: none; }
    .more-clients summary:hover { background: var(--cobalt-tint); color: var(--ink); }
    .more-clients[open] summary { border-bottom: 1px solid var(--hairline); }
    .more-clients .chev { transition: transform 160ms var(--ease-state); flex-shrink: 0; }
    .more-clients[open] .chev { transform: rotate(180deg); }
    .more-count {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 20px;
      height: 20px;
      padding: 0 6px;
      border-radius: var(--r-full);
      background: var(--surface);
      border: 1px solid var(--hairline);
      font-size: 11px;
      font-weight: 600;
      color: var(--ink);
    }
    .more-preview {
      font-weight: 400;
      font-size: 12px;
      color: var(--muted-ink);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    /* Personal / Business Entity Switcher & Composer */
    .entity-bar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
    }
    .entity-pill {
      height: 32px;
      padding: 0 11px;
      border-radius: var(--r-full);
      border: 1px solid var(--hairline);
      background: var(--surface);
      color: var(--muted-ink);
      font-family: var(--font-body);
      font-size: 12px;
      font-weight: 600;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      cursor: pointer;
      white-space: nowrap;
      transition: background-color 100ms ease-out, border-color 100ms ease-out, color 100ms ease-out;
    }
    .entity-pill:hover { border-color: var(--hairline-strong); color: var(--ink); }
    .entity-pill.active {
      background: var(--obsidian);
      border-color: var(--obsidian);
      color: var(--on-obsidian);
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12);
    }
    .entity-pill.active .ep-cnt { color: var(--obsidian-muted); }
    .entity-pill-add {
      border-style: dashed;
      border-color: var(--hairline-strong);
      color: var(--ink);
      background: var(--surface);
    }
    .entity-pill-add:hover {
      border-color: var(--ink);
      background: var(--surface-subtle);
      color: var(--ink);
    }
    .entity-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      display: inline-block;
      flex-shrink: 0;
      box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.14);
    }
    .entity-pill.active .entity-dot,
    .obsidian-card .entity-dot {
      box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.32);
    }
    .ep-cnt { font-size: 11px; font-weight: 500; color: var(--muted-ink); }

    .entity-composer {
      background: var(--surface);
      border: 1px solid var(--swiss-cobalt);
      border-radius: var(--r-md);
      padding: 16px;
      display: none;
      flex-direction: column;
      gap: 12px;
    }
    .entity-composer.show { display: flex; }

    .swatch-row { display: inline-flex; align-items: center; gap: 6px; }
    .swatch-btn {
      width: 22px;
      height: 22px;
      border-radius: 50%;
      border: 2px solid transparent;
      padding: 0;
      cursor: pointer;
      transition: transform 100ms ease-out;
    }
    .swatch-btn:hover { transform: scale(1.1); }
    .swatch-btn[aria-pressed="true"] {
      outline: 2px solid var(--obsidian);
      outline-offset: 2px;
    }

    .entity-cell {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      white-space: nowrap;
    }
    select.entity-select {
      height: 28px;
      padding: 0 8px;
      font-size: 12px;
      font-weight: 500;
      border-radius: 6px;
      background-color: var(--surface-subtle);
      width: auto;
      min-width: 118px;
      max-width: 168px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      cursor: pointer;
    }
    select.entity-select:hover {
      border-color: var(--hairline-strong);
      background-color: var(--surface);
    }
    .ledger-scope-tag {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 2px 8px;
      border-radius: var(--r-full);
      background: var(--obsidian-surface);
      color: var(--on-obsidian-surface);
      font-size: 11px;
      font-weight: 600;
      margin-left: 8px;
      vertical-align: middle;
    }
    .entity-split {
      display: flex;
      flex-wrap: wrap;
      gap: 14px;
      padding-top: 10px;
      border-top: 1px solid var(--obsidian-surface);
      font-size: 12px;
      color: var(--obsidian-muted);
    }
    .entity-split-item {
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .entity-split-val { color: var(--on-obsidian); font-weight: 600; }

    /* Role Allocation Strip inside Obsidian Net Worth Card */
    .role-split {
      padding-top: 10px;
      border-top: 1px solid #27272a;
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
      gap: 8px;
    }
    .role-chip {
      display: flex;
      flex-direction: column;
      gap: 2px;
      padding: 8px 10px;
      border-radius: var(--r);
      border: 1px solid #27272a;
      background: rgba(255, 255, 255, 0.03);
      text-align: left;
      font-family: inherit;
      color: var(--on-obsidian);
      cursor: pointer;
      transition: border-color 120ms var(--ease-state), background-color 120ms var(--ease-state);
    }
    .role-chip:hover {
      border-color: #52525b;
      background: rgba(255, 255, 255, 0.07);
    }
    .role-chip-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      font-size: 10.5px;
      font-weight: 600;
      color: var(--obsidian-muted);
    }
    .role-chip-val {
      font-size: 14px;
      font-weight: 600;
      color: var(--on-obsidian);
    }
    .role-chip-meta {
      font-family: var(--font-mono);
      font-size: 10.5px;
      color: var(--obsidian-muted);
    }

    /* Grouped Accounts Card (Light Professional SaaS) */
    .acc-sub {
      font-family: var(--font-mono);
      font-size: 11px;
      line-height: 16px;
      color: var(--muted-ink);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .acc-toolbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }
    .acc-view-seg {
      display: inline-flex;
      padding: 2px;
      border-radius: var(--r);
      border: 1px solid var(--hairline);
      background: var(--surface-subtle);
      gap: 2px;
    }
    .acc-view-seg button {
      border: 0;
      background: transparent;
      color: var(--muted-ink);
      font-family: var(--font-body);
      font-size: 12px;
      font-weight: 600;
      padding: 4px 10px;
      border-radius: var(--r-sm);
      cursor: pointer;
      transition: background-color 120ms var(--ease-state), color 120ms var(--ease-state);
    }
    .acc-view-seg button:hover { color: var(--ink); }
    .acc-view-seg button.active {
      background: var(--obsidian);
      color: var(--on-obsidian);
    }
    .acc-group {
      border-top: 1px solid var(--hairline);
    }
    .acc-group:first-child { border-top: 0; }
    .acc-group-head {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 8px 14px;
      padding: 8px 16px;
      background: var(--canvas);
      border-bottom: 1px solid var(--hairline);
    }
    .acc-group-left {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
    }
    .acc-group-title {
      font-size: 13px;
      font-weight: 700;
      color: var(--ink);
      letter-spacing: -0.15px;
    }
    .acc-ccy-list {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      flex-wrap: wrap;
    }
    .acc-ccy-chip {
      font-family: var(--font-mono);
      font-size: 10px;
      font-weight: 600;
      padding: 1px 6px;
      border-radius: 4px;
      border: 1px solid var(--hairline-strong);
      background: var(--surface);
      color: #3f3f46;
    }
    .acc-group-right {
      display: flex;
      align-items: center;
      gap: 12px;
      font-size: 12px;
      color: var(--muted-ink);
    }
    .acc-group-total {
      font-weight: 600;
      color: var(--ink);
    }
    .acc-row-wrap { border-top: 1px solid var(--hairline); }
    .acc-row-wrap:first-child { border-top: 0; }
    .acc-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 9px 16px;
      background: var(--surface);
      transition: background-color 110ms ease-out;
    }
    .acc-row:hover { background: var(--canvas); }
    .acc-row.is-empty { opacity: 0.65; }
    .acc-row-main {
      display: flex;
      align-items: flex-start;
      gap: 10px;
      min-width: 0;
      flex: 1;
    }
    .acc-row-info { min-width: 0; flex: 1; }
    .acc-name-line {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
    }
    .acc-role-pill {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      font-family: var(--font-mono);
      font-size: 10px;
      font-weight: 600;
      line-height: 14px;
      padding: 2px 7px;
      border-radius: var(--r-full);
      border: 1px solid var(--hairline-strong);
      background: var(--surface-subtle);
      color: #3f3f46;
      white-space: nowrap;
    }
    .acc-role-pill.primary {
      background: var(--obsidian);
      color: var(--on-obsidian);
      border-color: var(--obsidian);
    }
    .acc-role-pill.pocket,
    .acc-role-pill.loan {
      border-style: dashed;
      border-color: #a1a1aa;
      background: var(--surface);
      color: var(--ink);
    }
    .acc-role-pill.savings,
    .acc-role-pill.investment {
      background: #f4f4f5;
      border-color: #a1a1aa;
      color: var(--ink);
    }
    .acc-pin-btn {
      border: 1px dashed #a1a1aa;
      background: var(--surface);
      color: #52525b;
      font-family: var(--font-mono);
      font-size: 10px;
      font-weight: 600;
      padding: 1px 8px;
      border-radius: var(--r-full);
      cursor: pointer;
      transition: color 120ms ease-out, border-color 120ms ease-out, background-color 120ms ease-out;
    }
    .acc-pin-btn:hover {
      color: var(--ink);
      border-color: var(--ink);
      background: var(--surface-subtle);
    }
    .acc-note-txt {
      font-size: 12px;
      color: #52525b;
      margin-top: 2px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .acc-row-right {
      display: flex;
      align-items: center;
      gap: 12px;
      flex-shrink: 0;
    }
    .acc-bal-col {
      text-align: right;
      min-width: 112px;
    }
    .acc-bal-native {
      font-size: 14px;
      font-weight: 600;
      color: var(--ink);
      white-space: nowrap;
    }
    .acc-bal-base {
      font-family: var(--font-mono);
      font-size: 11px;
      color: var(--muted-ink);
      white-space: nowrap;
    }
    .acc-icon-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 30px;
      height: 30px;
      border-radius: var(--r);
      border: 1px solid transparent;
      background: transparent;
      color: var(--muted-ink);
      cursor: pointer;
      transition: background-color 110ms ease-out, color 110ms ease-out, border-color 110ms ease-out;
    }
    .acc-icon-btn:hover,
    .acc-icon-btn.active {
      background: var(--surface-subtle);
      border-color: var(--hairline-strong);
      color: var(--ink);
    }
    .acc-icon-btn .ms { font-size: 15px; }
    .acc-edit-drawer {
      padding: 16px 20px;
      background: var(--canvas);
      border-top: 1px solid var(--hairline);
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .acc-edit-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 12px;
    }
    .acc-edit-checks {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 16px;
      font-size: 12px;
      color: #3f3f46;
    }
    .acc-edit-checks label {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      cursor: pointer;
    }
    .acc-edit-checks input[type="checkbox"] {
      accent-color: var(--obsidian);
    }
    .acc-hidden-bar {
      border-top: 1px solid var(--hairline);
      background: var(--canvas);
    }
    .acc-hidden-toggle {
      width: 100%;
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 10px 20px;
      border: 0;
      background: transparent;
      color: var(--muted-ink);
      font-family: var(--font-body);
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    .acc-hidden-toggle:hover { color: var(--ink); background: var(--surface-subtle); }
    .acc-hidden-list { border-top: 1px solid var(--hairline); }
    .act-empty { padding: 16px 20px; font-size: 13px; color: var(--muted-ink); }
    @media (max-width: 720px) {
      .acc-edit-grid { grid-template-columns: 1fr; }
      .acc-row { flex-wrap: wrap; }
      .acc-row-right { width: 100%; justify-content: space-between; }
    }
    .ledger-context-note {
      font-size: 12px;
      line-height: 17px;
      color: var(--obsidian-muted);
      padding-top: 10px;
      border-top: 1px solid var(--obsidian-surface);
      display: flex;
      align-items: flex-start;
      gap: 8px;
    }
    .ledger-context-note .ms { font-size: 15px; color: var(--cobalt-bright); margin-top: 1px; }

    textarea.notes-input {
      width: 100%;
      min-height: 58px;
      padding: 8px 12px;
      background: var(--surface);
      border: 1px solid var(--hairline);
      border-radius: var(--r);
      font-family: var(--font-body);
      font-size: 13px;
      line-height: 18px;
      color: var(--ink);
      resize: vertical;
      transition: border-color 100ms ease-out, box-shadow 100ms ease-out;
    }
    textarea.notes-input:focus {
      outline: none;
      border-color: var(--swiss-cobalt);
      box-shadow: 0 0 0 1px var(--swiss-cobalt);
    }

    .acc-pick-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px;
      max-height: 184px;
      overflow-y: auto;
      padding: 2px;
    }
    .acc-pick {
      display: flex;
      align-items: flex-start;
      gap: 8px;
      padding: 8px 10px;
      border: 1px solid var(--hairline);
      border-radius: var(--r);
      background: var(--surface-subtle);
      cursor: pointer;
      transition: border-color 100ms ease-out, background-color 100ms ease-out;
    }
    .acc-pick:hover { border-color: var(--hairline-strong); background: var(--surface); }
    .acc-pick:has(input:checked) {
      border-color: var(--swiss-cobalt);
      background: var(--cobalt-tint);
    }
    .acc-pick input[type="checkbox"] {
      margin-top: 2px;
      accent-color: var(--swiss-cobalt);
      flex-shrink: 0;
    }
    .acc-pick-main { min-width: 0; flex: 1; }
    .acc-pick-name {
      font-size: 12px;
      font-weight: 600;
      color: var(--ink);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .acc-pick-sub {
      font-size: 11px;
      color: var(--muted-ink);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .ep-cc {
      font-size: 10px;
      font-weight: 600;
      letter-spacing: 0.3px;
      padding: 1px 5px;
      border-radius: 4px;
      background: var(--surface-subtle);
      color: var(--muted-ink);
    }
    .entity-pill.active .ep-cc {
      background: var(--obsidian-surface);
      color: var(--on-obsidian-surface);
    }
    @media (max-width: 640px) {
      .acc-pick-grid { grid-template-columns: 1fr; }
    }

    /* Dark Obsidian Cards (Manual JSON + Balance Sheet) */
    .obsidian-card {
      background: linear-gradient(180deg, #131316 0%, #09090b 100%);
      color: var(--on-obsidian);
      border: 1px solid #27272a;
      box-shadow: 0 12px 30px -16px rgba(0, 0, 0, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.08);
      border-radius: 10px;
      padding: 18px 20px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }

    pre.json-pre {
      margin: 0;
      background: var(--obsidian-surface);
      border-radius: var(--r);
      padding: 16px;
      color: var(--on-obsidian-surface);
      font-family: var(--font-mono);
      font-size: 12px;
      line-height: 18px;
      white-space: pre-wrap;
      word-break: break-all;
      overflow-x: auto;
    }

    .ledger-top {
      display: grid;
      grid-template-columns: 1fr auto auto;
      gap: 20px;
      align-items: end;
    }
    .ledger-lbl { font-size: 11.5px; font-weight: 600; color: var(--obsidian-muted); margin-bottom: 3px; }
    .ledger-hero {
      font-family: var(--font-display);
      font-size: 32px;
      line-height: 36px;
      letter-spacing: -0.8px;
      font-weight: 700;
      color: var(--on-obsidian);
    }
    .ledger-stat {
      font-family: var(--font-display);
      font-size: 17px;
      line-height: 22px;
      letter-spacing: -0.25px;
      font-weight: 600;
    }

    .ccy-section {
      padding-top: 10px;
      border-top: 1px solid var(--obsidian-surface);
      display: none;
      flex-direction: column;
      gap: 8px;
    }
    .ccy-section.show { display: flex; }

    .ccy-bar {
      width: 100%;
      height: 8px;
      border-radius: var(--r-full);
      overflow: hidden;
      display: flex;
      gap: 2px;
      background: var(--obsidian-surface);
    }
    .ccy-seg { height: 100%; transition: width 200ms var(--ease-state); }
    .ccy-legend {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 16px;
      font-size: 12px;
      font-weight: 500;
      color: var(--obsidian-muted);
    }
    .ccy-item { display: inline-flex; align-items: center; gap: 6px; }
    .ccy-dot { width: 8px; height: 8px; border-radius: 50%; display: inline-block; }

    /* Ask AI Prompt Grid */
    .prompt-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 12px;
    }
    .prompt-card {
      background: var(--surface);
      border: 1px solid var(--hairline);
      border-radius: 10px;
      padding: 10px 14px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      text-align: left;
      font-family: var(--font-body);
      font-size: 12.5px;
      line-height: 17px;
      color: var(--ink);
      cursor: pointer;
      transition: border-color 100ms ease-out, background-color 100ms ease-out;
    }
    .prompt-card:hover { border-color: var(--swiss-cobalt); background: var(--cobalt-tint); }
    .prompt-card:focus-visible { outline: 2px solid var(--swiss-cobalt); outline-offset: 2px; }

    /* Auto-Sync Card & Runs Log */
    .autosync-controls {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    .preset-row {
      display: inline-flex;
      padding: 3px;
      background: var(--surface-subtle);
      border: 1px solid var(--hairline);
      border-radius: var(--r);
      gap: 2px;
    }
    .preset-btn {
      border: 1px solid transparent;
      background: transparent;
      padding: 5px 11px;
      border-radius: var(--r-sm);
      font-family: var(--font-body);
      font-size: 12px;
      font-weight: 600;
      color: var(--muted-ink);
      cursor: pointer;
      transition: background-color 100ms ease-out, color 100ms ease-out, border-color 100ms ease-out;
    }
    .preset-btn:hover { color: var(--ink); }
    .preset-btn[aria-pressed="true"] {
      background: var(--obsidian);
      color: var(--on-obsidian);
      border-color: var(--obsidian);
    }
    .autosync-meta {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 10px 14px;
      background: var(--canvas);
      border: 1px solid var(--hairline);
      border-radius: var(--r);
      font-size: 12px;
      color: var(--muted-ink);
    }
    .autosync-meta-left {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 16px;
    }
    .autosync-meta strong { color: var(--ink); font-weight: 600; }
    .autosync-id-pill {
      padding: 2px 8px;
      border-radius: var(--r-sm);
      background: var(--surface);
      border: 1px solid var(--hairline);
      font-family: var(--font-mono);
      font-size: 11px;
      color: var(--muted-ink);
    }
    details.sync-runs-log {
      border-top: 1px solid var(--hairline);
      margin: 2px -18px -15px;
    }
    details.sync-runs-log summary {
      list-style: none;
      cursor: pointer;
      padding: 9px 18px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 12px;
      font-weight: 600;
      color: var(--muted-ink);
      background: var(--surface-subtle);
      transition: color 100ms ease-out;
    }
    details.sync-runs-log summary::-webkit-details-marker { display: none; }
    details.sync-runs-log summary:hover { color: var(--ink); }
    details.sync-runs-log[open] summary { border-bottom: 1px solid var(--hairline); }
    details.sync-runs-log[open] .chev { transform: rotate(180deg); }
    details.sync-runs-log .chev { transition: transform 150ms ease-out; }

    /* Transactions Explorer */
    .tx-filter-grid {
      display: grid;
      grid-template-columns: minmax(180px, 1.4fr) repeat(3, minmax(0, 1fr));
      gap: 10px;
      align-items: end;
    }
    .tx-filter-row2 {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding-top: 10px;
      border-top: 1px solid var(--hairline);
    }
    .tx-date-group {
      display: inline-flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }
    input[type="date"] {
      height: 32px;
      padding: 0 10px;
      background: var(--surface);
      border: 1px solid var(--hairline);
      border-radius: var(--r);
      font-family: var(--font-mono);
      font-size: 12px;
      color: var(--ink);
    }
    input[type="date"]:focus {
      outline: none;
      border-color: var(--ink);
      box-shadow: 0 0 0 1px var(--ink);
    }
    .tx-check-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      font-weight: 500;
      color: var(--muted-ink);
      cursor: pointer;
      user-select: none;
    }
    .tx-check-pill input { accent-color: var(--obsidian); cursor: pointer; }

    .tx-summary-grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 8px;
    }
    .metric-tile {
      background: var(--surface);
      border: 1px solid var(--hairline);
      border-radius: var(--r-md);
      padding: 8px 12px;
      display: flex;
      flex-direction: column;
      gap: 1px;
    }
    .metric-tile.dark {
      background: var(--obsidian);
      border-color: #27272a;
      color: var(--on-obsidian);
    }
    .metric-tile.dark .label-sm { color: var(--obsidian-muted); }
    .metric-tile-val {
      font-family: var(--font-display);
      font-size: clamp(14px, 1.45vw, 17px);
      line-height: 20px;
      font-weight: 600;
      letter-spacing: -0.25px;
      white-space: nowrap;
    }

    /* Compact zero-overflow Transactions table */
    table.tx-table {
      width: 100%;
      table-layout: fixed;
    }
    table.tx-table th {
      padding: 7px 8px;
      font-size: 10.5px;
      line-height: 14px;
    }
    table.tx-table td {
      padding: 6px 8px;
      line-height: 16px;
      overflow: hidden;
    }
    table.tx-table th:first-child,
    table.tx-table td:first-child { padding-left: 14px; }
    table.tx-table th:last-child,
    table.tx-table td:last-child { padding-right: 14px; }
    table.tx-table .col-tx-date { width: 66px; }
    table.tx-table .col-tx-acct { width: 136px; }
    table.tx-table .col-tx-cat { width: 152px; }
    table.tx-table .col-tx-amt { width: 116px; }
    table.tx-table .bank-logo.xs { width: 18px; height: 18px; border-radius: 5px; flex-shrink: 0; }
    table.tx-table .bank-cell { gap: 8px; width: 100%; min-width: 0; overflow: hidden; }
    table.tx-table .entity-cell { gap: 6px; width: 100%; min-width: 0; overflow: hidden; }
    .tx-acct-lbl {
      font-size: 12px;
      color: var(--ink);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      min-width: 0;
    }
    .tx-date-cell {
      font-size: 11.5px;
      white-space: nowrap;
      color: var(--muted-ink);
    }

    tr.tx-row { cursor: pointer; }
    tr.tx-row.is-transfer { opacity: 0.58; }
    tr.tx-row.expanded { background: var(--surface-subtle); }
    .tx-main-line {
      display: flex;
      align-items: center;
      gap: 6px;
      flex: 1 1 0;
      width: 0;
      min-width: 0;
      overflow: hidden;
    }
    .tx-merchant {
      font-size: 12.5px;
      font-weight: 600;
      color: var(--ink);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      flex: 0 1 auto;
      max-width: 65%;
      min-width: 0;
    }
    .tx-desc-inline {
      font-size: 11.5px;
      color: var(--muted-ink);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      flex: 1 1 0;
      min-width: 0;
    }
    .tx-tags {
      display: inline-flex;
      align-items: center;
      gap: 3px;
      flex: 0 0 auto;
      max-width: 110px;
      overflow: hidden;
    }
    .tx-tag {
      font-size: 10px;
      line-height: 13px;
      font-weight: 600;
      padding: 1px 5px;
      border-radius: var(--r-full);
      background: var(--surface-subtle);
      border: 1px solid var(--hairline);
      color: var(--muted-ink);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: 96px;
    }
    .cat-pill {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      max-width: 100%;
      padding: 2px 7px;
      border-radius: var(--r-full);
      background: var(--surface-subtle);
      border: 1px solid var(--hairline);
      font-size: 11px;
      line-height: 15px;
      font-weight: 500;
      color: var(--ink);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .cat-pill > span:last-child {
      overflow: hidden;
      text-overflow: ellipsis;
      min-width: 0;
    }
    @media (max-width: 1280px) {
      .tx-tags { display: none; }
    }
    @media (max-width: 1120px) {
      table.tx-table .col-tx-acct { display: none; }
      table.tx-table .col-tx-cat { width: 140px; }
      table.tx-table th { padding: 7px 8px; }
      table.tx-table td { padding: 6px 8px; }
      table.tx-table th:first-child, table.tx-table td:first-child { padding-left: 14px; }
      table.tx-table th:last-child, table.tx-table td:last-child { padding-right: 14px; }
    }
    @media (max-width: 640px) {
      table.tx-table .col-tx-date { width: 54px; }
      table.tx-table .col-tx-cat { width: 84px; }
      table.tx-table .col-tx-amt { width: 112px; }
      .tx-merchant { max-width: 100%; }
      .tx-desc-inline, .tx-tags { display: none; }
    }
    .amt-ccy {
      font-family: var(--font-body);
      font-size: 12px;
      font-weight: 500;
      color: var(--muted-ink);
      margin-left: 4px;
      letter-spacing: 0;
    }
    .metric-tile.dark .amt-ccy,
    .obsidian-card .amt-ccy {
      color: var(--obsidian-muted);
    }
    .cat-pill.uncat {
      background: var(--surface);
      border: 1px dashed #a1a1aa;
      color: #52525b;
    }
    tr.tx-row:hover .cat-pill.uncat {
      border-color: var(--ink);
      color: var(--ink);
    }
    .tx-row-chev {
      font-size: 15px;
      color: var(--muted-ink);
      opacity: 0;
      transition: opacity 100ms ease-out, transform 140ms ease-out, color 100ms ease-out;
    }
    tr.tx-row:hover .tx-row-chev,
    tr.tx-row.expanded .tx-row-chev { opacity: 1; }
    tr.tx-row.expanded { background: var(--surface-subtle); }
    tr.tx-row.expanded .tx-row-chev { color: var(--ink); transform: translateX(2px); }

    /* Slide-Over Transaction Inspector Drawer */
    .tx-drawer-backdrop {
      position: fixed;
      inset: 0;
      z-index: 60;
      background: rgba(10, 10, 10, 0.22);
      backdrop-filter: blur(2px);
      -webkit-backdrop-filter: blur(2px);
      opacity: 0;
      pointer-events: none;
      transition: opacity 180ms var(--ease-state);
    }
    .tx-drawer-backdrop.open {
      opacity: 1;
      pointer-events: auto;
    }
    .tx-drawer {
      position: fixed;
      top: 0;
      right: 0;
      bottom: 0;
      z-index: 61;
      width: min(440px, 100vw);
      background: var(--surface);
      border-left: 1px solid var(--hairline);
      box-shadow: -16px 0 44px -16px rgba(10, 10, 10, 0.22);
      display: flex;
      flex-direction: column;
      transform: translateX(102%);
      pointer-events: none;
      transition: transform 220ms var(--ease-state);
    }
    .tx-drawer.open {
      transform: translateX(0);
      pointer-events: auto;
    }
    .tx-drawer-head {
      padding: 12px 18px;
      border-bottom: 1px solid var(--hairline);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-shrink: 0;
      background: var(--surface);
    }
    .tx-drawer-head-left {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
    }
    .tx-drawer-eyebrow {
      font-size: 12px;
      font-weight: 600;
      color: var(--ink);
      letter-spacing: -0.01em;
    }
    .tx-drawer-pos {
      font-family: var(--font-mono);
      font-size: 11px;
      color: var(--muted-ink);
      padding: 1px 6px;
      border-radius: var(--r-sm);
      background: var(--surface-subtle);
      border: 1px solid var(--hairline);
    }
    .tx-drawer-nav {
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }
    .tx-drawer-icon-btn {
      width: 28px;
      height: 28px;
      border-radius: var(--r);
      border: 1px solid var(--hairline);
      background: var(--surface);
      color: #52525b;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      transition: background-color 100ms ease-out, border-color 100ms ease-out, color 100ms ease-out;
    }
    .tx-drawer-icon-btn:hover:not(:disabled) {
      background: var(--surface-subtle);
      border-color: var(--hairline-strong);
      color: var(--ink);
    }
    .tx-drawer-icon-btn:disabled { opacity: 0.35; cursor: not-allowed; }
    .tx-drawer-icon-btn .ms { font-size: 16px; }

    .tx-drawer-hero {
      padding: 16px 18px 14px;
      background: var(--canvas);
      border-bottom: 1px solid var(--hairline);
      display: flex;
      flex-direction: column;
      gap: 10px;
      flex-shrink: 0;
    }
    .tx-drawer-hero-top {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 12px;
    }
    .tx-drawer-merchant-wrap {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
      flex: 1;
    }
    .tx-drawer-merchant {
      font-family: var(--font-display);
      font-size: 16px;
      line-height: 21px;
      font-weight: 700;
      letter-spacing: -0.02em;
      color: var(--ink);
      word-break: break-word;
    }
    .tx-drawer-meta {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
      font-size: 11.5px;
      color: var(--muted-ink);
      margin-top: 2px;
    }
    .tx-drawer-amt-col {
      text-align: right;
      flex-shrink: 0;
    }
    .tx-drawer-amt {
      font-family: var(--font-display);
      font-size: 22px;
      line-height: 26px;
      letter-spacing: -0.5px;
      font-weight: 700;
      color: var(--ink);
      white-space: nowrap;
    }
    .tx-drawer-amt.outflow { color: #3f3f46; }
    .tx-drawer-base {
      font-family: var(--font-mono);
      font-size: 11px;
      color: var(--muted-ink);
      margin-top: 1px;
    }
    .tx-drawer-raw {
      padding: 7px 10px;
      border-radius: var(--r);
      border: 1px solid var(--hairline);
      background: var(--surface);
      font-family: var(--font-mono);
      font-size: 11px;
      line-height: 16px;
      color: #52525b;
      word-break: break-word;
    }

    .tx-drawer-body {
      flex: 1;
      overflow-y: auto;
      padding: 16px 18px 20px;
      display: flex;
      flex-direction: column;
      gap: 16px;
    }
    .tx-drawer-sec {
      display: flex;
      flex-direction: column;
      gap: 7px;
    }
    .tx-drawer-sec-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .tx-ed-lbl {
      font-size: 10.5px;
      line-height: 14px;
      font-weight: 600;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: var(--muted-ink);
    }
    .tx-cat-grid {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .quick-cat-chip {
      padding: 5px 10px;
      border-radius: var(--r-full);
      border: 1px solid var(--hairline);
      background: var(--surface);
      color: #3f3f46;
      font-family: var(--font-body);
      font-size: 12px;
      line-height: 15px;
      font-weight: 500;
      cursor: pointer;
      transition: background-color 100ms ease-out, border-color 100ms ease-out, color 100ms ease-out;
    }
    .quick-cat-chip:hover { border-color: var(--ink); color: var(--ink); background: var(--surface-subtle); }
    .quick-cat-chip.picked {
      background: var(--obsidian);
      border-color: var(--obsidian);
      color: var(--on-obsidian);
    }
    .tx-cat-input-wrap {
      position: relative;
      display: flex;
      align-items: center;
    }
    .tx-cat-clear {
      position: absolute;
      right: 6px;
      width: 24px;
      height: 24px;
      border: 0;
      border-radius: var(--r-sm);
      background: transparent;
      color: var(--muted-ink);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
    }
    .tx-cat-clear:hover { color: var(--ink); background: var(--surface-subtle); }
    .tx-cat-clear .ms { font-size: 14px; }

    .tx-switch-card {
      border: 1px solid var(--hairline);
      border-radius: var(--r-md);
      background: var(--canvas);
      overflow: hidden;
    }
    .tx-switch-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 10px 12px;
      cursor: pointer;
      user-select: none;
    }
    .tx-switch-row + .tx-switch-row {
      border-top: 1px solid var(--hairline);
    }
    .tx-switch-text {
      display: flex;
      flex-direction: column;
      gap: 1px;
      min-width: 0;
    }
    .tx-switch-title { font-size: 12.5px; font-weight: 600; color: var(--ink); }
    .tx-switch-sub { font-size: 11px; color: var(--muted-ink); }
    .tx-switch {
      position: relative;
      width: 34px;
      height: 20px;
      flex-shrink: 0;
    }
    .tx-switch input {
      position: absolute;
      opacity: 0;
      width: 0;
      height: 0;
    }
    .tx-switch-track {
      position: absolute;
      inset: 0;
      border-radius: var(--r-full);
      background: #d4d4d8;
      transition: background-color 140ms var(--ease-state);
    }
    .tx-switch-track::after {
      content: "";
      position: absolute;
      top: 2px;
      left: 2px;
      width: 16px;
      height: 16px;
      border-radius: 50%;
      background: #ffffff;
      box-shadow: 0 1px 2px rgba(0, 0, 0, 0.22);
      transition: transform 140ms var(--ease-state);
    }
    .tx-switch input:checked + .tx-switch-track {
      background: var(--obsidian);
    }
    .tx-switch input:checked + .tx-switch-track::after {
      transform: translateX(14px);
    }
    .tx-switch input:focus-visible + .tx-switch-track {
      outline: 2px solid var(--ink);
      outline-offset: 2px;
    }
    .tx-rule-box {
      padding: 0 12px 11px;
      display: flex;
      flex-direction: column;
      gap: 5px;
    }

    .tx-drawer-foot {
      padding: 12px 18px;
      border-top: 1px solid var(--hairline);
      background: var(--surface);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-shrink: 0;
    }
    .tx-drawer-foot-actions {
      display: inline-flex;
      align-items: center;
      gap: 8px;
    }
    .btn-ghost-txt {
      border: 0;
      background: transparent;
      color: var(--muted-ink);
      padding: 6px 10px;
      font-family: var(--font-body);
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      border-radius: var(--r);
    }
    .btn-ghost-txt:hover { color: var(--ink); background: var(--surface-subtle); }

    /* Obsidian Inflow/Outflow Ratio Strip (Stitch Reports) */
    .ratio-section {
      padding-top: 8px;
      border-top: 1px solid var(--obsidian-surface);
      display: flex;
      flex-direction: column;
      gap: 5px;
    }
    .ratio-labels {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 10.5px;
      font-weight: 500;
      color: var(--obsidian-muted);
    }
    .ratio-track {
      width: 100%;
      height: 4px;
      border-radius: var(--r-full);
      background: #27272a;
      overflow: hidden;
      display: flex;
      gap: 2px;
    }
    .ratio-in { height: 100%; background: #ffffff; border-radius: var(--r-full); transition: width 260ms var(--ease-state); }
    .ratio-out { height: 100%; background: #52525b; border-radius: var(--r-full); transition: width 260ms var(--ease-state); }

    .rep-uncat-btn {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      border: 1px solid #27272a;
      background: rgba(255, 255, 255, 0.04);
      color: #d4d4d8;
      font-family: var(--font-mono);
      font-size: 11px;
      font-weight: 500;
      cursor: pointer;
      padding: 3px 9px;
      border-radius: var(--r-full);
      transition: background-color 120ms ease-out, border-color 120ms ease-out, color 120ms ease-out;
    }
    .rep-uncat-btn:hover { color: var(--on-obsidian); background: var(--obsidian-surface); border-color: #52525b; }
    .rep-uncat-ring {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      border: 1.5px solid #a1a1aa;
      display: inline-block;
      flex-shrink: 0;
    }
    .rep-uncat-ring.clean {
      background: #ffffff;
      border-color: #ffffff;
    }

    .chart-readout-pill {
      display: inline-flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
      padding: 4px 10px;
      border-radius: var(--r);
      background: var(--surface-subtle);
      border: 1px solid var(--hairline);
      font-family: var(--font-mono);
      font-size: 11px;
      color: var(--muted-ink);
    }
    .chart-readout-pill strong { color: var(--ink); font-weight: 600; }

    /* Top Merchants Editorial Ranked Rows (Compact) */
    .merchant-rank-list {
      display: flex;
      flex-direction: column;
      gap: 5px;
    }
    .merchant-rank-row {
      display: grid;
      grid-template-columns: 20px minmax(0, 1fr) 56px auto;
      align-items: center;
      gap: 8px;
      padding: 4px 6px;
      margin: -4px -6px;
      border-radius: var(--r);
      cursor: pointer;
      transition: background-color 100ms ease-out;
    }
    .merchant-rank-row:hover { background: var(--surface-subtle); }
    .merchant-rank-idx {
      font-family: var(--font-mono);
      font-size: 10.5px;
      color: #a1a1aa;
    }
    .merchant-rank-bar {
      width: 100%;
      height: 4px;
      border-radius: var(--r-full);
      background: var(--surface-subtle);
      overflow: hidden;
    }
    .merchant-rank-fill {
      height: 100%;
      border-radius: var(--r-full);
      background: var(--obsidian);
    }

    /* Streamlined Budgets List (Compact) */
    .budget-strip {
      display: flex;
      flex-direction: column;
      gap: 5px;
      padding: 2px 0;
    }
    .budget-strip + .budget-strip {
      padding-top: 8px;
      border-top: 1px solid var(--hairline);
    }

    /* Remote & Cloud Agents MCP Gateway */
    .gw-endpoint-box {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 10px 14px;
      background: var(--canvas);
      border: 1px solid var(--hairline);
      border-radius: var(--r);
    }
    .gw-endpoint-url {
      font-family: var(--font-mono);
      font-size: 12px;
      color: var(--ink);
      word-break: break-all;
    }
    .gw-isolation-note {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 8px 12px;
      background: var(--surface-subtle);
      border: 1px solid var(--hairline);
      border-radius: var(--r);
      font-size: 12px;
      color: var(--muted-ink);
    }
    .gw-isolation-note .ms { font-size: 15px; color: var(--ink); flex-shrink: 0; }
    .gw-error-note {
      padding: 9px 12px;
      background: var(--error-tint);
      border: 1px solid #fecaca;
      border-radius: var(--r);
      font-size: 12px;
      color: var(--on-error-tint);
    }
    .gw-reveal {
      padding: 18px 20px;
      gap: 12px;
    }
    .gw-reveal-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 9px 12px;
      background: var(--obsidian-surface);
      border: 1px solid #27272a;
      border-radius: var(--r);
    }
    .gw-reveal-code {
      font-family: var(--font-mono);
      font-size: 12px;
      color: var(--on-obsidian-surface);
      word-break: break-all;
      min-width: 0;
    }
    .token-composer {
      background: var(--canvas);
      border: 1px solid var(--ink);
      border-radius: var(--r-md);
      padding: 16px;
      display: none;
      flex-direction: column;
      gap: 12px;
    }
    .token-composer.show { display: flex; }
    .scope-pill {
      display: inline-flex;
      align-items: center;
      padding: 2px 8px;
      border-radius: var(--r-full);
      border: 1px solid var(--hairline);
      background: var(--surface-subtle);
      font-size: 11px;
      font-weight: 600;
      color: var(--ink);
      white-space: nowrap;
    }
    .scope-pill.rw {
      background: var(--obsidian);
      border-color: var(--obsidian);
      color: var(--on-obsidian);
    }
    tr.revoked-row { opacity: 0.55; }
    .gw-subhead {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding-top: 6px;
      border-top: 1px solid var(--hairline);
    }
    .gw-table-inset {
      width: auto;
      margin: 0 -18px;
      border-top: 1px solid var(--hairline);
    }
    .budget-del-btn {
      border: 0;
      background: transparent;
      color: var(--muted-ink);
      cursor: pointer;
      padding: 2px 4px;
      border-radius: 4px;
      display: inline-flex;
      align-items: center;
    }
    .budget-del-btn:hover { color: var(--error-ink); background: var(--error-tint); }
    .tx-amt-main { font-size: 12.5px; line-height: 16px; font-weight: 600; color: var(--ink); }
    .tx-amt-main.inflow { color: var(--ink); }
    .tx-amt-main.outflow { color: #52525b; }
    .tx-amt-sub { font-size: 10.5px; line-height: 13px; color: var(--muted-ink); }

    .pagination-bar {
      padding: 7px 14px;
      border-top: 1px solid var(--hairline);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      background: var(--surface-subtle);
    }

    /* Reports & Visual Charts (Compact Executive View) */
    #panel-reports .obsidian-card { padding: 14px 18px; gap: 10px; }
    .kpi-grid-4 {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 12px;
    }
    .kpi-val-lg {
      font-family: var(--font-display);
      font-size: clamp(17px, 1.75vw, 21px);
      line-height: 24px;
      letter-spacing: -0.45px;
      font-weight: 700;
      color: var(--on-obsidian);
      white-space: nowrap;
    }
    .kpi-val-lg.muted { color: var(--obsidian-muted); }
    .kpi-trend {
      margin-top: 2px;
      font-family: var(--font-mono);
      font-size: 10.5px;
      line-height: 14px;
      color: var(--obsidian-muted);
      min-height: 14px;
    }
    .kpi-trend.good { color: #ffffff; }
    .kpi-trend.warn { color: #fda4af; }

    /* Compact zero-overflow tables in Reports */
    table.rep-table {
      width: 100%;
      table-layout: fixed;
    }
    table.rep-table th {
      padding: 7px 10px;
      font-size: 10.5px;
      line-height: 14px;
    }
    table.rep-table td {
      padding: 6px 10px;
      font-size: 12.5px;
      line-height: 16px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    table.rep-table th:first-child,
    table.rep-table td:first-child { padding-left: 16px; }
    table.rep-table th:last-child,
    table.rep-table td:last-child { padding-right: 16px; }
    table.rep-table .rec-merchant-sub {
      font-size: 11px;
      color: var(--muted-ink);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    /* Money Flow & Pockets Topology Card (Compact Light SaaS) */
    .flow-dedup-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 3px 9px;
      border-radius: var(--r-full);
      border: 1px solid var(--hairline-strong);
      background: var(--surface-subtle);
      font-family: var(--font-mono);
      font-size: 10.5px;
      color: #27272a;
      white-space: nowrap;
    }
    .flow-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 10px;
      align-items: start;
    }
    .flow-col {
      display: flex;
      flex-direction: column;
      gap: 6px;
      padding: 10px 12px;
      border-radius: var(--r-md);
      border: 1px solid var(--hairline);
      background: var(--canvas);
      min-width: 0;
    }
    .flow-col-wide {
      grid-column: 1 / -1;
    }
    .flow-col-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding-bottom: 5px;
      border-bottom: 1px solid var(--hairline);
      font-size: 10px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.55px;
      color: var(--muted-ink);
    }
    .flow-node {
      display: flex;
      flex-direction: column;
      gap: 3px;
      padding: 7px 10px;
      border-radius: var(--r);
      border: 1px solid var(--hairline);
      background: var(--surface);
      cursor: pointer;
      transition: border-color 110ms ease-out, box-shadow 110ms ease-out;
    }
    .flow-node:hover {
      border-color: var(--hairline-strong);
      box-shadow: 0 1px 3px rgba(10, 10, 10, 0.05);
    }
    .flow-node-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      min-width: 0;
    }
    .flow-node-name {
      font-size: 12.5px;
      font-weight: 600;
      color: var(--ink);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .flow-node-stats {
      display: flex;
      flex-wrap: wrap;
      gap: 2px 10px;
      font-family: var(--font-mono);
      font-size: 10.5px;
      color: var(--muted-ink);
    }
    .flow-node-stats strong { color: var(--ink); font-weight: 600; }
    .flow-corridor {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 6px 12px;
      padding: 6px 10px;
      border-radius: var(--r);
      border: 1px solid var(--hairline);
      background: var(--surface);
    }
    .flow-corridor-route {
      display: flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      font-weight: 600;
      color: var(--ink);
      min-width: 0;
      flex: 1 1 240px;
    }
    .flow-corridor-end {
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      min-width: 0;
    }
    .flow-corridor-arrow {
      color: var(--muted-ink);
      flex-shrink: 0;
      font-family: var(--font-mono);
    }
    .flow-corridor-meta {
      display: flex;
      align-items: center;
      gap: 8px;
      font-family: var(--font-mono);
      font-size: 11.5px;
      color: var(--muted-ink);
      flex-shrink: 0;
    }
    .flow-kind-tag {
      padding: 1px 7px;
      border-radius: 4px;
      border: 1px solid var(--hairline-strong);
      background: var(--surface-subtle);
      color: #27272a;
      font-size: 10px;
      font-weight: 600;
      white-space: nowrap;
    }
    .movers-strip {
      padding-top: 10px;
      border-top: 1px solid var(--hairline);
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
    }
    .mover-chip {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 3px 8px;
      border-radius: var(--r);
      border: 1px solid var(--hairline);
      background: var(--canvas);
      font-size: 11.5px;
      color: #3f3f46;
      cursor: pointer;
      transition: border-color 110ms ease-out, background-color 110ms ease-out;
    }
    .mover-chip:hover { border-color: var(--ink); background: var(--surface); color: var(--ink); }
    .mover-delta { font-family: var(--font-mono); font-size: 10.5px; font-weight: 600; }
    .mover-delta.up { color: #be123c; }
    .mover-delta.down { color: var(--ink); }
    @media (max-width: 820px) {
      .flow-grid { grid-template-columns: 1fr; }
    }

    .chart-legend {
      display: inline-flex;
      align-items: center;
      gap: 12px;
      font-size: 11.5px;
      color: var(--muted-ink);
    }
    .legend-key { display: inline-flex; align-items: center; gap: 5px; }
    .legend-swatch {
      width: 9px;
      height: 9px;
      border-radius: 2px;
      display: inline-block;
    }
    .chart-readout {
      min-height: 20px;
      font-size: 12px;
      color: var(--muted-ink);
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 12px;
    }
    .chart-wrap {
      width: 100%;
      overflow-x: auto;
    }
    .chart-wrap svg {
      width: 100%;
      height: auto;
      display: block;
    }
    .chart-col-hit { cursor: pointer; transition: fill 120ms ease-out; }
    .chart-col-hit:hover { fill: rgba(10, 10, 10, 0.045); }

    .breakdown-list {
      display: flex;
      flex-direction: column;
      gap: 7px;
    }
    .breakdown-item {
      display: flex;
      flex-direction: column;
      gap: 4px;
      padding: 4px 6px;
      margin: -4px -6px;
      border-radius: var(--r);
      cursor: pointer;
      transition: background-color 100ms ease-out;
    }
    .breakdown-item:hover { background: var(--surface-subtle); }
    .breakdown-head {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 8px;
    }
    .breakdown-name {
      font-size: 12.5px;
      font-weight: 600;
      color: var(--ink);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .breakdown-track {
      width: 100%;
      height: 4px;
      border-radius: var(--r-full);
      background: var(--surface-subtle);
      overflow: hidden;
    }
    .breakdown-fill {
      height: 100%;
      border-radius: var(--r-full);
      transition: width 220ms var(--ease-state);
    }

    .budget-list {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .budget-row {
      padding: 10px 12px;
      border: 1px solid var(--hairline);
      border-radius: var(--r-md);
      background: var(--surface);
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .budget-track {
      width: 100%;
      height: 5px;
      border-radius: var(--r-full);
      background: var(--surface-subtle);
      overflow: hidden;
    }
    .budget-fill { height: 100%; border-radius: var(--r-full); background: var(--obsidian); }
    .budget-fill.warn { background: #52525b; }
    .budget-fill.err { background: var(--error); }

    .budget-composer {
      display: none;
      flex-direction: column;
      gap: 12px;
      padding: 14px;
      border: 1px solid var(--obsidian);
      border-radius: var(--r-md);
      background: var(--surface-subtle);
    }
    .budget-composer.show { display: flex; }

    .btn-active-filter {
      background: var(--obsidian);
      border-color: var(--obsidian);
      color: var(--on-obsidian);
    }
    .btn-active-filter:hover:not(:disabled) {
      background: #27272a;
      border-color: #27272a;
    }

    /* Dark Obsidian Sonner-Style Stacked Toasts */
    .toast-stack {
      position: fixed;
      right: 20px;
      bottom: 20px;
      z-index: 60;
      display: flex;
      flex-direction: column-reverse;
      gap: 8px;
      width: min(336px, calc(100vw - 32px));
      pointer-events: none;
    }

    .toast {
      pointer-events: auto;
      position: relative;
      overflow: hidden;
      background: var(--obsidian);
      color: var(--on-obsidian);
      border: 1px solid #27272a;
      border-radius: var(--r-md);
      padding: 12px 14px 14px;
      box-shadow: 0 12px 32px -8px rgba(0, 0, 0, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.08);
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 12px;
      opacity: 0;
      transform: translateY(10px) scale(0.98);
      transition: opacity 180ms var(--ease-state), transform 200ms var(--ease-state);
    }
    .toast.visible { opacity: 1; transform: translateY(0) scale(1); }
    .toast.leaving { opacity: 0; transform: translateY(6px) scale(0.97); }

    .toast-title { font-size: 13px; line-height: 18px; font-weight: 600; color: var(--on-obsidian); }
    .toast-detail { font-size: 12px; line-height: 16px; color: var(--obsidian-muted); margin-top: 2px; word-break: break-word; }
    .toast-close {
      border: 0;
      background: transparent;
      color: var(--obsidian-muted);
      cursor: pointer;
      padding: 2px;
      line-height: 1;
      border-radius: 4px;
    }
    .toast-close:hover { color: var(--on-obsidian); }
    .toast-bar {
      position: absolute;
      left: 0;
      right: 0;
      bottom: 0;
      height: 2px;
      transform-origin: left center;
      animation: toast-drain 3600ms linear forwards;
    }
    .toast.ok .toast-bar { background: var(--cobalt-bright); }
    .toast.info .toast-bar { background: var(--cobalt-bright); }
    .toast.warn .toast-bar { background: #71717a; }
    .toast.err .toast-bar { background: #ef4444; }
    .toast:hover .toast-bar { animation-play-state: paused; }

    @keyframes toast-drain { from { transform: scaleX(1); } to { transform: scaleX(0); } }
    @keyframes spin { to { transform: rotate(360deg); } }
    .spin { animation: spin 1.1s linear infinite; }

    @media (max-width: 1120px) {
      .kpi-grid-4, .tx-summary-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .tx-filter-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .col-hide-md { display: none; }
      th, td { padding: 9px 10px; }
      th:first-child, td:first-child { padding-left: 14px; }
      th:last-child, td:last-child { padding-right: 14px; }
    }

    @media (max-width: 820px) {
      .shell {
        grid-template-columns: 1fr;
        padding: 14px 12px 48px;
        gap: 14px;
      }
      .rail-card { position: static; gap: 8px; }
      .nav-list { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }
      .nav-btn { padding: 7px 10px; }
      .grid-2, .grid-3, .grid-4, .prompt-grid, .tx-filter-grid { grid-template-columns: 1fr; }
      .tx-summary-grid, .kpi-grid-4 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .ledger-top { grid-template-columns: 1fr; gap: 12px; }
      .ledger-hero { font-size: 26px; line-height: 30px; letter-spacing: -0.7px; }
      .card { padding: 14px; }
      details.sync-runs-log { margin: 2px -14px -14px; }
      details.sync-runs-log summary { padding: 9px 14px; }
      .card-head, .client-row, .pagination-bar { padding-left: 14px; padding-right: 14px; }
      th:first-child, td:first-child { padding-left: 14px; }
      th:last-child, td:last-child { padding-right: 14px; }
    }

    @media (max-width: 640px) {
      .host-pill, .col-hide-sm { display: none; }
      .drawer-grid { grid-template-columns: 1fr; }
      .toast-stack {
        left: 16px;
        right: 16px;
        top: 64px;
        bottom: auto;
        width: auto;
        flex-direction: column;
      }
    }

    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after {
        animation-duration: 0.01ms !important;
        transition-duration: 0.01ms !important;
      }
    }
  </style>
</head>
<body>
  <canvas id="dotField" aria-hidden="true"></canvas>
  <!-- Top Sticky Bar -->
  <header class="topbar">
    <div class="topbar-inner">
      <div class="top-left">
        <a class="brand" href="#" id="brandHomeLink">
          <svg class="brand-mark" width="28" height="28" viewBox="0 0 64 64" fill="none" aria-hidden="true">
            <rect width="64" height="64" rx="14" fill="#0A0A0A"/>
            <g transform="translate(6.4 6.4) scale(0.8)">
              <path d="M 14 10 Q 14 8 16 8 H 22.5 Q 24.5 8 24.5 10 V 21.64 A 18 18 0 0 1 42.75 23.57 L 35.13 31.19 A 7.5 7.5 0 0 0 25.19 41.13 L 17.57 48.75 A 18 18 0 0 1 14 38 Z" fill="#FFFFFF"/>
              <path d="M 46.43 27.25 A 18 18 0 0 1 21.25 52.43 L 28.87 44.81 A 7.5 7.5 0 0 0 38.81 34.87 Z" fill="#FFFFFF"/>
            </g>
          </svg>
          <span class="brand-word">bilan</span>
        </a>
        <svg class="top-slash" width="14" height="16" viewBox="0 0 14 16" fill="none" aria-hidden="true">
          <path d="M9.8 2.2L4.2 13.8" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"/>
        </svg>
        <div class="top-crumb">
          <span class="top-crumb-title" id="topSectionCrumb">Accounts</span>
          <span class="top-scope-pill" id="topScopePill">
            <span class="top-scope-dot" id="topScopeDot" aria-hidden="true"></span>
            <span id="topScopeLabel">All</span>
          </span>
        </div>
      </div>

      <button type="button" class="top-search-btn" id="topSearchBtn" aria-label="Search transactions (Command K)">
        <span class="top-search-left">
          ${iconSpan("search")}
          <span class="top-search-placeholder">Search transactions, merchants...</span>
        </span>
        <kbd class="top-kbd" id="topSearchKbd">⌘K</kbd>
      </button>

      <div class="top-right">
        <div class="top-capsule">
          <button type="button" class="top-status-btn" id="topAutoSyncPill" data-goto="banks" title="Local read-only ledger & auto-sync settings">
            ${iconSpan("lock", "top-local-ico")}
            <span class="tabular" id="topAutoSyncLabel">Local · 127.0.0.1</span>
          </button>
          <span class="top-vsep" aria-hidden="true"></span>
          <button type="button" class="top-sync-btn" id="topQuickSyncBtn" aria-label="Sync all banks now" title="Sync all banks now">
            ${iconSpan("sync")}
          </button>
        </div>

        <button type="button" class="summary-chip" data-goto="overview" title="View balance sheet">
          <span class="summary-count tabular" id="topCount">0 accounts</span>
          <span class="top-vsep" aria-hidden="true"></span>
          <span class="summary-total tabular" id="topTotal">0.00 RON</span>
        </button>
      </div>
    </div>
  </header>

  <!-- First-run onboarding: full screen, one step per screen. The admin underneath is unchanged. -->
  <div class="onb hidden" id="onb" tabindex="-1" role="dialog" aria-modal="true" aria-label="Set up bilan">
    <div class="onb-top">
      <div class="onb-brand" id="onbBrand"></div>
      <ol class="onb-prog" aria-label="Setup progress">
        <li><i id="onbBar0"></i><span>Access key</span></li>
        <li><i id="onbBar1"></i><span>Bank</span></li>
        <li><i id="onbBar2"></i><span>AI app</span></li>
      </ol>
      <button type="button" class="onb-skip" id="onbSkip">Skip for now</button>
    </div>
    <div class="onb-stage">
      <div class="onb-col">
        <div class="onb-eyes blink" id="onbEyes" aria-hidden="true"><span class="onb-eye"><i class="onb-pupil"></i><i class="onb-lid up"></i><i class="onb-lid dn"></i></span><span class="onb-eye"><i class="onb-pupil"></i><i class="onb-lid up"></i><i class="onb-lid dn"></i></span></div>

        <section class="onb-s" data-s="welcome">
          <h2>Let your AI see your money.</h2>
          <p class="onb-p">Three steps, about five minutes. Your data stays on this computer.</p>
          <div class="onb-piece">
            <ol class="onb-list">
              <li><span>1</span><div><b>Get your bank access key</b><small>Your own key, from Enable Banking</small></div></li>
              <li><span>2</span><div><b>Connect a bank</b><small>Read-only, approved on your bank's own page</small></div></li>
              <li><span>3</span><div><b>Connect your AI app</b><small>One click for the app you already use</small></div></li>
            </ol>
          </div>
          <p class="onb-fine"><button type="button" class="onb-link" id="onbHaveKey">I already have a key file</button></p>
        </section>

        <section class="onb-s" data-s="signin">
          <div class="onb-kicker">Step 1 · Access key</div>
          <h2>First, a key to your banks.</h2>
          <p class="onb-p">bilan reads your banks through <strong>Enable Banking</strong>, a licensed provider. Sign in there with your email. There is no password: they send you a link.</p>
          <div class="onb-piece">
            <div class="vg" aria-hidden="true">
              <div class="vg-bar"><i></i><i></i><i></i><span>enablebanking.com</span></div>
              <div class="vg-field"><span class="vg-type">you@example.com</span><i class="vg-caret"></i></div>
              <div class="vg-go">Sign in</div>
              <div class="vg-mail">Sign-in link sent. Open it from your inbox.</div>
            </div>
          </div>
          <p class="onb-fine">It opens in a new tab. Come back here for the next step.</p>
        </section>

        <section class="onb-s" data-s="app">
          <div class="onb-kicker">Step 1 · Access key</div>
          <h2>Add an application.</h2>
          <p class="onb-p">In their top menu open <strong>API applications</strong> and add a new one. The form starts with two choices:</p>
          <div class="onb-piece">
            <div class="of">
              <div class="of-step"><span class="of-n">1</span><div>
                <small>Environment</small>
                <b class="of-seg"><em>Sandbox</em><em class="sel">Production</em></b>
                <p>Production is your real banks. Sandbox only has pretend ones.</p>
              </div></div>
              <div class="of-step"><span class="of-n">2</span><div>
                <small>Private RSA key and certificate</small>
                <div class="of-radio"><i></i><span>Generate in the browser (using SubtleCrypto) and export private key</span></div>
                <p>It sounds technical, but all you do is keep this option. Your browser creates the key and downloads it as a <span class="mono">.pem</span> file when you finish. That file is what bilan asks for later.</p>
              </div></div>
            </div>
          </div>
          <p class="onb-fine">Closed the tab? <a class="onb-link" href="https://enablebanking.com/sign-in/" target="_blank" rel="noreferrer">Open Enable Banking again</a></p>
        </section>

        <section class="onb-s" data-s="details">
          <div class="onb-kicker">Step 1 · Access key</div>
          <h2>Fill in the details.</h2>
          <p class="onb-p">Copy these into their form. Only the email is yours to type.</p>
          <div class="onb-piece">
            <div class="of of-wide">
              <div class="of-row"><span>Application name</span><b id="onbValName">bilan</b><button class="btn btn-sm" type="button" data-onb-copy="onbValName">${iconSpan("content_copy")}<span>Copy</span></button></div>
              <div class="of-row"><span>Redirect URL</span><code id="onbRedirect">https://razvangirgiz.github.io/bilan/callback.html</code><button class="btn btn-sm" type="button" data-onb-copy="onbRedirect">${iconSpan("content_copy")}<span>Copy</span></button></div>
              <div class="of-row"><span>Description</span><b id="onbValDesc">Personal finance on my own computer. Read-only access to my own accounts.</b><button class="btn btn-sm" type="button" data-onb-copy="onbValDesc">${iconSpan("content_copy")}<span>Copy</span></button></div>
              <div class="of-row"><span>Data protection email</span><b class="soft">Your own email address</b><i></i></div>
              <div class="of-row"><span>Privacy policy URL</span><code id="onbValPrivacy">https://razvangirgiz.github.io/bilan/privacy.html</code><button class="btn btn-sm" type="button" data-onb-copy="onbValPrivacy">${iconSpan("content_copy")}<span>Copy</span></button></div>
              <div class="of-row"><span>Terms of service URL</span><code id="onbValTerms">https://razvangirgiz.github.io/bilan/terms.html</code><button class="btn btn-sm" type="button" data-onb-copy="onbValTerms">${iconSpan("content_copy")}<span>Copy</span></button></div>
            </div>
          </div>
          <p class="onb-fine">Why a privacy policy and terms? The form is built for companies. Here the only user is you, so bilan provides both pages. They are shown only to the person approving access.</p>
        </section>

        <section class="onb-s" data-s="activate">
          <div class="onb-kicker">Step 1 · Access key</div>
          <h2>Register, then activate.</h2>
          <p class="onb-p">Press <strong>Register</strong>: a <span class="mono">.pem</span> file lands in your Downloads folder. The application stays Inactive until you link your own accounts.</p>
          <div class="onb-piece">
            <div class="onb-qr hidden" id="onbEbPhone">
              <div class="onb-qr-code" id="onbEbPhoneQr"></div>
              <div class="onb-qr-wait"><span>Sign in with the same email, then press Activate by linking accounts</span></div>
            </div>
            <div class="vg" id="onbEbSteps" aria-hidden="true">
              <div class="vg-row"><span>bilan</span><span class="vg-pill"><em class="a">Inactive</em><em class="b">Active</em></span></div>
              <div class="vg-act">Activate by linking accounts</div>
              <div class="vg-acc one"><i></i>Current account</div>
              <div class="vg-acc two"><i></i>Savings</div>
            </div>
          </div>
          <p class="onb-fine">Link every account you want bilan to read. Enable Banking hides the rest.<br /><span id="onbEbPhoneLead">Bank apps on your phone?</span> <button type="button" class="onb-link" id="onbEbPhoneToggle">Do this step there</button></p>
        </section>

        <section class="onb-s" data-s="drop">
          <div class="onb-kicker">Step 1 · Access key</div>
          <h2>Drop the key here.</h2>
          <p class="onb-p">The <span class="mono">.pem</span> file from your Downloads folder.</p>
          <div class="onb-piece" id="onbDropSlot"></div>
          <div class="onb-note hidden" id="onbDropNote"><span id="onbDropNoteText"></span><span class="onb-note-btns"><button class="btn btn-sm hidden" type="button" id="onbActivatePhone">On my phone</button><button class="btn btn-sm" type="button" id="onbRecheck">Check again</button></span></div>
          <p class="onb-fine">No bank in the EU or EEA? <button type="button" class="onb-link" id="onbCsv">Import a CSV statement instead</button></p>
        </section>

        <section class="onb-s" data-s="bank">
          <div class="onb-kicker">Step 2 · Bank</div>
          <h2>Connect your first bank.</h2>
          <p class="onb-p">Pick it, then approve read-only access on your bank's own page. bilan never sees your password and cannot move money.</p>
          <div class="onb-piece" id="onbBankSlot"></div>
        </section>

        <section class="onb-s" data-s="phone">
          <div class="onb-kicker">Step 2 · Bank</div>
          <h2>Scan with your phone.</h2>
          <p class="onb-p">Your camera opens <strong id="onbPhoneBank">your bank</strong>. Approve there with your banking app, and this screen moves on by itself.</p>
          <div class="onb-piece">
            <div class="onb-qr">
              <div class="onb-qr-code" id="onbPhoneQr"></div>
              <div class="onb-qr-wait">${iconSpan("progress_activity", "spin")}<span>Waiting for your approval</span></div>
            </div>
          </div>
          <p class="onb-fine"><button type="button" class="onb-link" id="onbPhoneHere">Use this computer instead</button></p>
        </section>

        <section class="onb-s" data-s="ai">
          <div class="onb-kicker">Step 3 · AI app</div>
          <h2>Where do you talk to your AI?</h2>
          <p class="onb-p">Install adds bilan to that app. Restart the app afterwards.</p>
          <div class="onb-piece" id="onbAiSlot"></div>
          <p class="onb-fine">Is your agent somewhere else, like ChatGPT or Claude on the web? <button type="button" class="onb-link" id="onbRemote">Connect it remotely</button></p>
        </section>

        <section class="onb-s" data-s="done">
          <h2>You're set.</h2>
          <p class="onb-p">Restart your AI app, then ask it something. Click a question to copy it.</p>
          <div class="onb-piece"><div class="onb-prompts" id="onbPrompts"></div></div>
        </section>

        <div class="onb-nav" id="onbNav">
          <button type="button" class="onb-back" id="onbBack">Back</button>
          <button type="button" class="onb-next" id="onbNext"><span id="onbNextLabel">Continue</span><span class="onb-ic" id="onbIcGo">${iconSpan("arrow_forward")}</span><span class="onb-ic hidden" id="onbIcOut">${iconSpan("open_in_new")}</span></button>
        </div>
      </div>
    </div>
  </div>

  <!-- Main Workspace -->
  <div class="shell">
    <!-- Left Navigation Rail -->
    <aside class="rail-card" id="railCard">
      <div class="nav-group">
        <div class="nav-group-lbl">Ledger</div>
        <nav class="nav-list" aria-label="Ledger views">
          <button class="nav-btn" type="button" data-step="overview">
            <span class="nav-left">
              ${iconSpan("account_balance_wallet", "nav-icon")}
              <span>Accounts</span>
            </span>
          </button>

          <button class="nav-btn" type="button" data-step="transactions">
            <span class="nav-left">
              ${iconSpan("receipt_long", "nav-icon")}
              <span>Transactions</span>
            </span>
            <span class="nav-badge tabular hidden" id="navUncatBadge" title="Uncategorized transactions">0</span>
          </button>

          <button class="nav-btn" type="button" data-step="reports">
            <span class="nav-left">
              ${iconSpan("bar_chart", "nav-icon")}
              <span>Reports</span>
            </span>
          </button>

          <button class="nav-btn" type="button" data-step="planner">
            <span class="nav-left">
              ${iconSpan("event_repeat", "nav-icon")}
              <span>Planner</span>
            </span>
          </button>
        </nav>
      </div>

      <div class="nav-divider"></div>

      <div class="nav-group" id="navSetupGroup">
        <div class="nav-group-lbl">Setup</div>
        <nav class="nav-list" aria-label="Setup steps">
          <button class="nav-btn" type="button" data-step="key" aria-current="page">
            <span class="nav-left">
              ${iconSpan("vpn_key", "nav-icon")}
              <span>1. Access key</span>
            </span>
            ${iconSpan("check_circle", "nav-check")}
          </button>

          <button class="nav-btn" type="button" data-step="banks">
            <span class="nav-left">
              ${iconSpan("account_balance", "nav-icon")}
              <span>2. Banks</span>
            </span>
            ${iconSpan("check_circle", "nav-check")}
          </button>

          <button class="nav-btn" type="button" data-step="clients">
            <span class="nav-left">
              ${iconSpan("smart_toy", "nav-icon")}
              <span>3. AI apps</span>
            </span>
            ${iconSpan("check_circle", "nav-check")}
          </button>
        </nav>
      </div>

      <div class="rail-footer">
        <span>Local · Read-only</span>
        ${iconSpan("lock")}
      </div>
    </aside>

    <!-- Main Panels -->
    <main class="main-col">

      <!-- Guided setup: one sentence on what to do now, on every screen, until all three steps are done -->
      <div class="setup-guide hidden" id="setupGuide" role="region" aria-label="Setup progress">
        <div class="sg-main" id="sgMain">
          <div class="sg-text">
            <div class="sg-kicker" id="sgKicker">Setup</div>
            <div class="sg-title" id="sgTitle"></div>
            <div class="sg-sub" id="sgSub"></div>
          </div>
          <div class="sg-actions">
            <button class="btn btn-sm hidden" type="button" id="sgDismissBtn">Hide</button>
            <button class="btn btn-obsidian" type="button" id="sgBtn">
              <span id="sgBtnLabel">Continue</span>
              ${iconSpan("arrow_forward")}
            </button>
          </div>
        </div>
        <div class="sg-prompts hidden" id="sgPrompts"></div>
        <ol class="sg-steps" id="sgSteps">
          <li data-sg="key"><button type="button" data-goto="key"><span class="sg-num">1</span><span>Get your bank access key</span></button></li>
          <li data-sg="banks"><button type="button" data-goto="banks"><span class="sg-num">2</span><span>Connect a bank</span></button></li>
          <li data-sg="clients"><button type="button" data-goto="clients"><span class="sg-num">3</span><span>Connect your AI app</span></button></li>
        </ol>
      </div>

      <!-- 1. KEY -->
      <section class="panel active" id="panel-key">
        <div class="page-head">
          <div>
            <h1>Bank access key</h1>
            <div class="body-sm" id="keyLead" style="margin-top:2px;max-width:68ch">bilan reads your banks through Enable Banking, a licensed Open Banking provider. You register your own key there once, so nothing sits between you and your bank. It takes about 5 minutes.</div>
          </div>
          <span class="status-pill neutral" id="keyStatusPill" role="status">
            <span class="dot muted" id="keyStatusDot" aria-hidden="true"></span>
            <span id="keyStatusText">Checking...</span>
          </span>
        </div>

        <!-- Live Connection Status Strip (hidden until there is a key to report on) -->
        <div class="card hidden" id="keyStrip">
          <div class="row-between">
            <div style="display:flex;align-items:center;gap:12px">
              <div class="icon-box">
                ${iconSpan("verified_user")}
              </div>
              <div>
                <div class="title-md" id="stripTitle">Checking</div>
                <div class="body-sm" id="stripSub">Verifying local key</div>
              </div>
            </div>
            <a class="btn btn-cobalt" id="stripActionBtn" href="https://enablebanking.com/cp/" target="_blank" rel="noreferrer">
              ${iconSpan("bolt")}
              <span id="stripActionLabel">Activate</span>
            </a>
          </div>
        </div>

        <!-- The walkthrough: open while there is no working key, folded once there is one -->
        <details class="guide-card" id="ebGuide" open>
          <summary>
            <span style="display:inline-flex;align-items:center;gap:8px">
              ${iconSpan("menu_book", "", 'style="color:var(--swiss-cobalt)"')}
              <span>How to get your key</span>
            </span>
            ${iconSpan("expand_more", "guide-chev")}
          </summary>
          <div class="guide-body">
            <ol class="walk">
              <li>
                <div class="walk-h">Sign in to Enable Banking</div>
                <div class="walk-p">Enter your email and follow the link they send you. There is no password. A new account is created the first time you sign in.</div>
                <a class="btn btn-obsidian btn-sm" href="https://enablebanking.com/sign-in/" target="_blank" rel="noreferrer">
                  <span>Open Enable Banking</span>
                  ${iconSpan("open_in_new")}
                </a>
              </li>
              <li>
                <div class="walk-h">Add an application</div>
                <div class="walk-p">In the top menu open <strong>API applications</strong> and add a new one. Choose <strong>Production</strong>. When it asks how to generate a private RSA key and certificate, keep <strong>Generate in the browser</strong>: the browser creates the key and downloads it as a <span class="mono">.pem</span> file when you finish. Name it anything, for example bilan. Paste this as the redirect URL:</div>
                <div class="copy-bar">
                  <code class="mono tabular" id="guideRedirectVal">https://razvangirgiz.github.io/bilan/callback.html</code>
                  <button class="btn btn-sm" type="button" id="copyGuideRedirectBtn">
                    ${iconSpan("content_copy")}
                    <span>Copy</span>
                  </button>
                </div>
                <div class="walk-p">Production also asks for a description, a data protection email, a privacy policy URL and a terms of service URL. The form is built for companies; here the only user is you. Use your own email, and for the two links <span class="mono">https://razvangirgiz.github.io/bilan/privacy.html</span> and <span class="mono">https://razvangirgiz.github.io/bilan/terms.html</span>. For the description: Personal finance on my own computer. Read-only access to my own accounts. Enable Banking does not check them for personal use.</div>
              </li>
              <li>
                <div class="walk-h">Register and keep the file</div>
                <div class="walk-p">Press <strong>Register</strong>. A file ending in <span class="mono">.pem</span>, named after your application ID, lands in your Downloads folder. That file is your key.</div>
              </li>
              <li>
                <div class="walk-h">Activate it with your own accounts</div>
                <div class="walk-p">The new application shows <strong>Inactive</strong>. Press <strong>Activate by linking accounts</strong> and approve at your bank. Link every account you want bilan to read: Enable Banking hides the ones you did not link.</div>
              </li>
              <li>
                <div class="walk-h">Drop the file below</div>
                <div class="walk-p">bilan checks it with Enable Banking and tells you if it works.</div>
              </li>
            </ol>
          </div>
        </details>

        <!-- Private Key Dropzone Card -->
        <div class="card">
          <div class="row-between">
            <h2>Your key file</h2>
          </div>
          <div class="dropzone" id="pemDropzone" tabindex="0" role="button" aria-label="Drop .pem private key">
            <input type="file" id="pemFileInput" accept=".pem,.key" hidden />
            <div class="dropzone-circle">
              ${iconSpan("upload_file")}
            </div>
            <div class="title-md" id="dropzoneTitle">Drop the .pem file here, or click to choose it</div>
            <div class="body-sm" id="dropzoneSub">It is saved on this computer only</div>
          </div>
          <div class="body-sm">No bank in the EU or EEA? Skip the key and <button type="button" class="link-btn" id="skipToCsvBtn">import a CSV statement</button> instead.</div>
        </div>

        <!-- Compact Settings Form Card -->
        <form class="card" id="settingsForm">
          <label class="field" style="max-width:320px">
            <span class="label-md">Show totals in</span>
            <select id="baseCurrency">
              <option value="RON">RON · Romanian Leu</option>
              <option value="EUR">EUR · Euro</option>
              <option value="GBP">GBP · British Pound</option>
              <option value="USD">USD · US Dollar</option>
              <option value="CHF">CHF · Swiss Franc</option>
              <option value="PLN">PLN · Polish Zloty</option>
            </select>
          </label>

          <details class="adv">
            <summary>Advanced ${iconSpan("expand_more")}</summary>
            <div class="adv-body">
              <label class="field">
                <span class="label-md">Redirect URL</span>
                <input class="mono tabular" type="url" id="redirectUriInput" placeholder="https://razvangirgiz.github.io/bilan/callback.html" />
              </label>
              <label class="field">
                <span class="label-md">App ID</span>
                <input class="mono tabular" type="text" id="appIdInput" placeholder="Filled in from the .pem file name" />
              </label>
              <div class="copy-bar">
                <div style="min-width:0">
                  <div class="label-sm" id="altRedirectLabel" style="margin-bottom:2px">Offline alternative (self-signed local TLS on 127.0.0.1:8787)</div>
                  <code class="mono tabular" id="altRedirectVal">https://localhost:8787/callback</code>
                </div>
                <div style="display:flex;align-items:center;gap:6px;flex-shrink:0">
                  <button class="btn btn-sm" type="button" id="useAltRedirectBtn">Use</button>
                  <button class="btn btn-sm" type="button" id="copyAltRedirectBtn">
                    ${iconSpan("content_copy")}
                    <span>Copy</span>
                  </button>
                </div>
              </div>
            </div>
          </details>

          <div class="form-footer">
            <button class="btn" type="submit" id="saveSettingsBtn">Save</button>
            <button class="btn btn-obsidian" type="button" data-goto="banks">
              <span>Next: connect a bank</span>
              ${iconSpan("arrow_forward")}
            </button>
          </div>
        </form>
      </section>

      <!-- 2. BANKS -->
      <section class="panel" id="panel-banks">
        <div class="page-head">
          <div>
            <h1>Banks</h1>
            <div class="body-sm" style="margin-top:2px">Connect a bank, then let bilan keep it up to date in the background.</div>
          </div>
          <div class="segmented" role="tablist" aria-label="Import method">
            <button type="button" role="tab" aria-selected="true" data-bank-tab="psd2">Open Banking</button>
            <button type="button" role="tab" aria-selected="false" data-bank-tab="csv">CSV</button>
          </div>
        </div>

        <!-- Open Banking Card -->
        <div class="card" id="bankTabPsd2">
          <div>
            <h2>Connect a bank</h2>
            <div class="body-sm" style="margin-top:2px">Pick your bank and approve read-only access on its own page. bilan never sees your bank password and cannot move money.</div>
          </div>
          <div class="grid-2">
            <label class="field">
              <span class="label-md">Country</span>
              <select id="countrySelect">
                <option value="RO">Romania (RO)</option>
                <option value="DE">Germany (DE)</option>
                <option value="FR">France (FR)</option>
                <option value="NL">Netherlands (NL)</option>
                <option value="ES">Spain (ES)</option>
                <option value="IT">Italy (IT)</option>
                <option value="BE">Belgium (BE)</option>
                <option value="LT">Lithuania (LT)</option>
                <option value="PL">Poland (PL)</option>
              </select>
            </label>

            <label class="field onb-hide">
              <span class="label-md">Add to workspace</span>
              <select id="bankEntitySelect">
                <option value="personal">Personal</option>
              </select>
            </label>

            <div class="field onb-hide">
              <span class="label-md">Account type</span>
              <div class="acct-toggle" role="group" aria-label="Account type">
                <button type="button" data-psu-type="personal" aria-pressed="true">Personal</button>
                <button type="button" data-psu-type="business" aria-pressed="false">Business</button>
              </div>
            </div>

            <label class="field">
              <span class="label-md">Find your bank</span>
              <div class="search-wrap">
                ${iconSpan("search")}
                <input type="search" id="bankSearchInput" placeholder="Filter by bank name..." />
              </div>
            </label>
          </div>

          <div class="bank-list" id="bankList">
            <div class="bank-row"><span class="body-sm">The list of banks appears once your access key works.</span><button type="button" class="btn btn-sm" data-goto="key">Go to step 1</button></div>
          </div>

          <!-- Inline Approval Drawer -->
          <div class="approval-drawer" id="approvalDrawer">
            <div class="row-between">
              <div style="display:inline-flex;align-items:center;gap:8px">
                ${iconSpan("progress_activity", "spin", 'id="drawerSpinner" style="color:var(--swiss-cobalt)"')}
                <span class="title-md" id="drawerTitle" style="color:var(--on-cobalt-tint)">Waiting for approval</span>
              </div>
              <button class="btn btn-sm" type="button" id="closeDrawerBtn" aria-label="Close drawer" style="padding:4px 6px">
                ${iconSpan("close")}
              </button>
            </div>

            <div class="drawer-grid">
              <div class="qr-card" id="authQrBox" aria-label="Bank approval QR code"></div>
              <div style="display:flex;flex-direction:column;gap:10px;min-width:0">
                <span class="body-sm" id="drawerHint" style="color:var(--on-cobalt-tint)">Approve in the tab that just opened, or scan this to do it on your phone.</span>
                <div style="display:flex;flex-wrap:wrap;gap:8px">
                  <a class="btn btn-sm btn-obsidian" id="openAuthTabBtn" href="#" target="_blank" rel="noopener">
                    ${iconSpan("open_in_new")}
                    <span id="openAuthTabLabel">Open tab</span>
                  </a>
                  <button class="btn btn-sm" type="button" id="copyAuthLinkBtn">
                    ${iconSpan("content_copy")}
                    <span>Copy link</span>
                  </button>
                </div>

                <details id="manualPasteDetails">
                  <summary style="cursor:pointer;font-size:12px;font-weight:600;color:var(--swiss-cobalt)">Paste callback URL</summary>
                  <div style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap">
                    <input class="mono" type="url" id="callbackPasteInput" placeholder="https://razvangirgiz.github.io/bilan/callback.html?code=..." style="flex:1;min-width:180px;height:32px" />
                    <button class="btn btn-sm btn-cobalt" type="button" id="completeCallbackBtn">Verify</button>
                  </div>
                </details>
              </div>
            </div>
          </div>
        </div>

        <!-- CSV Card -->
        <div class="card hidden" id="bankTabCsv">
          <div class="dropzone" id="csvDropzone" tabindex="0" role="button" aria-label="Drop CSV statement">
            <input type="file" id="csvFileInput" accept=".csv,text/csv" hidden />
            <div class="dropzone-circle">
              ${iconSpan("table_view")}
            </div>
            <div class="title-md" id="csvDropTitle">Drop .csv statement</div>
          </div>

          <div class="grid-2">
            <label class="field">
              <span class="label-md">Bank</span>
              <input type="text" id="csvBankName" placeholder="Banca Transilvania" />
            </label>
            <label class="field">
              <span class="label-md">Account</span>
              <input type="text" id="csvAccountAlias" placeholder="BT Personal RON" />
            </label>
          </div>

          <div class="grid-3">
            <label class="field">
              <span class="label-md">Link to entity</span>
              <select id="csvEntitySelect">
                <option value="personal">Personal</option>
              </select>
            </label>
            <label class="field">
              <span class="label-md">Currency</span>
              <select id="csvCurrency">
                <option value="RON">RON</option>
                <option value="EUR">EUR</option>
                <option value="GBP">GBP</option>
                <option value="USD">USD</option>
              </select>
            </label>
            <label class="field">
              <span class="label-md">Balance (optional)</span>
              <input class="tabular" type="number" step="0.01" id="csvBalance" placeholder="Auto" />
            </label>
          </div>

          <div style="display:flex;justify-content:flex-end">
            <button class="btn btn-obsidian" type="button" id="importCsvBtn">Import</button>
          </div>
        </div>

        <!-- Connected Banks Table Card -->
        <div class="card-flush">
          <div class="card-head">
            <div>
              <h2>Connected</h2>
              <div class="body-sm" id="connectedSubLabel">Read-only institutions</div>
            </div>
            <button class="btn btn-sm btn-obsidian" type="button" id="syncAllBtn">
              ${iconSpan("sync")}
              <span>Sync all</span>
            </button>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Bank</th>
                  <th>Entity</th>
                  <th>Status</th>
                  <th class="num">Expires</th>
                  <th class="num col-hide-sm">Synced</th>
                  <th class="num" aria-label="Actions"></th>
                </tr>
              </thead>
              <tbody id="connectionsTbody">
                <tr><td colspan="6" class="body-sm">No banks connected yet.</td></tr>
              </tbody>
            </table>
          </div>
        </div>
        <!-- Background Auto-Sync Card (below the banks: it only matters once one is connected) -->
        <div class="card" id="autoSyncCard">
          <div class="row-between">
            <div style="display:flex;align-items:center;gap:12px">
              <div class="icon-box">
                ${iconSpan("schedule")}
              </div>
              <div>
                <div class="title-md">Background auto-sync</div>
                <div class="body-sm" id="autoSyncSub">macOS LaunchAgent · stays within PSD2 4x/day bank limit</div>
              </div>
            </div>
            <span class="status-pill neutral" id="autoSyncStatusPill">
              <span class="dot muted" id="autoSyncStatusDot" aria-hidden="true"></span>
              <span id="autoSyncStatusText">Off</span>
            </span>
          </div>

          <div class="autosync-controls">
            <div class="preset-row" id="autoSyncPresets" role="group" aria-label="Sync frequency">
              <button type="button" class="preset-btn" data-sync-preset="1x" aria-pressed="false" title="08:00">1x daily</button>
              <button type="button" class="preset-btn" data-sync-preset="2x" aria-pressed="true" title="08:00 · 20:00">2x daily</button>
              <button type="button" class="preset-btn" data-sync-preset="3x" aria-pressed="false" title="08:00 · 14:00 · 20:00">3x daily</button>
              <button type="button" class="preset-btn" data-sync-preset="4x" aria-pressed="false" title="07:00 · 12:00 · 17:00 · 22:00">4x max</button>
            </div>
            <div style="display:flex;align-items:center;gap:8px">
              <button type="button" class="btn btn-sm btn-obsidian" id="autoSyncToggleBtn">Enable auto-sync</button>
            </div>
          </div>

          <div class="autosync-meta tabular" id="autoSyncMeta"></div>

          <details class="sync-runs-log" id="syncRunsDetails">
            <summary>
              <span style="display:inline-flex;align-items:center;gap:7px">
                ${iconSpan("history", "", 'style="font-size:16px"')}
                <span id="syncRunsSummaryLabel">Recent sync runs</span>
              </span>
              ${iconSpan("expand_more", "chev")}
            </summary>
            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Bank</th>
                    <th>Status</th>
                    <th class="num">Added</th>
                    <th class="num">When</th>
                  </tr>
                </thead>
                <tbody id="syncRunsTbody">
                  <tr><td colspan="4" class="body-sm">No sync runs recorded yet.</td></tr>
                </tbody>
              </table>
            </div>
          </details>
        </div>

      </section>

      <!-- 3. AI APPS -->
      <section class="panel" id="panel-clients">
        <div class="page-head">
          <div>
            <h1>AI apps</h1>
            <div class="body-sm" style="margin-top:2px;max-width:68ch">Pick the AI app you use and press Install. Restart the app, then ask it about your money. For an agent that runs somewhere else (ChatGPT, Claude on the web, n8n), use Cloud &amp; remote.</div>
          </div>
          <div class="segmented" role="tablist" aria-label="AI connection mode">
            <button type="button" role="tab" aria-selected="true" data-ai-tab="local">Local desktop</button>
            <button type="button" role="tab" aria-selected="false" data-ai-tab="remote">Cloud &amp; remote</button>
          </div>
        </div>

        <div id="aiTabLocal" style="display:flex;flex-direction:column;gap:16px">
          <div class="card-flush" id="clientsCard">
            <div class="card-head">
              <h2>Local desktop apps</h2>
              <span class="label-sm">One click, nothing to configure</span>
            </div>
            <div id="clientsList"></div>
          </div>

          <!-- Dark Obsidian Manual Stdio JSON Card -->
          <div class="obsidian-card">
            <div class="row-between">
              <h2 style="color:var(--on-obsidian)">Local stdio JSON</h2>
              <button class="btn btn-sm btn-dark-ghost" type="button" id="copySnippetBtn">
                ${iconSpan("content_copy")}
                <span>Copy</span>
              </button>
            </div>
            <pre class="json-pre" id="mcpSnippet"></pre>
          </div>
        </div>

        <!-- Remote & Cloud Agents Card (Universal Streamable HTTP + SSE MCP Gateway) -->
        <div class="card hidden" id="remoteGatewayCard">
          <div class="row-between">
            <div style="display:flex;align-items:center;gap:12px">
              <div class="icon-box">
                ${iconSpan("public")}
              </div>
              <div>
                <div class="title-md">Remote &amp; cloud agents</div>
                <div class="body-sm">Universal Streamable HTTP (/mcp) &amp; SSE (/sse) for Hark, Grokbot, ChatGPT, Claude web, OpenClaw, n8n</div>
              </div>
            </div>
            <span class="status-pill neutral" id="gwStatusPill">
              <span class="dot muted" id="gwStatusDot" aria-hidden="true"></span>
              <span id="gwStatusText">Checking...</span>
            </span>
          </div>

          <div class="gw-endpoint-box">
            <div style="min-width:0">
              <div class="label-sm" id="gwEndpointLabel">Local MCP endpoint</div>
              <div class="gw-endpoint-url tabular" id="gwMcpUrlText">http://127.0.0.1:8789/mcp</div>
            </div>
            <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px">
              <button type="button" class="btn btn-sm" id="copyGwMcpBtn">
                ${iconSpan("content_copy")}
                <span>Copy /mcp</span>
              </button>
              <button type="button" class="btn btn-sm" id="copyGwSseBtn">Copy /sse</button>
              <button type="button" class="btn btn-sm" id="gwToggleBtn">Stop</button>
              <button type="button" class="btn btn-sm btn-obsidian" id="gwTunnelBtn">Start HTTPS tunnel</button>
            </div>
          </div>

          <div class="gw-error-note hidden" id="gwTunnelError"></div>

          <div class="gw-isolation-note">
            ${iconSpan("lock")}
            <span id="gwIsolationText">Isolated on 127.0.0.1:8789. Tunneling exposes only Bearer-authenticated MCP tools, never this Setup UI or .pem keys.</span>
          </div>

          <!-- One-time API key reveal banner -->
          <div class="obsidian-card gw-reveal hidden" id="gwRevealCard">
            <div class="row-between">
              <div>
                <div class="title-md" style="color:var(--on-obsidian)" id="gwRevealTitle">API key created (copy now, shown once)</div>
                <div class="body-sm" style="color:var(--obsidian-muted)" id="gwRevealSub">Store this key in your agent connector. Only its SHA-256 hash is kept locally.</div>
              </div>
              <button type="button" class="btn btn-sm btn-dark-ghost" id="dismissRevealBtn">Done</button>
            </div>
            <div class="gw-reveal-row">
              <div style="min-width:0">
                <div class="label-sm" style="color:var(--obsidian-muted)">MCP URL</div>
                <div class="gw-reveal-code" id="gwRevealUrl"></div>
              </div>
              <button type="button" class="btn btn-sm btn-dark-ghost" id="copyRevealUrlBtn">Copy URL</button>
            </div>
            <div class="gw-reveal-row">
              <div style="min-width:0">
                <div class="label-sm" style="color:var(--obsidian-muted)">Authorization header</div>
                <div class="gw-reveal-code" id="gwRevealBearer"></div>
              </div>
              <button type="button" class="btn btn-sm btn-dark-ghost" id="copyRevealBearerBtn">Copy Bearer</button>
            </div>
            <div>
              <div class="row-between" style="margin-bottom:6px">
                <span class="label-sm" style="color:var(--obsidian-muted)">Remote MCP JSON config</span>
                <button type="button" class="btn btn-sm btn-dark-ghost" id="copyRevealJsonBtn">
                  ${iconSpan("content_copy")}
                  <span>Copy JSON</span>
                </button>
              </div>
              <pre class="json-pre" id="gwRevealJson"></pre>
            </div>
          </div>

          <!-- Agent API Keys -->
          <div class="gw-subhead">
            <div>
              <div class="title-md">Agent API keys</div>
              <div class="body-sm">Mint a separate key per agent or business workspace and revoke instantly anytime.</div>
            </div>
            <button type="button" class="btn btn-sm btn-obsidian" id="openTokenComposerBtn">
              ${iconSpan("add")}
              <span>New API key</span>
            </button>
          </div>

          <form class="token-composer" id="tokenComposerForm">
            <div class="grid-3">
              <label class="field">
                <span class="label-md">Agent name</span>
                <input type="text" id="newTokenName" placeholder="Hark, Grokbot, ChatGPT, n8n..." maxlength="60" required />
              </label>
              <label class="field">
                <span class="label-md">Permissions</span>
                <select id="newTokenScope">
                  <option value="read_only">Read-only (recommended)</option>
                  <option value="read_write">Read + tag, rules &amp; budgets</option>
                </select>
              </label>
              <label class="field">
                <span class="label-md">Entity scope</span>
                <select id="newTokenEntity">
                  <option value="">All entities</option>
                </select>
              </label>
            </div>
            <div style="display:flex;justify-content:flex-end;gap:8px">
              <button type="button" class="btn btn-sm" id="cancelTokenBtn">Cancel</button>
              <button type="submit" class="btn btn-sm btn-obsidian" id="createTokenBtn">Create key</button>
            </div>
          </form>

          <div class="table-wrap gw-table-inset">
            <table>
              <thead>
                <tr>
                  <th>Agent</th>
                  <th>Key</th>
                  <th>Scope</th>
                  <th class="col-hide-sm">Entity</th>
                  <th class="num col-hide-sm">Activity</th>
                  <th class="num" aria-label="Actions"></th>
                </tr>
              </thead>
              <tbody id="gwTokensTbody">
                <tr><td colspan="6" class="body-sm">No remote agent keys yet. Create one to connect Hark, Grokbot, ChatGPT, or custom apps.</td></tr>
              </tbody>
            </table>
          </div>

          <details class="sync-runs-log" id="gwAuditDetails">
            <summary>
              <span style="display:inline-flex;align-items:center;gap:7px">
                ${iconSpan("history", "", 'style="font-size:16px"')}
                <span id="gwAuditSummaryLabel">Recent remote calls (0)</span>
              </span>
              ${iconSpan("expand_more", "chev")}
            </summary>
            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Agent</th>
                    <th>Transport</th>
                    <th>Method</th>
                    <th>Status</th>
                    <th class="num">When</th>
                  </tr>
                </thead>
                <tbody id="gwAuditTbody">
                  <tr><td colspan="5" class="body-sm">No remote calls recorded yet.</td></tr>
                </tbody>
              </table>
            </div>
          </details>
        </div>
      </section>

      <!-- 4. ACCOUNTS -->
      <section class="panel" id="panel-overview">
        <div class="page-head">
          <h1>Accounts</h1>
          <div style="display:flex;align-items:center;gap:8px">
            <button class="btn btn-sm hidden" type="button" id="demoToggleBtn">Remove demo data</button>
            <button class="btn btn-sm btn-obsidian" type="button" id="refreshOverviewBtn">
              ${iconSpan("sync")}
              <span>Sync</span>
            </button>
          </div>
        </div>

        <!-- Personal / Business Entity Scope Bar -->
        <div class="entity-bar" id="entityFilterBar" role="tablist" aria-label="Filter by entity"></div>

        <!-- Inline Create / Edit Business & Context Composer -->
        <form class="entity-composer" id="entityComposerForm">
          <div class="row-between">
            <span class="title-md" id="entityComposerTitle">New business</span>
            <button class="btn btn-sm" type="button" id="cancelEntityBtn" aria-label="Close" style="padding:4px 6px">
              ${iconSpan("close")}
            </button>
          </div>
          <div class="grid-3">
            <label class="field">
              <span class="label-md">Name</span>
              <input type="text" id="newEntityName" placeholder="Acme UK Ltd, Firma RO SRL..." maxlength="60" required />
            </label>
            <label class="field">
              <span class="label-md">Country</span>
              <select id="newEntityCountry">
                <option value="">Any / not set</option>
                <option value="RO">Romania (RO)</option>
                <option value="GB">United Kingdom (GB / UK)</option>
                <option value="US">United States (US)</option>
                <option value="DE">Germany (DE)</option>
                <option value="FR">France (FR)</option>
                <option value="NL">Netherlands (NL)</option>
                <option value="IE">Ireland (IE)</option>
                <option value="ES">Spain (ES)</option>
                <option value="IT">Italy (IT)</option>
                <option value="BE">Belgium (BE)</option>
                <option value="CY">Cyprus (CY)</option>
                <option value="EE">Estonia (EE)</option>
                <option value="CH">Switzerland (CH)</option>
                <option value="AE">UAE (AE)</option>
              </select>
            </label>
            <label class="field">
              <span class="label-md">Currency</span>
              <select id="newEntityCurrency">
                <option value="">Auto (base)</option>
                <option value="RON">RON</option>
                <option value="GBP">GBP</option>
                <option value="EUR">EUR</option>
                <option value="USD">USD</option>
                <option value="CHF">CHF</option>
              </select>
            </label>
          </div>
          <div class="grid-2">
            <label class="field">
              <span class="label-md">Type</span>
              <select id="newEntityKind">
                <option value="business">Business</option>
                <option value="personal">Personal</option>
              </select>
            </label>
            <label class="field">
              <span class="label-md">Tax ID / CUI / Company No. (optional)</span>
              <input class="mono" type="text" id="newEntityTaxId" placeholder="RO12345678 / 12345678" maxlength="40" />
            </label>
          </div>
          <label class="field">
            <span class="label-md">Context for AI agent (optional)</span>
            <textarea class="notes-input" id="newEntityNotes" rows="2" maxlength="1000" placeholder="e.g. UK Ltd consulting company, GBP invoices, UK corp tax, accounts in Wise Business &amp; Monzo"></textarea>
          </label>
          <div class="field hidden" id="entityAccountsField">
            <span class="label-md">Linked accounts</span>
            <div class="acc-pick-grid" id="entityAccountsPicker"></div>
          </div>
          <div class="row-between">
            <div style="display:flex;align-items:center;gap:10px">
              <span class="label-md">Accent</span>
              <div class="swatch-row" id="entitySwatches" role="group" aria-label="Entity color">
                <button type="button" class="swatch-btn" data-entity-color="#27272A" style="background:#27272A" aria-pressed="true" aria-label="Carbon"></button>
                <button type="button" class="swatch-btn" data-entity-color="#71717A" style="background:#71717A" aria-pressed="false" aria-label="Titanium"></button>
                <button type="button" class="swatch-btn" data-entity-color="#A1A1AA" style="background:#A1A1AA" aria-pressed="false" aria-label="Silver"></button>
                <button type="button" class="swatch-btn" data-entity-color="#D4D4D8" style="background:#D4D4D8;border-color:#A1A1AA" aria-pressed="false" aria-label="Platinum"></button>
                <button type="button" class="swatch-btn" data-entity-color="#52525B" style="background:#52525B" aria-pressed="false" aria-label="Graphite"></button>
                <button type="button" class="swatch-btn" data-entity-color="#0A0A0A" style="background:#0A0A0A" aria-pressed="false" aria-label="Obsidian"></button>
              </div>
            </div>
            <button class="btn btn-sm btn-obsidian" type="submit" id="createEntitySubmitBtn">Create</button>
          </div>
        </form>

        <!-- Signature Obsidian Balance Sheet Band -->
        <div class="obsidian-card">
          <div class="ledger-top">
            <div>
              <div class="ledger-lbl">
                <span>Net worth</span>
                <span class="ledger-scope-tag" id="ledgerScopeTag">All</span>
              </div>
              <div class="ledger-hero tabular" id="metricNetWorth">0.00 RON</div>
            </div>
            <div>
              <div class="ledger-lbl">Month in</div>
              <div class="ledger-stat tabular" id="metricIncome" style="color:var(--on-obsidian)">+0.00 RON</div>
            </div>
            <div>
              <div class="ledger-lbl">Month out</div>
              <div class="ledger-stat tabular" id="metricExpenses" style="color:var(--obsidian-muted)">-0.00 RON</div>
            </div>
          </div>

          <div class="ccy-section" id="ccySection">
            <div class="ccy-bar" id="ccyBar" role="img" aria-label="Currency split"></div>
            <div class="ccy-legend tabular" id="ccyLegend"></div>
          </div>

          <div class="role-split hidden tabular" id="roleSplitSection" aria-label="Net worth by account role"></div>

          <div class="entity-split hidden tabular" id="entitySplitBar"></div>
          <div class="ledger-context-note hidden" id="ledgerContextNote">
            ${iconSpan("smart_toy")}
            <span id="ledgerContextText"></span>
          </div>
        </div>

        <!-- Grouped Accounts Card -->
        <div class="card-flush">
          <div class="card-head" style="flex-wrap:wrap;gap:10px">
            <div style="display:flex;align-items:baseline;gap:10px;min-width:0">
              <h2>Accounts</h2>
              <span class="body-sm tabular" id="accountsSummary"></span>
            </div>
            <div class="acc-toolbar">
              <div class="acc-view-seg" id="accViewSeg" role="tablist" aria-label="Group accounts">
                <button type="button" role="tab" aria-selected="true" class="active" data-acc-view="bank">By bank</button>
                <button type="button" role="tab" aria-selected="false" data-acc-view="role">By role</button>
              </div>
              <button type="button" class="btn btn-sm hidden" id="accEmptyToggleBtn">Show empty</button>
            </div>
          </div>
          <div id="accountsGroupedList">
            <div class="act-empty">No accounts yet.</div>
          </div>
          <div class="acc-hidden-bar hidden" id="accountsHiddenWrap"></div>
        </div>

        <!-- Click-to-Copy AI Prompts -->
        <div style="display:flex;flex-direction:column;gap:8px">
          <h2>Ask AI</h2>
          <div class="prompt-grid">
            <button class="prompt-card" type="button" data-prompt="Compare my Personal vs Business cashflow and net worth this month.">
              <span>Compare my Personal vs Business cashflow and net worth this month.</span>
              ${iconSpan("content_copy", "", 'style="color:var(--muted-ink)"')}
            </button>
            <button class="prompt-card" type="button" data-prompt="List all recurring subscriptions and their annual total in RON.">
              <span>List all recurring subscriptions and their annual total in RON.</span>
              ${iconSpan("content_copy", "", 'style="color:var(--muted-ink)"')}
            </button>
          </div>
        </div>
      </section>

      <!-- TRANSACTIONS -->
      <section class="panel" id="panel-transactions">
        <div class="page-head">
          <h1>Transactions</h1>
          <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px">
            <button class="btn btn-sm" type="button" id="txUncatToggleBtn">
              <span id="txUncatToggleLabel">Uncategorized</span>
              <span class="btn-count-pill tabular hidden" id="txUncatCount">0</span>
            </button>
            <button class="btn btn-sm" type="button" id="txRulesToggleBtn" title="View and delete categorization rules">
              ${iconSpan("tune")}
              <span id="txRulesToggleLabel">Rules</span>
            </button>
            <button class="btn btn-sm" type="button" id="txApplyRulesBtn" title="Run auto-categorization rules on uncategorized rows">
              ${iconSpan("auto_fix_high")}
              <span>Run rules</span>
            </button>
            <button class="btn btn-sm" type="button" id="txExportCsvBtn">
              ${iconSpan("download")}
              <span>CSV</span>
            </button>
            <button class="btn btn-sm btn-obsidian" type="button" id="txSyncBtn">
              ${iconSpan("sync")}
              <span>Sync</span>
            </button>
          </div>
        </div>

        <!-- Collapsible Rules Manager Drawer -->
        <div class="rules-panel" id="txRulesPanel" aria-label="Auto-categorization rules">
          <div class="row-between">
            <div>
              <div class="title-md">Auto-categorization rules</div>
              <div class="body-sm">Matched in priority order on sync and when clicking Run rules.</div>
            </div>
            <button class="btn btn-sm" type="button" id="closeRulesPanelBtn" aria-label="Close rules panel" style="padding:4px 6px">
              ${iconSpan("close")}
            </button>
          </div>
          <div class="rules-list" id="txRulesList">
            <div class="rule-item"><span class="body-sm">Loading rules...</span></div>
          </div>
        </div>

        <div class="entity-bar" id="txEntityFilterBar" role="tablist" aria-label="Filter transactions by entity"></div>

        <!-- Streamlined Filter Toolbar Card (Stitch) -->
        <div class="card" style="gap:8px;padding:10px 14px">
          <div class="tx-filter-grid">
            <div class="search-wrap">
              ${iconSpan("search")}
              <input type="search" id="txSearchInput" aria-label="Search transactions" placeholder="Search merchant, notes..." />
            </div>

            <select id="txAccountFilter" aria-label="Filter by account">
              <option value="">All accounts</option>
            </select>

            <select id="txCategoryFilter" aria-label="Filter by category">
              <option value="">All categories</option>
            </select>

            <select id="txDirectionFilter" aria-label="Filter by direction">
              <option value="">All directions</option>
              <option value="debit">Outflow only</option>
              <option value="credit">Inflow only</option>
            </select>
          </div>

          <div class="tx-filter-row2">
            <div class="tx-date-group">
              ${iconSpan("calendar_today", "", 'style="font-size:16px;color:var(--muted-ink)"')}
              <select id="txPeriodPreset" aria-label="Date range" style="width:auto;height:30px;font-size:12px;border:0;background:transparent;padding:0 6px;font-weight:500">
                <option value="90d">Last 90 days</option>
                <option value="30d">Last 30 days</option>
                <option value="month">This month</option>
                <option value="last_month">Last month</option>
                <option value="ytd">Year to date</option>
                <option value="all">All time</option>
                <option value="custom">Custom dates</option>
              </select>
              <input type="date" id="txDateFrom" aria-label="Date from" class="hidden" />
              <input type="date" id="txDateTo" aria-label="Date to" class="hidden" />
              <button type="button" class="btn btn-sm hidden" id="txResetFiltersBtn">Reset</button>
            </div>
            <label class="tx-check-pill">
              <input type="checkbox" id="txHideTransfersCheck" checked />
              <span>Hide internal transfers</span>
            </label>
          </div>
        </div>

        <!-- Live Totals Strip -->
        <div class="tx-summary-grid tabular">
          <div class="metric-tile">
            <span class="label-sm">Matching</span>
            <span class="metric-tile-val" id="txStatCount">0 tx</span>
          </div>
          <div class="metric-tile">
            <span class="label-sm">Inflow</span>
            <span class="metric-tile-val" id="txStatInflow">+0.00 RON</span>
          </div>
          <div class="metric-tile">
            <span class="label-sm">Outflow</span>
            <span class="metric-tile-val" style="color:var(--muted-ink)" id="txStatOutflow">-0.00 RON</span>
          </div>
          <div class="metric-tile dark">
            <span class="label-sm">Net flow</span>
            <span class="metric-tile-val" id="txStatNet">0.00 RON</span>
          </div>
        </div>

        <!-- Transactions Table -->
        <div class="card-flush">
          <div class="table-wrap">
            <table class="tx-table">
              <colgroup>
                <col class="col-tx-date" />
                <col />
                <col class="col-tx-acct col-hide-md" />
                <col class="col-tx-cat" />
                <col class="col-tx-amt" />
              </colgroup>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Merchant</th>
                  <th class="col-hide-md">Account</th>
                  <th>Category</th>
                  <th class="num">Amount</th>
                </tr>
              </thead>
              <tbody id="txTbody">
                <tr><td colspan="5" class="body-sm">Loading transactions...</td></tr>
              </tbody>
            </table>
          </div>
          <div class="pagination-bar">
            <span class="body-sm tabular" id="txPageInfo">0 transactions</span>
            <div style="display:flex;align-items:center;gap:6px">
              <button type="button" class="btn btn-sm" id="txPrevBtn" disabled>Previous</button>
              <button type="button" class="btn btn-sm" id="txNextBtn" disabled>Next</button>
            </div>
          </div>
        </div>

        <datalist id="txCategorySuggestions"></datalist>
      </section>

      <!-- REPORTS -->
      <section class="panel" id="panel-reports">
        <div class="page-head">
          <h1>Reports</h1>
          <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px">
            <div class="segmented" role="tablist" aria-label="Report period" id="repPeriodSeg">
              <button type="button" role="tab" aria-selected="false" data-rep-period="1m">1M</button>
              <button type="button" role="tab" aria-selected="true" data-rep-period="3m">3M</button>
              <button type="button" role="tab" aria-selected="false" data-rep-period="6m">6M</button>
              <button type="button" role="tab" aria-selected="false" data-rep-period="12m">12M</button>
              <button type="button" role="tab" aria-selected="false" data-rep-period="ytd">YTD</button>
            </div>
            <button class="btn btn-sm" type="button" id="repExportCsvBtn">
              ${iconSpan("table_view")}
              <span>CSV</span>
            </button>
            <button class="btn btn-sm btn-obsidian" type="button" id="repExportMdBtn">
              ${iconSpan("description")}
              <span>Markdown</span>
            </button>
          </div>
        </div>

        <div class="entity-bar" id="repEntityFilterBar" role="tablist" aria-label="Filter reports by entity"></div>

        <!-- Obsidian KPI Executive Band (Stitch) -->
        <div class="obsidian-card">
          <div class="row-between">
            <div class="ledger-lbl" style="margin:0">
              <span class="mono" id="repPeriodRangeLabel">Cashflow summary</span>
              <span class="ledger-scope-tag" id="repScopeTag">All</span>
            </div>
            <button type="button" class="rep-uncat-btn tabular" id="repUncatBannerBtn">
              <span class="rep-uncat-ring" id="repUncatDot" aria-hidden="true"></span>
              <span id="repUncatBanner">All categorized</span>
            </button>
          </div>

          <div class="kpi-grid-4 tabular">
            <div>
              <div class="ledger-lbl">Total inflow</div>
              <div class="kpi-val-lg" id="repKpiInflow">+0.00 RON</div>
              <div class="kpi-trend" id="repTrendInflow"></div>
            </div>
            <div>
              <div class="ledger-lbl">Total outflow</div>
              <div class="kpi-val-lg muted" id="repKpiOutflow">-0.00 RON</div>
              <div class="kpi-trend" id="repTrendOutflow"></div>
            </div>
            <div>
              <div class="ledger-lbl">Net cashflow</div>
              <div class="kpi-val-lg" id="repKpiNet">0.00 RON</div>
              <div class="kpi-trend" id="repTrendNet"></div>
            </div>
            <div>
              <div class="ledger-lbl">Savings / margin</div>
              <div class="kpi-val-lg" id="repKpiRate">-</div>
              <div class="kpi-trend" id="repTrendRate"></div>
            </div>
          </div>

          <div class="ratio-section hidden" id="repRatioSection">
            <div class="ratio-labels tabular">
              <span id="repRatioInLbl">Inflow 0%</span>
              <span id="repRatioOutLbl">Outflow 0%</span>
            </div>
            <div class="ratio-track" role="img" aria-label="Inflow vs Outflow ratio">
              <div class="ratio-in" id="repRatioInBar" style="width:50%"></div>
              <div class="ratio-out" id="repRatioOutBar" style="width:50%"></div>
            </div>
          </div>

          <div class="ledger-context-note hidden" id="repContextNote">
            ${iconSpan("smart_toy")}
            <span id="repContextText"></span>
          </div>
        </div>

        <!-- Entity Comparison Card (visible when viewing All or All business with 2+ entities) -->
        <div class="card-flush hidden" id="repEntityCompareCard">
          <div class="card-head">
            <h2>By entity</h2>
            <span class="label-sm tabular" id="repEntityCountLabel">RO · UK · Personal breakdown</span>
          </div>
          <div class="table-wrap">
            <table class="rep-table">
              <colgroup>
                <col />
                <col style="width:128px" />
                <col style="width:128px" />
                <col style="width:128px" />
                <col class="col-hide-sm" style="width:74px" />
                <col class="col-hide-sm" style="width:62px" />
              </colgroup>
              <thead>
                <tr>
                  <th>Entity</th>
                  <th class="num">Inflow</th>
                  <th class="num">Outflow</th>
                  <th class="num">Net</th>
                  <th class="num col-hide-sm">Margin</th>
                  <th class="num col-hide-sm">Tx</th>
                </tr>
              </thead>
              <tbody id="repEntityCompareTbody"></tbody>
            </table>
          </div>
        </div>

        <!-- Monthly Cashflow Bar Chart (Compact Pill Readout) -->
        <div class="card">
          <div class="row-between" style="align-items:center;gap:8px">
            <div style="display:flex;flex-wrap:wrap;align-items:center;gap:12px">
              <h2>Monthly cashflow</h2>
              <div class="chart-legend">
                <span class="legend-key"><span class="legend-swatch" style="background:#0a0a0a"></span><span>Inflow</span></span>
                <span class="legend-key"><span class="legend-swatch" style="background:#d4d4d8;border:1px solid #a1a1aa"></span><span>Outflow</span></span>
              </div>
            </div>
            <div class="chart-readout-pill tabular" id="repChartReadout">Hover a month · click to inspect</div>
          </div>
          <div class="chart-wrap" id="repChartWrap"></div>
        </div>

        <!-- Money Flow, Hubs & Pockets Topology (Deduplicated Internal Transfers) -->
        <div class="card" id="repMoneyFlowCard">
          <div class="row-between" style="flex-wrap:wrap;gap:8px">
            <div style="display:flex;flex-wrap:wrap;align-items:baseline;gap:8px">
              <h2>Money flow &amp; pockets</h2>
              <span class="label-sm">Hubs, pockets &amp; deduplicated corridors</span>
            </div>
            <span class="flow-dedup-pill tabular" id="repDedupBadge">0 internal movements deduplicated</span>
          </div>
          <div class="flow-grid" id="repMoneyFlowGrid"></div>
          <div class="movers-strip hidden" id="repMoversStrip"></div>
        </div>

        <!-- Spending by Category & Top Merchants (Stitch Ranked Style) -->
        <div class="grid-2">
          <div class="card">
            <div class="row-between">
              <h2>Spending by category</h2>
              <span class="label-sm tabular" id="repCatTotalLabel">Click to filter</span>
            </div>
            <div class="breakdown-list" id="repCategoryList"></div>
          </div>

          <div class="card">
            <div class="row-between">
              <h2>Top merchants</h2>
              <span class="label-sm">By total spend</span>
            </div>
            <div class="merchant-rank-list" id="repMerchantList"></div>
          </div>
        </div>

        <!-- Budgets Card (Stitch Streamlined Strips) -->
        <div class="card">
          <div class="row-between">
            <div>
              <h2>Budgets</h2>
              <span class="body-sm" id="repBudgetMonthLabel">Monthly limits &amp; projected month-end pace</span>
            </div>
            <button type="button" class="btn btn-sm" id="openBudgetComposerBtn">
              ${iconSpan("add")}
              <span>New budget</span>
            </button>
          </div>

          <form class="budget-composer" id="budgetComposerForm">
            <div class="grid-3">
              <label class="field">
                <span class="label-md">Name</span>
                <input type="text" id="newBudgetName" placeholder="Dining, Cloud Infra..." required />
              </label>
              <label class="field">
                <span class="label-md">Target</span>
                <select id="newBudgetTargetType">
                  <option value="category">Category</option>
                  <option value="total">Total monthly spend</option>
                  <option value="tag">Tag</option>
                </select>
              </label>
              <label class="field" id="newBudgetTargetValWrap">
                <span class="label-md">Category / Tag</span>
                <input type="text" id="newBudgetTargetValue" list="txCategorySuggestions" placeholder="Groceries" />
              </label>
            </div>
            <div class="grid-3">
              <label class="field">
                <span class="label-md">Monthly limit</span>
                <input type="number" step="0.01" min="1" id="newBudgetLimit" placeholder="1500" required />
              </label>
              <label class="field">
                <span class="label-md">Currency</span>
                <select id="newBudgetCurrency">
                  <option value="RON">RON</option>
                  <option value="EUR">EUR</option>
                  <option value="GBP">GBP</option>
                  <option value="USD">USD</option>
                </select>
              </label>
              <label class="field">
                <span class="label-md">Entity scope</span>
                <select id="newBudgetEntity">
                  <option value="">All entities</option>
                </select>
              </label>
            </div>
            <div style="display:flex;justify-content:flex-end;gap:8px">
              <button type="button" class="btn btn-sm" id="cancelBudgetBtn">Cancel</button>
              <button type="submit" class="btn btn-sm btn-obsidian" id="saveBudgetBtn">Save budget</button>
            </div>
          </form>

          <div class="budget-list" id="repBudgetsList"></div>
        </div>

        <!-- Recurring Expenses Card -->
        <div class="card-flush">
          <div class="card-head">
            <h2>Recurring expenses</h2>
            <span class="mono tabular" style="color:var(--muted-ink)" id="repRecurringSummary">Detected subscriptions</span>
          </div>
          <div class="table-wrap">
            <table class="rep-table">
              <colgroup>
                <col />
                <col class="col-hide-sm" style="width:144px" />
                <col style="width:86px" />
                <col class="col-hide-sm" style="width:98px" />
                <col style="width:116px" />
                <col class="col-hide-sm" style="width:116px" />
              </colgroup>
              <thead>
                <tr>
                  <th>Merchant</th>
                  <th class="col-hide-sm">Category</th>
                  <th>Cadence</th>
                  <th class="num col-hide-sm">Next</th>
                  <th class="num">Est. monthly</th>
                  <th class="num col-hide-sm">Est. annual</th>
                </tr>
              </thead>
              <tbody id="repRecurringTbody">
                <tr><td colspan="6" class="body-sm">No recurring expenses detected yet.</td></tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <!-- PLANNER: Subscriptions, Debts, Survival, Wish List, Review Queue & Statement Upload -->
      <section class="panel" id="panel-planner">
        <div class="page-head">
          <h1>Planner</h1>
          <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px">
            <button class="btn btn-sm" type="button" id="plannerRefreshBtn">
              ${iconSpan("refresh")}
              <span>Refresh</span>
            </button>
          </div>
        </div>

        <div class="entity-bar" id="plEntityFilterBar" role="tablist" aria-label="Filter planner by entity"></div>
        <div class="obsidian-card">
          <div class="row-between">
            <div class="ledger-lbl" style="margin:0">
              <span class="mono">Weekly Snapshot &amp; Outgoings</span>
            </div>
            <span class="mono tabular" style="color:var(--muted-ink)" id="plBriefingWeek">-</span>
          </div>
          <div class="kpi-grid-4 tabular">
            <div>
              <div class="ledger-lbl">Subscriptions / mo</div>
              <div class="kpi-val-lg" id="plKpiSubs">0.00</div>
              <div class="kpi-trend" id="plKpiSubsSplit"></div>
            </div>
            <div>
              <div class="ledger-lbl">Debts / mo</div>
              <div class="kpi-val-lg" id="plKpiDebts">0.00</div>
              <div class="kpi-trend" id="plKpiDebtsTotal"></div>
              <div class="kpi-trend" id="plBankDebt" hidden></div>
            </div>
            <div>
              <div class="ledger-lbl">Bare minimum / mo</div>
              <div class="kpi-val-lg" id="plKpiSurvival">Setup needed</div>
              <div class="kpi-trend" id="plKpiRunway"></div>
            </div>
            <div>
              <div class="ledger-lbl">Free money now</div>
              <div class="kpi-val-lg" id="plKpiFreeMoney">0.00</div>
              <div class="kpi-trend" id="plKpiSurplus"></div>
            </div>
          </div>
        </div>

        <div class="card" id="plForecast" hidden>
          <div class="fc-head">
            <div class="fc-intro">
              <h2>30-day cash forecast</h2>
              <span class="label-sm" id="fcRange"></span>
            </div>
            <label class="field"><span class="label-md">Workspace</span><select id="fcOwner"></select></label>
            <label class="field"><span class="label-md">Balance view</span><select id="fcAccount"></select></label>
          </div>
          <div id="fcNotice" role="status"></div>
          <div id="fcTimeline">
            <div class="fc-totals tabular">
              <div><span class="label-sm">Opening</span><strong id="fcOpening"></strong><small class="label-sm" id="fcStart"></small></div>
              <div><span class="label-sm">Lowest balance</span><strong id="fcLow"></strong><small class="label-sm" id="fcLowDate"></small></div>
              <div><span class="label-sm">Closing</span><strong id="fcClosing"></strong><small class="label-sm" id="fcEnd"></small></div>
            </div>
            <div id="fcChart"></div>
            <div id="fcAxis" class="fc-axis label-sm"></div>
            <div id="fcKey" class="fc-key label-sm"></div>
            <div class="fc-day-head">
              <button type="button" class="btn btn-sm" aria-label="Previous day" id="fcPrev">←</button>
              <select id="fcDay" aria-label="Inspect date"></select>
              <button type="button" class="btn btn-sm" aria-label="Next day" id="fcNext">→</button>
              <strong class="tabular" id="fcDayClose"></strong>
            </div>
            <div id="fcEvents" aria-live="polite"></div>
          </div>
          <details id="fcMethods" class="body-sm">
            <summary>Assumptions and accuracy</summary>
            <div id="fcNotes"></div>
            <div id="fcScores"></div>
          </details>
        </div>

        <div class="card">
          <div class="row-between">
            <h2>Can I afford it?</h2>
            <span class="label-sm" id="plWindow"></span>
          </div>
          <form id="plDecision" class="pl-form">
            <label class="field"><span class="label-md">Paying workspace</span><select id="plBuyer" required></select></label>
            <label class="field"><span class="label-md" id="plAmountLabel">Price</span>
              <input id="plPrice" type="number" step="0.01" min="0.01" required placeholder="0.00" /></label>
            <button type="submit" class="btn btn-cobalt" id="plCheck">Check purchase</button>
          </form>
          <div class="body-sm" id="plVerdict" role="status"></div>
          <div class="body-sm" id="plIssues"></div>
          <div id="plCardBox" hidden>
            <h3>Current card statement</h3>
            <div class="body-sm">Enter only the amount still due for this statement. Saving it does not send money or schedule recurring payments.</div>
            <form class="pl-form" id="plStatement">
              <label class="field"><span class="label-md">Card</span><select id="plCard" required></select></label>
              <label class="field"><span class="label-md" id="plDueLabel">Remaining payment</span>
                <input id="plDueAmount" type="number" min="0" step="0.01" required /></label>
              <label class="field"><span class="label-md">Due date</span>
                <input id="plDueDate" type="date" required /></label>
              <label class="field"><span class="label-md">Pay from (optional)</span><select id="plPayer"></select></label>
              <button type="submit" class="btn">Save statement</button>
            </form>
          </div>
        </div>

        <div class="card-flush">
          <div class="card-head">
            <h2>Subscriptions &amp; Renewals</h2>
            <span class="label-sm tabular" id="plSubsMeta">0 tracked</span>
          </div>
          <div class="table-wrap">
            <table class="rep-table">
              <thead>
                <tr>
                  <th>Service</th>
                  <th>Status</th>
                  <th>Cadence</th>
                  <th class="num">Next due</th>
                  <th class="num">Monthly eq.</th>
                  <th class="num">Actions</th>
                </tr>
              </thead>
              <tbody id="plSubsTbody">
                <tr><td colspan="6" class="body-sm">Loading subscriptions...</td></tr>
              </tbody>
            </table>
          </div>
        </div>

        <div class="card-flush">
          <div class="card-head">
            <h2>Debts</h2>
            <span class="label-sm tabular" id="plDebtsMeta">0 active</span>
          </div>
          <div class="table-wrap">
            <table class="rep-table">
              <thead>
                <tr>
                  <th>Lender</th>
                  <th>Type</th>
                  <th class="num">Balance left</th>
                  <th class="num">Monthly</th>
                  <th class="num">APR</th>
                  <th class="num">Payoff</th>
                </tr>
              </thead>
              <tbody id="plDebtsTbody">
                <tr><td colspan="6" class="body-sm">No debts tracked yet.</td></tr>
              </tbody>
            </table>
          </div>
        </div>

        <div class="card-flush">
          <div class="card-head">
            <h2>Wish List &amp; Survival Cut List</h2>
            <span class="label-sm tabular" id="plWishMeta">0 items</span>
          </div>
          <div class="table-wrap">
            <table class="rep-table">
              <thead>
                <tr>
                  <th>Wish item</th>
                  <th>Status</th>
                  <th class="num">Price</th>
                  <th class="num">Covered</th>
                  <th class="num">Affordable by</th>
                </tr>
              </thead>
              <tbody id="plWishTbody">
                <tr><td colspan="5" class="body-sm">No wish list items yet.</td></tr>
              </tbody>
            </table>
          </div>
          <div class="table-wrap" style="border-top:1px solid var(--border)">
            <table class="rep-table">
              <thead>
                <tr>
                  <th>Cut list item</th>
                  <th>Priority</th>
                  <th class="num">Saves / mo</th>
                  <th class="num">Running saving</th>
                  <th class="num">Runway after</th>
                </tr>
              </thead>
              <tbody id="plCutTbody">
                <tr><td colspan="5" class="body-sm">Set priorities via MCP or API to populate the survival cut list.</td></tr>
              </tbody>
            </table>
          </div>
        </div>

        <div class="card-flush">
          <div class="card-head">
            <h2>Review Queue (Near-Matches &amp; Unmarked Transfers)</h2>
            <span class="label-sm tabular" id="plReviewMeta">0 waiting</span>
          </div>
          <div class="table-wrap">
            <table class="rep-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Type</th>
                  <th>Counterparty / Reason</th>
                  <th class="num">Amount</th>
                  <th class="num">Action</th>
                </tr>
              </thead>
              <tbody id="plReviewTbody">
                <tr><td colspan="5" class="body-sm">Nothing waiting for review.</td></tr>
              </tbody>
            </table>
          </div>
        </div>

        <div class="card-flush">
          <div class="card-head">
            <h2>Statement Upload (CSV or PDF, up to 15 MB)</h2>
            <span class="label-sm">1-to-1 dedup &amp; balance reconciliation</span>
          </div>
          <div style="padding:16px;display:grid;gap:12px">
            <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end">
              <label class="field" style="flex:1;min-width:200px">
                <span class="tx-ed-lbl">Target account (optional backfill)</span>
                <select id="plStmtAccountSelect"><option value="">New standalone account</option></select>
              </label>
              <label class="field" style="flex:1;min-width:200px">
                <span class="tx-ed-lbl">Statement file (.csv or .pdf)</span>
                <input type="file" id="plStmtFileInput" accept=".csv,.tsv,.pdf" />
              </label>
              <label class="field" style="width:160px">
                <span class="tx-ed-lbl">PDF password (optional)</span>
                <input type="password" id="plStmtPassword" placeholder="Optional" />
              </label>
              <button class="btn btn-sm btn-obsidian" type="button" id="plStmtUploadBtn">
                ${iconSpan("upload_file")}
                <span>Upload statement</span>
              </button>
            </div>
            <div class="body-sm mono" id="plStmtResult"></div>
          </div>
        </div>
      </section>

    </main>
  </div>

  <!-- Slide-Over Transaction Inspector Drawer -->
  <div class="tx-drawer-backdrop" id="txDrawerBackdrop" aria-hidden="true"></div>
  <aside class="tx-drawer" id="txDrawer" role="dialog" aria-modal="true" aria-labelledby="txDrawerTitle" aria-hidden="true">
    <div class="tx-drawer-head">
      <div class="tx-drawer-head-left">
        <span class="tx-drawer-eyebrow" id="txDrawerTitle">Inspect transaction</span>
        <span class="tx-drawer-pos tabular" id="txDrawerPos">1 / 1</span>
      </div>
      <div class="tx-drawer-nav">
        <button type="button" class="tx-drawer-icon-btn" id="txDrawerPrevBtn" title="Previous transaction" aria-label="Previous transaction">
          ${iconSpan("chevron_left")}
        </button>
        <button type="button" class="tx-drawer-icon-btn" id="txDrawerNextBtn" title="Next transaction" aria-label="Next transaction">
          ${iconSpan("chevron_right")}
        </button>
        <span class="top-vsep" aria-hidden="true" style="margin:0 4px"></span>
        <button type="button" class="tx-drawer-icon-btn" id="txDrawerCloseBtn" title="Close (Esc)" aria-label="Close inspector">
          ${iconSpan("close")}
        </button>
      </div>
    </div>

    <div class="tx-drawer-hero" id="txDrawerHero"></div>

    <div class="tx-drawer-body">
      <div class="tx-drawer-sec">
        <div class="tx-drawer-sec-head">
          <span class="tx-ed-lbl">Category</span>
          <span class="label-sm" id="txDrawerCatHint">Pick or type custom</span>
        </div>
        <div class="tx-cat-grid" id="txDrawerCatGrid"></div>
        <div class="tx-cat-input-wrap">
          <input type="text" id="txDrawerCatInput" list="txCategorySuggestions" placeholder="Custom category name..." style="padding-right:32px" />
          <button type="button" class="tx-cat-clear hidden" id="txDrawerCatClear" title="Clear category" aria-label="Clear category">
            ${iconSpan("close")}
          </button>
        </div>
      </div>

      <div class="tx-drawer-sec">
        <label class="field">
          <span class="tx-ed-lbl">Tags</span>
          <input type="text" id="txDrawerTagsInput" placeholder="e.g. deductible, uk-vat, q4" />
        </label>
        <label class="field" style="margin-top:4px">
          <span class="tx-ed-lbl">Notes</span>
          <textarea class="notes-input" id="txDrawerNotesInput" rows="2" placeholder="Add internal ledger note..."></textarea>
        </label>
      </div>

      <div class="tx-drawer-sec">
        <div id="txOwnDestination" class="hidden">
          <span class="tx-ed-lbl">Own bank account</span>
          <div class="tx-drawer-raw" id="txPartyInfo"></div>
          <div id="txPartyActions"></div>
        </div>
        <span class="tx-ed-lbl">Classification &amp; automation</span>
        <div class="tx-switch-card">
          <label class="tx-switch-row">
            <span class="tx-switch-text">
              <span class="tx-switch-title">Internal transfer</span>
              <span class="tx-switch-sub">Exclude from inflow &amp; outflow totals</span>
            </span>
            <span class="tx-switch">
              <input type="checkbox" id="txDrawerTransferCheck" />
              <span class="tx-switch-track"></span>
            </span>
          </label>
          <label class="tx-switch-row">
            <span class="tx-switch-text">
              <span class="tx-switch-title">Auto-categorize future matches</span>
              <span class="tx-switch-sub">Create a rule matching this merchant</span>
            </span>
            <span class="tx-switch">
              <input type="checkbox" id="txDrawerRuleToggle" />
              <span class="tx-switch-track"></span>
            </span>
          </label>
          <div class="tx-rule-box hidden" id="txDrawerRuleWrap">
            <span class="tx-ed-lbl">Merchant substring match</span>
            <input type="text" id="txDrawerRulePattern" placeholder="Merchant text to match..." />
          </div>
        </div>
      </div>
    </div>

    <div class="tx-drawer-foot">
      <button type="button" class="btn-ghost-txt" id="txDrawerCancelBtn">Cancel</button>
      <div class="tx-drawer-foot-actions">
        <button type="button" class="btn btn-sm" id="txDrawerSaveNextBtn" title="Save and open next transaction">Save &amp; next</button>
        <button type="button" class="btn btn-sm btn-obsidian" id="txDrawerSaveBtn">Save</button>
      </div>
    </div>
  </aside>

  <!-- Dark Obsidian Sonner-Style Stacked Toast Region -->
  <div class="toast-stack" id="toastStack" aria-live="polite" aria-atomic="false"></div>

  <script${nonceAttr}>
    const CSRF_TOKEN = ${tokenJson};
    const LOCAL_PORT = ${port};
    const UI_ICONS = ${dynamicIconsJson};
    let appState = null;
    let cachedBanks = [];
    let selectedPsuType = "personal";
    let selectedCsvText = "";
    let authPollTimer = null;
    let activeAuthState = null;
    let moreClientsOpen = false;
    let selectedEntityFilter = "all";
    let selectedNewEntityColor = "#27272A";
    let editingEntityId = null;
    let accViewMode = "bank";
    let showEmptyAccounts = false;
    let showHiddenAccounts = false;
    let editingAccountId = null;
    let activeStep = "key";
    let guideFor = ""; // which key state the walkthrough was last opened or folded for, so a manual toggle sticks
    let selectedAutoSyncPreset = "2x";
    let latestMintedSecret = null;
    let syncInFlight = false;
    let statusAbort = null;
    let statusReqId = 0;
    let banksAbort = null;
    let banksReqId = 0;
    let txAbort = null;
    let txReqId = 0;
    let repAbort = null;
    let repReqId = 0;
    const txState = {
      offset: 0,
      limit: 50,
      totalMatches: 0,
      onlyUncategorized: false,
      expandedId: null,
      items: [],
      categories: [],
      rules: [],
      rulesOpen: false,
      searchTimer: null,
    };
    const repState = {
      period: "3m",
      data: null,
    };

    const $ = (id) => document.getElementById(id);

    function uiIcon(name, cls = "", style = "") {
      const c = cls ? "ms " + cls : "ms";
      const s = style ? ' style="' + style + '"' : "";
      return '<span class="' + c + '"' + s + ' aria-hidden="true">' + (UI_ICONS[name] || "") + '</span>';
    }

    function escapeHtml(s) {
      return String(s ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
    }

    function formatLocalDate(d) {
      const dt = d || new Date();
      const y = dt.getFullYear();
      const m = String(dt.getMonth() + 1).padStart(2, "0");
      const day = String(dt.getDate()).padStart(2, "0");
      return y + "-" + m + "-" + day;
    }

    async function copyText(text, okTitle, okDetail) {
      try {
        await navigator.clipboard.writeText(text);
        showToast(okTitle, okDetail || "", "ok");
      } catch {
        showToast("Copy failed", "Clipboard access was denied by the browser", "warn");
      }
    }

    function bindTwoClickConfirm(btn, confirmText, onConfirmed) {
      let resetTimer = null;
      const origHtml = btn.innerHTML;
      const disarm = () => {
        btn.dataset.confirmArmed = "";
        btn.classList.remove("btn-confirm");
        btn.innerHTML = origHtml;
        if (resetTimer) { clearTimeout(resetTimer); resetTimer = null; }
      };
      btn.addEventListener("click", async () => {
        if (btn.dataset.confirmArmed !== "1") {
          btn.dataset.confirmArmed = "1";
          btn.classList.add("btn-confirm");
          btn.textContent = confirmText;
          resetTimer = setTimeout(disarm, 4000);
          return;
        }
        disarm();
        await onConfirmed();
      });
    }

    function bindKeyboardClick(el, handler) {
      el.setAttribute("tabindex", "0");
      el.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          handler();
        }
      });
    }

    /* Dark Obsidian Sonner-Style Stacked Toasts */
    function showToast(title, detail, tone = "ok", durationMs = 3600) {
      if (typeof window.__bilanPulse === "function") {
        window.__bilanPulse(tone);
      }
      const stack = $("toastStack");
      while (stack.children.length >= 4) {
        stack.lastElementChild?.remove();
      }
      const el = document.createElement("div");
      el.className = "toast " + tone;
      el.setAttribute("role", tone === "err" ? "alert" : "status");
      el.innerHTML =
        '<div style="min-width:0">' +
          '<div class="toast-title">' + escapeHtml(title) + '</div>' +
          (detail ? '<div class="toast-detail">' + escapeHtml(detail) + '</div>' : '') +
        '</div>' +
        '<button class="toast-close" type="button" aria-label="Dismiss">' +
          uiIcon("close") +
        '</button>' +
        '<div class="toast-bar" style="animation-duration:' + durationMs + 'ms"></div>';

      let remaining = durationMs;
      let started = Date.now();
      let timer = null;

      const dismiss = () => {
        if (timer) clearTimeout(timer);
        el.classList.remove("visible");
        el.classList.add("leaving");
        setTimeout(() => el.remove(), 200);
      };
      const arm = () => {
        started = Date.now();
        timer = setTimeout(dismiss, remaining);
      };

      el.addEventListener("mouseenter", () => {
        if (timer) clearTimeout(timer);
        remaining = Math.max(400, remaining - (Date.now() - started));
      });
      el.addEventListener("mouseleave", arm);
      el.querySelector(".toast-close").addEventListener("click", dismiss);

      stack.prepend(el);
      requestAnimationFrame(() => el.classList.add("visible"));
      arm();
    }

    async function api(method, path, body, signal) {
      const opts = {
        method,
        headers: { "X-Bilan-Token": CSRF_TOKEN },
        signal,
      };
      if (body !== undefined) {
        opts.headers["Content-Type"] = "application/json";
        opts.body = JSON.stringify(body);
      }
      const res = await fetch(path, opts);
      const data = await res.json().catch(() => ({}));
      // bilan was restarted while this tab stayed open: the page still holds the old session token.
      // Reload once to pick up the new one, instead of showing an error the user cannot act on.
      if (res.status === 403 && /CSRF/i.test(data.error || "")) {
        let last = 0;
        try { last = Number(sessionStorage.getItem("bilan.reloadAt")) || 0; } catch {}
        if (Date.now() - last > 15000) {
          try { sessionStorage.setItem("bilan.reloadAt", String(Date.now())); } catch {}
          window.location.reload();
          return new Promise(() => {});
        }
        throw new Error("bilan was restarted. Reload this page to continue.");
      }
      if (!res.ok) throw new Error(data.error || "Request failed (" + res.status + ")");
      return data;
    }

    const STEP_CRUMB_LABELS = {
      overview: "Accounts",
      transactions: "Transactions",
      reports: "Reports",
      planner: "Planner",
      key: "Bank access key",
      banks: "Banks",
      clients: "AI apps",
    };

    function syncHeaderContext() {
      const titleEl = $("topSectionCrumb");
      if (titleEl) titleEl.textContent = STEP_CRUMB_LABELS[activeStep] || "Accounts";
      const scopePill = $("topScopePill");
      if (scopePill) {
        const isLedgerView = activeStep === "overview" || activeStep === "transactions" || activeStep === "reports" || activeStep === "planner";
        scopePill.classList.toggle("hidden", !isLedgerView);
        const entities = appState?.entities || [];
        const activeEnt = entities.find((e) => e.id === selectedEntityFilter);
        const lbl = activeEnt
          ? activeEnt.name
          : (selectedEntityFilter === "business" ? "All business" : "All workspaces");
        const dotColor = activeEnt ? activeEnt.color : "#71717a";
        $("topScopeLabel").textContent = lbl;
        $("topScopeDot").style.background = dotColor;
      }
    }

    function switchStep(step) {
      if (step !== "transactions" && typeof closeTxDrawer === "function") {
        closeTxDrawer();
      }
      activeStep = step;
      syncHeaderContext();
      renderSetupGuide();
      document.querySelectorAll(".nav-btn").forEach((btn) => {
        btn.setAttribute("aria-current", btn.dataset.step === step ? "page" : "false");
      });
      document.querySelectorAll(".panel").forEach((p) => {
        p.classList.toggle("active", p.id === "panel-" + step);
      });
      if (step === "banks" && appState?.enableBankingApp?.active && cachedBanks.length === 0) {
        loadBanks();
      }
      if (step === "transactions") {
        loadTransactions(false);
      }
      if (step === "reports") {
        loadReports();
      }
      if (step === "planner") {
        loadPlanner();
      }
      if (step === "clients") {
        refreshGateway();
      }
    }

    /* Guided setup: which of the three steps is done, and one sentence on what to do next. */
    const SETUP_SEEN_KEY = "bilan.setup.seen";
    const SETUP_HIDDEN_KEY = "bilan.setup.hidden";
    const SETUP_PROMPTS = [
      "How much did I spend this month, and on what?",
      "Which subscriptions am I paying for?",
      "What changed in my accounts since last week?",
    ];
    function lsGet(k) { try { return window.localStorage.getItem(k); } catch { return null; } }
    function lsSet(k, v) { try { window.localStorage.setItem(k, v); } catch { /* private mode */ } }
    function setupProgress() {
      const st = appState || {};
      const eb = st.enableBankingApp;
      const hasData = (st.connections || []).length > 0 || ((st.overview && st.overview.accounts) || []).length > 0;
      const keyDone = Boolean(eb && eb.active) || hasData;
      const aiDone = (st.clients || []).some((c) => c.installed) || Boolean(st.gateway && st.gateway.activeTokenCount > 0);
      const done = { key: keyDone, banks: hasData, clients: aiDone };
      const now = !done.key ? "key" : !done.banks ? "banks" : !done.clients ? "clients" : null;
      return { done, now, keyInactive: Boolean(eb && !eb.active), keyError: st.enableBankingError || "" };
    }
    function renderSetupGuide() {
      const box = $("setupGuide");
      if (!box || !appState) return;
      const p = setupProgress();
      $("railCard").classList.toggle("setup-first", Boolean(p.now));
      if (p.now) lsSet(SETUP_SEEN_KEY, "1");
      // Finished long ago, or the finish note was put away: the guide stays out of the way.
      if (!p.now && (lsGet(SETUP_SEEN_KEY) !== "1" || lsGet(SETUP_HIDDEN_KEY) === "1")) {
        box.classList.add("hidden");
        return;
      }
      box.classList.remove("hidden");
      const order = ["key", "banks", "clients"];
      box.querySelectorAll("[data-sg]").forEach((li) => {
        const k = li.dataset.sg;
        li.classList.toggle("done", p.done[k]);
        li.classList.toggle("now", p.now === k);
        li.querySelector(".sg-num").textContent = p.done[k] ? "✓" : String(order.indexOf(k) + 1);
      });
      const copy = {
        key: p.keyInactive
          ? ["Activate your key", "Your key is saved, but Enable Banking still shows the application as Inactive. Open it there, press Activate by linking accounts and approve at your bank.", "Continue setup"]
          : p.keyError
            ? ["Your key did not work", p.keyError, "Continue setup"]
            : ["Get your bank access key", "bilan reads your banks through Enable Banking. You register a key there once and drop the file here. About 5 minutes.", "Continue setup"],
        banks: ["Connect your first bank", "Pick your bank from the list and approve read-only access on its own page. Your accounts and transactions show up here right after.", "Continue setup"],
        clients: ["Connect your AI app", "Your money is in. Now add bilan to the AI app you use, so you can ask it questions.", "Continue setup"],
      };
      const prompts = $("sgPrompts");
      if (p.now) {
        const c = copy[p.now];
        $("sgKicker").textContent = "Setup · step " + (order.indexOf(p.now) + 1) + " of 3";
        $("sgTitle").textContent = c[0];
        $("sgSub").textContent = c[1];
        $("sgBtnLabel").textContent = c[2];
        $("sgBtn").dataset.target = p.now;
        $("sgMain").classList.remove("hidden");
        $("sgBtn").classList.remove("hidden");
        $("sgDismissBtn").classList.add("hidden");
        prompts.classList.add("hidden");
      } else {
        $("sgMain").classList.remove("hidden");
        $("sgKicker").textContent = "Setup · done";
        $("sgTitle").textContent = "You're set";
        $("sgSub").textContent = "Restart your AI app so it picks up bilan, then ask it something. Click a question to copy it:";
        $("sgBtnLabel").textContent = "See your accounts";
        $("sgBtn").dataset.target = "overview";
        $("sgBtn").classList.toggle("hidden", activeStep === "overview");
        $("sgDismissBtn").classList.remove("hidden");
        prompts.classList.remove("hidden");
        if (!prompts.dataset.ready) {
          prompts.dataset.ready = "1";
          prompts.innerHTML = SETUP_PROMPTS.map((q, i) =>
            '<button type="button" data-sg-prompt="' + i + '"><span>' + escapeHtml(q) + '</span>' + ${JSON.stringify(iconSpan("content_copy"))} + '</button>'
          ).join("");
          prompts.querySelectorAll("[data-sg-prompt]").forEach((b) => {
            b.addEventListener("click", () => copyText(SETUP_PROMPTS[Number(b.dataset.sgPrompt)], "Question copied", "Paste it into your AI app"));
          });
        }
      }
    }
    $("sgBtn").addEventListener("click", () => {
      if (setupProgress().now) { lsSet(ONB_SKIP_KEY, "0"); onbShow(); }
      else switchStep($("sgBtn").dataset.target || "overview");
    });
    $("sgDismissBtn").addEventListener("click", () => { lsSet(SETUP_HIDDEN_KEY, "1"); renderSetupGuide(); });
    $("skipToCsvBtn").addEventListener("click", () => {
      switchStep("banks");
      const csvTab = document.querySelector('[data-bank-tab="csv"]');
      if (csvTab) csvTab.click();
    });

    /* First-run onboarding. The overlay owns no state of its own beyond which screen is up:
       what is done comes from setupProgress(), and the real controls (key drop zone, bank
       picker, app list) are borrowed from the admin and handed back when the screen changes. */
    const ONB_SKIP_KEY = "bilan.onb.skipped";
    const ONB_SCREEN_KEY = "bilan.onb.screen";
    const ONB_KEY_SCREENS = ["welcome", "signin", "app", "details", "activate", "drop"];
    const ONB_FLOW = {
      welcome: { seg: 0, fill: [0.04, 0, 0], next: "signin", label: "Start" },
      signin: { seg: 0, fill: [0.2, 0, 0], back: "welcome", next: "app", label: "Open Enable Banking", open: "https://enablebanking.com/sign-in/" },
      app: { seg: 0, fill: [0.4, 0, 0], back: "signin", next: "details", label: "Continue" },
      details: { seg: 0, fill: [0.6, 0, 0], back: "app", next: "activate", label: "Continue" },
      activate: { seg: 0, fill: [0.8, 0, 0], back: "details", next: "drop", label: "I have the file" },
      drop: { seg: 0, fill: [0.92, 0, 0], back: "activate" },
      bank: { seg: 1, fill: [1, 0.4, 0] },
      phone: { seg: 1, fill: [1, 0.75, 0], back: "bank" },
      ai: { seg: 2, fill: [1, 1, 0.5] },
      done: { seg: 3, fill: [1, 1, 1], label: "Open bilan" },
    };
    let onbOpen = false;
    let onbScreen = "";
    let onbBorrowed = null;
    let onbMoodTimer = 0;
    let onbPointerAt = 0;
    const onbBox = $("onb");
    const onbEyes = $("onbEyes");
    const onbReduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    $("onbBrand").innerHTML = document.querySelector(".brand").innerHTML;

    function onbBorrow(el, slot) {
      onbGiveBack();
      if (!el || !slot) return;
      const mark = document.createComment("onb");
      el.parentNode.insertBefore(mark, el);
      slot.appendChild(el);
      onbBorrowed = { el, mark };
    }
    function onbGiveBack() {
      if (!onbBorrowed) return;
      onbBorrowed.mark.parentNode.insertBefore(onbBorrowed.el, onbBorrowed.mark);
      onbBorrowed.mark.remove();
      onbBorrowed = null;
    }
    function onbLook(x, y) { onbEyes.style.setProperty("--px", x); onbEyes.style.setProperty("--py", y); }
    function onbMood(m, ms) {
      clearTimeout(onbMoodTimer);
      if (m) onbEyes.setAttribute("data-mood", m); else onbEyes.removeAttribute("data-mood");
      if (ms) onbMoodTimer = setTimeout(() => onbEyes.removeAttribute("data-mood"), ms);
    }
    function onbGo(name, dir) {
      const f = ONB_FLOW[name];
      if (!f) return;
      onbBox.classList.toggle("back", dir === "back");
      onbScreen = name;
      if (ONB_KEY_SCREENS.includes(name)) lsSet(ONB_SCREEN_KEY, name);
      onbBox.querySelectorAll(".onb-s").forEach((sec) => sec.classList.toggle("on", sec.dataset.s === name));
      f.fill.forEach((v, i) => $("onbBar" + i).style.setProperty("--f", String(v)));
      onbBox.querySelectorAll(".onb-prog li").forEach((li, i) => li.classList.toggle("on", f.seg === 3 || i === f.seg));
      $("onbBack").classList.toggle("hidden", !f.back);
      $("onbNext").classList.toggle("hidden", !f.label);
      $("onbNextLabel").textContent = f.label || "";
      $("onbNav").classList.toggle("hidden", !f.back && !f.label);
      $("onbIcGo").classList.toggle("hidden", Boolean(f.open));
      $("onbIcOut").classList.toggle("hidden", !f.open);
      onbBox.dataset.screen = name;
      $("onbSkip").textContent = name === "done" ? "Close" : name === "bank" || name === "phone" || name === "ai" ? "Do this later" : "Skip for now";
      if (name === "drop") {
        onbBorrow($("pemDropzone"), $("onbDropSlot"));
      } else if (name === "bank") {
        const psd2Tab = document.querySelector('[data-bank-tab="psd2"]');
        if (psd2Tab && psd2Tab.getAttribute("aria-selected") !== "true") psd2Tab.click();
        onbBorrow($("bankTabPsd2"), $("onbBankSlot"));
        if (appState?.enableBankingApp?.active && cachedBanks.length === 0) loadBanks();
      } else if (name === "ai") {
        onbBorrow($("clientsCard"), $("onbAiSlot"));
      } else {
        onbGiveBack();
      }
      onbMood(name === "done" ? "happy" : name === "phone" ? "read" : "");
      onbLook(0, name === "done" ? 0 : 0.55);
      onbSyncNote();
      onbBox.scrollTop = 0;
      onbBox.focus({ preventScroll: true });
    }
    function onbTarget() {
      const p = setupProgress();
      if (p.now === "key") {
        const saved = lsGet(ONB_SCREEN_KEY);
        if (p.keyInactive || p.keyError) return "drop";
        return ONB_KEY_SCREENS.includes(saved) ? saved : "welcome";
      }
      if (p.now === "banks") return "bank";
      if (p.now === "clients") return "ai";
      return "done";
    }
    function onbSetInert(on) {
      document.querySelectorAll(".topbar, .shell").forEach((el) => { el.inert = on; });
    }
    function onbShow() {
      if (onbOpen) return;
      onbOpen = true;
      onbBox.classList.remove("hidden", "leaving");
      onbSetInert(true);
      onbGo(onbTarget());
      setTimeout(() => onbEyes.classList.remove("blink"), onbReduce ? 0 : 380);
    }
    function onbHide() {
      if (!onbOpen) return;
      onbOpen = false;
      onbGiveBack();
      onbSetInert(false);
      onbBox.classList.add("leaving");
      setTimeout(() => { if (!onbOpen) onbBox.classList.add("hidden"); }, onbReduce ? 0 : 260);
      renderSetupGuide();
    }
    function onbSyncNote() {
      const note = $("onbDropNote");
      if (!note) return;
      const p = setupProgress();
      $("onbActivatePhone").classList.toggle("hidden", !p.keyInactive);
      const msg = onbScreen !== "drop" ? ""
        : p.keyInactive ? "Saved. Enable Banking still shows the application as Inactive: press Activate by linking accounts there, then check again."
        : p.keyError ? "That key did not work: " + p.keyError
        : "";
      note.classList.toggle("hidden", !msg);
      $("onbDropNoteText").textContent = msg;
    }
    /* Called after every status refresh: a step that just got done moves the flow on by itself. */
    function onbSync() {
      if (!onbOpen) return;
      const p = setupProgress();
      const advance = (to) => { onbMood("happy", 1500); onbLook(0, 0); setTimeout(() => { if (onbOpen) onbGo(to); }, onbReduce ? 0 : 700); };
      if (ONB_KEY_SCREENS.includes(onbScreen) && onbScreen !== "welcome" && p.done.key) advance(p.done.banks ? (p.done.clients ? "done" : "ai") : "bank");
      else if ((onbScreen === "bank" || onbScreen === "phone") && p.done.banks) advance(p.done.clients ? "done" : "ai");
      else if (onbScreen === "ai" && p.done.clients) advance("done");
      else onbSyncNote();
    }
    $("onbNext").addEventListener("click", () => {
      const f = ONB_FLOW[onbScreen];
      if (onbScreen === "done") {
        lsSet(SETUP_HIDDEN_KEY, "1");
        onbHide();
        switchStep("overview");
      } else if (f && f.next) {
        // Someone who already has a working key skips straight past the key screens.
        const p = setupProgress();
        if (f.open) window.open(f.open, "_blank", "noopener");
        onbGo(onbScreen === "welcome" && p.done.key ? onbTarget() : f.next);
      }
    });
    $("onbBack").addEventListener("click", () => { const f = ONB_FLOW[onbScreen]; if (f && f.back) onbGo(f.back, "back"); });
    $("onbSkip").addEventListener("click", () => {
      if (onbScreen === "done") lsSet(SETUP_HIDDEN_KEY, "1"); else lsSet(ONB_SKIP_KEY, "1");
      onbHide();
      if (onbScreen === "done") switchStep("overview");
    });
    $("onbHaveKey").addEventListener("click", () => onbGo("drop"));
    // Bank approval on the phone: the code is the whole screen, the computer only waits.
    let onbPhoneUrl = "";
    function onbQrInto(box, svg, alt) {
      box.innerHTML = "";
      const img = document.createElement("img");
      img.alt = alt;
      img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
      box.appendChild(img);
    }
    function onbShowPhone(bankName, qrSvg, authUrl) {
      onbPhoneUrl = authUrl;
      $("onbPhoneBank").textContent = bankName;
      onbQrInto($("onbPhoneQr"), qrSvg, "Code to scan with your phone");
      onbGo("phone");
    }
    $("onbPhoneHere").addEventListener("click", () => {
      if (onbPhoneUrl) window.open(onbPhoneUrl, "_blank", "noopener");
    });
    // The Enable Banking activation can be done on the phone as well.
    async function onbEbPhone(show) {
      if (show && !$("onbEbPhoneQr").firstChild) {
        try {
          const res = await api("GET", "/api/setup/phone-qr");
          onbQrInto($("onbEbPhoneQr"), res.qrSvg, "Code that opens Enable Banking on your phone");
        } catch (e) {
          showToast("Could not make the code", e.message, "err");
          return;
        }
      }
      $("onbEbPhone").classList.toggle("hidden", !show);
      $("onbEbSteps").classList.toggle("hidden", show);
      $("onbEbPhoneLead").textContent = show ? "Rather stay on this computer?" : "Bank apps on your phone?";
      $("onbEbPhoneToggle").textContent = show ? "Show the steps" : "Do this step there";
    }
    $("onbEbPhoneToggle").addEventListener("click", () => onbEbPhone($("onbEbPhone").classList.contains("hidden")));
    $("onbActivatePhone").addEventListener("click", () => { onbGo("activate", "back"); onbEbPhone(true); });
    $("onbRecheck").addEventListener("click", () => refreshStatus());
    onbBox.querySelectorAll("[data-onb-copy]").forEach((b) => {
      b.addEventListener("click", () => {
        const val = $(b.dataset.onbCopy).textContent;
        copyText(val, "Copied", val);
        onbMood("happy", 1200);
      });
    });
    $("onbCsv").addEventListener("click", () => {
      lsSet(ONB_SKIP_KEY, "1");
      onbHide();
      switchStep("banks");
      const csvTab = document.querySelector('[data-bank-tab="csv"]');
      if (csvTab) csvTab.click();
    });
    $("onbRemote").addEventListener("click", () => {
      lsSet(ONB_SKIP_KEY, "1");
      onbHide();
      switchStep("clients");
      const remoteTab = document.querySelector('[data-ai-tab="remote"]');
      if (remoteTab) remoteTab.click();
    });
    $("onbPrompts").innerHTML = SETUP_PROMPTS.map((q, i) =>
      '<button type="button" data-onb-prompt="' + i + '"><span>' + escapeHtml(q) + '</span>' + ${JSON.stringify(iconSpan("content_copy"))} + '</button>'
    ).join("");
    $("onbPrompts").querySelectorAll("[data-onb-prompt]").forEach((b) => {
      b.addEventListener("click", () => copyText(SETUP_PROMPTS[Number(b.dataset.onbPrompt)], "Question copied", "Paste it into your AI app"));
    });
    // The eyes follow the pointer, widen when a file hovers over the drop zone, and blink now and then.
    if (!onbReduce) {
      window.addEventListener("pointermove", (e) => {
        if (!onbOpen) return;
        onbPointerAt = Date.now();
        const r = onbEyes.getBoundingClientRect();
        const dx = e.clientX - (r.left + r.width / 2);
        const dy = e.clientY - (r.top + r.height / 2);
        const d = Math.sqrt(dx * dx + dy * dy) || 1;
        const k = Math.min(1, d / 260);
        onbLook((dx / d * k).toFixed(2), (dy / d * k).toFixed(2));
      }, { passive: true });
      (function onbBlinkLoop() {
        setTimeout(() => {
          if (onbOpen) { onbEyes.classList.add("blink"); setTimeout(() => onbEyes.classList.remove("blink"), 140); }
          onbBlinkLoop();
        }, 2600 + Math.random() * 3600);
      })();
    }
    $("pemDropzone").addEventListener("dragenter", () => { if (onbOpen) onbMood("wide"); });
    $("pemDropzone").addEventListener("dragleave", () => { if (onbOpen) onbMood(""); });
    $("pemDropzone").addEventListener("drop", () => { if (onbOpen) onbMood("read", 1200); });
    onbBox.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" || $("onbNext").classList.contains("hidden")) return;
      const tag = (e.target && e.target.tagName) || "";
      if (tag === "BUTTON" || tag === "A" || tag === "INPUT" || tag === "SELECT" || tag === "SUMMARY" || tag === "TEXTAREA") return;
      $("onbNext").click();
    });

    function openQuickSearch() {
      switchStep("transactions");
      setTimeout(() => {
        const inp = $("txSearchInput");
        if (inp) { inp.focus(); inp.select(); }
      }, 30);
    }

    $("topSearchBtn")?.addEventListener("click", openQuickSearch);
    if (!/Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || "")) {
      const kbd = $("topSearchKbd");
      if (kbd) kbd.textContent = "Ctrl K";
    }
    window.addEventListener("keydown", (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        openQuickSearch();
      }
    });

    document.querySelectorAll(".nav-btn").forEach((btn) => {
      btn.addEventListener("click", () => switchStep(btn.dataset.step));
    });
    document.querySelectorAll("[data-goto]").forEach((btn) => {
      btn.addEventListener("click", () => switchStep(btn.dataset.goto));
    });
    $("brandHomeLink").addEventListener("click", (e) => {
      e.preventDefault();
      switchStep("overview");
    });

    function fmtNum(n, ccy) {
      if (n === null || n === undefined || !Number.isFinite(Number(n))) {
        return "n/a";
      }
      return Number(n).toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }) + " " + String(ccy || "");
    }

    function fmtNumSafe(n, ccy) {
      return escapeHtml(fmtNum(n, ccy));
    }

    function fmtNumHtml(n, ccy, prefix = "") {
      const val = Number(n || 0).toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
      return prefix + val + '<span class="amt-ccy">' + escapeHtml(ccy) + '</span>';
    }

    function fmtRelative(iso) {
      if (!iso) return "Never";
      const diffSec = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
      if (diffSec < 60) return "Just now";
      if (diffSec < 3600) return Math.floor(diffSec / 60) + "m ago";
      if (diffSec < 86400) return Math.floor(diffSec / 3600) + "h ago";
      return Math.floor(diffSec / 86400) + "d ago";
    }

    function statusMeta(raw) {
      switch (raw) {
        case "active": return { cls: "ok", label: "Active" };
        case "expiring_soon": return { cls: "warn", label: "Expiring soon" };
        case "expired": return { cls: "err", label: "Expired" };
        case "error": return { cls: "err", label: "Sync error" };
        default: return { cls: "neutral", label: raw || "Unknown" };
      }
    }

    let bankSvgUid = 0;

    function matchInlineBankSvg(bankName) {
      const norm = " " + String(bankName || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim() + " ";
      const has = (kw) => norm.includes(" " + kw + " ");

      if (has("banca transilvania") || has("bt")) {
        return '<svg viewBox="0 0 36 36" role="img" aria-label="Banca Transilvania" xmlns="http://www.w3.org/2000/svg">' +
          '<path fill="#FFF0BD" d="M18,34.9c-1.6-0.7-3.1-1.5-4.6-2.5c-1.5-1.1-2.9-2.3-4.2-3.7c-2.6-2.8-4.6-6-6-9.6C4.9,13.5,5,9,3.5,4.1C5.7,3.2,8,2.5,10.3,2c5.1-1,10.3-1,15.4,0c2.3,0.5,4.6,1.2,6.8,2.1C31,9,31.1,13.5,32.7,19.1c-1.4,3.6-3.4,6.8-6,9.6c-1.3,1.4-2.7,2.6-4.2,3.7C21.1,33.4,19.6,34.3,18,34.9z"/>' +
          '<path fill="#ED1C24" d="M22.6,32.7c4.7-3.4,8.4-8.1,10.4-13.6c-1.4-4.6-1.6-8.5-0.8-12.5L32,6.1L28.9,5l-0.3,0.3c-0.7,4.2-0.5,8.5,0.7,12.5c-3,6.9-8.1,11.1-11.8,12.7V31l4.3,1.9L22.6,32.7z"/>' +
          '<path fill="#0090EF" d="M18,1C13.4,1,8.8,1.8,4.5,3.4L4.3,3.6c0.8,2.2,1.3,4.5,1.5,6.8c0.1,2.7-0.1,5.3-0.8,7.9v0.1v0.1c0.4,0.8,0.8,1.6,1.3,2.4c0.5,0.8,1,1.5,1.6,2.2c0.6,0.7,1.2,1.4,1.8,2.1c0.7,0.7,1.3,1.3,2.1,1.9c0.7,0.6,1.5,1.2,2.3,1.7c0.8,0.5,1.7,1.1,2.6,1.6l0.5,0.2h0.3v-0.1c0.2-0.1,0.4-0.2,0.6-0.3c-3.6-1.8-8.3-5.9-11.2-12.4C8,13.7,8.2,9.5,7.5,5.3c3.4-1,7-1.6,10.5-1.6c4.9,0,9.7,0.9,14.2,2.8c0.2-0.9,0.4-1.8,0.7-2.7C28.1,1.9,23.1,1,18,1z"/>' +
          '<path fill="#FFC20E" d="M22.6,32.7C14.3,29.7,8.3,25,5.2,18.4c1.5-6.2,0.9-10.1-0.7-15C4,3.5,3.6,3.7,3.1,3.9c1.6,5,1.5,9.6-0.1,15.2c2.7,7.3,8.5,13.5,15,16.1C19.6,34.6,21.2,33.8,22.6,32.7"/>' +
          '<path fill="#000B13" d="M15.4,14.3L15.4,14.3c1.2-0.2,2.1-0.7,2.1-2.2c0-1.8-1.4-2.6-3.2-2.6H9.6v1c0.6,0,0.9,0.2,0.9,1v7c0,0.1,0.1,0.3,0.2,0.4c0.1,0.1,0.2,0.2,0.4,0.2h3.7c2.4,0,3.2-0.9,3.2-2.4C17.9,15.3,17.1,14.5,15.4,14.3L15.4,14.3z M13,10.6h0.5c1,0,1.4,0.4,1.4,1.6c0,1.3-0.4,1.6-1.3,1.6H13V10.6z M13.8,18.1H13v-3.2h0.9c0.9,0,1.4,0.5,1.4,1.6C15.3,17.8,14.8,18.1,13.8,18.1z M26.4,10l0.1,2.2h-1.2c-0.3-1.2-0.4-1.6-1.3-1.6h-0.4v8.4h-2.5v-8.4h-0.4c-0.9,0-1,0.4-1.3,1.6h-1.2l0.1-2.2c0-0.1,0.1-0.3,0.2-0.4c0.1-0.1,0.2-0.1,0.4-0.2h6.9c0.1,0,0.3,0.1,0.4,0.1C26.3,9.8,26.4,9.9,26.4,10"/>' +
        '</svg>';
      }
      if (has("brd")) {
        return '<svg viewBox="0 0 24 24" role="img" aria-label="BRD" xmlns="http://www.w3.org/2000/svg"><rect x="2" y="2" width="20" height="10" rx="1.5" fill="#E9041E"/><rect x="2" y="12" width="20" height="10" rx="1.5" fill="#111111"/><rect x="2" y="10" width="20" height="2" fill="#E9041E"/><rect x="2" y="12" width="20" height="2" fill="#111111"/><rect x="5" y="11.2" width="14" height="1.6" fill="#FFFFFF"/></svg>';
      }
      if (has("salt") || has("salt bank")) {
        return '<svg viewBox="0 0 518 518" fill="#0B1320" role="img" aria-label="Salt Bank" xmlns="http://www.w3.org/2000/svg"><path fill-rule="evenodd" clip-rule="evenodd" d="M158.6,129.5c6.4-3.6,12.9-6.7,19.6-9.6c25.6-10.8,52.8-16.3,80.7-16.3s55,5.5,80.7,16.3c6.7,2.8,13.3,6,19.6,9.6c-4.5,17.8-13.8,34.1-27.1,47.4c-19.5,19.5-45.6,30.3-73.3,30.3c-27.7,0-53.6-10.8-73.3-30.3C172.4,163.5,163.2,147.2,158.6,129.5c-16.9,9.4-32.4,21-46.2,34.9c-19,19-34,41.2-44.4,65.8c-10.8,25.6-16.3,52.7-16.3,80.6s5.5,55,16.3,80.7c10.5,24.7,25.4,46.8,44.4,65.8c19,19,41.2,34,65.8,44.4C203.9,512.5,231,518,259,518s55-5.5,80.7-16.3c15.6-6.6,30.2-15,43.7-25.1c18.9,25.1,49,41.4,82.9,41.4V310.8c0-28-5.5-55-16.3-80.7c-10.5-24.7-25.4-46.8-44.5-65.8c-13.8-13.7-29.4-25.5-46.2-34.7c2.2-8.3,3.2-17.1,3.2-25.9c0-27.7-10.8-53.6-30.3-73.3C312.6,10.8,286.6,0,259,0s-53.6,10.8-73.2,30.3C166.2,50,155.4,76,155.4,103.6C155.4,112.4,156.5,121.1,158.6,129.5z"/></svg>';
      }
      if (has("monzo")) {
        const u = ++bankSvgUid;
        return '<svg viewBox="0 0 1024 926" role="img" aria-label="Monzo" xmlns="http://www.w3.org/2000/svg">' +
          '<defs>' +
            '<linearGradient id="mz_a_' + u + '" x1="196.9" x2="249.7" y1="473.8" y2="417.7" gradientUnits="userSpaceOnUse"><stop offset=".2" stop-color="#0088a6"/><stop offset=".5" stop-color="#00819f"/><stop offset="1" stop-color="#00728e"/></linearGradient>' +
            '<linearGradient id="mz_b_' + u + '" x1="1060.5" x2="1113.3" y1="473.8" y2="417.7" gradientTransform="matrix(-1 0 0 1 1887.2 0)" gradientUnits="userSpaceOnUse"><stop offset=".2" stop-color="#ff4f40"/><stop offset=".5" stop-color="#f7493e"/><stop offset=".9" stop-color="#e33739"/><stop offset="1" stop-color="#df3438"/></linearGradient>' +
          '</defs>' +
          '<path fill="url(#mz_a_' + u + ')" d="M0 675c0 12.6 5.1 24.6 13.9 33.4l212.8 212c2.6 2.6 6 4.4 9.8 5.2 3.8.8 7.5.3 10.9-1.1 3.4-1.5 6.5-3.9 8.5-7a18 18 0 0 0 3.1-10.6V432L2.9 178.1 0 176.3V675z"/>' +
          '<path fill="url(#mz_b_' + u + ')" d="m1023.6 176.3-2.9 1.8L764.6 432v474.9a18 18 0 0 0 3.1 10.6c2 3.1 5.1 5.5 8.5 7a17 17 0 0 0 10.9 1.1c3.8-.8 7.2-2.6 9.8-5.2l212.8-212a47.5 47.5 0 0 0 13.9-33.4V176.3z"/>' +
          '<path fill="#bbf42e" d="M1020.3 169.3 857.3 5.6a19.7 19.7 0 0 0-6.2-4.1 20.2 20.2 0 0 0-14.6 0c-2.3 1-4.4 2.4-6.2 4.1l-315.2 316c-1.2 1.2-2.2 1.7-3.3 1.7v362.3c4 0 8-1.6 11.3-4.8l244.4-244.1 252.8-251.6a11.2 11.2 0 0 0 0-15.8z"/>' +
          '<path fill="#48d3b2" d="M508.4 321.6 193.2 5.6a19.7 19.7 0 0 0-6.2-4.1 20.2 20.2 0 0 0-14.6 0c-2.3 1-4.4 2.4-6.2 4.1L3.3 169.3a11.3 11.3 0 0 0 0 15.9l252.8 251.6 244.4 244.1c3.2 3.2 7.2 4.8 11.3 4.8V323.4c-1.1 0-2.2-.6-3.4-1.8z"/>' +
        '</svg>';
      }
      if (has("revolut")) {
        return '<svg viewBox="0 0 24 24" fill="#191C1F" role="img" aria-label="Revolut" xmlns="http://www.w3.org/2000/svg"><path d="M20.9133 6.9566C20.9133 3.1208 17.7898 0 13.9503 0H2.424v3.8605h10.9782c1.7376 0 3.177 1.3651 3.2087 3.043.016.84-.2994 1.633-.8878 2.2324-.5886.5998-1.375.9303-2.2144.9303H9.2322a.2756.2756 0 0 0-.2755.2752v3.431c0 .0585.018.1142.052.1612L16.2646 24h5.3114l-7.2727-10.094c3.6625-.1838 6.61-3.2612 6.61-6.9494zM6.8943 5.9229H2.424V24h4.4704z"/></svg>';
      }
      if (has("wise")) {
        return '<svg viewBox="0 0 24 24" role="img" aria-label="Wise" xmlns="http://www.w3.org/2000/svg"><rect width="24" height="24" rx="5" fill="#9FE870"/><path fill="#163300" transform="translate(3.6 3.6) scale(0.7)" d="M6.488 7.469 0 15.05h11.585l1.301-3.576H7.922l3.033-3.507.01-.092L8.993 4.48h8.873l-6.878 18.925h4.706L24 .595H2.543l3.945 6.874Z"/></svg>';
      }
      if (has("n26")) {
        return '<svg viewBox="0 0 24 24" fill="#48AC98" role="img" aria-label="N26" xmlns="http://www.w3.org/2000/svg"><path d="M0 3.803v1.195h7.436V3.803H0zM12.69 7.29c-2.034 0-3.038 1.252-3.038 2.684 0 .234.027.468.092.728l1.393.135a3.697 3.697 0 0 1-.09-.793c0-1.072.71-1.586 1.598-1.586.866 0 1.507.485 1.507 1.652 0 1.186-.58 1.995-1.464 2.88-.925.923-2.4 2.027-3.112 2.534v1.092h6.135v-1.195h-4.168c.695-.48 1.69-1.279 2.133-1.72.502-.503 1.931-1.794 1.931-3.636 0-1.903-1.24-2.775-2.918-2.775zm8.34 0c-1.976 0-3.454 1.517-3.454 4.916 0 3.017 1.233 4.508 3.356 4.508 1.754 0 3.068-1.198 3.068-3.172 0-1.542-.823-3.066-2.793-3.066-1.1 0-1.884.51-2.281 1.263 0-1.78.62-3.33 2.094-3.33.937 0 1.309.538 1.507 1.422l1.366-.271c-.321-1.527-1.292-2.27-2.864-2.27zM.075 7.389v9.228h1.33v-6.312c0-.56-.013-.898-.039-1.223h.026c.136.372.298.699.539 1.123l3.732 6.412h1.69V7.39H6.04v6.31c0 .56.013.898.04 1.223h-.028a7.252 7.252 0 0 0-.537-1.123L1.783 7.389H.076zm20.817 4.185c1.114 0 1.744.822 1.744 1.992 0 1.256-.717 2.034-1.701 2.034-1.09 0-1.843-1.001-1.973-2.329.33-1.133 1.063-1.697 1.93-1.697zM0 19.008v1.19h7.436v-1.19H0z"/></svg>';
      }
      if (has("paypal")) {
        return '<svg viewBox="0 0 24 24" fill="#002991" role="img" aria-label="PayPal" xmlns="http://www.w3.org/2000/svg"><path d="M15.607 4.653H8.941L6.645 19.251H1.82L4.862 0h7.995c3.754 0 6.375 2.294 6.473 5.513-.648-.478-2.105-.86-3.722-.86m6.57 5.546c0 3.41-3.01 6.853-6.958 6.853h-2.493L11.595 24H6.74l1.845-11.538h3.592c4.208 0 7.346-3.634 7.153-6.949a5.24 5.24 0 0 1 2.848 4.686M9.653 5.546h6.408c.907 0 1.942.222 2.363.541-.195 2.741-2.655 5.483-6.441 5.483H8.714Z"/></svg>';
      }
      if (has("stripe")) {
        return '<svg viewBox="0 0 24 24" fill="#635BFF" role="img" aria-label="Stripe" xmlns="http://www.w3.org/2000/svg"><path d="M13.976 9.15c-2.172-.806-3.356-1.426-3.356-2.409 0-.831.683-1.305 1.901-1.305 2.227 0 4.515.858 6.09 1.631l.89-5.494C18.252.975 15.697 0 12.165 0 9.667 0 7.589.654 6.104 1.872 4.56 3.147 3.757 4.992 3.757 7.218c0 4.039 2.467 5.76 6.476 7.219 2.585.92 3.445 1.574 3.445 2.583 0 .98-.84 1.545-2.354 1.545-1.875 0-4.965-.921-6.99-2.109l-.9 5.555C5.175 22.99 8.385 24 11.714 24c2.641 0 4.843-.624 6.328-1.813 1.664-1.305 2.525-3.236 2.525-5.732 0-4.128-2.524-5.851-6.594-7.305h.003z"/></svg>';
      }
      if (has("bunq")) {
        return '<svg viewBox="0 0 24 24" fill="#3394D7" role="img" aria-label="bunq" xmlns="http://www.w3.org/2000/svg"><path d="M16.414 14.62h1.103v-2.896a2.484 2.484 0 0 0-2.483-2.483 2.484 2.484 0 0 0-2.482 2.483v2.897h1.103v-2.897c0-.837.618-1.517 1.38-1.517.76 0 1.379.68 1.379 1.517zm-6.07-5.24h1.104v2.896a2.484 2.484 0 0 1-2.482 2.483 2.484 2.484 0 0 1-2.483-2.483V9.379h1.103v2.897c0 .837.618 1.517 1.38 1.517.76 0 1.379-.68 1.379-1.517zM0 7.034V12c0 .046.001.093.004.139H0v2.482h.965l.055-.48A2.76 2.76 0 0 0 5.518 12a2.76 2.76 0 0 0-4.414-2.208V7.035zm2.69 3.172c.951 0 1.724.803 1.724 1.793 0 .99-.773 1.793-1.725 1.793-.951 0-1.724-.803-1.724-1.793 0-.99.773-1.793 1.724-1.793zm18.552-.965A2.76 2.76 0 0 0 18.482 12a2.76 2.76 0 0 0 4.414 2.207v2.758H24V12a2.15 2.15 0 0 0-.004-.139H24V9.38h-.965l-.055.48a2.741 2.741 0 0 0-1.738-.617zm.069.965c.951 0 1.724.803 1.724 1.793 0 .99-.773 1.793-1.724 1.793-.952 0-1.725-.803-1.725-1.793 0-.99.773-1.793 1.725-1.793Z"/></svg>';
      }
      if (has("hsbc")) {
        return '<svg viewBox="0 0 24 24" fill="#DB0011" role="img" aria-label="HSBC" xmlns="http://www.w3.org/2000/svg"><path d="m24 12.007-5.996 5.997V5.996L24 12.007zm-5.996-6.01H6.01l5.996 6.01 5.997-6.01zM0 12.006l6.01 5.997V5.996L0 12.007zm6.01 5.997h11.994l-5.997-5.997-5.996 5.997z"/></svg>';
      }
      if (has("barclays")) {
        return '<svg viewBox="0 0 24 24" fill="#00AEEF" role="img" aria-label="Barclays" xmlns="http://www.w3.org/2000/svg"><path d="M21.043 3.629a3.235 3.235 0 0 0-1.048-.54 3.076 3.076 0 0 0-.937-.144h-.046c-.413.006-1.184.105-1.701.71a1.138 1.138 0 0 0-.226 1.023.9.9 0 0 0 .555.63s.088.032.228.058c-.04.078-.136.214-.136.214-.179.265-.576.612-1.668.612h-.063c-.578-.038-1.056-.189-1.616-.915-.347-.45-.523-1.207-.549-2.452-.022-.624-.107-1.165-.256-1.6-.1-.29-.333-.596-.557-.742a2.55 2.55 0 0 0-.694-.336c-.373-.12-.848-.14-1.204-.146-.462-.01-.717.096-.878.292-.027.033-.032.05-.068.046-.084-.006-.272-.006-.328-.006-.264 0-.498.043-.721.09-.47.1-.761.295-1.019.503-.12.095-.347.365-.399.653a.76.76 0 0 0 .097.578c.14-.148.374-.264.816-.266.493-.002 1.169.224 1.406.608.336.547.27.99.199 1.517-.183 1.347-.68 2.048-1.783 2.203-.191.026-.38.04-.56.04-.776 0-1.34-.248-1.63-.716a.71.71 0 0 1-.088-.168s.087-.021.163-.056c.294-.14.514-.344.594-.661.09-.353.004-.728-.23-1.007-.415-.47-.991-.708-1.713-.708-.4 0-.755.076-.982.14-.908.256-1.633.947-2.214 2.112-.412.824-.7 1.912-.81 3.067-.11 1.13-.056 2.085.019 2.949.124 1.437.363 2.298.708 3.22a15.68 15.68 0 0 0 1.609 3.19c.09-.094.15-.161.308-.318.188-.19.724-.893.876-1.11.19-.27.51-.779.664-1.147l.15.119c.16.127.252.348.249.592-.003.215-.053.464-.184.922a8.703 8.703 0 0 1-.784 1.818c-.189.341-.27.508-.199.584.015.015.038.03.06.026.116 0 .34-.117.585-.304.222-.17.813-.672 1.527-1.675a15.449 15.449 0 0 0 1.452-2.521c.12.046.255.101.317.226a.92.92 0 0 1 .08.563c-.065.539-.379 1.353-.63 1.94-.425.998-1.208 2.115-1.788 2.877-.022.03-.163.197-.186.227.9.792 1.944 1.555 3.007 2.136.725.408 2.203 1.162 3.183 1.424.98-.262 2.458-1.016 3.184-1.424a17.063 17.063 0 0 0 3.003-2.134c-.05-.076-.13-.158-.183-.23-.582-.763-1.365-1.881-1.79-2.875-.25-.59-.563-1.405-.628-1.94-.028-.221-.002-.417.08-.565.033-.098.274-.218.317-.226.405.884.887 1.73 1.452 2.522.715 1.003 1.306 1.506 1.527 1.674.248.191.467.304.586.304a.07.07 0 0 0 .044-.012c.094-.069.017-.234-.183-.594a9.003 9.003 0 0 1-.786-1.822c-.13-.456-.18-.706-.182-.92-.004-.246.088-.466.248-.594l.15-.118c.155.373.5.919.665 1.147.15.216.685.919.876 1.11.156.158.22.222.308.32a15.672 15.672 0 0 0 1.609-3.19c.343-.923.583-1.784.707-3.222.075-.86.128-1.81.02-2.948-.101-1.116-.404-2.264-.81-3.068-.249-.49-.605-1.112-1.171-1.566z"/></svg>';
      }
      return null;
    }

    function renderBankLogo(bankName, country, logoUrl, sizeCls) {
      const cls = "bank-logo" + (sizeCls ? " " + sizeCls : "");
      const inlineSvg = matchInlineBankSvg(bankName);
      if (inlineSvg) {
        return '<span class="' + cls + '">' + inlineSvg + '</span>';
      }
      const q = new URLSearchParams({ name: bankName || "Bank" });
      if (country) q.set("country", country);
      if (logoUrl) q.set("url", logoUrl);
      return '<span class="' + cls + ' png"><img src="/api/bank-logo?' + q.toString() + '" alt="' + escapeHtml(bankName || "") + '" loading="lazy" decoding="async" /></span>';
    }

    const CLIENT_SVGS = {
      antigravity: '<svg width="24" height="24" viewBox="8 10 96 96" fill="none" role="img" aria-label="Antigravity" xmlns="http://www.w3.org/2000/svg"><path d="M89.6992 93.695C94.3659 97.195 101.366 94.8617 94.9492 88.445C75.6992 69.7783 79.7825 18.445 55.8659 18.445C31.9492 18.445 36.0325 69.7783 16.7825 88.445C9.78251 95.445 17.3658 97.195 22.0325 93.695C40.1159 81.445 38.9492 59.8617 55.8659 59.8617C72.7825 59.8617 71.6159 81.445 89.6992 93.695Z" fill="#3186FF"/><mask id="ag_logo_m" style="mask-type:alpha" maskUnits="userSpaceOnUse" x="13" y="18" width="85" height="78"><path d="M89.6992 93.695C94.3659 97.195 101.366 94.8617 94.9492 88.445C75.6992 69.7783 79.7825 18.445 55.8659 18.445C31.9492 18.445 36.0325 69.7783 16.7825 88.445C9.78251 95.445 17.3658 97.195 22.0325 93.695C40.1159 81.445 38.9492 59.8617 55.8659 59.8617C72.7825 59.8617 71.6159 81.445 89.6992 93.695Z" fill="black"/></mask><g mask="url(#ag_logo_m)"><g filter="url(#ag_f0)"><ellipse cx="22.7873" cy="26.8098" rx="22.7873" ry="26.8098" transform="matrix(-0.112784 0.99362 -0.99362 -0.112781 66.2473 -15.5344)" fill="#FFE432"/></g><g filter="url(#ag_f1)"><ellipse cx="96.491" cy="35.1231" rx="29.5007" ry="30.1492" transform="rotate(76.9243 96.491 35.1231)" fill="#FC413D"/></g><g filter="url(#ag_f2)"><ellipse cx="9.02988" cy="41.6647" rx="30.832" ry="39.9417" transform="rotate(74.1257 9.02988 41.6647)" fill="#00B95C"/></g><g filter="url(#ag_f3)"><ellipse cx="11.2212" cy="42.8915" rx="30.22" ry="33.2695" transform="rotate(45.6065 11.2212 42.8915)" fill="#00B95C"/></g><g filter="url(#ag_f4)"><ellipse cx="75.7546" cy="104.822" rx="29.0177" ry="27.943" transform="rotate(76.9243 75.7546 104.822)" fill="#3186FF"/></g><g filter="url(#ag_f5)"><ellipse cx="33.5661" cy="35.4043" rx="33.5661" ry="35.4043" transform="matrix(-0.409539 0.912293 -0.912294 -0.409537 101.25 -15.1674)" fill="#FBBC04"/></g><g filter="url(#ag_f6)"><path d="M2.56802 149.695C-15.8116 142.48 15.5987 83.1163 23.4093 63.2203C31.22 43.3244 52.4514 33.0447 70.831 40.26C89.2107 47.4753 110.996 87.2162 103.185 107.112C95.3742 127.008 20.9477 156.91 2.56802 149.695Z" fill="#3186FF"/></g><g filter="url(#ag_f7)"><path d="M113.934 75.8079C109.013 81.5509 96.1724 78.6224 85.253 69.2667C74.3335 59.911 69.4704 47.6711 74.391 41.928C79.3116 36.185 92.1525 39.1136 103.072 48.4692C113.991 57.8249 118.855 70.0648 113.934 75.8079Z" fill="#749BFF"/></g><g filter="url(#ag_f8)"><ellipse cx="92.611" cy="23.7962" rx="44.2411" ry="27.5016" transform="rotate(34.0763 92.611 23.7962)" fill="#FC413D"/></g><g filter="url(#ag_f9)"><ellipse cx="23.4949" cy="29.5887" rx="23.7071" ry="13.7869" transform="rotate(112.516 23.4949 29.5887)" fill="#FFEE48"/></g></g><defs><filter id="ag_f0" x="2.49348" y="-26.5423" width="69.0899" height="61.2525" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="3.89034"/></filter><filter id="ag_f1" x="28.7524" y="-32.0333" width="135.477" height="134.313" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="18.8078"/></filter><filter id="ag_f2" x="-62.2884" y="-21.9253" width="142.637" height="127.18" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="15.9884"/></filter><filter id="ag_f3" x="-52.5697" y="-20.8346" width="127.582" height="127.452" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="15.9884"/></filter><filter id="ag_f4" x="17.3619" y="45.4646" width="116.786" height="118.715" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="15.1937"/></filter><filter id="ag_f5" x="-7.44765" y="-60.4737" width="125.303" height="122.858" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="13.7698"/></filter><filter id="ag_f6" x="-27.7086" y="13.3597" width="157.119" height="162.029" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="12.297"/></filter><filter id="ag_f7" x="50.4638" y="16.981" width="87.3973" height="83.7738" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="11.0036"/></filter><filter id="ag_f8" x="34.2604" y="-28.457" width="116.701" height="104.506" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="9.29385"/></filter><filter id="ag_f9" x="-15.1522" y="-15.9493" width="77.2941" height="91.076" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="11.5027"/></filter></defs></svg>',
      "claude-desktop": '<svg width="21" height="21" viewBox="0 0 24 24" fill="#D97757" role="img" aria-label="Claude" xmlns="http://www.w3.org/2000/svg"><path d="m4.7144 15.9555 4.7174-2.6471.079-.2307-.079-.1275h-.2307l-.7893-.0486-2.6956-.0729-2.3375-.0971-2.2646-.1214-.5707-.1215-.5343-.7042.0546-.3522.4797-.3218.686.0608 1.5179.1032 2.2767.1578 1.6514.0972 2.4468.255h.3886l.0546-.1579-.1336-.0971-.1032-.0972L6.973 9.8356l-2.55-1.6879-1.3356-.9714-.7225-.4918-.3643-.4614-.1578-1.0078.6557-.7225.8803.0607.2246.0607.8925.686 1.9064 1.4754 2.4893 1.8336.3643.3035.1457-.1032.0182-.0728-.164-.2733-1.3539-2.4467-1.445-2.4893-.6435-1.032-.17-.6194c-.0607-.255-.1032-.4674-.1032-.7285L6.287.1335 6.6997 0l.9957.1336.419.3642.6192 1.4147 1.0018 2.2282 1.5543 3.0296.4553.8985.2429.8318.091.255h.1579v-.1457l.1275-1.706.2368-2.0947.2307-2.6957.0789-.7589.3764-.9107.7468-.4918.5828.2793.4797.686-.0668.4433-.2853 1.8517-.5586 2.9021-.3643 1.9429h.2125l.2429-.2429.9835-1.3053 1.6514-2.0643.7286-.8196.85-.9046.5464-.4311h1.0321l.759 1.1293-.34 1.1657-1.0625 1.3478-.8804 1.1414-1.2628 1.7-.7893 1.36.0729.1093.1882-.0183 2.8535-.607 1.5421-.2794 1.8396-.3157.8318.3886.091.3946-.3278.8075-1.967.4857-2.3072.4614-3.4364.8136-.0425.0304.0486.0607 1.5482.1457.6618.0364h1.621l3.0175.2247.7892.522.4736.6376-.079.4857-1.2142.6193-1.6393-.3886-3.825-.9107-1.3113-.3279h-.1822v.1093l1.0929 1.0686 2.0035 1.8092 2.5075 2.3314.1275.5768-.3218.4554-.34-.0486-2.2039-1.6575-.85-.7468-1.9246-1.621h-.1275v.17l.4432.6496 2.3436 3.5214.1214 1.0807-.17.3521-.6071.2125-.6679-.1214-1.3721-1.9246L14.38 17.959l-1.1414-1.9428-.1397.079-.674 7.2552-.3156.3703-.7286.2793-.6071-.4614-.3218-.7468.3218-1.4753.3886-1.9246.3157-1.53.2853-1.9004.17-.6314-.0121-.0425-.1397.0182-1.4328 1.9672-2.1796 2.9446-1.7243 1.8456-.4128.164-.7164-.3704.0667-.6618.4008-.5889 2.386-3.0357 1.4389-1.882.929-1.0868-.0062-.1579h-.0546l-6.3385 4.1164-1.1293.1457-.4857-.4554.0608-.7467.2307-.2429 1.9064-1.3114Z"/></svg>',
      "claude-code": '<svg width="21" height="21" viewBox="0 0 24 24" fill="#D97757" role="img" aria-label="Claude Code" xmlns="http://www.w3.org/2000/svg"><path d="M21 10.5h3v3h-3v3h-1.5v3H18v-3h-1.5v3H15v-3H9v3H7.5v-3H6v3H4.5v-3H3v-3H0v-3h3v-6h18Zm-15 0h1.5v-3H6Zm10.5 0H18v-3h-1.5z"/></svg>',
      codex: '<svg width="22" height="22" viewBox="28 28 124 124" fill="#0B1320" role="img" aria-label="Codex" xmlns="http://www.w3.org/2000/svg"><path d="M75.91 73.628V62.232c0-.96.36-1.68 1.199-2.16l22.912-13.194c3.119-1.8 6.838-2.639 10.676-2.639 14.394 0 23.511 11.157 23.511 23.032 0 .839 0 1.799-.12 2.758l-23.752-13.914c-1.439-.84-2.879-.84-4.318 0L75.91 73.627Zm53.499 44.383v-27.23c0-1.68-.72-2.88-2.159-3.719L97.142 69.55l9.836-5.638c.839-.48 1.559-.48 2.399 0l22.912 13.195c6.598 3.839 11.035 11.995 11.035 19.912 0 9.116-5.397 17.513-13.915 20.992v.001Zm-60.577-23.99-9.836-5.758c-.84-.48-1.2-1.2-1.2-2.16v-26.39c0-12.834 9.837-22.55 23.152-22.55 5.039 0 9.716 1.679 13.676 4.678L70.993 55.516c-1.44.84-2.16 2.039-2.16 3.719v34.787-.002Zm21.173 12.234L75.91 98.339V81.546l14.095-7.917 14.094 7.917v16.793l-14.094 7.916Zm9.056 36.467c-5.038 0-9.716-1.68-13.675-4.678l23.631-13.676c1.439-.839 2.159-2.038 2.159-3.718V85.863l9.956 5.757c.84.48 1.2 1.2 1.2 2.16v26.389c0 12.835-9.957 22.552-23.27 22.552v.001Zm-28.43-26.75L47.72 102.778c-6.599-3.84-11.036-11.996-11.036-19.913 0-9.236 5.518-17.513 14.034-20.992v27.35c0 1.68.72 2.879 2.16 3.718l29.989 17.393-9.837 5.638c-.84.48-1.56.48-2.399 0Zm-1.318 19.673c-13.555 0-23.512-10.196-23.512-22.792 0-.959.12-1.919.24-2.879l23.63 13.675c1.44.84 2.88.84 4.32 0l30.108-17.392v11.395c0 .96-.361 1.68-1.2 2.16l-22.912 13.194c-3.119 1.8-6.837 2.639-10.675 2.639Zm29.748 14.274c14.515 0 26.63-10.316 29.39-23.991 13.434-3.479 22.071-16.074 22.071-28.91 0-8.396-3.598-16.553-10.076-22.43.6-2.52.96-5.039.96-7.557 0-17.153-13.915-29.99-29.989-29.99-3.239 0-6.358.48-9.477 1.56-5.398-5.278-12.835-8.637-20.992-8.637-14.515 0-26.63 10.316-29.39 23.991-13.434 3.48-22.07 16.074-22.07 28.91 0 8.396 3.598 16.553 10.075 22.431-.6 2.519-.96 5.038-.96 7.556 0 17.154 13.915 29.989 29.99 29.989 3.238 0 6.357-.479 9.476-1.559 5.397 5.278 12.835 8.637 20.992 8.637Z"/></svg>',
      cursor: '<svg width="21" height="21" viewBox="0 0 24 24" fill="#14120B" role="img" aria-label="Cursor" xmlns="http://www.w3.org/2000/svg"><path d="M11.503.131 1.891 5.678a.84.84 0 0 0-.42.726v11.188c0 .3.162.575.42.724l9.609 5.55a1 1 0 0 0 .998 0l9.61-5.55a.84.84 0 0 0 .42-.724V6.404a.84.84 0 0 0-.42-.726L12.497.131a1.01 1.01 0 0 0-.996 0M2.657 6.338h18.55c.263 0 .43.287.297.515L12.23 22.918c-.062.107-.229.064-.229-.06V12.335a.59.59 0 0 0-.295-.51l-9.11-5.257c-.109-.063-.064-.23.061-.23"/></svg>',
      windsurf: '<svg width="22" height="22" viewBox="0 0 24 24" fill="#0B100F" role="img" aria-label="Windsurf" xmlns="http://www.w3.org/2000/svg"><path d="M23.55 5.067c-1.2038-.002-2.1806.973-2.1806 2.1765v4.8676c0 .972-.8035 1.7594-1.7597 1.7594-.568 0-1.1352-.286-1.4718-.7659l-4.9713-7.1003c-.4125-.5896-1.0837-.941-1.8103-.941-1.1334 0-2.1533.9635-2.1533 2.153v4.8957c0 .972-.7969 1.7594-1.7596 1.7594-.57 0-1.1363-.286-1.4728-.7658L.4076 5.1598C.2822 4.9798 0 5.0688 0 5.2882v4.2452c0 .2147.0656.4228.1884.599l5.4748 7.8183c.3234.462.8006.8052 1.3509.9298 1.3771.313 2.6446-.747 2.6446-2.0977v-4.893c0-.972.7875-1.7593 1.7596-1.7593h.003a1.798 1.798 0 0 1 1.4718.7658l4.9723 7.0994c.4135.5905 1.05.941 1.8093.941 1.1587 0 2.1515-.9645 2.1515-2.153v-4.8948c0-.972.7875-1.7594 1.7596-1.7594h.194a.22.22 0 0 0 .2204-.2202v-4.622a.22.22 0 0 0-.2203-.2203Z"/></svg>',
      opencode: '<svg width="22" height="22" viewBox="0 0 512 512" fill="none" role="img" aria-label="OpenCode" xmlns="http://www.w3.org/2000/svg"><rect width="512" height="512" rx="96" fill="#131010"/><path d="M320 224V352H192V224H320Z" fill="#5A5858"/><path fill-rule="evenodd" clip-rule="evenodd" d="M384 416H128V96H384V416ZM320 160H192V352H320V160Z" fill="#FFFFFF"/></svg>',
      "gemini-cli": '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" role="img" aria-label="Gemini CLI" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="gem_grad" x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse"><stop stop-color="#1C7CF7"/><stop offset="0.55" stop-color="#8B6CE8"/><stop offset="1" stop-color="#D96570"/></linearGradient></defs><path fill="url(#gem_grad)" d="M11.04 19.32Q12 21.51 12 24q0-2.49.93-4.68.96-2.19 2.58-3.81t3.81-2.55Q21.51 12 24 12q-2.49 0-4.68-.93a12.3 12.3 0 0 1-3.81-2.58 12.3 12.3 0 0 1-2.58-3.81Q12 2.49 12 0q0 2.49-.96 4.68-.93 2.19-2.55 3.81a12.3 12.3 0 0 1-3.81 2.58Q2.49 12 0 12q2.49 0 4.68.96 2.19.93 3.81 2.55t2.55 3.81"/></svg>',
      vscode: '<svg width="21" height="21" viewBox="0 0 128 128" fill="none" role="img" aria-label="VS Code" xmlns="http://www.w3.org/2000/svg"><mask id="vsc_m" width="128" height="128" x="0" y="0" maskUnits="userSpaceOnUse" style="mask-type:alpha"><path fill="#fff" fill-rule="evenodd" d="M90.767 127.126a7.968 7.968 0 0 0 6.35-.244l26.353-12.681a8 8 0 0 0 4.53-7.209V21.009a8 8 0 0 0-4.53-7.21L97.117 1.12a7.97 7.97 0 0 0-9.093 1.548l-50.45 46.026L15.6 32.013a5.328 5.328 0 0 0-6.807.302l-7.048 6.411a5.335 5.335 0 0 0-.006 7.888L20.796 64 1.74 81.387a5.336 5.336 0 0 0 .006 7.887l7.048 6.411a5.327 5.327 0 0 0 6.807.303l21.974-16.68 50.45 46.025a7.96 7.96 0 0 0 2.743 1.793Zm5.252-92.183L57.74 64l38.28 29.058V34.943Z" clip-rule="evenodd"/></mask><g mask="url(#vsc_m)"><path fill="#0065A9" d="M123.471 13.82 97.097 1.12A7.973 7.973 0 0 0 88 2.668L1.662 81.387a5.333 5.333 0 0 0 .006 7.887l7.052 6.411a5.333 5.333 0 0 0 6.811.303l103.971-78.875c3.488-2.646 8.498-.158 8.498 4.22v-.306a8.001 8.001 0 0 0-4.529-7.208Z"/><path fill="#007ACC" d="m123.471 114.181-26.374 12.698A7.973 7.973 0 0 1 88 125.333L1.662 46.613a5.333 5.333 0 0 1 .006-7.887l7.052-6.411a5.333 5.333 0 0 1 6.811-.303l103.971 78.874c3.488 2.647 8.498.159 8.498-4.219v.306a8.001 8.001 0 0 1-4.529 7.208Z"/><path fill="#1F9CF0" d="M97.098 126.882A7.977 7.977 0 0 1 88 125.333c2.952 2.952 8 .861 8-3.314V5.98c0-4.175-5.048-6.266-8-3.313a7.977 7.977 0 0 1 9.098-1.549L123.467 13.8A8 8 0 0 1 128 21.01v85.982a8 8 0 0 1-4.533 7.21l-26.369 12.681Z"/></g></svg>',
      zed: '<svg width="21" height="21" viewBox="0 0 24 24" fill="#084CCF" role="img" aria-label="Zed" xmlns="http://www.w3.org/2000/svg"><path d="M2.25 1.5a.75.75 0 0 0-.75.75v16.5H0V2.25A2.25 2.25 0 0 1 2.25 0h20.095c1.002 0 1.504 1.212.795 1.92L10.764 14.298h3.486V12.75h1.5v1.922a1.125 1.125 0 0 1-1.125 1.125H9.264l-2.578 2.578h11.689V9h1.5v9.375a1.5 1.5 0 0 1-1.5 1.5H5.185L2.562 22.5H21.75a.75.75 0 0 0 .75-.75V5.25H24v16.5A2.25 2.25 0 0 1 21.75 24H1.655C.653 24 .151 22.788.86 22.08L13.19 9.75H9.75v1.5h-1.5V9.375A1.125 1.125 0 0 1 9.375 8.25h5.314l2.625-2.625H5.625V15h-1.5V5.625a1.5 1.5 0 0 1 1.5-1.5h13.19L21.438 1.5z"/></svg>',
      lmstudio: '<svg width="21" height="21" viewBox="0 0 24 24" fill="#0B1320" role="img" aria-label="LM Studio" xmlns="http://www.w3.org/2000/svg"><path d="M14.025 0c3.492 0 5.237 0 6.571.68a6.24 6.24 0 0 1 2.725 2.724C24 4.738 24 6.484 24 9.975v4.05c0 3.492 0 5.237-.68 6.571a6.24 6.24 0 0 1-2.724 2.725c-1.334.679-3.08.679-6.571.679h-4.05c-3.492 0-5.237 0-6.571-.68A6.24 6.24 0 0 1 .68 20.597C0 19.262 0 17.516 0 14.025v-4.05c0-3.492 0-5.237.68-6.571A6.23 6.23 0 0 1 3.404.68C4.738 0 6.484 0 9.975 0zM7.688 16.313a1.313 1.313 0 0 0 0 2.625h11.625a1.313 1.313 0 0 0 0-2.625zm-3-3.75a1.313 1.313 0 0 0 0 2.624h11.625a1.313 1.313 0 0 0 0-2.624zm3-3.75a1.313 1.313 0 0 0 0 2.624h11.625a1.313 1.313 0 0 0 0-2.624zm-3-3.75a1.313 1.313 0 0 0 0 2.625h11.625a1.313 1.313 0 0 0 0-2.625z"/></svg>',
      raycast: '<svg width="21" height="21" viewBox="0 0 24 24" fill="#FF6363" role="img" aria-label="Raycast" xmlns="http://www.w3.org/2000/svg"><path d="M6.004 15.492v2.504L0 11.992l1.258-1.249Zm2.504 2.504H6.004L12.008 24l1.253-1.253zm14.24-4.747L24 11.997 12.003 0 10.75 1.251 15.491 6h-2.865L9.317 2.692 8.065 3.944l2.06 2.06H8.691v9.31H18v-1.432l2.06 2.06 1.252-1.252-3.312-3.32V8.506ZM6.63 5.372 5.38 6.625l1.342 1.343 1.251-1.253Zm10.655 10.655-1.247 1.251 1.342 1.343 1.253-1.251zM3.944 8.059 2.692 9.31l3.312 3.314v-2.506zm9.936 9.937h-2.504l3.314 3.312 1.25-1.252z"/></svg>',
      warp: '<svg width="21" height="21" viewBox="0 0 24 24" fill="#01A4FF" role="img" aria-label="Warp" xmlns="http://www.w3.org/2000/svg"><path d="M12.035 2.723h9.253A2.712 2.712 0 0 1 24 5.435v10.529a2.712 2.712 0 0 1-2.712 2.713H8.047Zm-1.681 2.6L6.766 19.677h5.598l-.399 1.6H2.712A2.712 2.712 0 0 1 0 18.565V8.036a2.712 2.712 0 0 1 2.712-2.712Z"/></svg>',
      cline: '<svg width="21" height="21" viewBox="0 0 24 24" fill="#18181B" role="img" aria-label="Cline" xmlns="http://www.w3.org/2000/svg"><path d="m23.365 13.556-1.442-2.895V8.994c0-2.764-2.218-5.002-4.954-5.002h-2.464c.178-.367.276-.779.276-1.213A2.77 2.77 0 0 0 12.018 0a2.77 2.77 0 0 0-2.763 2.779c0 .434.098.846.276 1.213H7.067c-2.736 0-4.954 2.238-4.954 5.002v1.667L.64 13.549c-.149.29-.149.636 0 .927l1.472 2.855v1.667C2.113 21.762 4.33 24 7.067 24h9.902c2.736 0 4.954-2.238 4.954-5.002V17.33l1.44-2.865c.143-.286.143-.622.002-.91m-12.854 2.36a2.27 2.27 0 0 1-2.261 2.273 2.27 2.27 0 0 1-2.261-2.273v-4.042A2.27 2.27 0 0 1 8.249 9.6a2.267 2.267 0 0 1 2.262 2.274zm7.285 0a2.27 2.27 0 0 1-2.26 2.273 2.27 2.27 0 0 1-2.262-2.273v-4.042A2.267 2.267 0 0 1 15.535 9.6a2.267 2.267 0 0 1 2.261 2.274z"/></svg>',
      perplexity: '<svg width="21" height="21" viewBox="0 0 24 24" fill="#1FB8CD" role="img" aria-label="Perplexity" xmlns="http://www.w3.org/2000/svg"><path d="M22.3977 7.0896h-2.3106V.0676l-7.5094 6.3542V.1577h-1.1554v6.1966L4.4904 0v7.0896H1.6023v10.3976h2.8882V24l6.932-6.3591v6.2005h1.1554v-6.0469l6.9318 6.1807v-6.4879h2.8882V7.0896zm-3.4657-4.531v4.531h-5.355l5.355-4.531zm-13.2862.0676 4.8691 4.4634H5.6458V2.6262zM2.7576 16.332V8.245h7.8476l-6.1149 6.1147v1.9723H2.7576zm2.8882 5.0404v-3.8852h.0001v-2.6488l5.7763-5.7764v7.0111l-5.7764 5.2993zm12.7086.0248-5.7766-5.1509V9.0618l5.7766 5.7766v6.5588zm2.8882-5.0652h-1.733v-1.9723L13.3948 8.245h7.8478v8.087z"/></svg>',
      fallback: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#0B1320" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="16" height="16" rx="4"/><path d="M9 12h6M12 9v6"/></svg>',
    };

    const CCY_COLORS = ["#FFFFFF", "#A1A1AA", "#71717A", "#52525B", "#D4D4D8", "#3F3F46"];

    function renderState() {
      if (!appState) return;
      const { config, enableBankingApp, enableBankingError, entities = [], connections, overview, clients, mcpSnippet } = appState;
      const base = config.baseCurrency || "RON";
      const byEntity = overview.byEntity || [];
      const entityMap = new Map(entities.map((e) => [e.id, e]));

      // Top bar summary (global across all entities)
      const totalAccCount = byEntity.length > 0
        ? byEntity.reduce((s, e) => s + (e.accountCount || 0), 0)
        : overview.accounts.length;
      const totalNetWorth = byEntity.length > 0
        ? byEntity.reduce((s, e) => s + (e.netWorthBase || 0), 0)
        : overview.netWorthBase;
      $("topCount").textContent = totalAccCount + (totalAccCount === 1 ? " acct" : " accts");
      $("topTotal").textContent = fmtNum(totalNetWorth, base);
      syncHeaderContext();

      // Step checkmarks
      document.querySelector('[data-step="key"]')?.classList.toggle("done", Boolean(enableBankingApp && enableBankingApp.active));
      document.querySelector('[data-step="banks"]')?.classList.toggle("done", connections.length > 0);
      document.querySelector('[data-step="clients"]')?.classList.toggle(
        "done",
        clients.some((c) => c.installed) || Boolean(appState.gateway && appState.gateway.activeTokenCount > 0)
      );

      // Uncategorized nav badge
      const globalUncat = Number(appState.globalUncategorizedCount || 0);
      const uncatBadge = $("navUncatBadge");
      if (uncatBadge) {
        uncatBadge.textContent = String(globalUncat);
        uncatBadge.classList.toggle("hidden", globalUncat <= 0);
      }

      renderSetupGuide();
      onbSync();

      // Auto-sync status card & topbar pill
      renderAutoSync(appState.autosync);
      renderGateway(appState.gateway, entities);

      // Sync entity dropdowns on Screen 2 (Open Banking & CSV)
      const entityOptionsHtml = entities.map((e) => {
        const meta = [e.country, e.kind === "business" ? "Business" : null].filter(Boolean).join(" · ");
        return '<option value="' + escapeHtml(e.id) + '">' + escapeHtml(e.name) + (meta ? " (" + escapeHtml(meta) + ")" : "") + '</option>';
      }).join("");
      ["bankEntitySelect", "csvEntitySelect"].forEach((selId) => {
        const el = $(selId);
        if (!el) return;
        const prev = el.value || "personal";
        el.innerHTML = entityOptionsHtml || '<option value="personal">Personal</option>';
        el.value = entityMap.has(prev) ? prev : "personal";
      });

      // Step 1: Key & Settings (ensure custom BASE_CURRENCY option is always selectable)
      const baseSel = $("baseCurrency");
      if (!Array.from(baseSel.options).some((o) => o.value === base)) {
        const opt = document.createElement("option");
        opt.value = base;
        opt.textContent = base;
        baseSel.appendChild(opt);
      }
      baseSel.value = base;
      const defaultGhRedirect = "https://razvangirgiz.github.io/bilan/callback.html";
      const localTlsRedirect = "https://localhost:8787/callback";
      const curRedirect = config.redirectUri || defaultGhRedirect;
      $("appIdInput").value = config.appId || "";
      $("redirectUriInput").value = curRedirect;
      $("guideRedirectVal").textContent = curRedirect;
      $("onbRedirect").textContent = curRedirect;

      const usingGhPages = curRedirect.startsWith(defaultGhRedirect);
      $("altRedirectLabel").textContent = usingGhPages
        ? "Offline alternative (self-signed local TLS on 127.0.0.1:8787)"
        : "Zero-warning public redirect (GitHub Pages, relays back to local 127.0.0.1)";
      $("altRedirectVal").textContent = usingGhPages ? localTlsRedirect : defaultGhRedirect;

      const pill = $("keyStatusPill");
      const dot = $("keyStatusDot");
      const text = $("keyStatusText");
      const actionBtn = $("stripActionBtn");
      const actionLbl = $("stripActionLabel");

      if (enableBankingApp && enableBankingApp.active) {
        pill.className = "status-pill ok";
        dot.className = "dot ok";
        text.textContent = "Ready";
        $("stripTitle").textContent = "Ready · " + enableBankingApp.name;
        $("stripSub").textContent = (enableBankingApp.services || ["AIS"]).join(", ") + " read-only" + (config.autoCallbackActive ? " · Auto-callback active" : "");
        $("dropzoneTitle").textContent = "enable-banking.pem loaded";
        $("dropzoneSub").textContent = "Drop another .pem to replace";
        actionBtn.href = "https://enablebanking.com/cp/";
        actionLbl.textContent = "Control Panel";
        actionBtn.className = "btn btn-sm";
        $("keyStrip").classList.remove("hidden");
        $("keyLead").textContent = "Your key works. bilan reads your banks through Enable Banking with it; the file stays on this computer.";
        if (guideFor !== "ready") { guideFor = "ready"; $("ebGuide").open = false; }
      } else if (enableBankingApp && !enableBankingApp.active) {
        pill.className = "status-pill warn";
        dot.className = "dot warn";
        text.textContent = "Inactive";
        $("stripTitle").textContent = "Inactive · " + enableBankingApp.name;
        $("stripSub").textContent = "Enable Banking still shows it as Inactive. Press Activate by linking accounts there, then come back.";
        actionBtn.href = "https://enablebanking.com/cp/";
        actionLbl.textContent = "Activate";
        actionBtn.className = "btn btn-cobalt";
        $("keyStrip").classList.remove("hidden");
        if (guideFor !== "todo") { guideFor = "todo"; $("ebGuide").open = true; }
      } else if (enableBankingError) {
        pill.className = "status-pill err";
        dot.className = "dot err";
        text.textContent = "Error";
        $("stripTitle").textContent = "Key error";
        $("stripSub").textContent = enableBankingError;
        actionBtn.href = "https://enablebanking.com/cp/";
        actionLbl.textContent = "Control Panel";
        actionBtn.className = "btn btn-sm";
        $("keyStrip").classList.remove("hidden");
        if (guideFor !== "todo") { guideFor = "todo"; $("ebGuide").open = true; }
      } else {
        pill.className = "status-pill warn";
        dot.className = "dot warn";
        text.textContent = "No key yet";
        $("stripTitle").textContent = "No key yet";
        $("stripSub").textContent = "Follow the steps below";
        actionBtn.href = "https://enablebanking.com/sign-in/";
        actionLbl.textContent = "Open Enable Banking";
        actionBtn.className = "btn btn-cobalt";
        $("keyStrip").classList.add("hidden");
        if (guideFor !== "todo") { guideFor = "todo"; $("ebGuide").open = true; }
      }

      if (enableBankingApp && Array.isArray(enableBankingApp.countries) && enableBankingApp.countries.length > 0) {
        const sel = $("countrySelect");
        const prev = sel.value || "RO";
        const sorted = [...enableBankingApp.countries].sort();
        sel.innerHTML = sorted.map((c) => '<option value="' + escapeHtml(c) + '">' + escapeHtml(c) + '</option>').join("");
        sel.value = sorted.includes(prev) ? prev : sorted[0];
      }

      // Step 2: Connected banks table
      const buildEntitySelect = (attrName, targetId, currentEntityId, color) => {
        const opts = entities.map((e) =>
          '<option value="' + escapeHtml(e.id) + '"' + (e.id === currentEntityId ? " selected" : "") + '>' + escapeHtml(e.name) + '</option>'
        ).join("");
        return '<div class="entity-cell">' +
          '<span class="entity-dot" style="background:' + escapeHtml(color || "#71717A") + '"></span>' +
          '<select class="entity-select" ' + attrName + '="' + escapeHtml(targetId) + '" aria-label="Linked entity">' + opts + '</select>' +
        '</div>';
      };

      const connSub = $("connectedSubLabel");
      if (connSub) {
        connSub.textContent = connections.length === 0
          ? "Read-only institutions"
          : connections.length + (connections.length === 1 ? " active institution · strictly read-only" : " active institutions · strictly read-only");
      }
      const connBody = $("connectionsTbody");
      if (connections.length === 0) {
        connBody.innerHTML = '<tr><td colspan="6" class="body-sm">No banks connected yet.</td></tr>';
      } else {
        connBody.innerHTML = connections.map((c) => {
          const st = statusMeta(c.status);
          const exp = c.consentValidUntil ? c.consentValidUntil.slice(0, 10) : "Local";
          const synced = fmtRelative(c.lastSyncedAt);
          return '<tr' + (c.lastError ? ' title="' + escapeHtml(c.lastError) + '"' : '') + '>' +
            '<td><div class="bank-cell">' + renderBankLogo(c.bankName, c.country, null, "sm") + '<span class="title-md">' + escapeHtml(c.bankName) + ' <span class="label-sm">' + escapeHtml(c.country) + '</span></span></div></td>' +
            '<td>' + buildEntitySelect("data-assign-conn", c.id, c.defaultEntityId || "personal", c.defaultEntityColor) + '</td>' +
            '<td><span class="status-pill ' + st.cls + '"><span class="dot ' + st.cls + '"></span><span>' + escapeHtml(st.label) + '</span></span></td>' +
            '<td class="num body-sm tabular" style="color:var(--ink)">' + escapeHtml(exp) + '</td>' +
            '<td class="num body-sm tabular col-hide-sm">' + escapeHtml(synced) + '</td>' +
            '<td class="num"><button type="button" class="btn btn-sm" data-del-conn="' + escapeHtml(c.id) + '" data-del-conn-name="' + escapeHtml(c.bankName) + '" style="color:var(--muted-ink)" title="Disconnect ' + escapeHtml(c.bankName) + '">Disconnect</button></td>' +
          '</tr>';
        }).join("");

        connBody.querySelectorAll("[data-assign-conn]").forEach((sel) => {
          sel.addEventListener("change", async () => {
            sel.disabled = true;
            try {
              const res = await api("POST", "/api/accounts/assign", {
                connectionId: sel.dataset.assignConn,
                entityId: sel.value,
                applyToAccounts: true,
              });
              showToast("Bank linked", "Moved to " + res.entityName + " (" + res.accountsUpdated + " accounts)", "ok");
              await refreshStatus();
            } catch (e) {
              showToast("Link failed", e.message, "err");
              await refreshStatus();
            }
          });
        });

        connBody.querySelectorAll("[data-del-conn]").forEach((btn) => {
          bindTwoClickConfirm(btn, "Confirm?", async () => {
            btn.disabled = true;
            try {
              const res = await api("POST", "/api/connections/delete", {
                connectionId: btn.dataset.delConn,
              });
              showToast(
                (res.bankName || btn.dataset.delConnName || "Bank") + " disconnected",
                res.accountsRemoved + " account(s) removed",
                "info"
              );
              await refreshStatus();
              if (activeStep === "transactions") await loadTransactions(true);
              if (activeStep === "reports") await loadReports();
            } catch (e) {
              showToast("Disconnect failed", e.message, "err");
              btn.disabled = false;
            }
          });
        });
      }

      // Step 3: AI Apps (Installed & Detected first, rest cleanly expandable)
      const renderClientRow = (c) => {
        const statusHtml = c.installed
          ? '<span style="display:inline-flex;align-items:center;gap:6px;margin-top:2px"><span class="dot ok"></span><span class="label-sm" style="color:var(--success-ink)">Installed</span></span>'
          : c.detected
            ? '<span style="display:inline-flex;align-items:center;gap:6px;margin-top:2px"><span class="dot cobalt"></span><span class="label-sm" style="color:var(--swiss-cobalt)">Detected</span></span>'
            : '<span class="label-sm" style="display:block;margin-top:2px">Not found</span>';

        const btnHtml = c.installed
          ? '<button class="btn btn-sm" type="button" data-uninstall-client="' + c.id + '">Remove</button>'
          : '<button class="btn btn-sm btn-obsidian" type="button" data-install-client="' + c.id + '">Install</button>';

        return '<div class="client-row">' +
          '<div style="display:flex;align-items:center;gap:12px" title="' + escapeHtml(c.configPath) + '">' +
            '<div class="client-icon">' + (CLIENT_SVGS[c.id] || CLIENT_SVGS.fallback) + '</div>' +
            '<div><div class="title-md">' + escapeHtml(c.name) + '</div>' + statusHtml + '</div>' +
          '</div>' +
          btnHtml +
        '</div>';
      };

      const activeClients = clients
        .filter((c) => c.installed || c.detected)
        .sort((a, b) => Number(b.installed) - Number(a.installed));
      const otherClients = clients.filter((c) => !c.installed && !c.detected);

      const primaryList = activeClients.length > 0 ? activeClients : clients;
      const secondaryList = activeClients.length > 0 ? otherClients : [];

      let clientsHtml = primaryList.map(renderClientRow).join("");
      if (secondaryList.length > 0) {
        const namesPreview = secondaryList.map((c) => c.name).join(", ");
        clientsHtml +=
          '<details class="more-clients" id="moreClientsDetails"' + (moreClientsOpen ? " open" : "") + '>' +
            '<summary>' +
              '<span style="display:flex;align-items:center;gap:10px;min-width:0">' +
                '<span style="white-space:nowrap">More supported apps</span>' +
                '<span class="more-count">' + secondaryList.length + '</span>' +
                '<span class="more-preview col-hide-sm">' + escapeHtml(namesPreview) + '</span>' +
              '</span>' +
              uiIcon("expand_more", "chev") +
            '</summary>' +
            secondaryList.map(renderClientRow).join("") +
          '</details>';
      }
      $("clientsList").innerHTML = clientsHtml;
      const moreEl = $("moreClientsDetails");
      if (moreEl) {
        moreEl.addEventListener("toggle", () => { moreClientsOpen = moreEl.open; });
      }

      document.querySelectorAll("[data-install-client]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          btn.disabled = true;
          try {
            await api("POST", "/api/clients/install", { clientId: btn.dataset.installClient });
            showToast("Installed", "Restart or refresh your AI app", "ok");
            await refreshStatus();
          } catch (e) {
            showToast("Install failed", e.message, "err");
            btn.disabled = false;
          }
        });
      });

      document.querySelectorAll("[data-uninstall-client]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          btn.disabled = true;
          try {
            await api("POST", "/api/clients/uninstall", { clientId: btn.dataset.uninstallClient });
            showToast("Removed", "MCP entry removed", "info");
            await refreshStatus();
          } catch (e) {
            showToast("Remove failed", e.message, "err");
            btn.disabled = false;
          }
        });
      });

      $("mcpSnippet").textContent = JSON.stringify(mcpSnippet, null, 2);

      // Step 4: Entity Scope Filter Bar
      const businesses = entities.filter((e) => e.kind === "business");
      const allCount = totalAccCount;
      const bizCount = businesses.reduce((s, e) => s + (e.accountCount || 0), 0);

      // Guard if previously selected entity was deleted
      if (selectedEntityFilter !== "all" && selectedEntityFilter !== "business" && !entityMap.has(selectedEntityFilter)) {
        selectedEntityFilter = "all";
      }

      const pills = [];
      pills.push(
        '<button type="button" role="tab" aria-selected="' + (selectedEntityFilter === "all" ? "true" : "false") + '" class="entity-pill' + (selectedEntityFilter === "all" ? " active" : "") + '" data-entity-scope="all">' +
          '<span>All</span><span class="ep-cnt tabular">' + allCount + '</span>' +
        '</button>'
      );
      if (businesses.length >= 2) {
        pills.push(
          '<button type="button" role="tab" aria-selected="' + (selectedEntityFilter === "business" ? "true" : "false") + '" class="entity-pill' + (selectedEntityFilter === "business" ? " active" : "") + '" data-entity-scope="business">' +
            '<span class="entity-dot" style="background:#3F3F46"></span>' +
            '<span>All business</span><span class="ep-cnt tabular">' + bizCount + '</span>' +
          '</button>'
        );
      }
      for (const e of entities) {
        const isActive = selectedEntityFilter === e.id;
        const tipParts = [e.country ? "Country: " + e.country : null, e.taxId ? "Tax ID: " + e.taxId : null, e.notes ? e.notes : null].filter(Boolean);
        pills.push(
          '<button type="button" role="tab" aria-selected="' + (isActive ? "true" : "false") + '" class="entity-pill' + (isActive ? " active" : "") + '" data-entity-scope="' + escapeHtml(e.id) + '"' + (tipParts.length ? ' title="' + escapeHtml(tipParts.join(" · ")) + '"' : "") + '>' +
            '<span class="entity-dot" style="background:' + escapeHtml(e.color) + '"></span>' +
            '<span>' + escapeHtml(e.name) + '</span>' +
            (e.country ? '<span class="ep-cc">' + escapeHtml(e.country) + '</span>' : '') +
            '<span class="ep-cnt tabular">' + (e.accountCount || 0) + '</span>' +
          '</button>'
        );
      }
      pills.push(
        '<button type="button" class="entity-pill entity-pill-add" id="openEntityComposerBtn">' +
          uiIcon("add", "", "font-size:15px") +
          '<span>New business</span>' +
        '</button>'
      );
      const activeEntity = entityMap.get(selectedEntityFilter);
      if (activeEntity) {
        pills.push(
          '<span style="margin-left:auto;display:inline-flex;align-items:center;gap:6px">' +
            '<button type="button" class="btn btn-sm" id="editActiveEntityBtn" title="Edit name, country, AI context &amp; linked accounts">' +
              uiIcon("edit") +
              '<span>Edit</span>' +
            '</button>' +
            (!activeEntity.isDefault
              ? '<button type="button" class="btn btn-sm" id="deleteActiveEntityBtn" title="Delete ' + escapeHtml(activeEntity.name) + ' (accounts move to Personal)" style="color:var(--error-ink)">' +
                  uiIcon("delete") +
                  '<span>Delete</span>' +
                '</button>'
              : '') +
          '</span>'
        );
      }
      $("entityFilterBar").innerHTML = pills.join("");

      $("entityFilterBar").querySelectorAll("[data-entity-scope]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          selectedEntityFilter = btn.dataset.entityScope || "all";
          await refreshStatus();
        });
      });
      const openComposer = $("openEntityComposerBtn");
      if (openComposer) {
        openComposer.addEventListener("click", () => openEntityComposer(null));
      }
      const editEntityBtn = $("editActiveEntityBtn");
      if (editEntityBtn && activeEntity) {
        editEntityBtn.addEventListener("click", () => openEntityComposer(activeEntity));
      }
      const delEntityBtn = $("deleteActiveEntityBtn");
      if (delEntityBtn && activeEntity && !activeEntity.isDefault) {
        bindTwoClickConfirm(delEntityBtn, "Confirm delete?", async () => {
          delEntityBtn.disabled = true;
          try {
            const res = await api("POST", "/api/entities/delete", { id: activeEntity.id });
            selectedEntityFilter = "all";
            $("entityComposerForm").classList.remove("show");
            editingEntityId = null;
            showToast(
              activeEntity.name + " deleted",
              res.reassignedAccounts > 0 ? res.reassignedAccounts + " accounts moved to Personal" : "Workspace removed",
              "info"
            );
            await refreshStatus();
          } catch (e) {
            showToast("Delete failed", e.message, "err");
            delEntityBtn.disabled = false;
          }
        });
      }

      // Step 4: Accounts & Obsidian Balance Sheet
      const scopeLabel = overview.entityScope?.label || "All";
      const scopeMetaParts = [
        scopeLabel,
        activeEntity?.country || null,
        activeEntity?.taxId || null,
      ].filter(Boolean);
      $("ledgerScopeTag").textContent = scopeMetaParts.join(" · ");
      const ctxNoteEl = $("ledgerContextNote");
      if (activeEntity?.notes) {
        ctxNoteEl.classList.remove("hidden");
        $("ledgerContextText").textContent = activeEntity.notes;
      } else {
        ctxNoteEl.classList.add("hidden");
      }
      $("metricNetWorth").textContent = fmtNum(overview.netWorthBase, base);
      $("metricIncome").textContent = "+" + fmtNum(overview.currentMonth.incomeBase, base);
      $("metricExpenses").textContent = "-" + fmtNum(overview.currentMonth.expensesBase, base);

      const ccyEntries = Object.entries(overview.byCurrency || {})
        .filter(([, v]) => v.baseTotal !== null && Math.abs(v.baseTotal) > 0.01)
        .sort((a, b) => Math.abs(b[1].baseTotal) - Math.abs(a[1].baseTotal));
      const totalAbs = ccyEntries.reduce((s, [, v]) => s + Math.abs(v.baseTotal), 0);

      if (ccyEntries.length > 0 && totalAbs > 0) {
        $("ccySection").classList.add("show");
        $("ccyBar").innerHTML = ccyEntries.map(([ccy, v], i) => {
          const pct = Math.max(2, (Math.abs(v.baseTotal) / totalAbs) * 100);
          return '<div class="ccy-seg" style="width:' + pct.toFixed(1) + '%;background:' + CCY_COLORS[i % CCY_COLORS.length] + '" title="' + escapeHtml(ccy) + '"></div>';
        }).join("");
        $("ccyLegend").innerHTML = ccyEntries.map(([ccy, v], i) => {
          const pct = Math.round((Math.abs(v.baseTotal) / totalAbs) * 100);
          return '<span class="ccy-item"><span class="ccy-dot" style="background:' + CCY_COLORS[i % CCY_COLORS.length] + '"></span><span>' + escapeHtml(ccy) + ' ' + pct + '%</span></span>';
        }).join("");
      } else {
        $("ccySection").classList.remove("show");
      }

      const splitEl = $("entitySplitBar");
      const populatedEntities = byEntity.filter((e) => e.accountCount > 0);
      if ((selectedEntityFilter === "all" || selectedEntityFilter === "business") && entities.length > 1 && populatedEntities.length > 0) {
        const splitItems = selectedEntityFilter === "business"
          ? populatedEntities.filter((e) => e.kind === "business")
          : populatedEntities;
        if (splitItems.length > 0) {
          splitEl.classList.remove("hidden");
          splitEl.innerHTML = splitItems.map((e) =>
            '<span class="entity-split-item">' +
              '<span class="entity-dot" style="background:' + escapeHtml(e.color) + '"></span>' +
              '<span>' + escapeHtml(e.name) + '</span>' +
              '<span class="entity-split-val">' + fmtNumSafe(e.netWorthBase, base) + '</span>' +
            '</span>'
          ).join("");
        } else {
          splitEl.classList.add("hidden");
        }
      } else {
        splitEl.classList.add("hidden");
      }

      const roleSec = $("roleSplitSection");
      const roleRows = (overview.byRole || []).filter((r) => r.accountCount > 0);
      if (roleRows.length > 0 && (roleRows.length > 1 || Math.abs(Number(overview.netWorthBase || 0)) > 0.01)) {
        roleSec.classList.remove("hidden");
        roleSec.innerHTML = roleRows.map((r) =>
          '<button type="button" class="role-chip" data-jump-role="' + escapeHtml(r.role) + '">' +
            '<span class="role-chip-top"><span>' + escapeHtml(r.label) + '</span>' +
              (r.sharePct == null ? '' : '<span class="mono">' + r.sharePct + '%</span>') + '</span>' +
            '<span class="role-chip-val">' + fmtNumSafe(r.balanceBase, base) + '</span>' +
            '<span class="role-chip-meta">' + r.accountCount + (r.accountCount === 1 ? ' account' : ' accounts') + '</span>' +
          '</button>'
        ).join("");
        roleSec.querySelectorAll("[data-jump-role]").forEach((btn) => {
          btn.addEventListener("click", () => {
            accViewMode = "role";
            syncAccViewButtons();
            if (appState?.overview) {
              renderAccountsPanel(appState.overview, base, appState.entities || [], scopeLabel);
            }
          });
        });
      } else {
        roleSec.classList.add("hidden");
      }

      const accCurrencies = new Set(overview.accounts.map((a) => a.currency)).size;
      const bankCount = new Set(overview.accounts.map((a) => a.bankName)).size;
      $("accountsSummary").textContent = overview.accounts.length === 0
        ? ""
        : overview.accounts.length + (overview.accounts.length === 1 ? " account" : " accounts") +
          " · " + bankCount + (bankCount === 1 ? " bank" : " banks") +
          " · " + accCurrencies + (accCurrencies === 1 ? " ccy" : " ccys");
      renderAccountsPanel(overview, base, entities, scopeLabel);

      const hasMock = connections.some((c) => c.provider === "mock");
      const demoBtn = $("demoToggleBtn");
      demoBtn.classList.toggle("hidden", !hasMock);
      demoBtn.dataset.confirmArmed = "";
      demoBtn.classList.remove("btn-confirm");
      demoBtn.textContent = "Remove demo data";

      // Sync shared entity filter bars & dropdowns for Transactions and Reports
      renderSharedEntityBars(entities, businesses, allCount, bizCount);
      syncTxAccountOptions(overview.accounts || []);
      syncBudgetEntityOptions(entities);
    }

    const ACC_ROLE_CFG = {
      checking:   { short: "Checking",  group: "Checking & flow",      order: 1 },
      pocket:     { short: "Pocket",    group: "Pockets & bills",      order: 2 },
      savings:    { short: "Savings",   group: "Savings & vaults",     order: 3 },
      investment: { short: "Portfolio", group: "Portfolios & invest",  order: 4 },
      card:       { short: "Card",      group: "Cards",                order: 5 },
      loan:       { short: "Loan",      group: "Loans & debt",         order: 6 },
      other:      { short: "Other",     group: "Other",                order: 7 },
    };

    function syncAccViewButtons() {
      document.querySelectorAll("#accViewSeg [data-acc-view]").forEach((btn) => {
        const active = btn.dataset.accView === accViewMode;
        btn.classList.toggle("active", active);
        btn.setAttribute("aria-selected", active ? "true" : "false");
      });
    }

    function renderAccountRowHtml(a, base, nwAbs, entities, showBankLogo) {
      const roleInfo = ACC_ROLE_CFG[a.accountType] || ACC_ROLE_CFG.other;
      const isEditing = editingAccountId === a.id;
      const share = nwAbs > 0 && a.includeInNetWorth && a.balanceBase !== null && a.balanceBase !== undefined
        ? ((Number(a.balanceBase) / nwAbs) * 100).toFixed(1) + "%"
        : "-";
      const sameCcy = String(a.currency || "").toUpperCase() === String(base || "").toUpperCase();
      const subParts = [
        a.maskedAccount,
        a.currency,
        (a.txCount || 0) + " tx",
        showBankLogo ? a.bankName : null,
        !a.includeInNetWorth ? "excl. net worth" : null,
      ].filter(Boolean);

      const primaryBadge = a.isPrimary
        ? '<span class="acc-role-pill primary">Primary hub</span>'
        : (a.isSuggestedPrimary && a.accountType === "checking"
            ? '<button type="button" class="acc-pin-btn" data-pin-primary="' + escapeHtml(a.id) + '" title="Pin as main cashflow hub">Set primary</button>'
            : "");

      const rolePill = '<span class="acc-role-pill ' + escapeHtml(a.accountType) + '">' + escapeHtml(roleInfo.short) + '</span>';
      const entityPill = entities.length > 1
        ? '<span class="acc-role-pill" title="Entity"><span class="entity-dot" style="background:' + escapeHtml(a.entityColor || "#71717A") + '"></span>' + escapeHtml(a.entityName || "Personal") + '</span>'
        : "";

      const baseLine = !sameCcy && a.balanceBase !== null && a.balanceBase !== undefined
        ? fmtNumSafe(a.balanceBase, base) + (share !== "-" ? " · " + share : "")
        : (share !== "-" ? share + " of net worth" : (a.isEmpty ? "idle" : ""));

      let drawerHtml = "";
      if (isEditing) {
        const roleOpts = [
          ["checking", "Checking (main flow)"],
          ["pocket", "Pocket / Bills"],
          ["savings", "Savings / Vault"],
          ["investment", "Portfolio / Invest"],
          ["card", "Credit / Card"],
          ["loan", "Loan / Debt"],
          ["other", "Other"],
        ].map(([val, lbl]) =>
          '<option value="' + val + '"' + (a.accountType === val ? " selected" : "") + '>' + lbl + '</option>'
        ).join("");
        const entOpts = entities.map((e) =>
          '<option value="' + escapeHtml(e.id) + '"' + (a.entityId === e.id ? " selected" : "") + '>' + escapeHtml(e.name) + '</option>'
        ).join("");

        drawerHtml =
          '<form class="acc-edit-drawer" data-acc-edit-form="' + escapeHtml(a.id) + '">' +
            '<div class="acc-edit-grid">' +
              '<label class="field">' +
                '<span class="label-sm">Display name</span>' +
                '<input type="text" name="alias" maxlength="80" required value="' + escapeHtml(a.alias) + '" />' +
              '</label>' +
              '<label class="field">' +
                '<span class="label-sm">Account role</span>' +
                '<select name="accountType">' + roleOpts + '</select>' +
              '</label>' +
              '<label class="field">' +
                '<span class="label-sm">Entity</span>' +
                '<select name="entityId">' + entOpts + '</select>' +
              '</label>' +
            '</div>' +
            '<label class="field">' +
              '<span class="label-sm">Purpose note (visible to you &amp; AI agents)</span>' +
              '<input type="text" name="notes" maxlength="300" placeholder="e.g. Main salary & daily flow, or Pocket for monthly bank loan..." value="' + escapeHtml(a.notes || "") + '" />' +
            '</label>' +
            '<div class="acc-edit-checks">' +
              '<label><input type="checkbox" name="isPrimary"' + (a.isPrimary ? " checked" : "") + ' /><span>Primary cashflow hub</span></label>' +
              '<label><input type="checkbox" name="includeInNetWorth"' + (a.includeInNetWorth ? " checked" : "") + ' /><span>Count in Net Worth</span></label>' +
              '<label><input type="checkbox" name="hidden" /><span>Hide account</span></label>' +
            '</div>' +
            '<div class="row-between" style="flex-wrap:wrap;gap:8px">' +
              '<button type="button" class="btn btn-sm" data-acc-view-tx="' + escapeHtml(a.id) + '">' + uiIcon("receipt_long", "", "font-size:14px") + '<span>View transactions</span></button>' +
              '<div style="display:flex;align-items:center;gap:8px">' +
                '<button type="button" class="btn btn-sm" data-acc-edit-cancel>Cancel</button>' +
                '<button type="submit" class="btn btn-sm btn-obsidian">Save changes</button>' +
              '</div>' +
            '</div>' +
          '</form>';
      }

      return '<div class="acc-row-wrap">' +
        '<div class="acc-row' + (a.isEmpty ? " is-empty" : "") + '">' +
          '<div class="acc-row-main">' +
            (showBankLogo ? renderBankLogo(a.bankName, "", null, "sm") : "") +
            '<div class="acc-row-info">' +
              '<div class="acc-name-line">' +
                '<span class="title-md">' + escapeHtml(a.alias) + '</span>' +
                primaryBadge +
                rolePill +
                entityPill +
              '</div>' +
              '<div class="acc-sub">' + escapeHtml(subParts.join(" · ")) + '</div>' +
              (a.notes ? '<div class="acc-note-txt">' + escapeHtml(a.notes) + '</div>' : "") +
            '</div>' +
          '</div>' +
          '<div class="acc-row-right">' +
            '<div class="acc-bal-col tabular">' +
              '<div class="acc-bal-native">' + fmtNumSafe(a.balance, a.currency) + '</div>' +
              (baseLine ? '<div class="acc-bal-base">' + escapeHtml(baseLine) + '</div>' : "") +
            '</div>' +
            '<button type="button" class="acc-icon-btn' + (isEditing ? " active" : "") + '" data-acc-edit-toggle="' + escapeHtml(a.id) + '" aria-label="Edit account settings" title="Configure role, hub & notes">' +
              uiIcon("edit") +
            '</button>' +
          '</div>' +
        '</div>' +
        drawerHtml +
      '</div>';
    }

    function renderAccountsPanel(overview, base, entities, scopeLabel) {
      syncAccViewButtons();
      const wrap = $("accountsGroupedList");
      const hiddenWrap = $("accountsHiddenWrap");
      const emptyBtn = $("accEmptyToggleBtn");
      const allVisible = overview.accounts || [];
      const hiddenAccounts = overview.hiddenAccounts || [];
      const nwAbs = Math.abs(Number(overview.netWorthBase || 0));

      const emptyCount = allVisible.filter((a) => a.isEmpty).length;
      const activeCount = allVisible.length - emptyCount;
      if (emptyCount > 0 && activeCount > 0) {
        emptyBtn.classList.remove("hidden");
        emptyBtn.textContent = showEmptyAccounts
          ? "Hide " + emptyCount + " empty"
          : "Show " + emptyCount + " empty";
      } else {
        emptyBtn.classList.add("hidden");
      }

      const list = (emptyCount > 0 && activeCount > 0 && !showEmptyAccounts)
        ? allVisible.filter((a) => !a.isEmpty)
        : allVisible;

      const sortAccounts = (arr) => arr.slice().sort((a, b) => {
        if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
        if (a.isSuggestedPrimary !== b.isSuggestedPrimary) return a.isSuggestedPrimary ? -1 : 1;
        const oa = (ACC_ROLE_CFG[a.accountType] || ACC_ROLE_CFG.other).order;
        const ob = (ACC_ROLE_CFG[b.accountType] || ACC_ROLE_CFG.other).order;
        if (oa !== ob) return oa - ob;
        const txDiff = (b.txCount || 0) - (a.txCount || 0);
        if (txDiff !== 0) return txDiff;
        return Math.abs(b.balanceBase || 0) - Math.abs(a.balanceBase || 0);
      });

      if (allVisible.length === 0) {
        const emptyMsg = selectedEntityFilter === "all"
          ? "No accounts yet."
          : "No accounts linked to " + escapeHtml(scopeLabel) + " yet. Link accounts from All or connect a bank.";
        wrap.innerHTML = '<div class="act-empty">' + emptyMsg + '</div>';
      } else if (accViewMode === "role") {
        const byRoleMap = new Map();
        for (const a of list) {
          const key = ACC_ROLE_CFG[a.accountType] ? a.accountType : "other";
          const g = byRoleMap.get(key) || [];
          g.push(a);
          byRoleMap.set(key, g);
        }
        const groups = Array.from(byRoleMap.entries()).sort((a, b) =>
          (ACC_ROLE_CFG[a[0]]?.order || 99) - (ACC_ROLE_CFG[b[0]]?.order || 99)
        );
        wrap.innerHTML = groups.map(([roleKey, items]) => {
          const meta = ACC_ROLE_CFG[roleKey] || ACC_ROLE_CFG.other;
          const subtotal = items.reduce((s, x) => s + (x.includeInNetWorth && x.balanceBase !== null ? Number(x.balanceBase) : 0), 0);
          const ccys = Array.from(new Set(items.map((x) => x.currency))).sort();
          const share = nwAbs > 0 ? ((subtotal / nwAbs) * 100).toFixed(1) + "%" : "-";
          return '<div class="acc-group">' +
            '<div class="acc-group-head">' +
              '<div class="acc-group-left">' +
                '<span class="acc-group-title">' + escapeHtml(meta.group) + '</span>' +
                '<span class="acc-ccy-list">' + ccys.map((c) => '<span class="acc-ccy-chip">' + escapeHtml(c) + '</span>').join("") + '</span>' +
              '</div>' +
              '<div class="acc-group-right tabular">' +
                '<span>' + items.length + (items.length === 1 ? ' acct' : ' accts') + '</span>' +
                '<span class="acc-group-total">' + fmtNumSafe(subtotal, base) + '</span>' +
                '<span class="mono">' + share + '</span>' +
              '</div>' +
            '</div>' +
            sortAccounts(items).map((a) => renderAccountRowHtml(a, base, nwAbs, entities, true)).join("") +
          '</div>';
        }).join("");
      } else {
        const byBankMap = new Map();
        for (const a of list) {
          const g = byBankMap.get(a.bankName) || [];
          g.push(a);
          byBankMap.set(a.bankName, g);
        }
        const groups = Array.from(byBankMap.entries()).sort((a, b) => {
          const ap = a[1].some((x) => x.isPrimary || x.isSuggestedPrimary);
          const bp = b[1].some((x) => x.isPrimary || x.isSuggestedPrimary);
          if (ap !== bp) return ap ? -1 : 1;
          const at = a[1].reduce((s, x) => s + Math.abs(x.balanceBase || 0), 0);
          const bt = b[1].reduce((s, x) => s + Math.abs(x.balanceBase || 0), 0);
          return bt - at;
        });

        wrap.innerHTML = groups.map(([bankName, items]) => {
          const subtotal = items.reduce((s, x) => s + (x.includeInNetWorth && x.balanceBase !== null ? Number(x.balanceBase) : 0), 0);
          const ccys = Array.from(new Set(items.map((x) => x.currency))).sort();
          const bucketCnt = items.filter((x) => x.accountType === "pocket" || x.accountType === "savings" || x.accountType === "loan" || x.accountType === "investment").length;
          const metaNote = items.length + (items.length === 1 ? " acct" : " accts") + (bucketCnt > 0 ? " · " + bucketCnt + " pockets/vaults" : "");
          return '<div class="acc-group">' +
            '<div class="acc-group-head">' +
              '<div class="acc-group-left">' +
                renderBankLogo(bankName, "", null, "sm") +
                '<span class="acc-group-title">' + escapeHtml(bankName) + '</span>' +
                '<span class="acc-ccy-list">' + ccys.map((c) => '<span class="acc-ccy-chip">' + escapeHtml(c) + '</span>').join("") + '</span>' +
              '</div>' +
              '<div class="acc-group-right tabular">' +
                '<span class="col-hide-sm">' + escapeHtml(metaNote) + '</span>' +
                '<span class="acc-group-total">' + fmtNumSafe(subtotal, base) + '</span>' +
              '</div>' +
            '</div>' +
            sortAccounts(items).map((a) => renderAccountRowHtml(a, base, nwAbs, entities, false)).join("") +
          '</div>';
        }).join("");
      }

      wrap.querySelectorAll("[data-pin-primary]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          btn.disabled = true;
          try {
            await api("POST", "/api/accounts/update", {
              accountId: btn.dataset.pinPrimary,
              isPrimary: true,
            });
            showToast("Primary hub pinned", "Main cashflow account marked", "ok");
            await refreshStatus();
          } catch (e) {
            showToast("Update failed", e.message, "err");
            btn.disabled = false;
          }
        });
      });

      wrap.querySelectorAll("[data-acc-edit-toggle]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const id = btn.dataset.accEditToggle;
          editingAccountId = editingAccountId === id ? null : id;
          renderAccountsPanel(overview, base, entities, scopeLabel);
        });
      });

      wrap.querySelectorAll("[data-acc-edit-cancel]").forEach((btn) => {
        btn.addEventListener("click", () => {
          editingAccountId = null;
          renderAccountsPanel(overview, base, entities, scopeLabel);
        });
      });

      wrap.querySelectorAll("[data-acc-view-tx]").forEach((btn) => {
        btn.addEventListener("click", () => {
          jumpToTransactions({ accountId: btn.dataset.accViewTx, includeTransfers: true });
        });
      });

      wrap.querySelectorAll("[data-acc-edit-form]").forEach((form) => {
        form.addEventListener("submit", async (e) => {
          e.preventDefault();
          const accountId = form.dataset.accEditForm;
          const submitBtn = form.querySelector('button[type="submit"]');
          if (submitBtn) submitBtn.disabled = true;
          try {
            const fd = new FormData(form);
            await api("POST", "/api/accounts/update", {
              accountId,
              alias: String(fd.get("alias") || "").trim(),
              accountType: String(fd.get("accountType") || "checking"),
              entityId: String(fd.get("entityId") || "personal"),
              notes: String(fd.get("notes") || "").trim() || null,
              isPrimary: form.querySelector('input[name="isPrimary"]')?.checked ?? false,
              includeInNetWorth: form.querySelector('input[name="includeInNetWorth"]')?.checked ?? true,
              hidden: form.querySelector('input[name="hidden"]')?.checked ?? false,
            });
            editingAccountId = null;
            showToast("Account saved", "Role, balance sheet & AI context updated", "ok");
            await refreshStatus();
          } catch (err) {
            showToast("Save failed", err.message, "err");
            if (submitBtn) submitBtn.disabled = false;
          }
        });
      });

      if (hiddenAccounts.length > 0) {
        hiddenWrap.classList.remove("hidden");
        hiddenWrap.innerHTML =
          '<button type="button" class="acc-hidden-toggle" id="toggleHiddenAccBtn">' +
            '<span>' + hiddenAccounts.length + (hiddenAccounts.length === 1 ? ' hidden account' : ' hidden accounts') + '</span>' +
            '<span>' + (showHiddenAccounts ? 'Hide list' : 'Show') + '</span>' +
          '</button>' +
          (showHiddenAccounts
            ? '<div class="acc-hidden-list">' + hiddenAccounts.map((h) =>
                '<div class="acc-row is-empty">' +
                  '<div class="acc-row-main">' +
                    renderBankLogo(h.bankName, "", null, "sm") +
                    '<div class="acc-row-info">' +
                      '<div class="acc-name-line"><span class="title-md">' + escapeHtml(h.alias) + '</span><span class="acc-role-pill">' + escapeHtml((ACC_ROLE_CFG[h.accountType] || ACC_ROLE_CFG.other).short) + '</span></div>' +
                      '<div class="acc-sub">' + escapeHtml(h.bankName + ' · ' + h.currency + ' · ' + (h.txCount || 0) + ' tx') + '</div>' +
                    '</div>' +
                  '</div>' +
                  '<div class="acc-row-right">' +
                    '<span class="acc-bal-base tabular">' + fmtNumSafe(h.balance, h.currency) + '</span>' +
                    '<button type="button" class="btn btn-sm" data-restore-account="' + escapeHtml(h.id) + '">Restore</button>' +
                  '</div>' +
                '</div>'
              ).join("") + '</div>'
            : "");
        $("toggleHiddenAccBtn")?.addEventListener("click", () => {
          showHiddenAccounts = !showHiddenAccounts;
          renderAccountsPanel(overview, base, entities, scopeLabel);
        });
        hiddenWrap.querySelectorAll("[data-restore-account]").forEach((btn) => {
          btn.addEventListener("click", async () => {
            btn.disabled = true;
            try {
              await api("POST", "/api/accounts/update", {
                accountId: btn.dataset.restoreAccount,
                hidden: false,
              });
              showToast("Account restored", "Visible in balance sheet & flows again", "ok");
              await refreshStatus();
            } catch (err) {
              showToast("Restore failed", err.message, "err");
              btn.disabled = false;
            }
          });
        });
      } else {
        hiddenWrap.classList.add("hidden");
        hiddenWrap.innerHTML = "";
      }
    }

    function renderSharedEntityBars(entities, businesses, allCount, bizCount) {
      const pills = [];
      pills.push(
        '<button type="button" role="tab" aria-selected="' + (selectedEntityFilter === "all" ? "true" : "false") + '" class="entity-pill' + (selectedEntityFilter === "all" ? " active" : "") + '" data-shared-entity="all">' +
          '<span>All</span><span class="ep-cnt tabular">' + allCount + '</span>' +
        '</button>'
      );
      if (businesses.length >= 2) {
        pills.push(
          '<button type="button" role="tab" aria-selected="' + (selectedEntityFilter === "business" ? "true" : "false") + '" class="entity-pill' + (selectedEntityFilter === "business" ? " active" : "") + '" data-shared-entity="business">' +
            '<span class="entity-dot" style="background:#3F3F46"></span>' +
            '<span>All business</span><span class="ep-cnt tabular">' + bizCount + '</span>' +
          '</button>'
        );
      }
      for (const e of entities) {
        const isActive = selectedEntityFilter === e.id;
        pills.push(
          '<button type="button" role="tab" aria-selected="' + (isActive ? "true" : "false") + '" class="entity-pill' + (isActive ? " active" : "") + '" data-shared-entity="' + escapeHtml(e.id) + '">' +
            '<span class="entity-dot" style="background:' + escapeHtml(e.color) + '"></span>' +
            '<span>' + escapeHtml(e.name) + '</span>' +
            (e.country ? '<span class="ep-cc">' + escapeHtml(e.country) + '</span>' : '') +
            '<span class="ep-cnt tabular">' + (e.accountCount || 0) + '</span>' +
          '</button>'
        );
      }
      const html = pills.join("");
      ["txEntityFilterBar", "repEntityFilterBar", "plEntityFilterBar"].forEach((barId) => {
        const bar = $(barId);
        if (!bar) return;
        bar.innerHTML = html;
        bar.querySelectorAll("[data-shared-entity]").forEach((btn) => {
          btn.addEventListener("click", async () => {
            selectedEntityFilter = btn.dataset.sharedEntity || "all";
            await refreshStatus();
            if (activeStep === "transactions") await loadTransactions(true);
            if (activeStep === "reports") await loadReports();
            if (activeStep === "planner") await loadPlanner();
          });
        });
      });
    }

    function syncTxAccountOptions(accounts) {
      const sel = $("txAccountFilter");
      if (!sel) return;
      const prev = sel.value;
      const opts = ['<option value="">All accounts</option>'].concat(
        accounts.map((a) =>
          '<option value="' + escapeHtml(a.id) + '">' + escapeHtml(a.alias) + ' (' + escapeHtml(a.currency) + ')</option>'
        )
      );
      sel.innerHTML = opts.join("");
      sel.value = accounts.some((a) => a.id === prev) ? prev : "";
    }

    function syncBudgetEntityOptions(entities) {
      ["newBudgetEntity", "newTokenEntity"].forEach((selId) => {
        const sel = $(selId);
        if (!sel) return;
        const prev = sel.value;
        const opts = ['<option value="">All entities</option>'].concat(
          entities.map((e) =>
            '<option value="' + escapeHtml(e.id) + '">' + escapeHtml(e.name) + (e.country ? ' (' + escapeHtml(e.country) + ')' : '') + '</option>'
          )
        );
        sel.innerHTML = opts.join("");
        sel.value = entities.some((e) => e.id === prev) ? prev : "";
      });
    }

    function renderGatewayReveal(gw) {
      const card = $("gwRevealCard");
      if (!card) return;
      if (!latestMintedSecret) {
        card.classList.add("hidden");
        return;
      }
      const url = gw?.activeMcpUrl || "http://127.0.0.1:8789/mcp";
      const bearer = "Bearer " + latestMintedSecret.plaintext;
      const snippet = {
        mcpServers: {
          bilan: {
            url,
            headers: {
              Authorization: bearer,
            },
          },
        },
      };
      $("gwRevealTitle").textContent = "API key ready for " + latestMintedSecret.name + " (copy now, shown once)";
      $("gwRevealSub").textContent =
        (latestMintedSecret.scope === "read_write" ? "Read + tag/rules/budgets" : "Read-only") +
        " · " + latestMintedSecret.entityLabel +
        " · Only SHA-256 hash is stored locally.";
      $("gwRevealUrl").textContent = url;
      $("gwRevealBearer").textContent = "Authorization: " + bearer;
      $("gwRevealJson").textContent = JSON.stringify(snippet, null, 2);
      card.classList.remove("hidden");
    }

    function renderGateway(gw, entities) {
      if (!gw) return;
      const tunnel = gw.tunnel || {};
      const tunnelLive = tunnel.state === "running" && Boolean(tunnel.mcpUrl);
      const pill = $("gwStatusPill");
      const dot = $("gwStatusDot");
      const txt = $("gwStatusText");
      if (tunnelLive) {
        pill.className = "status-pill ok";
        dot.className = "dot ok";
        txt.textContent = "HTTPS Tunnel Live";
      } else if (gw.running) {
        pill.className = "status-pill ok";
        dot.className = "dot ok";
        txt.textContent = "Local :" + gw.port;
      } else {
        pill.className = "status-pill neutral";
        dot.className = "dot muted";
        txt.textContent = "Stopped";
      }

      $("gwEndpointLabel").textContent = tunnelLive
        ? "Public HTTPS MCP endpoint (Cloudflare Tunnel)"
        : "Local MCP endpoint (127.0.0.1)";
      $("gwMcpUrlText").textContent = gw.activeMcpUrl || gw.localMcpUrl || "http://127.0.0.1:8789/mcp";
      $("gwIsolationText").textContent =
        "Isolated on 127.0.0.1:" + (gw.port || 8789) +
        ". Tunneling exposes only Bearer-authenticated MCP tools, never this Setup UI or .pem keys.";

      const toggleBtn = $("gwToggleBtn");
      toggleBtn.textContent = gw.running ? "Stop" : "Start gateway";
      toggleBtn.className = gw.running ? "btn btn-sm" : "btn btn-sm btn-obsidian";

      const tunnelBtn = $("gwTunnelBtn");
      if (!tunnel.cloudflaredInstalled) {
        tunnelBtn.disabled = true;
        tunnelBtn.className = "btn btn-sm";
        tunnelBtn.textContent = "Install cloudflared";
        tunnelBtn.title = "Run: brew install cloudflared";
      } else if (tunnelLive || tunnel.state === "running") {
        tunnelBtn.disabled = false;
        tunnelBtn.className = "btn btn-sm";
        tunnelBtn.textContent = "Stop HTTPS tunnel";
        tunnelBtn.title = "Close Cloudflare public tunnel";
      } else {
        tunnelBtn.disabled = false;
        tunnelBtn.className = "btn btn-sm btn-obsidian";
        tunnelBtn.textContent = "Start HTTPS tunnel";
        tunnelBtn.title = "Expose /mcp over instant HTTPS for cloud agents";
      }

      const errBox = $("gwTunnelError");
      if (tunnel.lastError) {
        errBox.textContent = tunnel.lastError;
        errBox.classList.remove("hidden");
      } else {
        errBox.classList.add("hidden");
      }

      renderGatewayReveal(gw);

      const tokens = gw.tokens || [];
      const tbody = $("gwTokensTbody");
      if (tokens.length === 0) {
        tbody.innerHTML = '<tr><td colspan="6" class="body-sm">No remote agent keys yet. Create one to connect Hark, Grokbot, ChatGPT, or custom apps.</td></tr>';
      } else {
        tbody.innerHTML = tokens.map((t) => {
          const scopeBadge = t.scope === "read_write"
            ? '<span class="scope-pill rw">Read + Write</span>'
            : '<span class="scope-pill">Read-only</span>';
          const activity = t.requestCount > 0
            ? t.requestCount + " req · " + fmtRelative(t.lastUsedAt)
            : (t.active ? "Unused" : "Revoked");
          const actionLabel = t.active ? "Revoke" : "Delete";
          const confirmLabel = t.active ? "Confirm revoke?" : "Confirm delete?";
          return '<tr class="' + (t.active ? "" : "revoked-row") + '">' +
            '<td><div class="title-md">' + escapeHtml(t.name) + (t.active ? "" : ' <span class="label-sm">(revoked)</span>') + '</div></td>' +
            '<td class="mono tabular" style="font-size:12px;color:var(--muted-ink)">' + escapeHtml(t.tokenPrefix) + '</td>' +
            '<td>' + scopeBadge + '</td>' +
            '<td class="body-sm col-hide-sm">' + escapeHtml(t.entityLabel || "All entities") + '</td>' +
            '<td class="num body-sm tabular col-hide-sm">' + escapeHtml(activity) + '</td>' +
            '<td class="num"><button type="button" class="btn btn-sm" data-revoke-token="' + escapeHtml(t.id) + '" data-revoke-confirm="' + confirmLabel + '" style="color:var(--muted-ink)">' + actionLabel + '</button></td>' +
          '</tr>';
        }).join("");

        tbody.querySelectorAll("[data-revoke-token]").forEach((btn) => {
          bindTwoClickConfirm(btn, btn.dataset.revokeConfirm || "Confirm?", async () => {
            btn.disabled = true;
            try {
              const res = await api("POST", "/api/gateway/tokens/revoke", { id: btn.dataset.revokeToken });
              if (appState) appState.gateway = res.gateway;
              renderGateway(res.gateway, appState?.entities || []);
              document.querySelector('[data-step="clients"]')?.classList.toggle(
                "done",
                (appState?.clients || []).some((c) => c.installed) || Boolean(res.gateway?.activeTokenCount > 0)
              );
              showToast("Key updated", "Remote access revoked immediately", "info");
            } catch (e) {
              showToast("Revoke failed", e.message, "err");
              btn.disabled = false;
            }
          });
        });
      }

      const logs = gw.auditLog || [];
      $("gwAuditSummaryLabel").textContent = "Recent remote calls (" + logs.length + ")";
      const auditBody = $("gwAuditTbody");
      if (logs.length === 0) {
        auditBody.innerHTML = '<tr><td colspan="5" class="body-sm">No remote calls recorded yet.</td></tr>';
      } else {
        auditBody.innerHTML = logs.map((l) => {
          const badge = l.status === "ok"
            ? { cls: "ok", label: "OK" }
            : l.status === "denied"
              ? { cls: "err", label: "Denied" }
              : { cls: "warn", label: "Error" };
          return '<tr>' +
            '<td class="title-md">' + escapeHtml(l.tokenName) + '</td>' +
            '<td class="mono" style="font-size:11px;color:var(--muted-ink)">' + escapeHtml(l.transport) + '</td>' +
            '<td class="mono" style="font-size:12px">' + escapeHtml(l.method) + '</td>' +
            '<td><span class="status-pill ' + badge.cls + '"><span class="dot ' + badge.cls + '"></span><span>' + badge.label + '</span></span></td>' +
            '<td class="num body-sm tabular">' + escapeHtml(fmtRelative(l.createdAt)) + '</td>' +
          '</tr>';
        }).join("");
      }
    }

    async function refreshGateway() {
      try {
        const gw = await api("GET", "/api/gateway");
        if (appState) appState.gateway = gw;
        renderGateway(gw, appState?.entities || []);
      } catch {
        // Non-fatal background refresh
      }
    }

    function fmtNextRun(iso) {
      if (!iso) return "Not scheduled";
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return "Not scheduled";
      const now = new Date();
      const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
      const hh = String(d.getHours()).padStart(2, "0");
      const mm = String(d.getMinutes()).padStart(2, "0");
      return (sameDay ? "Today " : "Tomorrow ") + hh + ":" + mm;
    }

    function renderAutoSync(as) {
      if (!as) return;
      selectedAutoSyncPreset = as.preset || "2x";

      // Unified topbar telemetry capsule
      const topLbl = $("topAutoSyncLabel");
      if (topLbl) {
        topLbl.textContent = as.enabled
          ? "Local · Auto " + (as.preset || "2x")
          : "Local · 127.0.0.1";
      }

      // Status pill
      const pill = $("autoSyncStatusPill");
      const dot = $("autoSyncStatusDot");
      const txt = $("autoSyncStatusText");
      if (as.enabled && as.loaded) {
        pill.className = "status-pill ok";
        dot.className = "dot ok";
        txt.textContent = "Active · " + (as.preset || "2x");
      } else if (as.enabled) {
        pill.className = "status-pill warn";
        dot.className = "dot warn";
        txt.textContent = "Installed (reload)";
      } else {
        pill.className = "status-pill neutral";
        dot.className = "dot muted";
        txt.textContent = "Off";
      }

      // Presets
      document.querySelectorAll("[data-sync-preset]").forEach((btn) => {
        btn.setAttribute("aria-pressed", btn.dataset.syncPreset === selectedAutoSyncPreset ? "true" : "false");
      });

      // Toggle button
      const toggleBtn = $("autoSyncToggleBtn");
      if (!as.supported) {
        toggleBtn.disabled = true;
        toggleBtn.className = "btn btn-sm";
        toggleBtn.textContent = "macOS only";
      } else {
        toggleBtn.disabled = false;
        toggleBtn.className = as.enabled ? "btn btn-sm" : "btn btn-sm btn-obsidian";
        toggleBtn.textContent = as.enabled ? "Disable" : "Enable auto-sync";
      }

      // Meta inset strip (Stitch)
      if (as.enabled) {
        const timesTxt = (as.times || []).join(" · ");
        $("autoSyncMeta").innerHTML =
          '<div class="autosync-meta-left">' +
            '<span>Schedule: <strong>' + escapeHtml(timesTxt || as.scheduleLabel) + '</strong></span>' +
            '<span>Next run: <strong>' + escapeHtml(fmtNextRun(as.nextRunAt)) + '</strong></span>' +
          '</div>' +
          '<span class="autosync-id-pill">' + escapeHtml(as.label) + '</span>';
      } else if (!as.supported) {
        $("autoSyncMeta").innerHTML =
          '<span class="mono" style="font-size:11px">Cron: ' + escapeHtml(as.cronHint) + '</span>';
      } else {
        $("autoSyncMeta").innerHTML =
          '<div class="autosync-meta-left"><span>Runs <code class="mono">bilan sync</code> silently in the background even when this tab is closed.</span></div>' +
          '<span class="autosync-id-pill">' + escapeHtml(as.label) + '</span>';
      }

      // Recent sync runs table
      const runs = as.recentRuns || [];
      $("syncRunsSummaryLabel").textContent = "Recent sync runs (" + runs.length + ")";
      const tbody = $("syncRunsTbody");
      if (runs.length === 0) {
        tbody.innerHTML = '<tr><td colspan="4" class="body-sm">No sync runs recorded yet.</td></tr>';
      } else {
        tbody.innerHTML = runs.map((r) => {
          const partial = r.status === "error" && (r.errorMessage || "").startsWith("Partial sync:");
          const badge = partial ? { cls: "warn", label: "Partial" } : r.status === "success"
            ? { cls: "ok", label: "Synced" }
            : r.status === "skipped_rate_limit"
              ? { cls: "neutral", label: "Rate guard" }
              : r.status === "running"
                ? { cls: "warn", label: "Running" }
                : { cls: "err", label: "Error" };
          return '<tr' + (r.errorMessage ? ' title="' + escapeHtml(r.errorMessage) + '"' : '') + '>' +
            '<td class="title-md">' + escapeHtml(r.bankName) + '</td>' +
            '<td><span class="status-pill ' + badge.cls + '"><span class="dot ' + badge.cls + '"></span><span>' + badge.label + '</span></span></td>' +
            '<td class="num body-sm tabular" style="color:var(--ink)">' + (r.status === "success" || partial ? "+" + r.transactionsAdded + " tx" : "—") + '</td>' +
            '<td class="num body-sm tabular">' + escapeHtml(fmtRelative(r.startedAt)) + '</td>' +
          '</tr>';
        }).join("");
      }
    }

    async function refreshStatus() {
      if (statusAbort) statusAbort.abort();
      statusAbort = new AbortController();
      const myReq = ++statusReqId;
      try {
        const q = selectedEntityFilter && selectedEntityFilter !== "all"
          ? "?entity=" + encodeURIComponent(selectedEntityFilter)
          : "";
        const nextState = await api("GET", "/api/status" + q, undefined, statusAbort.signal);
        if (myReq !== statusReqId) return;
        appState = nextState;
        renderState();
      } catch (e) {
        if (e && e.name === "AbortError") return;
        showToast("Status error", e.message, "err");
      }
    }

    // PEM Upload
    const pemZone = $("pemDropzone");
    const pemInput = $("pemFileInput");
    pemZone.addEventListener("click", () => pemInput.click());
    pemZone.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") pemInput.click(); });
    pemZone.addEventListener("dragover", (e) => { e.preventDefault(); pemZone.classList.add("dragover"); });
    pemZone.addEventListener("dragleave", () => pemZone.classList.remove("dragover"));
    pemZone.addEventListener("drop", (e) => {
      e.preventDefault();
      pemZone.classList.remove("dragover");
      if (e.dataTransfer.files[0]) handlePemFile(e.dataTransfer.files[0]);
    });
    pemInput.addEventListener("change", () => {
      if (pemInput.files[0]) {
        const f = pemInput.files[0];
        pemInput.value = "";
        handlePemFile(f);
      }
    });

    async function handlePemFile(file) {
      try {
        const pemContent = await file.text();
        const res = await api("POST", "/api/setup/pem", {
          filename: file.name,
          pemContent,
          baseCurrency: $("baseCurrency").value,
        });
        if (res.enableBankingApp?.active) {
          showToast("Private key loaded", res.enableBankingApp.name + " is active", "ok");
        } else if (res.enableBankingApp) {
          showToast("Key saved", "One step left: activate it in Enable Banking (step 4 on this page)", "warn");
        } else {
          showToast("Key saved", res.appId || "0600 permissions", "ok");
        }
        await refreshStatus();
      } catch (e) {
        showToast("Invalid key", e.message, "err");
      }
    }

    $("copyGuideRedirectBtn").addEventListener("click", () => {
      const val = $("guideRedirectVal").textContent;
      copyText(val, "Redirect URL copied", val);
    });
    $("copyAltRedirectBtn").addEventListener("click", () => {
      const val = $("altRedirectVal").textContent;
      copyText(val, "Redirect URL copied", val);
    });
    $("useAltRedirectBtn").addEventListener("click", () => {
      const val = $("altRedirectVal").textContent;
      $("redirectUriInput").value = val;
      copyText(val, "Redirect URL filled & copied", "Click Save below and update Enable Banking");
    });

    // AI apps mode switcher (Local desktop stdio vs Cloud & remote HTTPS)
    document.querySelectorAll("[data-ai-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.dataset.aiTab;
        document.querySelectorAll("[data-ai-tab]").forEach((b) =>
          b.setAttribute("aria-selected", b.dataset.aiTab === target ? "true" : "false")
        );
        $("aiTabLocal").classList.toggle("hidden", target !== "local");
        $("remoteGatewayCard").classList.toggle("hidden", target !== "remote");
        if (target === "remote") refreshGateway();
      });
    });

    $("settingsForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = $("saveSettingsBtn");
      btn.disabled = true;
      try {
        await api("POST", "/api/setup/settings", {
          baseCurrency: $("baseCurrency").value,
          appId: $("appIdInput").value,
          redirectUri: $("redirectUriInput").value,
        });
        showToast("Settings saved", "Base currency: " + $("baseCurrency").value, "ok");
        await refreshStatus();
      } catch (err) {
        showToast("Save failed", err.message, "err");
      } finally {
        btn.disabled = false;
      }
    });

    // Banks tab toggle
    document.querySelectorAll("[data-bank-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.dataset.bankTab;
        document.querySelectorAll("[data-bank-tab]").forEach((b) =>
          b.setAttribute("aria-selected", b.dataset.bankTab === target ? "true" : "false")
        );
        $("bankTabPsd2").classList.toggle("hidden", target !== "psd2");
        $("bankTabCsv").classList.toggle("hidden", target !== "csv");
      });
    });

    // Account type segmented toggle (Personal / Business)
    function setPsuType(kind) {
      selectedPsuType = kind === "business" ? "business" : "personal";
      document.querySelectorAll("[data-psu-type]").forEach((b) =>
        b.setAttribute("aria-pressed", b.dataset.psuType === selectedPsuType ? "true" : "false")
      );
    }

    document.querySelectorAll("[data-psu-type]").forEach((btn) => {
      btn.addEventListener("click", () => setPsuType(btn.dataset.psuType));
    });

    $("bankEntitySelect").addEventListener("change", () => {
      const ent = (appState?.entities || []).find((e) => e.id === $("bankEntitySelect").value);
      if (ent) setPsuType(ent.kind);
    });

    // Inline Create / Edit Business & Context Composer
    function setEntityColorSwatch(color) {
      selectedNewEntityColor = color || "#27272A";
      document.querySelectorAll("[data-entity-color]").forEach((b) =>
        b.setAttribute("aria-pressed", b.dataset.entityColor.toLowerCase() === selectedNewEntityColor.toLowerCase() ? "true" : "false")
      );
    }

    function openEntityComposer(entity) {
      editingEntityId = entity ? entity.id : null;
      $("entityComposerTitle").textContent = entity ? "Edit " + entity.name : "New business";
      $("createEntitySubmitBtn").textContent = entity ? "Save" : "Create";
      $("newEntityName").value = entity ? entity.name : "";
      $("newEntityKind").value = entity ? entity.kind : "business";
      $("newEntityKind").disabled = Boolean(entity && entity.isDefault);
      $("newEntityCountry").value = entity?.country || "";
      $("newEntityCurrency").value = entity?.currency || "";
      $("newEntityTaxId").value = entity?.taxId || "";
      $("newEntityNotes").value = entity?.notes || "";
      setEntityColorSwatch(entity?.color || "#27272A");

      // Render clickable account checklist across all existing accounts
      const allEnts = appState?.entities || [];
      const allAccs = allEnts.flatMap((ent) =>
        (ent.accounts || []).map((a) => ({
          ...a,
          entityId: ent.id,
          entityName: ent.name,
        }))
      );
      const pickerField = $("entityAccountsField");
      const picker = $("entityAccountsPicker");
      if (allAccs.length > 0) {
        pickerField.classList.remove("hidden");
        const isDefaultPersonal = Boolean(entity && entity.isDefault);
        picker.innerHTML = allAccs.map((a) => {
          const checked = entity ? a.entityId === entity.id : false;
          const lockedDefault = isDefaultPersonal && checked;
          const otherTag = !checked && a.entityId !== "personal" ? " · " + a.entityName : "";
          return '<label class="acc-pick"' + (lockedDefault ? ' title="Reassign from a business workspace to move this account"' : '') + '>' +
            '<input type="checkbox" value="' + escapeHtml(a.id) + '"' + (checked ? " checked" : "") + (lockedDefault ? " disabled" : "") + ' />' +
            '<span class="acc-pick-main">' +
              '<div class="acc-pick-name">' + escapeHtml(a.alias) + '</div>' +
              '<div class="acc-pick-sub tabular">' + escapeHtml(a.bankName) + ' · ' + escapeHtml(a.currency) + ' ' + escapeHtml(a.maskedAccount) + escapeHtml(otherTag) + '</div>' +
            '</span>' +
          '</label>';
        }).join("");
      } else {
        pickerField.classList.add("hidden");
        picker.innerHTML = "";
      }

      $("entityComposerForm").classList.add("show");
      $("newEntityName").focus();
    }

    document.querySelectorAll("[data-entity-color]").forEach((btn) => {
      btn.addEventListener("click", () => setEntityColorSwatch(btn.dataset.entityColor));
    });

    $("cancelEntityBtn").addEventListener("click", () => {
      $("entityComposerForm").classList.remove("show");
      $("entityComposerForm").reset();
      editingEntityId = null;
    });

    $("entityComposerForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = $("newEntityName").value.trim();
      if (!name) return;
      const btn = $("createEntitySubmitBtn");
      btn.disabled = true;
      const checkedAccountIds = Array.from(
        $("entityAccountsPicker").querySelectorAll('input[type="checkbox"]:checked')
      ).map((el) => el.value);

      const payload = {
        name,
        kind: $("newEntityKind").value,
        country: $("newEntityCountry").value || null,
        currency: $("newEntityCurrency").value || null,
        taxId: $("newEntityTaxId").value.trim() || null,
        notes: $("newEntityNotes").value.trim() || null,
        color: selectedNewEntityColor,
        accountIds: checkedAccountIds,
      };

      try {
        if (editingEntityId) {
          const res = await api("POST", "/api/entities/update", { id: editingEntityId, ...payload });
          $("entityComposerForm").classList.remove("show");
          $("entityComposerForm").reset();
          editingEntityId = null;
          showToast(
            res.entity.name + " updated",
            res.entity.accountCount + (res.entity.accountCount === 1 ? " account linked" : " accounts linked"),
            "ok"
          );
        } else {
          const res = await api("POST", "/api/entities", payload);
          $("entityComposerForm").classList.remove("show");
          $("entityComposerForm").reset();
          selectedEntityFilter = res.entity.id;
          showToast(
            res.entity.name + " created",
            res.entity.accountCount > 0
              ? res.entity.accountCount + " accounts linked"
              : "Workspace ready for accounts",
            "ok"
          );
        }
        await refreshStatus();
      } catch (err) {
        showToast("Save failed", err.message, "err");
      } finally {
        btn.disabled = false;
      }
    });

    function stopAuthPolling() {
      if (authPollTimer) {
        clearTimeout(authPollTimer);
        authPollTimer = null;
      }
    }

    function startAuthPolling(state) {
      stopAuthPolling();
      let tries = 0;
      const pollOnce = async () => {
        tries++;
        if (tries > 240) { stopAuthPolling(); return; }
        try {
          const st = await api("GET", "/api/banks/connect-status?state=" + encodeURIComponent(state));
          if (st.status === "success") {
            stopAuthPolling();
            $("approvalDrawer").classList.remove("show");
            showToast(st.bankName + " connected", st.accountsSynced + " accounts · +" + st.transactionsAdded + " tx", "ok");
            await refreshStatus();
            return;
          } else if (st.status === "error") {
            stopAuthPolling();
            $("approvalDrawer").classList.remove("show");
            showToast("Not connected", st.error || "Try again", "err");
            if (onbOpen && onbScreen === "phone") onbGo("bank", "back");
            return;
          }
        } catch {}
        authPollTimer = setTimeout(pollOnce, 1500);
      };
      authPollTimer = setTimeout(pollOnce, 1500);
    }

    $("closeDrawerBtn").addEventListener("click", () => {
      stopAuthPolling();
      $("approvalDrawer").classList.remove("show");
    });

    async function loadBanks() {
      if (banksAbort) banksAbort.abort();
      banksAbort = new AbortController();
      const myReq = ++banksReqId;
      const country = $("countrySelect").value || "RO";
      $("bankList").innerHTML = '<div class="bank-row"><span class="body-sm">Loading ' + escapeHtml(country) + '...</span></div>';
      try {
        const res = await api("GET", "/api/banks?country=" + encodeURIComponent(country), undefined, banksAbort.signal);
        if (myReq !== banksReqId) return;
        cachedBanks = res.banks || [];
        renderBankList();
      } catch (e) {
        if (e && e.name === "AbortError") return;
        $("bankList").innerHTML =
          '<div class="bank-row">' +
            '<span class="body-sm">' + escapeHtml(e.message) + '</span>' +
            '<button type="button" class="btn btn-sm" id="retryBanksBtn">Retry</button>' +
          '</div>';
        const retryBtn = $("retryBanksBtn");
        if (retryBtn) retryBtn.addEventListener("click", loadBanks);
      }
    }

    function renderBankList() {
      const needle = ($("bankSearchInput").value || "").trim().toLowerCase();
      const filtered = cachedBanks.filter((b) => !needle || b.name.toLowerCase().includes(needle)).slice(0, 40);
      if (filtered.length === 0) {
        $("bankList").innerHTML = '<div class="bank-row"><span class="body-sm">No banks found.</span></div>';
        return;
      }
      $("bankList").innerHTML = filtered.map((b) => {
        const days = Math.round((b.maxConsentSeconds || 7776000) / 86400);
        return '<div class="bank-row">' +
          '<div style="display:flex;align-items:center;gap:12px;min-width:0">' +
            renderBankLogo(b.name, b.country, b.logo, "") +
            '<div style="min-width:0">' +
              '<div class="title-md" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + escapeHtml(b.name) + '</div>' +
              '<div class="label-sm tabular">Consent ' + days + 'd</div>' +
            '</div>' +
          '</div>' +
          '<button class="btn btn-sm btn-cobalt" type="button" data-connect-bank="' + escapeHtml(b.name) + '" data-connect-country="' + escapeHtml(b.country) + '">Connect</button>' +
        '</div>';
      }).join("");

      document.querySelectorAll("[data-connect-bank]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          btn.disabled = true;
          try {
            const res = await api("POST", "/api/banks/connect", {
              bankName: btn.dataset.connectBank,
              country: btn.dataset.connectCountry,
              psuType: selectedPsuType,
              entityId: $("bankEntitySelect").value || "personal",
            });
            if (!res.authUrl || !/^https:\\/\\//i.test(res.authUrl)) {
              throw new Error("Invalid non-HTTPS bank authorization URL.");
            }
            $("drawerTitle").textContent = "Waiting for approval · " + btn.dataset.connectBank;
            const qrBox = $("authQrBox");
            qrBox.innerHTML = "";
            if (res.qrSvg) {
              const img = document.createElement("img");
              img.alt = "Bank approval QR code";
              img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(res.qrSvg);
              qrBox.appendChild(img);
            }
            $("openAuthTabBtn").href = res.authUrl;
            $("copyAuthLinkBtn").dataset.url = res.authUrl;
            $("manualPasteDetails").open = !res.autoCallbackActive;
            // Phone first: the bank apps live there. The approval comes back by itself, so no tab
            // is opened on this computer unless the user asks for it.
            const phoneFirst = Boolean(res.phoneReady && res.qrSvg);
            $("approvalDrawer").classList.toggle("phone", phoneFirst);
            $("drawerHint").textContent = phoneFirst
              ? "Scan with your phone's camera and approve in your banking app. bilan picks it up here by itself."
              : "Approve in the tab that just opened, or scan this to do it on your phone.";
            $("openAuthTabLabel").textContent = phoneFirst ? "Use this computer instead" : "Open tab";
            $("approvalDrawer").classList.add("show");
            activeAuthState = res.state || null;
            if (res.state) startAuthPolling(res.state);
            if (phoneFirst && onbOpen) {
              onbShowPhone(btn.dataset.connectBank, res.qrSvg, res.authUrl);
            } else {
              $("approvalDrawer").scrollIntoView({ behavior: "smooth", block: "nearest" });
              if (!phoneFirst) window.open(res.authUrl, "_blank", "noopener");
              showToast(phoneFirst ? "Scan the code with your phone" : "Consent started", btn.dataset.connectBank + " · read-only", "info");
            }
          } catch (e) {
            showToast("Connect failed", e.message, "err");
          } finally {
            btn.disabled = false;
          }
        });
      });
    }

    $("countrySelect").addEventListener("change", () => {
      cachedBanks = [];
      loadBanks();
    });
    $("bankSearchInput").addEventListener("input", renderBankList);

    $("copyAuthLinkBtn").addEventListener("click", () => {
      const url = $("copyAuthLinkBtn").dataset.url;
      if (!url) return;
      copyText(url, "Approval link copied", "Open on phone to approve");
    });

    $("completeCallbackBtn").addEventListener("click", async () => {
      const val = $("callbackPasteInput").value.trim();
      if (!val) return;
      const btn = $("completeCallbackBtn");
      btn.disabled = true;
      try {
        const res = await api("POST", "/api/banks/complete", {
          callbackUrlOrCode: val,
          state: activeAuthState || undefined,
        });
        activeAuthState = null;
        stopAuthPolling();
        $("callbackPasteInput").value = "";
        $("approvalDrawer").classList.remove("show");
        showToast(res.bankName + " connected", res.accountsSynced + " accounts · +" + res.transactionsAdded + " tx", "ok");
        await refreshStatus();
      } catch (e) {
        showToast("Verification failed", e.message, "err");
      } finally {
        btn.disabled = false;
      }
    });

    // CSV import
    const csvZone = $("csvDropzone");
    const csvInput = $("csvFileInput");
    csvZone.addEventListener("click", () => csvInput.click());
    csvZone.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        csvInput.click();
      }
    });
    csvZone.addEventListener("dragover", (e) => { e.preventDefault(); csvZone.classList.add("dragover"); });
    csvZone.addEventListener("dragleave", () => csvZone.classList.remove("dragover"));
    csvZone.addEventListener("drop", async (e) => {
      e.preventDefault();
      csvZone.classList.remove("dragover");
      if (e.dataTransfer.files[0]) {
        selectedCsvText = await e.dataTransfer.files[0].text();
        $("csvDropTitle").textContent = e.dataTransfer.files[0].name;
        showToast("CSV staged", e.dataTransfer.files[0].name, "info");
      }
    });
    csvInput.addEventListener("change", async () => {
      if (csvInput.files[0]) {
        const f = csvInput.files[0];
        csvInput.value = "";
        selectedCsvText = await f.text();
        $("csvDropTitle").textContent = f.name;
        showToast("CSV staged", f.name, "info");
      }
    });

    $("importCsvBtn").addEventListener("click", async () => {
      if (!selectedCsvText) {
        showToast("Missing file", "Drop a .csv statement first", "warn");
        return;
      }
      const btn = $("importCsvBtn");
      btn.disabled = true;
      try {
        const balRaw = $("csvBalance").value.trim();
        const res = await api("POST", "/api/import-csv", {
          csvContent: selectedCsvText,
          bankName: $("csvBankName").value,
          accountAlias: $("csvAccountAlias").value,
          currency: $("csvCurrency").value,
          entityId: $("csvEntitySelect").value || "personal",
          currentBalance: balRaw ? Number(balRaw) : undefined,
        });
        showToast("CSV imported", res.added + " transactions added", "ok");
        await refreshStatus();
      } catch (e) {
        showToast("Import failed", e.message, "err");
      } finally {
        btn.disabled = false;
      }
    });

    const ALL_SYNC_BTN_IDS = ["syncAllBtn", "refreshOverviewBtn", "txSyncBtn", "topQuickSyncBtn"];
    function setAllSyncButtonsDisabled(disabled) {
      ALL_SYNC_BTN_IDS.forEach((id) => {
        const b = $(id);
        if (b) b.disabled = disabled;
      });
      $("topQuickSyncBtn")?.classList.toggle("spinning", Boolean(disabled));
    }

    async function runSync() {
      if (syncInFlight) return;
      syncInFlight = true;
      setAllSyncButtonsDisabled(true);
      try {
        const res = await api("POST", "/api/sync", { force: true });
        const list = res.results || [];
        const errors = list.filter((r) => r.status === "error" || r.status === "expired");
        const skipped = list.filter((r) => r.status === "skipped_rate_limit" || r.status === "already_running");
        const ok = list.filter((r) => r.status === "success");

        if (list.length === 0) {
          showToast("Nothing to sync", "Connect a bank or import a CSV first", "info");
        } else if (errors.length === list.length) {
          const msg = errors.map((r) => r.bankName + ": " + (r.message || r.status)).join(" · ");
          const partial = errors.some((r) => r.partial);
          showToast(partial ? "Partial sync" : "Sync failed", msg.slice(0, 180), partial ? "warn" : "err", 5500);
        } else if (errors.length > 0 || skipped.length > 0) {
          const parts = [
            ok.length > 0 ? ok.length + " synced" : null,
            errors.length > 0 ? errors.length + " error(s)" : null,
            skipped.length > 0 ? skipped.length + " skipped" : null,
          ].filter(Boolean).join(" · ");
          showToast("Partial sync", parts, "warn", 5000);
        } else {
          const detail = ok.map((r) => r.bankName + " (+" + r.transactionsAdded + ")").join(", ");
          showToast("Ledger synced", detail || "Up to date", "ok");
        }
        await refreshStatus();
        if (activeStep === "transactions") await loadTransactions(false);
        if (activeStep === "reports") await loadReports();
      } catch (e) {
        showToast("Sync failed", e.message, "err");
      } finally {
        syncInFlight = false;
        setAllSyncButtonsDisabled(false);
      }
    }

    $("syncAllBtn").addEventListener("click", runSync);
    $("refreshOverviewBtn").addEventListener("click", runSync);
    $("topQuickSyncBtn")?.addEventListener("click", runSync);
    $("txSyncBtn").addEventListener("click", runSync);

    // Auto-sync preset & toggle handlers
    document.querySelectorAll("[data-sync-preset]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const nextPreset = btn.dataset.syncPreset || "2x";
        selectedAutoSyncPreset = nextPreset;
        document.querySelectorAll("[data-sync-preset]").forEach((b) => {
          b.setAttribute("aria-pressed", b.dataset.syncPreset === nextPreset ? "true" : "false");
        });
        if (appState?.autosync?.enabled && appState?.autosync?.supported) {
          try {
            const updated = await api("POST", "/api/autosync", { enabled: true, preset: nextPreset });
            appState.autosync = updated;
            renderAutoSync(updated);
            if (updated.enabled && !updated.loaded) {
              showToast("Plist saved, LaunchAgent not loaded", "Run 'bilan schedule' in Terminal to load", "warn", 5000);
            } else {
              showToast("Schedule updated", updated.scheduleLabel, "ok");
            }
          } catch (e) {
            showToast("Schedule error", e.message, "err");
          }
        }
      });
    });

    $("autoSyncToggleBtn").addEventListener("click", async () => {
      const btn = $("autoSyncToggleBtn");
      const currentlyEnabled = Boolean(appState?.autosync?.enabled);
      btn.disabled = true;
      try {
        const updated = await api("POST", "/api/autosync", {
          enabled: !currentlyEnabled,
          preset: selectedAutoSyncPreset,
        });
        appState.autosync = updated;
        renderAutoSync(updated);
        if (updated.enabled && !updated.loaded) {
          showToast("LaunchAgent not loaded", "Plist written, but macOS launchctl did not load it", "warn", 5000);
        } else {
          showToast(
            updated.enabled ? "Auto-sync enabled" : "Auto-sync disabled",
            updated.enabled ? updated.scheduleLabel : "LaunchAgent removed",
            updated.enabled ? "ok" : "info"
          );
        }
      } catch (e) {
        showToast("Auto-sync failed", e.message, "err");
      } finally {
        btn.disabled = false;
      }
    });

    // Helper: trigger authenticated browser file download using X-Bilan-Token + Blob URL
    async function triggerDownload(url, fallbackName, okTitle, okDetail) {
      try {
        const res = await fetch(url, {
          method: "GET",
          headers: { "X-Bilan-Token": CSRF_TOKEN },
        });
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData.error || "Download failed (" + res.status + ")");
        }
        const disp = res.headers.get("Content-Disposition") || "";
        const m = disp.match(/filename="([^"]+)"/);
        const filename = m ? m[1] : fallbackName;
        const truncated = res.headers.get("X-Bilan-Truncated") === "true";
        const blob = await res.blob();
        const objUrl = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = objUrl;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
        if (truncated) {
          showToast("Export truncated at 25,000 rows", "Narrow the date filter to export all rows", "warn", 5000);
        } else {
          showToast(okTitle || "Export ready", okDetail || filename, "ok");
        }
      } catch (e) {
        showToast("Export failed", e.message, "err");
      }
    }

    // ─── TRANSACTIONS EXPLORER ───────────────────────────────────────────────
    function localDateOffset(daysBack) {
      const now = new Date();
      return formatLocalDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysBack));
    }

    function resolveTxDateRange() {
      const preset = $("txPeriodPreset").value || "90d";
      const now = new Date();
      const today = formatLocalDate(now);
      if (preset === "30d") return { dateFrom: localDateOffset(30), dateTo: today };
      if (preset === "90d") return { dateFrom: localDateOffset(90), dateTo: today };
      if (preset === "month") {
        return { dateFrom: today.slice(0, 7) + "-01", dateTo: today };
      }
      if (preset === "last_month") {
        const first = new Date(now.getFullYear(), now.getMonth() - 1, 1);
        const last = new Date(now.getFullYear(), now.getMonth(), 0);
        return { dateFrom: formatLocalDate(first), dateTo: formatLocalDate(last) };
      }
      if (preset === "ytd") {
        return { dateFrom: now.getFullYear() + "-01-01", dateTo: today };
      }
      if (preset === "custom") {
        return {
          dateFrom: $("txDateFrom").value || "",
          dateTo: $("txDateTo").value || "",
        };
      }
      return { dateFrom: "", dateTo: "" };
    }

    function buildTxQueryParams(includePagination = true) {
      const q = new URLSearchParams();
      if (selectedEntityFilter && selectedEntityFilter !== "all") {
        q.set("entity", selectedEntityFilter);
      }
      const search = ($("txSearchInput").value || "").trim();
      if (search) q.set("search", search);
      const accountId = $("txAccountFilter").value;
      if (accountId) q.set("accountId", accountId);
      const category = $("txCategoryFilter").value;
      if (txState.onlyUncategorized || category === "__uncat__") {
        q.set("onlyUncategorized", "true");
      } else if (category) {
        q.set("category", category);
      }
      const dir = $("txDirectionFilter").value;
      if (dir) q.set("direction", dir);
      const range = resolveTxDateRange();
      if (range.dateFrom) q.set("dateFrom", range.dateFrom);
      if (range.dateTo) q.set("dateTo", range.dateTo);
      q.set("includeInternalTransfers", $("txHideTransfersCheck").checked ? "false" : "true");
      if (includePagination) {
        q.set("limit", String(txState.limit));
        q.set("offset", String(txState.offset));
      }
      return q;
    }

    function updateTxFilterBadges() {
      const hasCustom =
        Boolean(($("txSearchInput").value || "").trim()) ||
        Boolean($("txAccountFilter").value) ||
        Boolean($("txCategoryFilter").value) ||
        Boolean($("txDirectionFilter").value) ||
        txState.onlyUncategorized ||
        !$("txHideTransfersCheck").checked ||
        $("txPeriodPreset").value !== "90d";
      $("txResetFiltersBtn").classList.toggle("hidden", !hasCustom);
      const uncatBtn = $("txUncatToggleBtn");
      uncatBtn.classList.toggle("btn-active-filter", txState.onlyUncategorized);
    }

    async function loadTransactions(resetOffset = false) {
      if (resetOffset) {
        txState.offset = 0;
        closeTxDrawer();
      }
      updateTxFilterBadges();
      if (txAbort) txAbort.abort();
      txAbort = new AbortController();
      const myReq = ++txReqId;
      try {
        const q = buildTxQueryParams(true);
        const data = await api("GET", "/api/transactions?" + q.toString(), undefined, txAbort.signal);
        if (myReq !== txReqId) return;
        // Clamp pagination if the current page just became empty after triaging rows
        if ((data.transactions || []).length === 0 && (data.totalMatches || 0) > 0 && txState.offset > 0) {
          txState.offset = Math.max(0, Math.floor((data.totalMatches - 1) / txState.limit) * txState.limit);
          await loadTransactions(false);
          return;
        }
        txState.totalMatches = data.totalMatches || 0;
        txState.items = data.transactions || [];
        txState.categories = data.categories || [];
        renderTransactions(data);
      } catch (e) {
        if (e && e.name === "AbortError") return;
        $("txTbody").innerHTML = '<tr><td colspan="5" class="body-sm">' + escapeHtml(e.message) + '</td></tr>';
      }
    }

    async function loadRules() {
      const listEl = $("txRulesList");
      if (!listEl) return;
      try {
        const res = await api("GET", "/api/rules");
        txState.rules = res.rules || [];
        $("txRulesToggleLabel").textContent = txState.rules.length > 0 ? "Rules (" + txState.rules.length + ")" : "Rules";
        renderRulesPanel();
      } catch (e) {
        listEl.innerHTML = '<div class="rule-item"><span class="body-sm">' + escapeHtml(e.message) + '</span></div>';
      }
    }

    function renderRulesPanel() {
      const listEl = $("txRulesList");
      if (!listEl) return;
      if (!txState.rules || txState.rules.length === 0) {
        listEl.innerHTML = '<div class="rule-item"><span class="body-sm">No categorization rules configured yet.</span></div>';
        return;
      }
      listEl.innerHTML = txState.rules.map((r) => {
        const matchText = r.match_merchant || r.match_description || "Account/Amount rule";
        const dirLabel = r.match_direction === "debit" ? "outflow" : r.match_direction === "credit" ? "inflow" : "any";
        return '<div class="rule-item">' +
          '<div style="min-width:0">' +
            '<div class="title-md" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + escapeHtml(r.name) + '</div>' +
            '<div class="rule-meta">' +
              '<span class="tx-tag mono">' + escapeHtml(matchText.slice(0, 72)) + '</span>' +
              '<span class="label-sm">' + escapeHtml(dirLabel) + ' · p' + r.priority + '</span>' +
              (r.set_category ? '<span class="cat-pill" style="padding:1px 7px;font-size:11px">' + escapeHtml(r.set_category) + '</span>' : '') +
            '</div>' +
          '</div>' +
          '<button type="button" class="btn btn-sm" data-del-rule="' + r.id + '" style="color:var(--error-ink)">Delete</button>' +
        '</div>';
      }).join("");

      listEl.querySelectorAll("[data-del-rule]").forEach((btn) => {
        bindTwoClickConfirm(btn, "Confirm?", async () => {
          btn.disabled = true;
          try {
            const res = await api("POST", "/api/rules/delete", { id: Number(btn.dataset.delRule) });
            txState.rules = res.rules || [];
            $("txRulesToggleLabel").textContent = txState.rules.length > 0 ? "Rules (" + txState.rules.length + ")" : "Rules";
            renderRulesPanel();
            showToast("Rule deleted", "", "info");
          } catch (e) {
            showToast("Delete failed", e.message, "err");
            btn.disabled = false;
          }
        });
      });
    }

    $("txRulesToggleBtn").addEventListener("click", async () => {
      txState.rulesOpen = !txState.rulesOpen;
      $("txRulesPanel").classList.toggle("show", txState.rulesOpen);
      $("txRulesToggleBtn").classList.toggle("btn-active-filter", txState.rulesOpen);
      if (txState.rulesOpen) await loadRules();
    });
    $("closeRulesPanelBtn").addEventListener("click", () => {
      txState.rulesOpen = false;
      $("txRulesPanel").classList.remove("show");
      $("txRulesToggleBtn").classList.remove("btn-active-filter");
    });

    function syncCategoryControls(categories) {
      const dl = $("txCategorySuggestions");
      if (dl) {
        dl.innerHTML = categories.map((c) => '<option value="' + escapeHtml(c) + '"></option>').join("");
      }
      const sel = $("txCategoryFilter");
      if (sel) {
        const prev = sel.value;
        const opts = [
          '<option value="">All categories</option>',
          '<option value="__uncat__">Uncategorized</option>',
        ].concat(categories.map((c) => '<option value="' + escapeHtml(c) + '">' + escapeHtml(c) + '</option>'));
        sel.innerHTML = opts.join("");
        sel.value = prev === "__uncat__" || categories.includes(prev) ? prev : "";
      }
    }

    const QUICK_CATEGORIES = [
      "Groceries",
      "Subscriptions & Software",
      "Dining & Coffee",
      "Transport",
      "Utilities & Telecom",
      "Shopping",
      "Taxes & Fees",
      "Income",
    ];

    function renderTransactions(data) {
      const base = data.baseCurrency || appState?.config?.baseCurrency || "RON";
      syncCategoryControls(txState.categories);

      const uncat = Number(data.uncategorizedCount || 0);
      $("txUncatToggleLabel").textContent = "Uncategorized";
      const uncatCountEl = $("txUncatCount");
      if (uncatCountEl) {
        uncatCountEl.textContent = String(uncat);
        uncatCountEl.classList.toggle("hidden", uncat <= 0);
      }
      $("txStatCount").innerHTML = (data.totalMatches || 0) + '<span class="amt-ccy">tx</span>';
      $("txStatInflow").innerHTML = fmtNumHtml(data.inflowBase || 0, base, "+");
      $("txStatOutflow").innerHTML = fmtNumHtml(data.outflowBase || 0, base, "-");
      const net = Number(data.netBase || 0);
      $("txStatNet").innerHTML = fmtNumHtml(Math.abs(net), base, net > 0 ? "+" : net < 0 ? "-" : "");

      renderTxRows(base);

      // Pagination bar
      const total = txState.totalMatches;
      const start = total === 0 ? 0 : txState.offset + 1;
      const end = Math.min(total, txState.offset + txState.items.length);
      $("txPageInfo").textContent = total === 0
        ? "No matching transactions"
        : "Showing " + start + "–" + end + " of " + total;
      $("txPrevBtn").disabled = txState.offset <= 0;
      $("txNextBtn").disabled = txState.offset + txState.items.length >= total;
    }

    function fmtCompactTxDate(isoDate) {
      const parts = String(isoDate || "").split("-");
      if (parts.length !== 3) return String(isoDate || "");
      const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
      const mIdx = Number.parseInt(parts[1], 10) - 1;
      const day = parts[2];
      const yr = Number.parseInt(parts[0], 10);
      const curYr = new Date().getFullYear();
      if (mIdx >= 0 && mIdx < 12) {
        return yr === curYr ? day + " " + names[mIdx] : day + " " + names[mIdx] + " '" + String(yr).slice(2);
      }
      return String(isoDate || "");
    }

    let txDrawerSaving = false;

    function getTxDrawerCategories() {
      const seen = new Set();
      const out = [];
      for (const c of [...QUICK_CATEGORIES, ...(txState.categories || [])]) {
        const clean = String(c || "").trim();
        if (!clean) continue;
        const key = clean.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(clean);
      }
      return out.slice(0, 14);
    }

    function syncTxDrawerCategoryPills(val) {
      const norm = String(val || "").trim().toLowerCase();
      $("txDrawerCatGrid").querySelectorAll("[data-drawer-cat]").forEach((btn) => {
        btn.classList.toggle("picked", (btn.dataset.drawerCat || "").toLowerCase() === norm && norm.length > 0);
      });
      $("txDrawerCatClear").classList.toggle("hidden", !norm);
    }

    function closeTxDrawer() {
      const wasOpen = txState.expandedId !== null;
      txState.expandedId = null;
      $("txDrawer")?.classList.remove("open");
      $("txDrawerBackdrop")?.classList.remove("open");
      $("txDrawer")?.setAttribute("aria-hidden", "true");
      $("txDrawerBackdrop")?.setAttribute("aria-hidden", "true");
      if (wasOpen) {
        document.querySelectorAll("tr.tx-row.expanded").forEach((r) => r.classList.remove("expanded"));
      }
    }

    function openTxDrawer(txId, base) {
      const idx = txState.items.findIndex((item) => item.id === txId);
      if (idx < 0) {
        closeTxDrawer();
        return;
      }
      const t = txState.items[idx];
      const baseCcy = base || appState?.config?.baseCurrency || "RON";
      txState.expandedId = t.id;

      document.querySelectorAll("tr.tx-row").forEach((r) => {
        r.classList.toggle("expanded", r.dataset.txRow === t.id);
      });

      const merchant = t.merchant || t.description || "Transaction";
      const desc = t.description && t.description !== t.merchant ? t.description : "";
      const sign = t.amount >= 0 ? "+" : "";
      const amtCls = t.amount >= 0 ? "inflow" : "outflow";
      const showBase = t.currency !== baseCcy && t.amountBase !== null;
      const baseSign = (t.amountBase || 0) >= 0 ? "+" : "";

      $("txDrawerPos").textContent = (idx + 1) + " / " + txState.items.length;
      $("txDrawerPrevBtn").disabled = idx <= 0;
      $("txDrawerNextBtn").disabled = idx >= txState.items.length - 1;
      $("txDrawerSaveNextBtn").classList.toggle("hidden", idx >= txState.items.length - 1);

      const hasSplits = Array.isArray(t.splits) && t.splits.length > 0;
      txState.drawerHasSplits = hasSplits;
      txState.drawerInitialCat = t.category || "";
      const splitSummaryHtml = hasSplits
        ? '<div class="tx-drawer-raw" style="margin-top:6px"><strong>Split (' + t.splits.length + '):</strong> ' +
            t.splits.map((s) => escapeHtml(s.category) + ' (' + fmtNumSafe(Math.abs(s.amount), t.currency) + ')').join(' · ') +
            '</div>'
        : '';

      $("txDrawerHero").innerHTML =
        '<div class="tx-drawer-hero-top">' +
          '<div class="tx-drawer-merchant-wrap">' +
            renderBankLogo(t.bankName, t.entityCountry || "", null, "sm") +
            '<div style="min-width:0">' +
              '<div class="tx-drawer-merchant">' + escapeHtml(merchant) + '</div>' +
              '<div class="tx-drawer-meta tabular">' +
                '<span class="mono">' + escapeHtml(t.date) + '</span>' +
                '<span>·</span>' +
                '<span class="entity-dot" style="background:' + escapeHtml(t.entityColor || "#71717A") + '"></span>' +
                '<span>' + escapeHtml(t.accountAlias) + '</span>' +
              '</div>' +
            '</div>' +
          '</div>' +
          '<div class="tx-drawer-amt-col tabular">' +
            '<div class="tx-drawer-amt ' + amtCls + '">' + sign + fmtNumSafe(t.amount, t.currency) + '</div>' +
            (showBase ? '<div class="tx-drawer-base">' + baseSign + fmtNumSafe(t.amountBase, baseCcy) + '</div>' : '') +
          '</div>' +
        '</div>' +
        (desc ? '<div class="tx-drawer-raw">' + escapeHtml(desc) + '</div>' : '') +
        splitSummaryHtml;

      const cats = getTxDrawerCategories();
      $("txDrawerCatGrid").innerHTML = cats.map((c) => {
        const picked = (t.category || "").toLowerCase() === c.toLowerCase();
        return '<button type="button" class="quick-cat-chip' + (picked ? " picked" : "") + '" data-drawer-cat="' + escapeHtml(c) + '">' + escapeHtml(c) + '</button>';
      }).join("");
      $("txDrawerCatGrid").querySelectorAll("[data-drawer-cat]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const picked = btn.dataset.drawerCat || "";
          const cur = $("txDrawerCatInput").value.trim();
          const next = cur.toLowerCase() === picked.toLowerCase() ? "" : picked;
          $("txDrawerCatInput").value = next;
          syncTxDrawerCategoryPills(next);
        });
      });

      $("txDrawerCatInput").value = t.category || "";
      $("txDrawerCatInput").placeholder = hasSplits
        ? "Split across " + t.splits.length + " categories (leave blank to keep)"
        : "Type or pick a category...";
      syncTxDrawerCategoryPills(t.category || "");
      $("txDrawerTagsInput").value = (t.tags || []).join(", ");
      $("txDrawerNotesInput").value = t.notes || "";
      renderOwnDestination(t, hasSplits);
      $("txDrawerTransferCheck").checked = Boolean(t.isInternalTransfer);
      $("txDrawerRuleToggle").checked = false;
      $("txDrawerRuleWrap").classList.add("hidden");
      $("txDrawerRulePattern").value = (t.merchant || "").trim();

      $("txDrawerBackdrop").classList.add("open");
      $("txDrawer").classList.add("open");
      $("txDrawerBackdrop").setAttribute("aria-hidden", "false");
      $("txDrawer").setAttribute("aria-hidden", "false");
    }

    function renderOwnDestination(t, hasSplits) {
      const p = t.counterparty;
      const panel = $("txOwnDestination");
      const actions = $("txPartyActions");
      actions.replaceChildren();
      panel.classList.toggle("hidden", t.status !== "booked" || (t.source || "").startsWith("cash"));
      $("txPartyInfo").textContent = [
        p?.conflict ? "Conflicting account data" : p?.bank || "Bank unknown",
        p?.last4 ? "•••• " + p.last4 : "",
        p?.ownAccount || (p?.ownership === "connected" ? "Connected account" : ""),
        p?.canConfirm === false ? "Not eligible for own-account confirmation" :
          !p?.canRemember && !p?.ownership ? "No reliable account ID. Confirm one payment only." : "",
      ].filter(Boolean).join(" · ");
      function button(title, action) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "quick-cat-chip";
        btn.textContent = title;
        btn.onclick = async () => {
          if (txDrawerSaving || txState.expandedId !== t.id) return;
          const forget = action.startsWith("forget");
          const label = forget ? undefined : window.prompt("Your account nickname (no IBAN)", p?.bank || "");
          if (!forget && !label?.trim()) return;
          const question = {
            remember: "Exclude all eligible past and future transfers with this exact account in this profile?",
            confirm_once: "Exclude just this payment from income and expenses?",
            forget: "Remove the account rule and recalculate this profile?",
            forget_once: "Remove this payment confirmation?",
          }[action];
          if (!window.confirm(question + " This saves immediately without other drawer edits.")) return;
          txDrawerSaving = true;
          try {
            const result = await api("POST", "/api/transactions/destination", {
              action, label, confirmed: true, transactionId: t.id, entity: t.entityId,
              registrationId: p?.registrationId,
            });
            showToast("Account rule updated", result.marked + " excluded, " + result.cleared + " restored", "ok");
            closeTxDrawer();
            await Promise.all([loadTransactions(false), refreshStatus()]);
          } catch (error) {
            showToast("Could not save account", error.message, "err");
          } finally {
            txDrawerSaving = false;
          }
        };
        actions.appendChild(btn);
      }
      if (p?.ownership === "confirmed_once") button("Undo confirmation", "forget_once");
      else if (p?.registrationId) button("Forget account", "forget");
      else if (p?.canConfirm !== false && !p?.ownership && !t.isInternalTransfer && !hasSplits && !t.userLocked && !t.category && !t.categorizedBy) {
        button("This payment only", "confirm_once");
        if (p?.canRemember) button("Remember account", "remember");
      }
    }

    async function saveTxDrawer(advanceNext) {
      if (txDrawerSaving || !txState.expandedId) return;
      const txId = txState.expandedId;
      const curIdx = txState.items.findIndex((item) => item.id === txId);
      const nextId = advanceNext && curIdx >= 0 && curIdx + 1 < txState.items.length
        ? txState.items[curIdx + 1].id
        : null;

      const cat = $("txDrawerCatInput").value.trim();
      const tagsRaw = $("txDrawerTagsInput").value;
      const tags = tagsRaw.split(",").map((s) => s.trim()).filter(Boolean);
      const notes = $("txDrawerNotesInput").value.trim();
      const isInternalTransfer = $("txDrawerTransferCheck").checked;
      const withRule = $("txDrawerRuleToggle").checked;
      const rulePattern = ($("txDrawerRulePattern").value || "").trim();

      if (withRule && !cat) {
        showToast("Category needed", "Pick or enter a category before creating an auto-rule", "warn");
        return;
      }
      if (withRule && rulePattern.length < 3) {
        showToast("Pattern too short", "Enter at least 3 characters for the auto-rule", "warn");
        return;
      }

      txDrawerSaving = true;
      $("txDrawerSaveBtn").disabled = true;
      $("txDrawerSaveNextBtn").disabled = true;
      try {
        const payload = {
          transactionId: txId,
          tags,
          notes: notes || null,
          isInternalTransfer,
          createRule: withRule ? { matchMerchant: rulePattern } : null,
        };
        // Preserve existing transaction splits unless the user explicitly enters a replacement category
        if (txState.drawerHasSplits) {
          if (cat) payload.category = cat;
        } else {
          payload.category = cat || null;
        }
        const res = await api("POST", "/api/transactions/update", payload);
        if (res.ruleCreated) {
          showToast(
            "Saved + rule created",
            res.rulesMatched > 0 ? res.rulesMatched + " other transactions matched" : "Future syncs will auto-tag",
            "ok"
          );
          if (txState.rulesOpen) await loadRules();
        } else {
          showToast("Transaction updated", cat || "Saved", "ok");
        }
        txState.expandedId = nextId;
        await Promise.all([loadTransactions(false), refreshStatus()]);
        if (nextId && txState.items.some((item) => item.id === nextId)) {
          openTxDrawer(nextId);
        } else if (advanceNext && txState.onlyUncategorized && txState.items.length > 0) {
          openTxDrawer(txState.items[Math.min(curIdx, txState.items.length - 1)].id);
        } else {
          closeTxDrawer();
        }
      } catch (e) {
        showToast("Update failed", e.message, "err");
      } finally {
        txDrawerSaving = false;
        $("txDrawerSaveBtn").disabled = false;
        $("txDrawerSaveNextBtn").disabled = false;
      }
    }

    $("txDrawerCatInput").addEventListener("input", (e) => {
      syncTxDrawerCategoryPills(e.target.value);
    });
    $("txDrawerCatClear").addEventListener("click", () => {
      $("txDrawerCatInput").value = "";
      syncTxDrawerCategoryPills("");
      $("txDrawerCatInput").focus();
    });
    $("txDrawerRuleToggle").addEventListener("change", (e) => {
      const on = e.target.checked;
      $("txDrawerRuleWrap").classList.toggle("hidden", !on);
      if (on) $("txDrawerRulePattern").focus();
    });
    $("txDrawerCloseBtn").addEventListener("click", closeTxDrawer);
    $("txDrawerCancelBtn").addEventListener("click", closeTxDrawer);
    $("txDrawerBackdrop").addEventListener("click", closeTxDrawer);
    $("txDrawerSaveBtn").addEventListener("click", () => saveTxDrawer(false));
    $("txDrawerSaveNextBtn").addEventListener("click", () => saveTxDrawer(true));
    $("txDrawerPrevBtn").addEventListener("click", () => {
      const idx = txState.items.findIndex((item) => item.id === txState.expandedId);
      if (idx > 0) openTxDrawer(txState.items[idx - 1].id);
    });
    $("txDrawerNextBtn").addEventListener("click", () => {
      const idx = txState.items.findIndex((item) => item.id === txState.expandedId);
      if (idx >= 0 && idx < txState.items.length - 1) openTxDrawer(txState.items[idx + 1].id);
    });
    window.addEventListener("keydown", (e) => {
      if (!txState.expandedId) return;
      if (e.key === "Escape") {
        e.preventDefault();
        closeTxDrawer();
        return;
      }
      const tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : "";
      if (tag === "input" || tag === "textarea" || tag === "select") return;
      if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
        const idx = txState.items.findIndex((item) => item.id === txState.expandedId);
        if (idx > 0) {
          e.preventDefault();
          openTxDrawer(txState.items[idx - 1].id);
        }
      } else if (e.key === "ArrowRight" || e.key === "ArrowDown") {
        const idx = txState.items.findIndex((item) => item.id === txState.expandedId);
        if (idx >= 0 && idx < txState.items.length - 1) {
          e.preventDefault();
          openTxDrawer(txState.items[idx + 1].id);
        }
      }
    });

    function renderTxRows(base) {
      const tbody = $("txTbody");
      if (txState.items.length === 0) {
        closeTxDrawer();
        tbody.innerHTML = '<tr><td colspan="5" class="body-sm">No transactions match the current filters.</td></tr>';
        return;
      }

      const htmlParts = [];
      for (const t of txState.items) {
        const isExp = txState.expandedId === t.id;
        const merchant = t.merchant || t.description || "Transaction";
        const desc = t.description && t.description !== t.merchant ? t.description : "";
        const sign = t.amount >= 0 ? "+" : "";
        const amtCls = t.amount >= 0 ? "inflow" : "outflow";
        const showBase = t.currency !== base && t.amountBase !== null;
        const baseSign = (t.amountBase || 0) >= 0 ? "+" : "";
        const hasSplits = Array.isArray(t.splits) && t.splits.length > 0;
        const splitTip = hasSplits
          ? "Split: " + t.splits.map((s) => s.category).join(", ")
          : "";
        const catTitle = t.isInternalTransfer
          ? "Internal Transfer"
          : hasSplits
            ? splitTip
            : (t.category || "Uncategorized");
        const catHtml = t.isInternalTransfer
          ? '<span class="cat-pill" title="Internal Transfer"><span>Transfer</span></span>'
          : hasSplits
            ? '<span class="cat-pill" title="' + escapeHtml(catTitle) + '"><span>Split (' + t.splits.length + ')</span></span>'
            : t.category
              ? '<span class="cat-pill" title="' + escapeHtml(catTitle) + '"><span>' + escapeHtml(t.category) + '</span></span>'
              : '<span class="cat-pill uncat" title="Uncategorized, click row to assign"><span>Uncat</span></span>';

        const tagsHtml = (t.tags && t.tags.length > 0)
          ? '<span class="tx-tags"><span class="tx-tag">#' + escapeHtml(t.tags[0]) + (t.tags.length > 1 ? ' +' + (t.tags.length - 1) : '') + '</span></span>'
          : "";

        htmlParts.push(
          '<tr class="tx-row' + (t.isInternalTransfer ? " is-transfer" : "") + (isExp ? " expanded" : "") + '" data-tx-row="' + escapeHtml(t.id) + '" tabindex="0">' +
            '<td class="mono tabular tx-date-cell" title="' + escapeHtml(t.date) + '">' + escapeHtml(fmtCompactTxDate(t.date)) + '</td>' +
            '<td>' +
              '<div class="bank-cell">' +
                renderBankLogo(t.bankName, t.entityCountry || "", null, "xs") +
                '<div class="tx-main-line">' +
                  '<span class="tx-merchant" title="' + escapeHtml(merchant) + '">' + escapeHtml(merchant) + '</span>' +
                  (desc ? '<span class="tx-desc-inline" title="' + escapeHtml(desc) + '">· ' + escapeHtml(desc) + '</span>' : '') +
                  tagsHtml +
                  uiIcon("chevron_right", "tx-row-chev") +
                '</div>' +
              '</div>' +
            '</td>' +
            '<td class="col-hide-md">' +
              '<div class="entity-cell" title="' + escapeHtml(t.accountAlias) + '">' +
                '<span class="entity-dot" style="background:' + escapeHtml(t.entityColor || "#71717A") + '"></span>' +
                '<span class="tx-acct-lbl">' + escapeHtml(t.accountAlias) + '</span>' +
              '</div>' +
            '</td>' +
            '<td>' + catHtml + '</td>' +
            '<td class="num tabular">' +
              '<div class="tx-amt-main ' + amtCls + '">' + sign + fmtNumSafe(t.amount, t.currency) + '</div>' +
              (showBase ? '<div class="tx-amt-sub">' + baseSign + fmtNumSafe(t.amountBase, base) + '</div>' : '') +
            '</td>' +
          '</tr>'
        );
      }

      tbody.innerHTML = htmlParts.join("");

      tbody.querySelectorAll("[data-tx-row]").forEach((row) => {
        const inspectRow = () => {
          const id = row.dataset.txRow;
          if (txState.expandedId === id) {
            closeTxDrawer();
          } else {
            openTxDrawer(id, base);
          }
        };
        row.addEventListener("click", inspectRow);
        row.addEventListener("keydown", (e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            inspectRow();
          }
        });
      });

      if (txState.expandedId && !txState.items.some((item) => item.id === txState.expandedId)) {
        closeTxDrawer();
      }
    }

    $("txSearchInput").addEventListener("input", () => {
      if (txState.searchTimer) clearTimeout(txState.searchTimer);
      txState.searchTimer = setTimeout(() => loadTransactions(true), 220);
    });
    $("txCategoryFilter").addEventListener("change", () => {
      // Keep Uncategorized toggle & Category dropdown strictly synchronized
      txState.onlyUncategorized = $("txCategoryFilter").value === "__uncat__";
      loadTransactions(true);
    });
    ["txAccountFilter", "txDirectionFilter", "txHideTransfersCheck", "txDateFrom", "txDateTo"].forEach((id) => {
      $(id).addEventListener("change", () => loadTransactions(true));
    });
    $("txPeriodPreset").addEventListener("change", () => {
      const isCustom = $("txPeriodPreset").value === "custom";
      $("txDateFrom").classList.toggle("hidden", !isCustom);
      $("txDateTo").classList.toggle("hidden", !isCustom);
      loadTransactions(true);
    });
    $("txUncatToggleBtn").addEventListener("click", () => {
      txState.onlyUncategorized = !txState.onlyUncategorized;
      $("txCategoryFilter").value = txState.onlyUncategorized ? "__uncat__" : "";
      loadTransactions(true);
    });
    $("txResetFiltersBtn").addEventListener("click", () => {
      $("txSearchInput").value = "";
      $("txAccountFilter").value = "";
      $("txCategoryFilter").value = "";
      $("txDirectionFilter").value = "";
      $("txPeriodPreset").value = "90d";
      $("txDateFrom").value = "";
      $("txDateTo").value = "";
      $("txDateFrom").classList.add("hidden");
      $("txDateTo").classList.add("hidden");
      $("txHideTransfersCheck").checked = true;
      txState.onlyUncategorized = false;
      loadTransactions(true);
    });
    $("txPrevBtn").addEventListener("click", () => {
      txState.offset = Math.max(0, txState.offset - txState.limit);
      closeTxDrawer();
      loadTransactions(false);
    });
    $("txNextBtn").addEventListener("click", () => {
      if (txState.offset + txState.limit < txState.totalMatches) {
        txState.offset += txState.limit;
        closeTxDrawer();
        loadTransactions(false);
      }
    });
    $("txApplyRulesBtn").addEventListener("click", async () => {
      const btn = $("txApplyRulesBtn");
      btn.disabled = true;
      try {
        const res = await api("POST", "/api/rules/apply");
        showToast("Rules applied", res.matched + " transactions categorized", "ok");
        await Promise.all([loadTransactions(false), refreshStatus()]);
      } catch (e) {
        showToast("Rules error", e.message, "err");
      } finally {
        btn.disabled = false;
      }
    });
    $("txExportCsvBtn").addEventListener("click", () => {
      const q = buildTxQueryParams(false);
      q.set("format", "csv");
      q.set("kind", "transactions");
      triggerDownload("/api/export?" + q.toString(), "bilan-transactions.csv", "Exporting CSV", "Filtered transactions downloaded");
    });

    // ─── REPORTS & ANALYTICS ─────────────────────────────────────────────────
    function buildReportQueryParams() {
      const q = new URLSearchParams();
      if (selectedEntityFilter && selectedEntityFilter !== "all") {
        q.set("entity", selectedEntityFilter);
      }
      const p = repState.period || "3m";
      if (p === "1m") q.set("months", "1");
      else if (p === "3m") q.set("months", "3");
      else if (p === "6m") q.set("months", "6");
      else if (p === "12m") q.set("months", "12");
      else if (p === "ytd") {
        const now = new Date();
        q.set("months", "12");
        q.set("dateFrom", now.getFullYear() + "-01-01");
        q.set("dateTo", formatLocalDate(now));
      }
      return q;
    }

    async function loadReports() {
      if (repAbort) repAbort.abort();
      repAbort = new AbortController();
      const myReq = ++repReqId;
      try {
        const q = buildReportQueryParams();
        const data = await api("GET", "/api/reports?" + q.toString(), undefined, repAbort.signal);
        if (myReq !== repReqId) return;
        repState.data = data;
        if (Array.isArray(data.categories)) {
          txState.categories = data.categories;
          syncCategoryControls(data.categories);
        }
        renderReports(data);
      } catch (e) {
        if (e && e.name === "AbortError") return;
        showToast("Report error", e.message, "err");
      }
    }

    function jumpToTransactions(opts) {
      $("txSearchInput").value = opts.search || "";
      $("txAccountFilter").value = opts.accountId || "";
      $("txDirectionFilter").value = opts.direction || "";
      $("txHideTransfersCheck").checked = opts.includeTransfers ? false : true;
      txState.onlyUncategorized = Boolean(opts.onlyUncategorized);
      $("txCategoryFilter").value = opts.onlyUncategorized ? "__uncat__" : (opts.category || "");
      if (opts.dateFrom || opts.dateTo) {
        $("txPeriodPreset").value = "custom";
        $("txDateFrom").value = opts.dateFrom || "";
        $("txDateTo").value = opts.dateTo || "";
        $("txDateFrom").classList.remove("hidden");
        $("txDateTo").classList.remove("hidden");
      } else {
        $("txPeriodPreset").value = "90d";
        $("txDateFrom").classList.add("hidden");
        $("txDateTo").classList.add("hidden");
      }
      txState.offset = 0;
      closeTxDrawer();
      switchStep("transactions");
    }

    function fmtShortMonth(ym) {
      const parts = String(ym || "").split("-");
      const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
      const mIdx = Number.parseInt(parts[1], 10) - 1;
      if (mIdx >= 0 && mIdx < 12) return names[mIdx] + " '" + String(parts[0] || "").slice(2);
      return ym;
    }

    function fmtCompactTick(val) {
      if (val >= 1000000) return (val / 1000000).toFixed(1) + "M";
      if (val >= 1000) return (val / 1000).toFixed(val >= 10000 ? 0 : 1) + "k";
      return String(Math.round(val));
    }

    function renderCashflowChart(monthly, base) {
      const wrap = $("repChartWrap");
      const readout = $("repChartReadout");
      if (!monthly || monthly.length === 0) {
        wrap.innerHTML = '<div class="body-sm" style="padding:12px 0">No cashflow data in this period yet.</div>';
        readout.textContent = "No cashflow data";
        return;
      }

      const W = 800;
      const H = 158;
      const padL = 10;
      const padR = 40;
      const padT = 12;
      const padB = 26;
      const plotW = W - padL - padR;
      const plotH = H - padT - padB;

      const maxVal = Math.max(
        100,
        ...monthly.map((m) => Math.max(m.incomeBase || 0, m.expensesBase || 0))
      );
      const rawStep = maxVal / 3;
      const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
      const norm = rawStep / mag;
      const niceStep = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
      const niceMax = niceStep * 3;

      const gridLines = [];
      for (let i = 0; i <= 3; i++) {
        const frac = i / 3;
        const y = padT + plotH * (1 - frac);
        const tick = niceMax * frac;
        gridLines.push(
          '<line x1="' + padL + '" y1="' + y.toFixed(1) + '" x2="' + (W - padR) + '" y2="' + y.toFixed(1) + '" stroke="' + (i === 0 ? "#d4d4d8" : "#e4e4e7") + '" stroke-dasharray="' + (i === 0 ? "" : "3 3") + '" />' +
          '<text x="' + (W - 4) + '" y="' + (y - 3).toFixed(1) + '" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="10" fill="#a1a1aa">' + fmtCompactTick(tick) + '</text>'
        );
      }

      const count = monthly.length;
      const slotW = plotW / count;
      const barW = Math.min(30, Math.max(9, (slotW * 0.52) / 2));
      const gap = Math.min(6, Math.max(3, barW * 0.24));
      const bars = [];

      for (let i = 0; i < count; i++) {
        const m = monthly[i];
        const cx = padL + slotW * i + slotW / 2;
        const inH = Math.max(m.incomeBase > 0 ? 3 : 0, (m.incomeBase / niceMax) * plotH);
        const outH = Math.max(m.expensesBase > 0 ? 3 : 0, (m.expensesBase / niceMax) * plotH);
        const inX = cx - barW - gap / 2;
        const outX = cx + gap / 2;
        const inY = padT + plotH - inH;
        const outY = padT + plotH - outH;
        const isLast = i === count - 1;

        bars.push(
          '<g class="chart-col" data-chart-idx="' + i + '">' +
            '<rect class="chart-col-hit" x="' + (padL + slotW * i + 2).toFixed(1) + '" y="' + padT + '" width="' + Math.max(10, slotW - 4).toFixed(1) + '" height="' + (plotH + padB - 4) + '" rx="6" fill="transparent" />' +
            '<rect x="' + inX.toFixed(1) + '" y="' + inY.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + inH.toFixed(1) + '" rx="2.5" fill="#0a0a0a" pointer-events="none" />' +
            '<rect x="' + outX.toFixed(1) + '" y="' + outY.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + outH.toFixed(1) + '" rx="2.5" fill="#d4d4d8" pointer-events="none" />' +
            '<text class="chart-x-lbl" x="' + cx.toFixed(1) + '" y="' + (H - 8) + '" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="10.5" font-weight="' + (isLast ? "600" : "400") + '" fill="' + (isLast ? "#0a0a0a" : "#71717a") + '" pointer-events="none">' + escapeHtml(fmtShortMonth(m.month)) + '</text>' +
          '</g>'
        );
      }

      wrap.innerHTML =
        '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Monthly cashflow bar chart" xmlns="http://www.w3.org/2000/svg">' +
          gridLines.join("") +
          bars.join("") +
        '</svg>';

      const setReadout = (idx) => {
        const m = monthly[idx];
        if (!m) return;
        const netSign = m.netBase >= 0 ? "+" : "";
        readout.innerHTML =
          '<strong>' + escapeHtml(fmtShortMonth(m.month)) + '</strong>' +
          '<span>· In <strong>+' + Math.round(m.incomeBase).toLocaleString("en-US") + ' ' + escapeHtml(base) + '</strong></span>' +
          '<span>· Out <strong>-' + Math.round(m.expensesBase).toLocaleString("en-US") + ' ' + escapeHtml(base) + '</strong></span>' +
          '<span>· Net <strong>' + netSign + Math.round(m.netBase).toLocaleString("en-US") + ' ' + escapeHtml(base) + '</strong></span>' +
          (m.savingsRatePct !== null ? '<span>· <strong>' + m.savingsRatePct + '%</strong></span>' : '');
        wrap.querySelectorAll(".chart-col").forEach((col, i) => {
          const lbl = col.querySelector(".chart-x-lbl");
          if (lbl) {
            lbl.setAttribute("font-weight", i === idx ? "600" : "400");
            lbl.setAttribute("fill", i === idx ? "#0a0a0a" : "#71717a");
          }
        });
      };
      setReadout(monthly.length - 1);

      wrap.querySelectorAll("[data-chart-idx]").forEach((g) => {
        const idx = Number.parseInt(g.dataset.chartIdx, 10);
        const m = monthly[idx];
        if (!m) return;
        g.addEventListener("mouseenter", () => setReadout(idx));
        g.addEventListener("click", () => {
          const [yStr, mStr] = m.month.split("-");
          const lastDay = new Date(Date.UTC(Number(yStr), Number(mStr), 0)).getUTCDate();
          jumpToTransactions({
            dateFrom: m.month + "-01",
            dateTo: m.month + "-" + String(lastDay).padStart(2, "0"),
          });
        });
      });
    }

    const BAR_SHADES = ["#0a0a0a", "#27272a", "#3f3f46", "#52525b", "#71717a", "#a1a1aa"];

    function renderReports(data) {
      const base = data.baseCurrency || "RON";
      const cf = data.cashflow;
      const entities = appState?.entities || [];
      const activeEntity = entities.find((e) => e.id === selectedEntityFilter);

      // KPI Band
      $("repPeriodRangeLabel").textContent = cf.period.dateFrom + " → " + cf.period.dateTo;
      const scopeParts = [cf.entityScope || "All", activeEntity?.country || null, activeEntity?.taxId || null].filter(Boolean);
      $("repScopeTag").textContent = scopeParts.join(" · ");

      const uncatCount = Number(data.uncategorizedCount || 0);
      $("repUncatDot").className = uncatCount > 0 ? "rep-uncat-ring" : "rep-uncat-ring clean";
      $("repUncatBanner").textContent = uncatCount > 0 ? uncatCount + " uncategorized" : "All categorized";
      $("repUncatBannerBtn").onclick = () => {
        if (uncatCount > 0) {
          jumpToTransactions({
            onlyUncategorized: true,
            dateFrom: cf.period.dateFrom,
            dateTo: cf.period.dateTo,
          });
        }
      };

      const totalIn = Number(cf.totals.incomeBase || 0);
      const totalOut = Number(cf.totals.expensesBase || 0);
      const net = Number(cf.totals.netSavingsBase || 0);
      $("repKpiInflow").innerHTML = fmtNumHtml(totalIn, base, "+");
      $("repKpiOutflow").innerHTML = fmtNumHtml(totalOut, base, "-");
      $("repKpiNet").innerHTML = fmtNumHtml(Math.abs(net), base, net > 0 ? "+" : net < 0 ? "-" : "");
      $("repKpiRate").textContent = cf.totals.savingsRatePct !== null ? cf.totals.savingsRatePct + "%" : "-";

      const tr = cf.trends || {};
      const fmtPct = (v) => (v === null || v === undefined ? null : (v > 0 ? "+" : "") + v + "%");
      const prevShort = tr.previousMonth ? fmtShortMonth(tr.previousMonth) : "";
      const setTrend = (id, text, cls) => {
        const el = $(id);
        if (!el) return;
        el.textContent = text || "";
        el.className = "kpi-trend" + (cls ? " " + cls : "");
      };
      if (tr.hasComparison) {
        const inP = fmtPct(tr.incomeChangePct);
        const outP = fmtPct(tr.expensesChangePct);
        setTrend("repTrendInflow", inP ? inP + " vs " + prevShort : "avg " + fmtNumSafe(tr.avgMonthlyIncomeBase, base) + "/mo", tr.incomeChangePct > 0 ? "good" : "");
        setTrend("repTrendOutflow", outP ? outP + " vs " + prevShort : "avg " + fmtNumSafe(tr.avgMonthlyExpensesBase, base) + "/mo", tr.expensesChangePct > 10 ? "warn" : "");
        const netSign = (tr.netDeltaBase || 0) >= 0 ? "+" : "";
        setTrend("repTrendNet", netSign + fmtNumSafe(tr.netDeltaBase || 0, base) + " vs " + prevShort, (tr.netDeltaBase || 0) >= 0 ? "good" : "warn");
        setTrend("repTrendRate", tr.savingsRateDeltaPts !== null && tr.savingsRateDeltaPts !== undefined ? ((tr.savingsRateDeltaPts >= 0 ? "+" : "") + tr.savingsRateDeltaPts + " pts vs " + prevShort) : ("trend: " + (tr.spendingDirection || "stable")), "");
      } else {
        setTrend("repTrendInflow", "avg " + fmtNumSafe(tr.avgMonthlyIncomeBase || totalIn, base) + "/mo", "");
        setTrend("repTrendOutflow", "avg " + fmtNumSafe(tr.avgMonthlyExpensesBase || totalOut, base) + "/mo", "");
        setTrend("repTrendNet", "", "");
        setTrend("repTrendRate", "", "");
      }

      // Inflow vs Outflow Monochrome Ratio Bar (Stitch)
      const totalFlow = totalIn + totalOut;
      const ratioSec = $("repRatioSection");
      if (totalFlow > 0) {
        const inPct = Number(((totalIn / totalFlow) * 100).toFixed(1));
        const outPct = Number((100 - inPct).toFixed(1));
        ratioSec.classList.remove("hidden");
        $("repRatioInLbl").textContent = "Inflow " + inPct + "%";
        $("repRatioOutLbl").textContent = "Outflow " + outPct + "%";
        $("repRatioInBar").style.width = Math.max(2, inPct) + "%";
        $("repRatioOutBar").style.width = Math.max(2, outPct) + "%";
      } else {
        ratioSec.classList.add("hidden");
      }

      const ctxEl = $("repContextNote");
      if (activeEntity?.notes) {
        ctxEl.classList.remove("hidden");
        $("repContextText").textContent = activeEntity.notes;
      } else {
        ctxEl.classList.add("hidden");
      }

      // Entity Comparison Card
      const eb = (data.entityBreakdown || []).filter((e) => e.transactionCount > 0 || data.entityBreakdown.length <= 4);
      const compareCard = $("repEntityCompareCard");
      if (eb.length > 1) {
        compareCard.classList.remove("hidden");
        $("repEntityCountLabel").textContent = eb.length + " active entities";
        $("repEntityCompareTbody").innerHTML = eb.map((e) => {
          const nSign = e.netBase >= 0 ? "+" : "";
          return '<tr style="cursor:pointer" data-rep-jump-entity="' + escapeHtml(e.id) + '">' +
            '<td><div class="entity-cell"><span class="entity-dot" style="background:' + escapeHtml(e.color) + '"></span><span class="title-md">' + escapeHtml(e.name) + '</span>' + (e.country ? '<span class="ep-cc">' + escapeHtml(e.country) + '</span>' : '') + '</div></td>' +
            '<td class="num tabular">+' + fmtNumSafe(e.incomeBase, base) + '</td>' +
            '<td class="num tabular body-sm">-' + fmtNumSafe(e.expensesBase, base) + '</td>' +
            '<td class="num tabular" style="font-weight:600">' + nSign + fmtNumSafe(e.netBase, base) + '</td>' +
            '<td class="num tabular body-sm col-hide-sm">' + (e.savingsRatePct !== null ? e.savingsRatePct + "%" : "-") + '</td>' +
            '<td class="num tabular body-sm col-hide-sm">' + e.transactionCount + '</td>' +
          '</tr>';
        }).join("");
        $("repEntityCompareTbody").querySelectorAll("[data-rep-jump-entity]").forEach((tr) => {
          const jump = async () => {
            selectedEntityFilter = tr.dataset.repJumpEntity || "all";
            await refreshStatus();
            await loadReports();
          };
          tr.addEventListener("click", jump);
          bindKeyboardClick(tr, jump);
        });
      } else {
        compareCard.classList.add("hidden");
      }

      // Monthly Cashflow Chart
      renderCashflowChart(cf.monthly || [], base);

      // Money Flow, Primary Hubs, Corridors & Pockets Topology
      renderMoneyFlow(data.moneyFlow, cf.trends, cf.period, base);

      // Spending by category (Top 6 compact)
      $("repCatTotalLabel").textContent = totalOut > 0 ? "-" + fmtNum(totalOut, base) : "No spend";
      const cats = (cf.expensesByCategory || []).slice(0, 6);
      const catWrap = $("repCategoryList");
      if (cats.length === 0) {
        catWrap.innerHTML = '<span class="body-sm">No expenses recorded in this period.</span>';
      } else {
        const maxCat = Math.max(1, cats[0].spentBase);
        catWrap.innerHTML = cats.map((c, idx) => {
          const w = Math.max(3, (c.spentBase / maxCat) * 100);
          return '<div class="breakdown-item" data-drill-cat="' + escapeHtml(c.category) + '">' +
            '<div class="breakdown-head">' +
              '<span class="breakdown-name">' + escapeHtml(c.category) + ' <span class="label-sm tabular">(' + c.transactionCount + ' tx)</span></span>' +
              '<span class="label-md tabular" style="white-space:nowrap">' + fmtNumSafe(c.spentBase, base) + ' <span class="label-sm">' + c.sharePct + '%</span></span>' +
            '</div>' +
            '<div class="breakdown-track"><div class="breakdown-fill" style="width:' + w.toFixed(1) + '%;background:' + BAR_SHADES[idx % BAR_SHADES.length] + '"></div></div>' +
          '</div>';
        }).join("");
        catWrap.querySelectorAll("[data-drill-cat]").forEach((el) => {
          const drill = () => {
            const cName = el.dataset.drillCat;
            jumpToTransactions({
              category: cName === "Uncategorized" ? "" : cName,
              onlyUncategorized: cName === "Uncategorized",
              direction: "debit",
              dateFrom: cf.period.dateFrom,
              dateTo: cf.period.dateTo,
            });
          };
          el.addEventListener("click", drill);
          bindKeyboardClick(el, drill);
        });
      }

      // Top merchants (Top 6 compact editorial rows)
      const merch = (cf.topMerchants || []).slice(0, 6);
      const merchWrap = $("repMerchantList");
      if (merch.length === 0) {
        merchWrap.innerHTML = '<span class="body-sm">No merchant spend in this period.</span>';
      } else {
        const maxM = Math.max(1, merch[0].spentBase);
        merchWrap.innerHTML = merch.map((m, idx) => {
          const w = Math.max(6, (m.spentBase / maxM) * 100);
          const name = m.merchant || "Unknown";
          const rank = String(idx + 1).padStart(2, "0");
          return '<div class="merchant-rank-row" data-drill-merchant="' + escapeHtml(name) + '">' +
            '<span class="merchant-rank-idx tabular">' + rank + '</span>' +
            '<span class="breakdown-name">' + escapeHtml(name) + '</span>' +
            '<div class="merchant-rank-bar"><div class="merchant-rank-fill" style="width:' + w.toFixed(1) + '%;background:' + BAR_SHADES[Math.min(idx, BAR_SHADES.length - 1)] + '"></div></div>' +
            '<span class="label-md tabular" style="white-space:nowrap">' + fmtNumSafe(m.spentBase, base) + '</span>' +
          '</div>';
        }).join("");
        merchWrap.querySelectorAll("[data-drill-merchant]").forEach((el) => {
          const drill = () => {
            jumpToTransactions({
              search: el.dataset.drillMerchant,
              direction: "debit",
              dateFrom: cf.period.dateFrom,
              dateTo: cf.period.dateTo,
            });
          };
          el.addEventListener("click", drill);
          bindKeyboardClick(el, drill);
        });
      }

      // Budgets (Stitch streamlined strips)
      $("repBudgetMonthLabel").textContent = "Monthly limits & projected pace · " + (data.budgetMonth || "");
      const budgets = data.budgets || [];
      const bWrap = $("repBudgetsList");
      if (budgets.length === 0) {
        bWrap.innerHTML = '<span class="body-sm">No monthly budgets configured for this scope yet.</span>';
      } else {
        bWrap.innerHTML = budgets.map((b) => {
          const fillCls = b.status === "exceeded" ? "err" : b.status === "warning" ? "warn" : "";
          const pctW = Math.min(100, Math.max(2, b.percentUsed));
          const pillCls = b.status === "exceeded" ? "err" : b.status === "warning" ? "warn" : "neutral";
          const statusLbl = b.status === "exceeded" ? "Exceeded" : b.status === "warning" ? "Warning" : "On track";
          const rightStat = b.status === "exceeded"
            ? '<span style="color:var(--error-ink);font-weight:600">' + fmtNumSafe(b.spentBase, base) + ' / ' + fmtNumSafe(b.monthlyLimitBase, base) + '</span>' +
              ' <span class="label-sm" style="color:var(--error-ink)">(+' + Math.max(0, Number((b.percentUsed - 100).toFixed(1))) + '%)</span>'
            : '<span style="font-weight:600">' + fmtNumSafe(b.spentBase, base) + '</span><span class="label-sm"> / ' + fmtNumSafe(b.monthlyLimitBase, base) + ' (Pace: ' + Math.round(b.projectedMonthEndBase).toLocaleString("en-US") + ' ' + escapeHtml(base) + ')</span>';

          return '<div class="budget-strip">' +
            '<div class="row-between">' +
              '<div style="display:flex;align-items:center;gap:8px;min-width:0">' +
                '<span class="title-md">' + escapeHtml(b.name) + '</span>' +
                '<span class="status-pill ' + pillCls + '" style="padding:2px 8px;font-size:11px">' + statusLbl + '</span>' +
              '</div>' +
              '<div style="display:flex;align-items:center;gap:8px">' +
                '<span class="label-md tabular">' + rightStat + '</span>' +
                '<button type="button" class="budget-del-btn" data-del-budget="' + b.id + '" aria-label="Delete budget">' + uiIcon("delete", "", "font-size:15px") + '</button>' +
              '</div>' +
            '</div>' +
            '<div class="budget-track"><div class="budget-fill ' + fillCls + '" style="width:' + pctW.toFixed(1) + '%"></div></div>' +
          '</div>';
        }).join("");

        bWrap.querySelectorAll("[data-del-budget]").forEach((btn) => {
          bindTwoClickConfirm(btn, "Confirm?", async () => {
            btn.disabled = true;
            try {
              await api("POST", "/api/budgets/delete", { id: Number(btn.dataset.delBudget) });
              showToast("Budget removed", "", "info");
              await loadReports();
            } catch (e) {
              showToast("Delete failed", e.message, "err");
              btn.disabled = false;
            }
          });
        });
      }

      // Recurring expenses
      const rec = data.recurring;
      $("repRecurringSummary").textContent = rec.recurringCount > 0
        ? "~" + fmtNum(rec.totalEstimatedMonthlyBase, base) + "/mo · ~" + fmtNum(rec.totalEstimatedAnnualBase, base) + "/yr"
        : "No recurring bills";
      const recBody = $("repRecurringTbody");
      if (!rec.items || rec.items.length === 0) {
        recBody.innerHTML = '<tr><td colspan="6" class="body-sm">No recurring expenses detected in lookback window.</td></tr>';
      } else {
        recBody.innerHTML = rec.items.map((r) =>
          '<tr>' +
            '<td><div style="font-weight:600;color:var(--ink);overflow:hidden;text-overflow:ellipsis">' + escapeHtml(r.merchant) + '</div><div class="rec-merchant-sub">' + escapeHtml(r.accountAlias) + '</div></td>' +
            '<td class="col-hide-sm"><span class="cat-pill' + (r.category ? "" : " uncat") + '"><span>' + escapeHtml(r.category || "Uncat") + '</span></span></td>' +
            '<td class="body-sm" style="text-transform:capitalize">' + escapeHtml(r.cadence) + '</td>' +
            '<td class="num mono tabular col-hide-sm" style="color:var(--muted-ink)" title="' + escapeHtml(r.nextExpectedDate) + '">' + escapeHtml(fmtCompactTxDate(r.nextExpectedDate)) + '</td>' +
            '<td class="num tabular" style="font-weight:600">' + fmtNumSafe(r.estimatedMonthlyBase, base) + '</td>' +
            '<td class="num tabular body-sm col-hide-sm">' + fmtNumSafe(r.estimatedAnnualBase, base) + '</td>' +
          '</tr>'
        ).join("");
      }
    }

    document.querySelectorAll("[data-rep-period]").forEach((btn) => {
      btn.addEventListener("click", () => {
        repState.period = btn.dataset.repPeriod || "3m";
        document.querySelectorAll("[data-rep-period]").forEach((b) => {
          b.setAttribute("aria-selected", b.dataset.repPeriod === repState.period ? "true" : "false");
        });
        loadReports();
      });
    });

    $("repExportCsvBtn").addEventListener("click", () => {
      const q = buildReportQueryParams();
      q.set("kind", "report");
      q.set("format", "csv");
      triggerDownload("/api/export?" + q.toString(), "bilan-report.csv", "Exporting CSV", "Period transactions downloaded");
    });

    $("repExportMdBtn").addEventListener("click", () => {
      const q = buildReportQueryParams();
      q.set("kind", "report");
      q.set("format", "markdown");
      triggerDownload("/api/export?" + q.toString(), "bilan-report.md", "Exporting Markdown", "Accounting report downloaded");
    });

    const CORRIDOR_KIND_LBL = {
      fx_exchange: "FX exchange",
      pocket_funding: "To pocket",
      loan_funding: "Loan pocket",
      savings_allocation: "To savings",
      investment_funding: "To portfolio",
      pocket_return: "Returned",
      bank_transfer: "Internal",
    };

    function renderMoneyFlow(mf, trends, period, base) {
      const card = $("repMoneyFlowCard");
      const grid = $("repMoneyFlowGrid");
      const badge = $("repDedupBadge");
      const moversEl = $("repMoversStrip");
      if (!card || !grid) return;

      if (!mf) {
        card.classList.add("hidden");
        return;
      }
      card.classList.remove("hidden");

      const dedup = mf.deduplication || {};
      const paired = dedup.pairedMovements || 0;
      const manualLegs = dedup.manualInternalLegs || 0;
      const excludedVol = Number((dedup.pairedVolumeBase || 0) + (dedup.manualInternalVolumeBase || 0));
      if (paired > 0 || manualLegs > 0) {
        badge.textContent = (paired > 0 ? paired + " internal flows" : manualLegs + " internal legs") +
          " (" + fmtNumSafe(excludedVol, base) + ") deduplicated · 0 double-counted";
      } else {
        badge.textContent = "0 internal transfers in period · clean external cashflow";
      }

      const hubs = mf.hubs || [];
      const corridors = mf.corridors || [];
      const buckets = mf.buckets || [];

      const hubsHtml = hubs.length === 0
        ? '<div class="body-sm">Pin a primary checking account in Accounts to track your main hub.</div>'
        : hubs.slice(0, 4).map((h) => {
            const routedOut = Number(h.internalOutBase || 0);
            const routedIn = Number(h.internalInBase || 0);
            return '<div class="flow-node" data-flow-acc="' + escapeHtml(h.id) + '">' +
              '<div class="flow-node-top">' +
                '<div style="display:flex;align-items:center;gap:7px;min-width:0">' +
                  renderBankLogo(h.bankName, "", null, "xs") +
                  '<span class="flow-node-name">' + escapeHtml(h.alias) + '</span>' +
                '</div>' +
                (h.isPrimary ? '<span class="acc-role-pill primary">Primary</span>' : '<span class="acc-role-pill">' + escapeHtml(h.currency) + '</span>') +
              '</div>' +
              '<div class="flow-node-stats tabular">' +
                '<span>In <strong>+' + fmtNumSafe(h.externalInflowBase, base) + '</strong></span>' +
                '<span>Out <strong>-' + fmtNumSafe(h.externalOutflowBase, base) + '</strong></span>' +
                (routedOut > 0 || routedIn > 0
                  ? '<span>Int +' + fmtNumSafe(routedIn, base) + '/-' + fmtNumSafe(routedOut, base) + '</span>'
                  : '') +
              '</div>' +
            '</div>';
          }).join("");

      const corridorsHtml = corridors.slice(0, 6).map((c) => {
        const kindLbl = CORRIDOR_KIND_LBL[c.kind] || "Internal";
        const fxDetail = c.fromCurrency !== c.toCurrency
          ? fmtNumSafe(c.nativeOut, c.fromCurrency) + " -> " + fmtNumSafe(c.nativeIn, c.toCurrency)
          : fmtNumSafe(c.amountBase, base);
        return '<div class="flow-corridor">' +
          '<div class="flow-corridor-route">' +
            '<span class="flow-corridor-end" title="' + escapeHtml(c.fromAlias) + '">' + escapeHtml(c.fromAlias) + '</span>' +
            '<span class="flow-corridor-arrow">-&gt;</span>' +
            '<span class="flow-corridor-end" title="' + escapeHtml(c.toAlias) + '">' + escapeHtml(c.toAlias) + '</span>' +
          '</div>' +
          '<div class="flow-corridor-meta tabular">' +
            '<span class="flow-kind-tag">' + escapeHtml(kindLbl) + ' · ' + c.count + 'x</span>' +
            '<strong style="color:var(--ink)">' + escapeHtml(fxDetail) + '</strong>' +
          '</div>' +
        '</div>';
      }).join("");

      const bucketsHtml = buckets.length === 0
        ? '<div class="body-sm">Tag accounts as Pocket, Savings, Portfolio, or Loan in Accounts.</div>'
        : buckets.slice(0, 6).map((b) => {
            const roleLbl = (ACC_ROLE_CFG[b.accountType] || ACC_ROLE_CFG.other).short;
            const stats = [];
            if (b.fundedFromHubBase > 0) stats.push('Funded <strong>+' + fmtNumSafe(b.fundedFromHubBase, base) + '</strong>');
            if (b.returnedToHubBase > 0) stats.push('Ret <strong>-' + fmtNumSafe(b.returnedToHubBase, base) + '</strong>');
            if (b.spentDirectlyBase > 0) stats.push('Paid <strong>-' + fmtNumSafe(b.spentDirectlyBase, base) + '</strong>');
            stats.push('Bal <strong>' + fmtNumSafe(b.balance, b.currency) + '</strong>');
            return '<div class="flow-node" data-flow-acc="' + escapeHtml(b.id) + '">' +
              '<div class="flow-node-top">' +
                '<div style="display:flex;align-items:center;gap:7px;min-width:0">' +
                  renderBankLogo(b.bankName, "", null, "xs") +
                  '<span class="flow-node-name">' + escapeHtml(b.alias) + '</span>' +
                '</div>' +
                '<span class="acc-role-pill ' + escapeHtml(b.accountType) + '">' + escapeHtml(roleLbl) + '</span>' +
              '</div>' +
              '<div class="flow-node-stats tabular">' + stats.join("") + (b.notes ? '<span>· ' + escapeHtml(b.notes) + '</span>' : '') + '</div>' +
            '</div>';
          }).join("");

      grid.innerHTML =
        '<div class="flow-col">' +
          '<div class="flow-col-head"><span>1. Flow hubs</span><span class="mono">' + hubs.length + '</span></div>' +
          hubsHtml +
        '</div>' +
        '<div class="flow-col">' +
          '<div class="flow-col-head"><span>2. Pockets, savings &amp; loans</span><span class="mono">' + buckets.length + '</span></div>' +
          bucketsHtml +
        '</div>' +
        (corridors.length > 0
          ? '<div class="flow-col flow-col-wide">' +
              '<div class="flow-col-head"><span>3. Internal corridors (deduplicated)</span><span class="mono">' + corridors.length + '</span></div>' +
              corridorsHtml +
            '</div>'
          : '');

      grid.querySelectorAll("[data-flow-acc]").forEach((el) => {
        const openAcc = () => {
          jumpToTransactions({
            accountId: el.dataset.flowAcc,
            includeTransfers: true,
            dateFrom: period?.dateFrom,
            dateTo: period?.dateTo,
          });
        };
        el.addEventListener("click", openAcc);
        bindKeyboardClick(el, openAcc);
      });

      const movers = trends?.topCategoryMovers || [];
      if (movers.length > 0 && trends?.previousMonth) {
        moversEl.classList.remove("hidden");
        moversEl.innerHTML =
          '<span class="label-sm" style="margin-right:4px">MoM shifts vs ' + escapeHtml(fmtShortMonth(trends.previousMonth)) + ':</span>' +
          movers.slice(0, 5).map((m) => {
            const up = m.deltaBase > 0;
            const sign = up ? "+" : "";
            const pctStr = m.changePct !== null ? " (" + sign + m.changePct + "%)" : "";
            return '<button type="button" class="mover-chip" data-mover-cat="' + escapeHtml(m.category) + '">' +
              '<span>' + escapeHtml(m.category) + '</span>' +
              '<span class="mover-delta ' + (up ? "up" : "down") + '">' + sign + fmtNumSafe(m.deltaBase, base) + pctStr + '</span>' +
            '</button>';
          }).join("");
        moversEl.querySelectorAll("[data-mover-cat]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const cName = btn.dataset.moverCat;
            jumpToTransactions({
              category: cName === "Uncategorized" ? "" : cName,
              onlyUncategorized: cName === "Uncategorized",
              direction: "debit",
              dateFrom: period?.dateFrom,
              dateTo: period?.dateTo,
            });
          });
        });
      } else {
        moversEl.classList.add("hidden");
        moversEl.innerHTML = "";
      }
    }

    // Inline Budget Composer
    $("openBudgetComposerBtn").addEventListener("click", () => {
      $("newBudgetCurrency").value = appState?.config?.baseCurrency || "RON";
      $("newBudgetTargetValWrap").classList.toggle("hidden", $("newBudgetTargetType").value === "total");
      if (selectedEntityFilter !== "all" && selectedEntityFilter !== "business") {
        $("newBudgetEntity").value = selectedEntityFilter;
      }
      $("budgetComposerForm").classList.add("show");
      $("newBudgetName").focus();
    });
    $("cancelBudgetBtn").addEventListener("click", () => {
      $("budgetComposerForm").classList.remove("show");
      $("budgetComposerForm").reset();
      $("newBudgetTargetValWrap").classList.remove("hidden");
    });
    $("newBudgetTargetType").addEventListener("change", () => {
      const isTotal = $("newBudgetTargetType").value === "total";
      $("newBudgetTargetValWrap").classList.toggle("hidden", isTotal);
    });
    $("budgetComposerForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = $("saveBudgetBtn");
      btn.disabled = true;
      try {
        const targetType = $("newBudgetTargetType").value;
        await api("POST", "/api/budgets", {
          name: $("newBudgetName").value.trim(),
          targetType,
          targetValue: targetType === "total" ? null : $("newBudgetTargetValue").value.trim(),
          monthlyLimit: Number($("newBudgetLimit").value),
          currency: $("newBudgetCurrency").value,
          entityId: $("newBudgetEntity").value || null,
        });
        $("budgetComposerForm").classList.remove("show");
        $("budgetComposerForm").reset();
        $("newBudgetTargetValWrap").classList.remove("hidden");
        showToast("Budget saved", "Monthly tracking active", "ok");
        await loadReports();
      } catch (err) {
        showToast("Budget error", err.message, "err");
      } finally {
        btn.disabled = false;
      }
    });

    let demoConfirmTimer = null;
    $("demoToggleBtn").addEventListener("click", async () => {
      const btn = $("demoToggleBtn");
      if (btn.dataset.confirmArmed !== "1") {
        btn.dataset.confirmArmed = "1";
        btn.classList.add("btn-confirm");
        btn.textContent = "Confirm remove?";
        if (demoConfirmTimer) clearTimeout(demoConfirmTimer);
        demoConfirmTimer = setTimeout(() => {
          btn.dataset.confirmArmed = "";
          btn.classList.remove("btn-confirm");
          btn.textContent = "Remove demo data";
        }, 4000);
        return;
      }
      if (demoConfirmTimer) { clearTimeout(demoConfirmTimer); demoConfirmTimer = null; }
      btn.dataset.confirmArmed = "";
      btn.classList.remove("btn-confirm");
      btn.disabled = true;
      try {
        await api("POST", "/api/demo/clear");
        showToast("Demo data removed", "Showing your real accounts only", "info");
        closeTxDrawer();
        txState.offset = 0;
        repState.data = null;
        await refreshStatus();
        if (activeStep === "transactions") await loadTransactions(true);
        if (activeStep === "reports") await loadReports();
      } catch (e) {
        showToast("Action failed", e.message, "err");
      } finally {
        btn.disabled = false;
      }
    });

    $("copySnippetBtn").addEventListener("click", () => {
      copyText($("mcpSnippet").textContent, "JSON copied", "Paste into local MCP config");
    });

    // Remote & Cloud Agents Gateway controls
    $("copyGwMcpBtn").addEventListener("click", () => {
      const url = appState?.gateway?.activeMcpUrl || $("gwMcpUrlText").textContent;
      copyText(url, "MCP endpoint copied", url);
    });
    $("copyGwSseBtn").addEventListener("click", () => {
      const url = appState?.gateway?.activeSseUrl || "http://127.0.0.1:8789/sse";
      copyText(url, "SSE endpoint copied", url);
    });
    $("gwToggleBtn").addEventListener("click", async () => {
      const btn = $("gwToggleBtn");
      const currentlyRunning = Boolean(appState?.gateway?.running);
      btn.disabled = true;
      try {
        const gw = await api("POST", "/api/gateway/toggle", { enabled: !currentlyRunning });
        if (appState) appState.gateway = gw;
        renderGateway(gw, appState?.entities || []);
        showToast(
          gw.running ? "MCP Gateway started" : "MCP Gateway stopped",
          gw.running ? gw.localMcpUrl : "Port 8789 closed",
          gw.running ? "ok" : "info"
        );
      } catch (e) {
        showToast("Gateway error", e.message, "err");
      } finally {
        btn.disabled = false;
      }
    });
    $("gwTunnelBtn").addEventListener("click", async () => {
      const btn = $("gwTunnelBtn");
      const tunnelRunning = appState?.gateway?.tunnel?.state === "running";
      btn.disabled = true;
      const origText = btn.textContent;
      btn.textContent = tunnelRunning ? "Stopping..." : "Starting tunnel...";
      try {
        const gw = await api("POST", "/api/gateway/tunnel", { enabled: !tunnelRunning });
        if (appState) appState.gateway = gw;
        renderGateway(gw, appState?.entities || []);
        if (gw.tunnel?.state === "running" && gw.tunnel?.mcpUrl) {
          showToast("HTTPS tunnel live", gw.tunnel.mcpUrl, "ok", 5000);
        } else {
          showToast("HTTPS tunnel stopped", "Gateway remains local-only", "info");
        }
      } catch (e) {
        showToast("Tunnel error", e.message, "err", 5500);
        await refreshGateway();
      } finally {
        btn.disabled = false;
        if (btn.textContent === "Starting tunnel..." || btn.textContent === "Stopping...") {
          btn.textContent = origText;
        }
      }
    });

    $("openTokenComposerBtn").addEventListener("click", () => {
      const form = $("tokenComposerForm");
      form.classList.toggle("show");
      if (form.classList.contains("show")) {
        $("newTokenName").focus();
      }
    });
    $("cancelTokenBtn").addEventListener("click", () => {
      $("tokenComposerForm").classList.remove("show");
      $("tokenComposerForm").reset();
    });
    $("tokenComposerForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = $("newTokenName").value.trim();
      if (!name) return;
      const btn = $("createTokenBtn");
      btn.disabled = true;
      try {
        const res = await api("POST", "/api/gateway/tokens", {
          name,
          scope: $("newTokenScope").value,
          entityScope: $("newTokenEntity").value || null,
        });
        latestMintedSecret = {
          name: res.token.name,
          plaintext: res.plaintext,
          scope: res.token.scope,
          entityLabel: res.token.entityLabel,
        };
        if (appState) appState.gateway = res.gateway;
        $("tokenComposerForm").classList.remove("show");
        $("tokenComposerForm").reset();
        renderGateway(res.gateway, appState?.entities || []);
        document.querySelector('[data-step="clients"]')?.classList.add("done");
        showToast("API key created", "Copy your Bearer secret now (shown once)", "ok", 5000);
      } catch (err) {
        showToast("Key creation failed", err.message, "err");
      } finally {
        btn.disabled = false;
      }
    });

    $("dismissRevealBtn").addEventListener("click", () => {
      latestMintedSecret = null;
      renderGatewayReveal(appState?.gateway);
    });
    $("copyRevealUrlBtn").addEventListener("click", () => {
      copyText($("gwRevealUrl").textContent, "MCP URL copied", "");
    });
    $("copyRevealBearerBtn").addEventListener("click", () => {
      const txt = latestMintedSecret ? "Bearer " + latestMintedSecret.plaintext : "";
      if (txt) copyText(txt, "Bearer token copied", "Paste into Authorization header");
    });
    $("copyRevealJsonBtn").addEventListener("click", () => {
      copyText($("gwRevealJson").textContent, "Remote MCP JSON copied", "Ready for Hark, Grokbot, Claude, ChatGPT, n8n");
    });

    document.querySelectorAll("[data-prompt]").forEach((btn) => {
      btn.addEventListener("click", () => {
        copyText(btn.dataset.prompt, "Prompt copied", btn.dataset.prompt);
      });
    });

    document.querySelectorAll("#accViewSeg [data-acc-view]").forEach((btn) => {
      btn.addEventListener("click", () => {
        accViewMode = btn.dataset.accView || "bank";
        syncAccViewButtons();
        if (appState?.overview) {
          const base = appState.config?.baseCurrency || "RON";
          renderAccountsPanel(appState.overview, base, appState.entities || [], appState.overview.entityScope?.label || "All");
        }
      });
    });

    $("accEmptyToggleBtn")?.addEventListener("click", () => {
      showEmptyAccounts = !showEmptyAccounts;
      if (appState?.overview) {
        const base = appState.config?.baseCurrency || "RON";
        renderAccountsPanel(appState.overview, base, appState.entities || [], appState.overview.entityScope?.label || "All");
      }
    });

    let forecastData = null;
    let forecastRows = [];
    let forecastPlot = null;

    function forecastAmount(value) {
      return value == null ? "Unavailable" : value.toLocaleString("en-US", { minimumFractionDigits:2, maximumFractionDigits:2 });
    }

    function forecastDate(date) {
      return date ? new Date(date + "T12:00:00").toLocaleDateString("en-GB", { day:"numeric", month:"short" }) : "";
    }

    function forecastWorkspace() {
      return forecastData?.byEntity.find(f => f.entityId === $("fcOwner").value);
    }

    function forecastAccountName(f, id) {
      return f.accounts.find(a => a.accountId === id)?.alias || "Funding account unknown";
    }

    function displayForecast(data) {
      forecastData = data;
      const owners = data?.byEntity || [];
      $("plForecast").hidden = !owners.length;
      forecastPlot = null;
      if (!owners.length) return;
      $("fcRange").textContent = data.asOfDate + " to " + data.throughDate + " · " + data.baseCurrency;
      const previous = $("fcOwner").value;
      $("fcOwner").replaceChildren(...owners.map(o => new Option(o.entityName, o.entityId)));
      if (owners.some(o => o.entityId === previous)) $("fcOwner").value = previous;
      changeForecastWorkspace();
    }

    function changeForecastWorkspace() {
      const f = forecastWorkspace();
      if (!f) return;
      const selected = $("fcAccount").value;
      $("fcAccount").replaceChildren(new Option("Workspace cash",""),
        ...f.accounts.map(a => new Option(a.alias + " (" + a.currency + ")",a.accountId)));
      if (f.accounts.some(a => a.accountId === selected)) $("fcAccount").value = selected;
      forecastRows = [f.today, ...f.days];
      $("fcDay").replaceChildren(...forecastRows.map((r,i) => new Option((i ? "" : "Today · ") + forecastDate(r.date), i)));
      const notes = [...forecastData.assumptions];
      notes.push(...new Set(f.issues.filter(i => i.code !== "card_statement").map(i => i.message)));
      if (f.unknownCardExposureBase > 0) {
        notes.push("Unknown card payments could reduce the low to " + forecastAmount(f.minimumIfCardsDueBase) +
          " " + forecastData.baseCurrency + ". Confirm the current statement in the purchase check.");
      }
      for (const r of f.variableSpending.filter(r => r.totalBase > 0)) {
        notes.push(forecastAccountName(f,r.accountId) + " · " + forecastAmount(r.dailyBase) + " " + forecastData.baseCurrency +
          " per day from " + r.coveredDays + " days (" + r.coveredMonths.join(", ") + ").");
      }
      const scores = [];
      for (const [days,metrics] of [[7,f.accuracy.at7Days],[30,f.accuracy.at30Days]]) {
        const prefix = days + " days · ";
        scores.push(prefix + (!metrics.compared ? "Waiting for matching balance observations." :
          metrics.compared + " comparison(s). Median absolute error " + forecastAmount(metrics.medianAbsoluteErrorBase) +
          " " + forecastData.baseCurrency + " vs " + forecastAmount(metrics.baselineMedianAbsoluteErrorBase) +
          " for payments only. Missed deficits " + metrics.missedDeficits + " · false alarms " + metrics.falseAlarms + "."));
      }
      scores.push("Saved daily snapshots " + f.accuracy.snapshots + " · more details needed " + f.accuracy.needsInfoCount +
        ". Comparisons use balances observed on the target day, so they cannot measure temporary dips within that day.");
      const paragraph = text => { const p = document.createElement("p"); p.textContent = text; return p; };
      $("fcNotes").replaceChildren(...notes.map(paragraph));
      $("fcScores").replaceChildren(...scores.map(paragraph));
      changeForecastAccount();
    }

    function changeForecastAccount() {
      const f = forecastWorkspace();
      if (!f) return;
      const a = f.accounts.find(a => a.accountId === $("fcAccount").value);
      const gap = a ? a.firstShortfall : f.firstAccountShortfall;
      const risk = a ? null : f.firstBelowReserve;
      const ccy = forecastData.baseCurrency;
      const messages = [];
      const opening = a ? a.openingBase : f.openingBalanceBase;
      const low = a ? a.minimumBase : f.minimumBalanceBase;
      const date = a ? a.minimumDate : f.minimumDate;
      const end = a ? a.closingBase : f.closingBalanceBase;
      if (opening == null || low == null || end == null) {
        messages.push("Forecast unavailable. " + [...new Set(f.issues.filter(i => ["stale_balance","incomplete_sync","no_accounts","missing_fx"].includes(i.code)).map(i => i.message))].join(" "));
      } else {
        if (risk) messages.push(forecastDate(risk.date) + " · " + risk.name + " leaves cash " + forecastAmount(risk.shortfallBase) + " " + ccy + " below reserve.");
        if (gap) messages.push(forecastDate(gap.date) + " · " + forecastAccountName(f,gap.accountId) + " is short by " +
          forecastAmount(gap.shortfallBase) + " " + ccy + " after " + gap.name + ".");
        if (!a && f.unknownCardExposureBase > 0) {
          messages.push("The low could reach " + forecastAmount(f.minimumIfCardsDueBase) + " " + ccy + " if all unconfirmed card balances fall due.");
        }
        if (!a && f.issues.some(i=>i.code === "unknown_payday" || i.code === "unknown_income_amount")) messages.push("No new income assumed.");
        if (!a && f.issues.some(i=>i.code === "limited_history" || i.code === "unpriced_history")) messages.push("Spending history is incomplete.");
        if (!a && f.unassignedPaymentsBase > 0) messages.push(forecastAmount(f.unassignedPaymentsBase) + " " + ccy + " has no assigned payment account.");
        if (a && !a.liquid) messages.push("This balance is separate from workspace cash.");
      }
      $("fcNotice").textContent = messages.join(" ");
      $("fcNotice").classList.toggle("risk", Boolean(risk || gap));
      $("fcTimeline").hidden = opening == null || low == null || end == null;
      forecastPlot = null;
      if ($("fcTimeline").hidden) return;
      $("fcOpening").textContent = forecastAmount(opening);
      $("fcStart").textContent = forecastDate(forecastData.asOfDate);
      $("fcLow").textContent = forecastAmount(low);
      $("fcLowDate").textContent = forecastDate(date);
      $("fcClosing").textContent = forecastAmount(end);
      $("fcEnd").textContent = forecastDate(forecastData.throughDate);
      const closes = forecastRows.map(r=>a ? r.accountBalancesBase[a.accountId] : r.closingBase);
      const lows = forecastRows.map((r,i)=>{
        if (!a) return r.minimumBase;
        const levels = r.events.filter(e=>e.accountId===a.accountId).map(e=>e.accountBalanceAfterBase).filter(n=>n!=null);
        return Math.min(i===0 ? opening : closes[i-1], closes[i], ...levels);
      });
      const threshold = a ? (["card","loan"].includes(a.type) ? null : 0) : f.safetyBufferBase;
      const baseline = a ? [] : forecastRows.map(r=>r.baselineBase);
      const first = risk?.date || gap?.date || date;
      $("fcDay").selectedIndex = Math.max(0,forecastRows.findIndex(r=>r.date === first));
      forecastPlot = {closes,lows,threshold,baseline,accountId:a?.accountId};
      $("fcAxis").innerHTML = [0,10,20,30].map(i=>"<span>" + forecastDate(forecastRows[i].date) + "</span>").join("");
      $("fcKey").innerHTML = "<span>Closing</span>" + (a ? "" : "<span class='fc-base'>Payments only</span>") +
        (threshold == null ? "" : "<span class='fc-min'>" + (a ? "Zero" : "Reserve " + forecastAmount(threshold)) + "</span>") +
        (lows.some((n,i)=>n<closes[i] && (i===0 || n<closes[i-1])) ? "<span class='fc-dip'>Intraday low</span>" : "");
      showForecastDay();
    }

    function showForecastDay() {
      if (!forecastPlot) return;
      const {closes,lows,threshold,baseline,accountId} = forecastPlot;
      const f = forecastWorkspace();
      const i = $("fcDay").selectedIndex;
      const day = forecastRows[i];
      $("fcPrev").disabled = i === 0;
      $("fcNext").disabled = i === forecastRows.length-1;
      $("fcDayClose").textContent = "Low " + forecastAmount(lows[i]) + " · Close " + forecastAmount(closes[i]) + " " + forecastData.baseCurrency;
      const events = day.events.filter(e=>!accountId || e.accountId===accountId || e.destinationAccountId===accountId);
      $("fcEvents").innerHTML = events.map(e=>{
        const isCredit = accountId && e.destinationAccountId===accountId;
        const value = isCredit && e.amountBase != null ? (e.principalBase ?? -e.amountBase) : e.amountBase;
        const after = !accountId ? e.balanceAfterBase : isCredit ? e.destinationBalanceAfterBase : e.accountBalanceAfterBase;
        const label = e.certainty === "confirmed" ? "Confirmed" : "Estimated";
        const source = e.dueDate && e.dueDate!==e.date ? " · due " + forecastDate(e.dueDate) : "";
        const account = forecastAccountName(f,e.accountId) + (e.destinationAccountId ? " → " + forecastAccountName(f,e.destinationAccountId) : "");
        return "<div class='fc-payment'><div>" + escapeHtml(e.name) + "<small>" + escapeHtml(label + " · " + account + source) +
          "</small></div><div class='tabular'>" + (value>0 ? "+" : "") + forecastAmount(value) + "<small>After " + forecastAmount(after) + "</small></div></div>";
      }).join("") || "<div class='fc-payment body-sm'>No projected movements on this date.</div>";
      drawForecast();
    }

    function drawForecast() {
      if (!forecastPlot || !$("fcChart").clientWidth) return;
      const {closes,lows,threshold,baseline} = forecastPlot;
      const width = $("fcChart").clientWidth, height = $("fcChart").clientHeight;
      const values = [...lows,...closes,...baseline];
      if (threshold != null) values.push(threshold);
      const high = Math.max(...values), low = Math.min(...values);
      const x = i=>54 + (width-62)*i/(closes.length-1);
      const y = n=>high===low ? height/2 : 10 + (height-20)*(high-n)/(high-low);
      const active = $("fcDay").selectedIndex;
      const stroke = (values,color,dash)=>"<path fill='none' stroke='" + color + "' stroke-width='2' stroke-dasharray='" + dash +
        "' d='" + values.map((n,i)=>(i?"L":"M")+x(i)+","+y(n)).join(" ") + "'/>";
      const guide = (n,color,dash)=>"<line x1='54' x2='" + (width-8) + "' y1='" + y(n) + "' y2='" + y(n) + "' stroke='" + color + "' stroke-dasharray='" + dash + "'/>";
      const labels = (high===low?[low]:[low,(high+low)/2,high]).map(n=>
        guide(n,"var(--hairline)","none") + "<text fill='var(--muted-ink)' x='47' y='" + (y(n)+4) +
        "' text-anchor='end' font-size='11'>" + n.toLocaleString("en-US",{notation:"compact",maximumFractionDigits:1}) + "</text>").join("");
      const dips = lows.map((n,i)=>n<closes[i] && (i===0 || n<closes[i-1]) ?
        "<line x1='" + x(i) + "' x2='" + x(i) + "' y1='" + y(closes[i]) + "' y2='" + y(n) +
        "' stroke='var(--error)' stroke-width='2'/><circle cx='" + x(i) + "' cy='" + y(n) + "' r='3' fill='var(--error)'/>" : "").join("");
      $("fcChart").innerHTML = "<svg aria-label='Projected closing balances and daily lows. Choose a day below for details.' role='img' viewBox='0 0 " + width + " " + height + "'>" +
        labels + (threshold==null?"":guide(threshold,"var(--error)","5 4")) + (baseline.length?stroke(baseline,"var(--muted-ink)","2 5"):"") +
        stroke(closes,"var(--ink)","none") + dips + "<line x1='" + x(active) + "' x2='" + x(active) + "' y1='0' y2='" + height +
        "' stroke='var(--muted-ink)' stroke-dasharray='3 3'/><circle cx='" + x(active) + "' cy='" + y(closes[active]) +
        "' r='5' fill='var(--ink)' stroke='var(--surface)' stroke-width='2'/></svg>";
    }

    $("fcOwner").addEventListener("change",changeForecastWorkspace);
    $("fcAccount").addEventListener("change",changeForecastAccount);
    $("fcDay").addEventListener("change",showForecastDay);
    $("fcPrev").addEventListener("click",()=>{ $("fcDay").selectedIndex--; showForecastDay(); });
    $("fcNext").addEventListener("click",()=>{ $("fcDay").selectedIndex++; showForecastDay(); });
    $("fcChart").addEventListener("click",e=>{
      const rect = $("fcChart").getBoundingClientRect();
      const last = forecastRows.length-1;
      $("fcDay").selectedIndex = Math.max(0,Math.min(last,Math.round((e.clientX-rect.left-54)*last/(rect.width-62))));
      showForecastDay();
    });
    new ResizeObserver(drawForecast).observe($("fcChart"));

    let plannerVersion = 0;
    let purchaseVersion = 0;
    let planningOwners = [];
    let planningCurrency = "RON";

    function clearDecision() {
      ++purchaseVersion;
      $("plVerdict").textContent = "";
      $("plCheck").disabled = !$("plBuyer").value;
    }

    function selectedBuyer() {
      return planningOwners.find(x => x.entityId === $("plBuyer").value);
    }

    function fillCardPayment() {
      const card = selectedBuyer()?.cards.find(c => c.accountId === $("plCard").value);
      $("plDueLabel").textContent = "Remaining payment" + (card ? " (" + card.currency + ")" : "");
      $("plDueAmount").value = card?.amountDue ?? "";
      $("plDueAmount").max = card?.outstanding ?? "";
      $("plDueDate").value = card?.dueDate ?? "";
      $("plPayer").replaceChildren(new Option("Unassigned", ""), ...(selectedBuyer()?.cashAccounts || [])
        .map(a=>new Option(a.alias + " (" + a.currency + ")",a.accountId)));
      $("plPayer").value = card?.paymentAccountId ?? "";
    }

    function showBuyer() {
      clearDecision();
      const buyer = selectedBuyer();
      const source = { configured_payday: "Set payday", inferred_income: "Estimated payday", default_next_month: "30-day window" };
      $("plWindow").textContent = buyer ? source[buyer.nextIncomeSource] + " · through " + buyer.windowEnd : "";
      $("plIssues").textContent = [...new Set((buyer?.issues || []).filter(i => i.code !== "card_statement").map(i => i.message))].join(" ");
      $("plCardBox").hidden = !buyer?.cards.length;
      $("plCard").replaceChildren(...(buyer?.cards || []).map(c => {
        const name = appState?.overview?.accounts?.find(a => a.id === c.accountId)?.alias || "Card";
        return new Option(name + " · " + c.outstanding.toFixed(2) + " " + c.currency + " owed", c.accountId);
      }));
      fillCardPayment();
    }

    function showPurchaseForms(data, currency) {
      const previous = $("plBuyer").value;
      planningCurrency = currency;
      planningOwners = data.byEntity || [];
      $("plBuyer").replaceChildren(...planningOwners.map(o => new Option(o.entityName, o.entityId)));
      if (planningOwners.length !== 1) {
        $("plBuyer").add(new Option("Choose a workspace", ""), 0);
        $("plBuyer").value = planningOwners.some(o => o.entityId === previous) ? previous : "";
      }
      $("plAmountLabel").textContent = "Price (" + currency + ")";
      $("plDueDate").min = data.asOfDate;
      showBuyer();
    }

    $("plPrice").addEventListener("input", clearDecision);
    $("plBuyer").addEventListener("change", showBuyer);
    $("plCard").addEventListener("change", fillCardPayment);
    $("plDecision").addEventListener("submit", async (e) => {
      e.preventDefault();
      const buyer = selectedBuyer();
      if (!buyer) return;
      const version = ++purchaseVersion;
      $("plCheck").disabled = true;
      $("plVerdict").textContent = "Checking…";
      try {
        const query = new URLSearchParams({ entity: "id:" + buyer.entityId, amount: $("plPrice").value, currency: planningCurrency });
        const result = await api("GET", "/api/can-afford?" + query);
        if (version !== purchaseVersion) return;
        const label = { yes: "Yes", no: "No", needs_info: "More details needed" }[result.decision];
        let available = "";
        if (result.maximumFreeMoneyBase != null) {
          available = " Available after the reserve and payments: " + result.freeMoneyNowBase.toFixed(2);
          if (result.maximumFreeMoneyBase !== result.freeMoneyNowBase) available += " to " + result.maximumFreeMoneyBase.toFixed(2);
          available += " " + planningCurrency + ".";
        }
        if (result.decision === "yes") available += " After purchase: " + result.freeMoneyAfterPurchaseBase.toFixed(2) + " " + planningCurrency + ".";
        $("plVerdict").textContent = label + ". " + result.reason + available;
        const b = result.breakdown;
        const oldest = b.balancesAsOf.map(a => a.updatedAt?.slice(0,10)).filter(Boolean).sort()[0];
        $("plIssues").textContent = "Reserve " + b.safetyBufferBase.toFixed(2) + " · upcoming payments " +
          b.upcomingObligationsBeforeIncomeBase.toFixed(2) + " · additional holds " + b.pendingBase.toFixed(2) + " " + planningCurrency + ". " + (oldest ? "Oldest balance " + oldest + ". " : "") +
          [...new Set(result.issues.filter(i => i.code !== "card_statement" && i.message !== result.reason).map(i => i.message))].join(" ");
      } catch (err) {
        if (version === purchaseVersion) $("plVerdict").textContent = err.message;
      } finally {
        if (version === purchaseVersion) $("plCheck").disabled = false;
      }
    });

    $("plStatement").addEventListener("submit", async (e) => {
      e.preventDefault();
      const buyer = selectedBuyer();
      if (!buyer) return;
      const btn = e.currentTarget.querySelector("button");
      btn.disabled = true;
      try {
        await api("POST", "/api/planning", { entity: buyer.entityId, cardStatement: {
          paymentAccountId: $("plPayer").value || null,
          accountId: $("plCard").value, amountDue: Number($("plDueAmount").value), dueDate: $("plDueDate").value,
        } });
        showToast("Statement saved", "The amount applies only to this cycle.", "ok");
        await loadPlanner();
        if (selectedBuyer()?.entityId === buyer.entityId && $("plPrice").value) $("plDecision").requestSubmit();
      } catch (err) {
        showToast("Could not save statement", err.message, "err");
      } finally {
        btn.disabled = false;
      }
    });

    async function loadPlanner() {
      const version = ++plannerVersion;
      displayForecast(null);
      clearDecision();
      $("plCheck").disabled = true;
      $("plCardBox").hidden = true;
      const filter = selectedEntityFilter;
      const exact = appState?.entities?.some(e => e.id === filter);
      const entity = filter && filter !== "all" ? "?entity=" + encodeURIComponent(exact ? "id:" + filter : filter) : "";
      try {
        const [subsData, debtsData, survData, wishData, revData, briefData, forecast] = await Promise.all([
          api("GET", "/api/subscriptions" + entity),
          api("GET", "/api/debts" + entity),
          api("GET", "/api/survival" + entity),
          api("GET", "/api/wishlist" + entity),
          api("GET", "/api/review-queue" + entity),
          api("GET", "/api/briefing" + entity),
          api("GET", "/api/forecast" + entity).catch(err => {
            if (version === plannerVersion) showToast("Forecast unavailable",err.message,"err");
            return null;
          }),
        ]);
        if (version !== plannerVersion || filter !== selectedEntityFilter) return;
        const ccy = subsData.baseCurrency || appState?.config?.baseCurrency || "RON";
        const fmt = (n) => Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " " + ccy;

        $("plBriefingWeek").textContent = "Week of " + (briefData.weekStart || "-");
        $("plKpiSubs").textContent = fmt(subsData.totals?.totalMonthlyBase || 0);
        $("plKpiSubsSplit").textContent = "Personal " + fmt(subsData.totals?.personal?.monthlyBase || 0) + " · Business " + fmt(subsData.totals?.business?.monthlyBase || 0);
        $("plKpiDebts").textContent = fmt(debtsData.totalMonthlyRepaymentsIncrementalBase || 0);
        $("plKpiDebtsTotal").textContent = "Tracked debt " + fmt(debtsData.totalOwedBase || 0);
        const money = survData.availableMoney;
        const bankDebt = $("plBankDebt");
        bankDebt.hidden = !money || (money.cardDebtBase === 0 && money.overdraftBase === 0);
        if (!bankDebt.hidden) {
          bankDebt.textContent = money.netLiquidAfterCardsAndOverdraftsBase == null
            ? "Missing exchange rate for bank debt"
            : "Cash after cards and overdrafts " + fmt(money.netLiquidAfterCardsAndOverdraftsBase);
        }
        $("plKpiSurvival").textContent = survData.monthlyCosts?.bareMinimumMonthlyBase > 0 ? fmt(survData.monthlyCosts.bareMinimumMonthlyBase) : "Setup needed";
        $("plKpiRunway").textContent = survData.runway?.runwayMonthsAtMinimum != null
          ? survData.runway.runwayMonthsAtMinimum + " mo liquid · " + (survData.runway.runwayMonthsAtMinimumWithSavings ?? "-") + " mo w/ savings"
          : (survData.unprioritizedItems?.length || 0) + " item(s) need priority";
        showPurchaseForms(wishData, ccy);
        displayForecast(forecast);
        $("plKpiFreeMoney").textContent = planningOwners.length > 1 ? "By workspace" :
          wishData.summary.maximumFreeMoneyBase == null ? "Check details" : fmt(wishData.summary.freeMoneyNowBase);
        $("plKpiSurplus").textContent = "Surplus: " + fmt(wishData.summary?.normalizedMonthlySurplusBase || 0) + "/mo";

        $("plSubsMeta").textContent = (subsData.count || 0) + " tracked";
        const subsRows = (subsData.subscriptions || []).map((s) =>
          "<tr>" +
          "<td><strong>" + escapeHtml(s.merchant) + "</strong>" + (s.userNote ? "<div class='label-sm'>" + escapeHtml(s.userNote) + "</div>" : "") + "</td>" +
          "<td><span class='mono'>" + escapeHtml(s.status) + "</span></td>" +
          "<td>" + escapeHtml(s.cadence) + "</td>" +
          "<td class='num mono'>" + escapeHtml(s.trialEndDate || s.nextExpectedDate || "-") + "</td>" +
          "<td class='num mono'>" + fmt(s.monthlyEquivalentBase) + "</td>" +
          "<td class='num'>" +
          (s.status === "pending_confirmation" ? "<button class='btn btn-sm' data-sub-act='confirm' data-sub-id='" + escapeHtml(s.id) + "'>Confirm</button> " : "") +
          (s.status !== "ignored" ? "<button class='btn btn-sm' data-sub-act='ignore' data-sub-id='" + escapeHtml(s.id) + "'>Ignore</button>" : "") +
          "</td></tr>"
        ).join("");
        $("plSubsTbody").innerHTML = subsRows || "<tr><td colspan='6' class='body-sm'>No subscriptions detected yet.</td></tr>";

        $("plDebtsMeta").textContent = (debtsData.activeCount || 0) + " active";
        const debtRows = (debtsData.debts || []).map((d) =>
          "<tr>" +
          "<td><strong>" + escapeHtml(d.lender) + "</strong></td>" +
          "<td>" + escapeHtml(d.debtType) + "</td>" +
          "<td class='num mono'>" + Number(d.balanceLeft).toFixed(2) + " " + escapeHtml(d.currency) + "</td>" +
          "<td class='num mono'>" + (d.monthlyPayment != null ? Number(d.monthlyPayment).toFixed(2) + " " + escapeHtml(d.currency) : "Flexible") + "</td>" +
          "<td class='num mono'>" + Number(d.interestRateApr).toFixed(2) + "%</td>" +
          "<td class='num mono'>" + escapeHtml(d.amortization?.expectedPayoffDate || (d.amortization?.negativeAmortization ? "Negative amort." : "-")) + "</td>" +
          "</tr>"
        ).join("");
        $("plDebtsTbody").innerHTML = debtRows || "<tr><td colspan='6' class='body-sm'>No debts tracked yet.</td></tr>";

        $("plWishMeta").textContent = (wishData.items?.length || 0) + " items";
        const wishRows = (wishData.items || []).map((w) =>
          "<tr>" +
          "<td><strong>" + escapeHtml(w.name) + "</strong></td>" +
          "<td><span class='mono'>" + escapeHtml(w.decision === "needs_info" ? "Needs details" : w.status) + "</span></td>" +
          "<td class='num mono'>" + Number(w.price).toFixed(2) + " " + escapeHtml(w.currency) + "</td>" +
          "<td class='num mono'>" + Number(w.coveragePct).toFixed(0) + "%</td>" +
          "<td class='num mono'>" + escapeHtml(w.expectedAffordableDate || "-") + "</td>" +
          "</tr>"
        ).join("");
        $("plWishTbody").innerHTML = wishRows || "<tr><td colspan='5' class='body-sm'>No wish list items yet.</td></tr>";

        const cutRows = (survData.cutList || []).map((c) =>
          "<tr>" +
          "<td>" + escapeHtml(c.name) + "</td>" +
          "<td><span class='mono'>" + escapeHtml(c.priority) + "</span></td>" +
          "<td class='num mono'>" + fmt(c.monthlySavingBase) + "</td>" +
          "<td class='num mono'>" + fmt(c.runningMonthlySavingBase) + "</td>" +
          "<td class='num mono'>" + (c.liquidRunwayAfterCutMonths != null ? c.liquidRunwayAfterCutMonths + " mo" : "-") + "</td>" +
          "</tr>"
        ).join("");
        $("plCutTbody").innerHTML = cutRows || "<tr><td colspan='5' class='body-sm'>Set expense priorities to build your cut list.</td></tr>";

        const revItems = [];
        for (const r of (revData.importReviews?.items || [])) {
          revItems.push(
            "<tr><td class='mono'>" + escapeHtml(r.bookingDate) + "</td><td>Import near-match</td><td>" +
            escapeHtml((r.merchantName || r.description || "Row") + " (" + r.matchReason + ")") +
            "</td><td class='num mono'>" + Number(r.amount).toFixed(2) + " " + escapeHtml(r.currency) +
            "</td><td class='num'><button class='btn btn-sm' data-rev-act='import' data-rev-id='" + r.id + "'>Import</button> <button class='btn btn-sm' data-rev-act='skip' data-rev-id='" + r.id + "'>Skip</button></td></tr>"
          );
        }
        for (const t of (revData.unmarkedTransfers?.transfers || []).slice(0, 20)) {
          revItems.push(
            "<tr><td class='mono'>" + escapeHtml(t.date || t.bookingDate || "") + "</td><td>Person transfer</td><td>" +
            escapeHtml(t.counterparty || t.merchantName || t.description || "Transfer") +
            "</td><td class='num mono'>" + Number(t.amount).toFixed(2) + " " + escapeHtml(t.currency) +
            "</td><td class='num'><span class='label-sm'>Mark via Transactions or AI</span></td></tr>"
          );
        }
        $("plReviewMeta").textContent = revItems.length + " waiting";
        $("plReviewTbody").innerHTML = revItems.join("") || "<tr><td colspan='5' class='body-sm'>Nothing waiting for review.</td></tr>";

        const accSel = $("plStmtAccountSelect");
        if (accSel && appState?.overview?.accounts) {
          const curVal = accSel.value;
          accSel.innerHTML = "<option value=''>New standalone account</option>" +
            appState.overview.accounts.map((a) =>
              "<option value='" + escapeHtml(a.id) + "'>" + escapeHtml(a.alias + " (" + a.bankName + " " + a.currency + ")") + "</option>"
            ).join("");
          if (curVal) accSel.value = curVal;
        }
      } catch (err) {
        if (version !== plannerVersion) return;
        showPurchaseForms({ byEntity: [], asOfDate: "" }, planningCurrency);
        showToast("Planner refresh failed", err.message, "err");
      }
    }

    $("plannerRefreshBtn")?.addEventListener("click", loadPlanner);
    $("plSubsTbody")?.addEventListener("click", async (e) => {
      const btn = e.target.closest("[data-sub-act]");
      if (!btn) return;
      try {
        await api("POST", "/api/subscriptions/review", { id: btn.dataset.subId, action: btn.dataset.subAct });
        showToast("Subscription updated", btn.dataset.subAct, "ok");
        loadPlanner();
      } catch (err) { showToast("Update failed", err.message, "err"); }
    });
    $("plReviewTbody")?.addEventListener("click", async (e) => {
      const btn = e.target.closest("[data-rev-act]");
      if (!btn) return;
      try {
        await api("POST", "/api/import-reviews/resolve", { reviewId: Number(btn.dataset.revId), action: btn.dataset.revAct });
        showToast("Review resolved", btn.dataset.revAct, "ok");
        loadPlanner();
      } catch (err) { showToast("Resolve failed", err.message, "err"); }
    });
    $("plStmtUploadBtn")?.addEventListener("click", async () => {
      const fileInput = $("plStmtFileInput");
      const file = fileInput?.files?.[0];
      if (!file) { showToast("Choose a CSV or PDF file first", "", "err"); return; }
      const btn = $("plStmtUploadBtn");
      btn.disabled = true;
      $("plStmtResult").textContent = "Uploading and deduplicating...";
      try {
        const isPdf = file.name.toLowerCase().endsWith(".pdf");
        let payload = {
          accountId: $("plStmtAccountSelect")?.value || undefined,
          fileName: file.name,
          fileFormat: isPdf ? "pdf" : "csv",
          password: $("plStmtPassword")?.value || undefined,
        };
        if (isPdf) {
          const buf = await file.arrayBuffer();
          let bin = "";
          const bytes = new Uint8Array(buf);
          for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
          payload.pdfBase64 = btoa(bin);
        } else {
          payload.csvContent = await file.text();
        }
        const res = await api("POST", "/api/import-statement", payload);
        $("plStmtResult").textContent = res.summary || "Import completed.";
        showToast("Statement imported", res.summary || "", "ok", 5000);
        loadPlanner();
      } catch (err) {
        $("plStmtResult").textContent = "Error: " + err.message;
        showToast("Statement upload failed", err.message, "err");
      } finally {
        btn.disabled = false;
      }
    });

    // Boot
    (async () => {
      const qs = new URLSearchParams(window.location.search);
      const step = qs.get("step");
      if (qs.get("connected")) {
        showToast(qs.get("connected") + " connected", (qs.get("accounts") || 0) + " accounts · +" + (qs.get("tx") || 0) + " tx", "ok");
      } else if (qs.get("error")) {
        showToast("Connection error", qs.get("error"), "err");
      }
      await refreshStatus();
      if (step) {
        switchStep(step);
        window.history.replaceState({}, "", "/");
      } else if (appState?.overview?.accounts?.length > 0) {
        switchStep("overview");
      } else if (appState?.enableBankingApp?.active && appState.connections.length === 0) {
        switchStep("banks");
      }
      if (appState && setupProgress().now && lsGet(ONB_SKIP_KEY) !== "1" && !qs.get("error")) onbShow();
    })();

    /* Interactive Magnetic Silver-Obsidian Dot Field */
    (function initDotField() {
      const canvas = $("dotField");
      if (!canvas) return;
      const ctx = canvas.getContext("2d", { alpha: true });
      if (!ctx) return;

      const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const STEP = 20;
      const BASE_R = 1.05;
      const CURSOR_RADIUS = 152;
      const CURSOR_RADIUS_SQ = CURSOR_RADIUS * CURSOR_RADIUS;

      const TONE_RGB = {
        ok: [24, 24, 27],
        info: [24, 24, 27],
        warn: [113, 113, 122],
        err: [185, 28, 28],
      };

      let width = 0;
      let height = 0;
      let dpr = 1;
      let cols = 0;
      let rows = 0;
      let heat = new Float32Array(0);
      let rafId = null;
      const FEATHER = 18;
      const FEATHER_SQ = FEATHER * FEATHER;
      const TEXT_SEL = "header, .page-head, .entity-bar, h1, h2";
      const COMP_SEL = ".rail-card, .card, .card-flush, .obsidian-card, .entity-composer, .guide-card, .tx-summary-grid, .metric-tile, .prompt-grid, .prompt-card, .toast, .tx-drawer, .tx-drawer-backdrop";
      const ALL_EXCLUDE = TEXT_SEL + ", " + COMP_SEL;
      let exclusions = [];
      let exclusionsDirty = true;

      const pointer = { x: -9999, y: -9999, sx: -9999, sy: -9999, active: false };
      const ripples = [];

      function refreshExclusions() {
        const next = [];
        const nodes = document.querySelectorAll(ALL_EXCLUDE);
        for (let i = 0; i < nodes.length; i++) {
          const el = nodes[i];
          const rect = el.getBoundingClientRect();
          if (rect.width <= 0 || rect.height <= 0) continue;
          if (rect.bottom < -40 || rect.top > height + 40) continue;
          const pad = el.matches(TEXT_SEL) ? 14 : 10;
          next.push({
            l: rect.left - pad,
            t: rect.top - pad,
            r: rect.right + pad,
            b: rect.bottom + pad,
          });
        }
        exclusions = next;
        exclusionsDirty = false;
      }

      function openSpaceMask(x, y) {
        let minD2 = Infinity;
        for (let i = 0; i < exclusions.length; i++) {
          const rc = exclusions[i];
          const dx = x < rc.l ? rc.l - x : x > rc.r ? x - rc.r : 0;
          const dy = y < rc.t ? rc.t - y : y > rc.b ? y - rc.b : 0;
          if (dx === 0 && dy === 0) return 0;
          const d2 = dx * dx + dy * dy;
          if (d2 < minD2) minD2 = d2;
        }
        if (minD2 >= FEATHER_SQ) return 1;
        const u = Math.sqrt(minD2) / FEATHER;
        return u * u * (3 - 2 * u);
      }

      function resize() {
        dpr = Math.min(window.devicePixelRatio || 1, 2);
        width = window.innerWidth;
        height = window.innerHeight;
        canvas.width = Math.floor(width * dpr);
        canvas.height = Math.floor(height * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        cols = Math.ceil(width / STEP) + 1;
        rows = Math.ceil(height / STEP) + 1;
        heat = new Float32Array(cols * rows);
        exclusionsDirty = true;
        document.body.classList.add("dot-canvas-ready");
        if (reducedMotion) drawStatic();
      }

      function ensureAnimating() {
        if (!reducedMotion && !document.hidden && rafId === null) {
          lastTs = performance.now();
          rafId = requestAnimationFrame(frame);
        }
      }

      function spawnRipple(x, y, tone = "info", maxRadius = 520) {
        if (reducedMotion) return;
        const rgb = TONE_RGB[tone] || TONE_RGB.info;
        ripples.push({
          x,
          y,
          start: performance.now(),
          speed: 440,
          maxRadius,
          band: 62,
          rgb,
        });
        if (ripples.length > 5) ripples.shift();
        ensureAnimating();
      }

      window.__bilanPulse = (tone) => {
        const originX = pointer.active ? pointer.x : width * 0.82;
        const originY = pointer.active ? pointer.y : height * 0.85;
        spawnRipple(originX, originY, tone || "info", 560);
      };

      function drawStatic() {
        ctx.clearRect(0, 0, width, height);
        ctx.fillStyle = "rgba(212, 212, 216, 0.9)";
        for (let r = 0; r < rows; r++) {
          const y = r * STEP + 10;
          for (let c = 0; c < cols; c++) {
            const x = c * STEP + 10;
            ctx.beginPath();
            ctx.arc(x, y, BASE_R, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      let lastTs = performance.now();

      function frame(now) {
        if (document.hidden) {
          rafId = null;
          return;
        }
        if (exclusionsDirty) refreshExclusions();
        const dt = Math.min(0.05, (now - lastTs) / 1000);
        lastTs = now;
        const t = now * 0.001;

        // Smooth pointer tracking
        if (pointer.active) {
          if (pointer.sx < -5000) {
            pointer.sx = pointer.x;
            pointer.sy = pointer.y;
          } else {
            const ease = 1 - Math.exp(-dt * 18);
            pointer.sx += (pointer.x - pointer.sx) * ease;
            pointer.sy += (pointer.y - pointer.sy) * ease;
          }
        }

        // Prune expired ripples
        for (let i = ripples.length - 1; i >= 0; i--) {
          const rad = ((now - ripples[i].start) / 1000) * ripples[i].speed;
          if (rad > ripples[i].maxRadius + ripples[i].band) {
            ripples.splice(i, 1);
          }
        }

        ctx.clearRect(0, 0, width, height);

        const decay = Math.exp(-dt * 3.4);
        const hasRipples = ripples.length > 0;
        let hasActiveHeat = false;

        for (let r = 0; r < rows; r++) {
          const by = r * STEP + 10;
          const rowOff = r * cols;

          for (let c = 0; c < cols; c++) {
            const bx = c * STEP + 10;
            const idx = rowOff + c;
            const mask = openSpaceMask(bx, by);

            // 1. Magnetic cursor proximity + decaying trail heat (strictly outside texts & components)
            let dx = 0;
            let dy = 0;
            let prox = 0;

            if (pointer.active && mask > 0) {
              const vx = bx - pointer.sx;
              const vy = by - pointer.sy;
              const distSq = vx * vx + vy * vy;
              if (distSq < CURSOR_RADIUS_SQ && distSq > 0.001) {
                const dist = Math.sqrt(distSq);
                const u = 1 - dist / CURSOR_RADIUS;
                prox = u * u * (3 - 2 * u) * mask;
                const push = prox * 6.2;
                dx += (vx / dist) * push;
                dy += (vy / dist) * push;
                if (prox > heat[idx]) heat[idx] = prox;
              }
            }

            const h = heat[idx];
            if (h > 0.004) {
              heat[idx] = h * decay;
              hasActiveHeat = true;
            } else if (h !== 0) {
              heat[idx] = 0;
            }

            // 2. Expanding click / toast ripples (masked outside texts & components)
            let ripBoost = 0;
            let ripR = 24;
            let ripG = 24;
            let ripB = 27;
            if (hasRipples && mask > 0) {
              for (let k = 0; k < ripples.length; k++) {
                const rp = ripples[k];
                const curRad = ((now - rp.start) / 1000) * rp.speed;
                const vx = bx - rp.x;
                const vy = by - rp.y;
                const dist = Math.sqrt(vx * vx + vy * vy);
                const bandDist = Math.abs(dist - curRad);
                if (bandDist < rp.band && dist > 0.001) {
                  const life = Math.max(0, 1 - curRad / rp.maxRadius);
                  const crest = Math.cos((bandDist / rp.band) * Math.PI * 0.5);
                  const strength = crest * crest * life * mask;
                  if (strength > ripBoost) {
                    ripBoost = strength;
                    ripR = rp.rgb[0];
                    ripG = rp.rgb[1];
                    ripB = rp.rgb[2];
                  }
                  dx += (vx / dist) * strength * 5.2;
                  dy += (vy / dist) * strength * 5.2;
                }
              }
            }

            const energy = Math.min(1, Math.max(prox, h * 0.85 * mask));
            const totalEnergy = Math.min(1, Math.max(energy, ripBoost));
            const radius = BASE_R + energy * 1.3 + ripBoost * 1.45;

            // Blend neutral brushed silver (#D4D4D8 = 212,212,216) -> Obsidian (#121214 = 18,18,20)
            let cr = 212;
            let cg = 212;
            let cb = 216;
            if (ripBoost > energy) {
              cr = Math.round(212 + (ripR - 212) * ripBoost);
              cg = Math.round(212 + (ripG - 212) * ripBoost);
              cb = Math.round(216 + (ripB - 216) * ripBoost);
            } else if (energy > 0.01) {
              cr = Math.round(212 + (18 - 212) * energy);
              cg = Math.round(212 + (18 - 212) * energy);
              cb = Math.round(216 + (20 - 216) * energy);
            }
            const alpha = (0.82 + totalEnergy * 0.18).toFixed(2);

            ctx.fillStyle = "rgba(" + cr + "," + cg + "," + cb + "," + alpha + ")";
            ctx.beginPath();
            ctx.arc(bx + dx, by + dy, radius, 0, Math.PI * 2);
            ctx.fill();
          }
        }

        // Pause RAF automatically when idle (saves battery/CPU on background tabs & still cursor)
        if (pointer.active || hasRipples || hasActiveHeat) {
          rafId = requestAnimationFrame(frame);
        } else {
          rafId = null;
        }
      }

      window.addEventListener("pointermove", (e) => {
        if (exclusionsDirty) refreshExclusions();
        const target = e.target;
        const hitContent =
          Boolean(target && target.closest && target.closest(ALL_EXCLUDE)) ||
          openSpaceMask(e.clientX, e.clientY) <= 0.05;
        if (hitContent) {
          pointer.active = false;
          return;
        }
        pointer.x = e.clientX;
        pointer.y = e.clientY;
        pointer.active = true;
        ensureAnimating();
      }, { passive: true });

      window.addEventListener("pointerleave", () => {
        pointer.active = false;
      });

      window.addEventListener("pointerdown", (e) => {
        if (exclusionsDirty) refreshExclusions();
        const target = e.target;
        const hitContent =
          Boolean(target && target.closest && target.closest(ALL_EXCLUDE)) ||
          openSpaceMask(e.clientX, e.clientY) <= 0.05;
        if (hitContent) {
          pointer.active = false;
          return;
        }
        pointer.x = e.clientX;
        pointer.y = e.clientY;
        pointer.active = true;
        spawnRipple(e.clientX, e.clientY, "info", 440);
      }, { passive: true });

      window.addEventListener("scroll", () => {
        exclusionsDirty = true;
        if (pointer.active) {
          refreshExclusions();
          if (openSpaceMask(pointer.x, pointer.y) <= 0.05) pointer.active = false;
        }
      }, { passive: true });

      document.addEventListener("click", () => {
        exclusionsDirty = true;
      }, { passive: true });

      let resizeTimer = null;
      window.addEventListener("resize", () => {
        if (resizeTimer) clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
          resize();
          drawStatic();
        }, 120);
      });

      document.addEventListener("visibilitychange", () => {
        if (!document.hidden && !reducedMotion && (pointer.active || ripples.length > 0)) {
          ensureAnimating();
        }
      });

      resize();
      drawStatic();
    })();
  </script>
</body>
</html>`;
}
