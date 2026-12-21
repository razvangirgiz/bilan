// Loaded after the ledger controls. Keep the route public and the filters in memory.
"use strict";
const panels = new Map(Array.from(document.querySelectorAll(".panel"), panel => [
  panel.id.slice("panel-".length), panel
]));
const commands = $("commandDialog");
let activeView = "";
let homeRequest;
let changeInProgress = false;

// Keep cell descriptions next to their values when a narrow screen stacks rows.
for (const table of document.querySelectorAll(".table-wrap table:not(.tx-table)")) {
  const headers = Array.from(table.querySelectorAll("th"), cell => cell.textContent.trim());
  const body = table.tBodies[0];
  const labelRows = () => {
    for (const row of body.rows) {
      for (const cell of row.cells) cell.dataset.label = headers[cell.cellIndex] || "";
    }
  };
  labelRows();
  new MutationObserver(labelRows).observe(body,{ childList:true });
}

// Long tab rows become a labelled native picker on small screens.
for (const panel of panels.values()) {
  const tabs = panel.querySelector(".subnav");
  if (!tabs || tabs.children.length < 4) continue;
  const picker = document.createElement("select");
  picker.setAttribute("aria-label", tabs.getAttribute("aria-label") + " section");
  for (const btn of tabs.children) picker.add(new Option(btn.textContent,btn.dataset.view));
  picker.addEventListener("change", () => switchStep(activeStep + "/" + picker.value));
  tabs.append(picker);
}

function switchStep(route, replace = false) {
  const [name, view] = route.split("/");
  const step = name === "accounts" ? "overview" : panels.has(name) ? name : "home";
  const panel = panels.get(step);
  const views = Array.from(panel.querySelectorAll("[data-view]"));
  const next = views.find(btn => btn.dataset.view === view) || views[0];
  const tab = next?.dataset.view || "";
  const picker = panel.querySelector(".subnav select");
  if (picker) picker.value = tab;
  const previous = activeStep;
  const path = (step === "overview" ? "accounts" : step) +
    (tab && next !== views[0] ? "/" + tab : "");
  const url = location.pathname + "#" + path;

  if (replace || location.pathname + location.search + location.hash !== url) {
    history[replace ? "replaceState" : "pushState"](null, "", url);
  }
  if (commands.open) commands.close();
  if (step !== "transactions") closeTxDrawer();
  if (step !== "home") homeRequest?.abort();
  if (step !== "statements" || tab !== "import") clearStatementPassword();

  activeStep = step;
  activeView = tab;
  const title = panel.querySelector("h1");
  document.title = (next ? next.textContent + " · " : "") + title.textContent + " · bilan";
  for (const p of panels.values()) p.classList.toggle("active", p === panel);
  for (const btn of document.querySelectorAll("[data-step]")) {
    if (btn.dataset.step === step) btn.setAttribute("aria-current", "page");
    else btn.removeAttribute("aria-current");
  }
  if (document.querySelector(".mobile-nav [aria-current]")) $("moreBtn").removeAttribute("aria-current");
  else $("moreBtn").setAttribute("aria-current", "page");
  for (const btn of views) {
    if (btn === next) btn.setAttribute("aria-current", "page");
    else btn.removeAttribute("aria-current");
  }
  for (const pane of panel.querySelectorAll("[data-pane]")) pane.hidden = pane.dataset.pane !== tab;
  $("workspaceControl").hidden = ["banks","clients","key"].includes(step);
  window.scrollTo(0, 0);
  if (!onbOpen) {
    title.tabIndex = -1;
    (previous === step && next ? (next.offsetWidth ? next : picker) : title).focus({preventScroll: true});
  }
  if (step === "home") renderHome();
  if (step === "banks" && tab === "connect" && appState?.enableBankingApp?.active) {
    if (appState.entities.some(e => e.id === selectedEntityFilter)) $("bankEntitySelect").value = selectedEntityFilter;
    if (!cachedBanks.length) loadBanks();
  }
  if (step === "transactions") return loadTransactions(false);
  if (step === "clients" && tab === "remote") refreshGateway();
  if (step === "statements" && tab === "review") loadReviewQueue();
  if (step === "reports" && (previous !== step || !repState.data || panel.hasAttribute("aria-busy"))) return loadReports();
  if (step === "planner" && previous !== step) loadPlanner();
}

function renderWorkspaceSelector() {
  const entities = appState.entities;
  const select = $("workspaceSelect");
  const opts = [new Option("All workspaces", "all")];
  if (entities.filter(e => e.kind === "business").length > 1 || selectedEntityFilter === "business") {
    opts.push(new Option("All businesses", "business"));
  }
  select.replaceChildren(...opts, ...entities.map(e => new Option(e.name, e.id)));
  select.value = selectedEntityFilter;
  select.title = select.selectedOptions[0]?.text || "";
}

async function changeWorkspace(scope) {
  if (changeInProgress || selectedEntityFilter === scope) return;
  const select = $("workspaceSelect");
  // Don't show the previous workspace's figures under the new workspace's name.
  select.value = selectedEntityFilter;
  select.disabled = changeInProgress = true;
  $("content").inert = true;
  try {
    if (!await refreshStatus(scope)) return;
    if (activeStep === "transactions") await loadTransactions(true);
    if (activeStep === "reports") await loadReports();
    if (activeStep === "planner") await loadPlanner();
    if (activeStep === "statements" && activeView === "review") await loadReviewQueue();
  } finally {
    select.disabled = changeInProgress = false;
    $("content").inert = onbOpen;
  }
}

$("workspaceSelect").addEventListener("change", e => changeWorkspace(e.target.value));
$("brandHomeLink").addEventListener("click", e => {
  e.preventDefault();
  switchStep("home");
});
document.querySelector(".skip-main").addEventListener("click", e => {
  e.preventDefault();
  $("content").focus();
});
document.querySelectorAll("[data-step],[data-view],[data-goto],[data-action]").forEach(btn => {
  btn.addEventListener("click", () => {
    const {view, step, goto, action} = btn.dataset;
    if (action) runAction(action);
    else switchStep(view ? activeStep + "/" + view : step || goto);
  });
});
function showGuide() {
  lsSet(ONB_SKIP_KEY, "0");
  onbShow();
}
$("guideBtn").addEventListener("click", showGuide);

async function runAction(action) {
  if (commands.open) commands.close();
  switch (action) {
    case "guide": return showGuide();
    case "connect":
      if (!appState?.enableBankingApp?.active) {
        if (setupProgress().done.banks) switchStep("key/access");
        else onbShow();
      } else switchStep("banks/connect");
      break;
    case "newWorkspace":
      switchStep("overview");
      $("openEntityComposerBtn").click();
      break;
    case "newBudget":
      await switchStep("reports/budgets");
      if (activeStep === "reports" && activeView === "budgets" && $("reportNotice").hidden) {
        $("openBudgetComposerBtn").click();
      }
      break;
    case "allTx": return jumpToTransactions({allTime:true,includeTransfers:true});
    case "uncategorized": return jumpToTransactions({onlyUncategorized:true,allTime:true});
    case "search":
      if (activeStep !== "transactions") switchStep("transactions");
      $("txSearchInput").focus();
      $("txSearchInput").select();
      break;
    default: switchStep(action);
  }
}

// A keyboard-accessible command list also provides navigation on narrow screens.
// Only open destinations or forms here. Saving, running rules and syncing are explicit.
const destinations = [
  ["home","Overview","home"],
  ["overview","Accounts","account_balance_wallet"],
  ["search","Search transactions","search"],
  ["planner","30-day forecast","timeline"],
  ["planner/purchase","Check a purchase","bag"],
  ["planner/subscriptions","Subscriptions","calendar_today"],
  ["planner/debts","Debts","receipt_long"],
  ["planner/wishlist","Wish list","bag"],
  ["reports","Reports","bar_chart"],
  ["reports/spending","Spending by category","bar_chart"],
  ["reports/budgets","Budgets","target"],
  ["reports/transfers","Transfers","swap"],
  ["reports/recurring","Recurring expenses","calendar_today"],
  ["uncategorized","Uncategorized transactions","tune"],
  ["statements","Import a statement","upload_file","CSV PDF"],
  ["statements/review","Review payments","receipt_long"],
  ["banks","Banks","account_balance"],
  ["banks/schedule","Sync schedule","schedule"],
  ["clients","AI apps","sparkle"],
  ["clients/remote","Cloud & remote","public"],
  ["key","Settings","tune","currency"],
  ["key/access","Bank access","lock","key settings pem"],
  ["guide","Setup guide","menu_book"],
];
const addActions = [
  ["connect","Connect a bank","account_balance"],
  ["statements","Import a statement","upload_file"],
  ["newBudget","Create a budget","target"],
  ["newWorkspace","New workspace","layers","business company personal"],
];
const moreActions = new Set(["reports","statements","banks","clients","key","guide"]);
let commandMode = "search";
function listCommands() {
  const search = $("commandInput").value.trim();
  const filtered = commandMode === "add" ? addActions : commandMode === "more"
    ? destinations.filter(([id]) => moreActions.has(id))
    : [...destinations,...addActions.filter(([id]) => id !== "statements")].filter(([,label,,keywords]) =>
      (" " + label + " " + (keywords || "")).toLowerCase().includes(" " + search.toLowerCase()));
  if (search) filtered.push(["query","Search transactions for “" + search + "”", "search"]);
  $("commandList").replaceChildren(...filtered.map(([id, label, icon]) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.innerHTML = uiIcon(icon) + "<span>" + escapeHtml(label) + "</span>" + uiIcon("chevron_right");
    btn.addEventListener("click", () => {
      if (id === "query") {
        commands.close();
        jumpToTransactions({search, allTime:true, includeTransfers:true});
      } else runAction(id);
    });
    return btn;
  }));
  $("commandList").scrollTop = 0;
}
function openCommands(mode) {
  if (onbOpen || txState.expandedId || changeInProgress || !appState) return;
  commandMode = mode;
  $("commandTitle").textContent = {add:"Add or import",more:"More",search:"Search or jump to"}[mode];
  $("commandSearch").hidden = mode !== "search";
  $("commandInput").value = "";
  listCommands();
  commands.showModal();
  (mode === "search" ? $("commandInput") : $("commandList").firstElementChild).focus();
}
$("topSearchBtn").addEventListener("click", () => openCommands("search"));
$("moreBtn").addEventListener("click", () => openCommands("more"));
$("addBtn").addEventListener("click", () => openCommands("add"));
$("commandClose").addEventListener("click", () => commands.close());
$("commandInput").addEventListener("input",listCommands);
commands.addEventListener("click", e => {
  if (e.target !== commands) return;
  const r = commands.getBoundingClientRect();
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) commands.close();
});
commands.addEventListener("keydown", e => {
  const items = Array.from($("commandList").children);
  if (e.key === "Enter" && e.target === $("commandInput")) {
    e.preventDefault();
    items[0]?.click();
  }
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  e.preventDefault();
  const i = items.indexOf(e.target);
  if (i === 0 && e.key === "ArrowUp" && commandMode === "search") $("commandInput").focus();
  else if (e.key === "ArrowUp") items[i <= 0 ? items.length-1 : i-1]?.focus();
  else items[(i+1) % items.length]?.focus();
});
if (!/Mac|iPhone|iPad/i.test(navigator.platform || "")) $("topSearchKbd").textContent = "Ctrl K";
window.addEventListener("keydown", e => {
  if (e.key === "Escape" && onbOpen) $("onbSkip").click();
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    if (commands.open) commands.close();
    else openCommands("search");
  }
});

function overviewRow({icon, title, detail, amount, open}) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "overview-row";
  button.innerHTML = icon +
    '<span class="overview-row-info"><strong>' + escapeHtml(title) + '</strong><span>' +
    escapeHtml(detail) + '</span></span><strong class="amount">' + escapeHtml(amount) + '</strong>';
  button.addEventListener("click", open);
  return button;
}

function showRetry(element, message, retry) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "link-btn";
  button.textContent = "Try again";
  button.addEventListener("click", () => {
    button.disabled = true;
    retry();
  });
  element.replaceChildren(message + " ", button);
  element.hidden = false;
}

function renderHome() {
  if (!appState) return;
  const {overview, config} = appState;
  const {accounts, currentMonth, uncategorizedCount} = overview;
  const today = new Date();
  $("today").textContent = today.toLocaleDateString("en-GB", {weekday:"long", day:"numeric", month:"long", year:"numeric"});
  $("today").dateTime = formatLocalDate(today);
  $("homeGrid").hidden = !accounts.length;
  $("homeEmpty").hidden = !!accounts.length;
  homeRequest?.abort();
  if (!accounts.length) {
    $("homeEmptyTitle").textContent = overview.hiddenAccounts?.length ? "All accounts are hidden" :
      selectedEntityFilter === "all" ? "Add your first account" : "No accounts in this workspace";
    return;
  }

  const base = config.baseCurrency;
  $("homeTotal").innerHTML = fmtNumHtml(overview.netWorthBase,base);
  $("homeCount").textContent = accounts.length + (accounts.length > 1 ? " accounts" : " account");
  $("homeFx").hidden = !accounts.some(a => a.includeInNetWorth && a.balanceBase === null);
  $("homeIn").innerHTML = fmtNumHtml(currentMonth.incomeBase,base);
  $("homeOut").innerHTML = fmtNumHtml(currentMonth.expensesBase,base);
  for (const month of document.querySelectorAll(".flow-month")) {
    month.textContent = "· " + today.toLocaleDateString("en-GB",{month:"short"});
  }
  $("homeUncat").hidden = !uncategorizedCount;
  $("homeUncat").querySelector("span:not(.ms)").textContent = "Categorize " + uncategorizedCount +
    (uncategorizedCount === 1 ? " transaction" : " transactions");

  const visible = accounts.filter(a => !a.isEmpty);
  const shortlist = (visible.length ? visible : accounts).slice().sort((a,b) =>
    Number(b.isPrimary)-Number(a.isPrimary) || Number(b.isSuggestedPrimary)-Number(a.isSuggestedPrimary) ||
    Math.abs(b.balanceBase ?? b.balance)-Math.abs(a.balanceBase ?? a.balance)).slice(0,5);
  $("homeAccounts").replaceChildren(...shortlist.map(a => overviewRow({
    icon: renderBankLogo(a.bankName, "", null, "sm"),
    title: a.alias,
    detail: [a.bankName, a.maskedAccount].filter(Boolean).join(" · "),
    amount: fmtNum(a.balance,a.currency),
    open: () => jumpToTransactions({accountId:a.id,allTime:true,includeTransfers:true}),
  })));

  const request = new AbortController();
  homeRequest = request;
  const q = new URLSearchParams({limit: "5", includeInternalTransfers: "true"});
  if (selectedEntityFilter !== "all") q.set("entity",workspaceFilter());
  const list = $("homeActivity");
  list.textContent = "Loading transactions…";
  api("GET", "/api/transactions?" + q, undefined, request.signal).then(result => {
    if (request.signal.aborted) return;
    if (!result.transactions.length) {
      list.textContent = "No transactions yet. Sync a bank or import a statement.";
      return;
    }
    list.replaceChildren(...result.transactions.map(tx => overviewRow({
      icon: uiIcon(tx.isInternalTransfer ? "swap" : tx.amount < 0 ? "outflow" : "inflow","transaction-symbol"),
      title: tx.merchant || tx.description || "Transaction",
      detail: [fmtCompactTxDate(tx.date), tx.isInternalTransfer ? "Transfer" : tx.category || "Uncategorized"].join(" · "),
      amount: (tx.amount > 0 ? "+" : "") + fmtNum(tx.amount,tx.currency),
      open: () => inspectTransaction(tx.id, {allTime:true,includeTransfers:true}),
    })));
  }).catch(() => {
    if (request.signal.aborted) return;
    showRetry(list, "Recent transactions unavailable.", renderHome);
  });
}

async function inspectTransaction(id, filters) {
  const loaded = await jumpToTransactions(filters);
  if (!loaded || activeStep !== "transactions") return;
  if (txState.items.some(t => t.id === id)) openTxDrawer(id);
  else showToast("Transaction not on this page", "Check the filtered list.", "info");
}

$("concealBalance").addEventListener("click", () => {
  const hide = $("homeGrid").classList.toggle("concealed");
  const button = $("concealBalance");
  button.setAttribute("aria-pressed",String(hide));
  button.title = hide ? "Show overview amounts" : "Hide overview amounts";
  button.setAttribute("aria-label",button.title);
});
document.querySelectorAll("[data-flow]").forEach(btn => btn.addEventListener("click", () =>
  jumpToTransactions({direction:btn.dataset.flow,period:"month"})));

$("txFilterBtn").addEventListener("click", () => {
  $("txOptions").hidden = !$("txOptions").hidden;
  $("txFilterBtn").setAttribute("aria-expanded",String(!$("txOptions").hidden));
});
function describeFilters() {
  const label = id => $(id).selectedOptions[0]?.text;
  const filters = ["txAccountFilter","txCategoryFilter","txDirectionFilter"]
    .filter(id => !!$(id).value).map(label);
  filters.push($("txPeriodPreset").value === "custom"
    ? [$("txDateFrom").value || "Start", $("txDateTo").value || "Today"].join(" to ")
    : label("txPeriodPreset"));
  if ($("txHideTransfersCheck").checked) filters.push("Internal transfers hidden");
  $("txFilterSummary").hidden = false;
  $("txFilterSummary").textContent = filters.join(" · ");
}

// Back, Forward and bookmarks never trigger a write or store bank data in the URL.
window.addEventListener("hashchange", () => {
  if (!appState) return;
  if (onbOpen) onbHide();
  switchStep(location.hash.slice(1), true);
});
async function boot() {
  const qs = new URLSearchParams(location.search);
  if (qs.has("connected")) {
    showToast(qs.get("connected") + " connected", (qs.get("accounts") || 0) + " accounts · " + (qs.get("tx") || 0) + " new transactions","ok");
  } else if (qs.has("error")) {
    showToast("Connection error",qs.get("error"),"err");
  }
  const route = qs.get("step") || location.hash.slice(1);
  if (location.search) history.replaceState(null,"",location.pathname + location.hash);
  if (!await refreshStatus()) {
    $("statusError").classList.remove("hidden");
    return;
  }
  $("statusError").classList.add("hidden");
  switchStep(route || "home",true);
  const setup = setupProgress();
  if (!route && !qs.has("error") && !setup.done.banks && lsGet(ONB_SKIP_KEY) !== "1") onbShow();
}
$("retryStatus").addEventListener("click", boot);
boot();
