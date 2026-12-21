"use strict";
// A preview belongs to exactly one form state. Never reuse it for another file or account.
const statementForm = $("statementForm");
const statementTarget = $("plStmtAccountSelect");
const statementFile = $("plStmtFileInput");
const statementSubmit = $("plStmtUploadBtn");
const statementResult = $("plStmtResult");
let statementScope;
let statementPreview = null;
let statementBusy = false;
let reviewVersion = 0;

function showStatementFields() {
  const isNew = statementTarget.value === "new";
  const file = statementFile.files[0];
  const pdf = file?.name.toLowerCase().endsWith(".pdf");
  $("newAccountFields").hidden = $("newAccountFields").disabled = !isNew;
  $("passwordField").hidden = !pdf;
  $("statementFileName").textContent = file?.name || "Drop a file or choose from computer";
}
function invalidateStatement() {
  statementPreview = null;
  statementResult.hidden = true;
  statementSubmit.textContent = "Preview statement";
  statementSubmit.hidden = false;
  $("statementDone").hidden = true;
  $("statementReset").textContent = "Clear";
  showStatementFields();
}
function clearStatementPassword() {
  if ($("plStmtPassword").value) {
    $("plStmtPassword").value = "";
    invalidateStatement();
  }
}
function updateStatementAccounts() {
  const scopeChanged = statementScope !== selectedEntityFilter;
  const previous = scopeChanged ? "" : statementTarget.value;
  const accounts = appState.overview.accounts.filter(a => a.connectionId !== "cash:wallet" && a.accountType !== "cash");
  const items = accounts.map(a => new Option([a.alias, a.currency, a.entityName].join(" · "), a.id));
  statementTarget.replaceChildren(new Option("Choose an account",""), ...items, new Option("Create a new account","new"));
  const entities = appState.entities.filter(e => selectedEntityFilter === "all" ||
    selectedEntityFilter === e.id || (selectedEntityFilter === "business" && e.kind === "business"));
  const workspace = $("csvEntitySelect");
  const selected = scopeChanged ? "" : workspace.value;
  workspace.replaceChildren(...entities.map(e => new Option(e.name, e.id)));
  if (entities.some(e => e.id === selected)) workspace.value = selected;
  if (scopeChanged) {
    statementScope = selectedEntityFilter;
    statementFile.value = $("plStmtPassword").value = $("csvBankName").value = $("csvAccountAlias").value = $("csvBalance").value = "";
    $("csvCurrency").value = appState.config.baseCurrency;
  }
  statementTarget.value = previous === "new" || accounts.some(a => a.id === previous) ? previous : accounts.length ? "" : "new";
  if (scopeChanged || previous !== statementTarget.value || (selected && workspace.value !== selected)) invalidateStatement();
  showStatementFields();
}
// Do not rebuild button labels on text-field blur. WebKit cancels a click if
// its target text node was replaced between pointerdown and pointerup.
statementForm.addEventListener("input", e => {
  if (e.target !== statementFile) invalidateStatement();
});
statementFile.addEventListener("change", () => {
  $("plStmtPassword").value = "";
  invalidateStatement();
});
statementForm.addEventListener("reset", e => {
  // Native reset would overwrite the workspace-specific defaults after this listener runs.
  e.preventDefault();
  statementScope = undefined;
  updateStatementAccounts();
  statementTarget.focus();
});
const drop = $("statementDrop");
drop.addEventListener("dragover", e => {
  e.preventDefault();
  drop.classList.add("dragover");
});
drop.addEventListener("dragleave", () => drop.classList.remove("dragover"));
drop.addEventListener("drop", e => {
  e.preventDefault();
  drop.classList.remove("dragover");
  if (statementBusy) return;
  if (e.dataTransfer.files.length !== 1) {
    showToast("Choose one file", "Import one statement at a time.", "warn");
    return;
  }
  statementFile.files = e.dataTransfer.files;
  statementFile.dispatchEvent(new Event("change",{bubbles:true}));
});
function describeStatement(result, label) {
  const message = result.duplicateFile ? "Already imported" : result.dryRun ? "Preview" : "Import complete";
  const counts = [
    result.newRows + " new",
    result.alreadyStored + " already stored",
    result.needsReview + " to review",
  ];
  if (result.otherCurrencySkipped) counts.push(result.otherCurrencySkipped + " skipped (different currency)");
  const heading = document.createElement("strong");
  heading.textContent = message + " · " + label;
  const details = document.createElement("div");
  const { periodStart, periodEnd } = result.reconciliation || {};
  const period = periodStart && periodEnd && periodEnd !== periodStart ? periodStart + " – " + periodEnd : periodStart;
  details.textContent = [period, ...counts].filter(Boolean).join(" · ");
  statementResult.replaceChildren(heading,details);
  if (result.reconciliation?.flagged) {
    const warning = document.createElement("div");
    warning.textContent = "The statement totals do not reconcile. Check the balance and amounts.";
    statementResult.append(warning);
  }
  if (result.needsReview && !result.dryRun) {
    const review = document.createElement("button");
    review.type = "button";
    review.className = "link-btn";
    review.textContent = "Review possible matches";
    review.addEventListener("click", () => switchStep("statements/review"));
    statementResult.append(review);
  }
  statementResult.hidden = false;
  if (activeStep === "statements" && activeView === "import") {
    statementForm.querySelector(".statement-actions").scrollIntoView({block: "nearest"});
  }
}

async function statementPayload(file) {
  const isPdf = file.name.toLowerCase().endsWith(".pdf");
  const max = isPdf ? 15 : 5;
  if (!/\.(csv|tsv|pdf)$/i.test(file.name)) throw new Error("Choose a CSV, TSV or PDF file.");
  if (!file.size || file.size > max * 1024 * 1024) throw new Error("Choose a non-empty file up to " + max + " MB.");
  const params = {fileName:file.name};
  if (statementTarget.value === "new") {
    params.createOnly = true;
    params.entityId = $("csvEntitySelect").value;
    params.bankName = $("csvBankName").value.trim();
    params.accountAlias = $("csvAccountAlias").value.trim();
    params.currency = $("csvCurrency").value.toUpperCase();
    if (!params.entityId || !params.bankName || !params.accountAlias) throw new Error("Enter a bank, account name and workspace.");
    if ($("csvBalance").value !== "") params.currentBalance = $("csvBalance").valueAsNumber;
  } else {
    params.accountId = statementTarget.value;
  }
  if (isPdf) {
    params.password = $("plStmtPassword").value || undefined;
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = "";
    for (let i=0; i<bytes.length; i+=8192) binary += String.fromCharCode(...bytes.subarray(i,i+8192));
    params.pdfBase64 = btoa(binary);
  } else {
    params.csvContent = await file.text();
  }
  return params;
}

statementForm.addEventListener("submit", async e => {
  e.preventDefault();
  if (statementBusy || !statementFile.files[0] || statementSubmit.hidden) return;
  const preview = statementPreview;
  const file = statementFile.files[0];
  const label = statementTarget.value === "new"
    ? [$("csvAccountAlias").value.trim(), $("csvCurrency").value.toUpperCase(), $("csvEntitySelect").selectedOptions[0]?.text].join(" · ")
    : statementTarget.selectedOptions[0].text;
  statementBusy = true;
  $("statementFields").disabled = statementSubmit.disabled = $("statementReset").disabled = $("workspaceSelect").disabled = true;
  statementSubmit.textContent = preview ? "Importing…" : "Checking…";
  try {
    const payload = await statementPayload(file);
    const result = await api("POST","/api/import-statement",{...payload,dryRun:!preview});
    if (result.dryRun && !result.duplicateFile) {
      if (file !== statementFile.files[0] || activeStep !== "statements" || activeView !== "import") {
        invalidateStatement();
        return;
      }
      statementPreview = result;
      statementSubmit.textContent = "Confirm import";
    } else {
      statementPreview = null;
      statementFile.value = $("plStmtPassword").value = "";
      if (!result.duplicateFile) await refreshStatus();
      showStatementFields();
      statementSubmit.hidden = true;
      $("statementDone").hidden = false;
      $("statementDone").onclick = () => jumpToTransactions({accountId:result.accountId,allTime:true,includeTransfers:true});
      $("statementReset").textContent = "Another statement";
    }
    describeStatement(result,label);
  } catch (err) {
    invalidateStatement();
    statementResult.textContent = err.message;
    statementResult.hidden = false;
  } finally {
    $("statementFields").disabled = statementSubmit.disabled = $("statementReset").disabled = $("workspaceSelect").disabled = false;
    statementBusy = false;
  }
});

async function loadReviewQueue() {
  const version = ++reviewVersion;
  const filter = selectedEntityFilter;
  const table = $("plReviewTbody");
  const message = text => {
    table.innerHTML = '<tr><td colspan="5" class="body-sm">' + escapeHtml(text) + '</td></tr>';
  };
  message("Loading payments…");
  $("plReviewMeta").textContent = "";
  try {
    const query = filter === "all" ? "" : "?entity=" + encodeURIComponent(workspaceFilter(filter));
    const data = await api("GET","/api/review-queue" + query);
    if (version !== reviewVersion || selectedEntityFilter !== filter) return;
    const pending = data.importReviews.items;
    const transfers = data.unmarkedTransfers.transfers;
    const total = data.importReviews.total + data.unmarkedTransfers.totalUnmarked;
    const shown = pending.length + transfers.length;
    $("plReviewMeta").textContent = (shown < total ? shown + " of " : "") + total + " waiting";
    if (!shown) return message("Nothing waiting for review.");
    table.replaceChildren();
    function row(date, reason, label, amount, detail) {
      const tr = table.insertRow();
      for (const [i,text] of [date,reason,label,amount].entries()) {
        const cell = tr.insertCell();
        cell.textContent = text;
        if (i===3) cell.className = "num";
        if (i===2 && detail) {
          const note = document.createElement("div");
          note.className = "body-sm";
          note.textContent = detail;
          cell.append(note);
        }
      }
      const actions = tr.insertCell();
      actions.className = "num";
      return actions;
    }
    function action(cell, label, fn) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn btn-sm";
      btn.textContent = label;
      btn.addEventListener("click", fn);
      cell.append(btn);
    }
    for (const item of pending) {
      const tx = item.incoming;
      const match = item.candidateStored;
      const detail = match ? "Stored · " + [match.date, match.merchant || match.description,fmtNum(match.amount,tx.currency)].join(" · ") : item.matchReason;
      const cell = row(tx.date,"Possible match", tx.merchant || tx.description || "Payment",
        fmtNum(tx.amount,tx.currency), [item.accountAlias, item.entityName, detail].filter(Boolean).join(" · "));
      for (const choice of ["import","skip"]) action(cell,choice === "import" ? "Import" : "Skip",async () => {
        for (const btn of cell.children) btn.disabled = true;
        try {
          await api("POST","/api/import-reviews/resolve",{reviewId:item.id,action:choice});
          showToast(choice === "import" ? "Payment imported" : "Payment skipped",item.accountAlias,"ok");
          await refreshStatus();
          if (activeStep === "statements" && activeView === "review") loadReviewQueue();
        } catch (err) {
          showToast("Review failed",err.message,"err");
          for (const btn of cell.children) btn.disabled = false;
        }
      });
    }
    for (const t of transfers) {
      const cell = row(t.date,"Transfer",t.recipient || t.rawMerchant || t.description,fmtNum(t.amount,t.currency),t.accountAlias);
      action(cell,"Categorize",() => inspectTransaction(t.id,{accountId:t.accountId,dateFrom:t.date,dateTo:t.date,includeTransfers:true}));
    }
  } catch (err) {
    if (version === reviewVersion && filter === selectedEntityFilter) message(err.message);
  }
}
