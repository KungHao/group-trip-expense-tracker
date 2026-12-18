"use strict";

const STORAGE_KEY = "groupTripExpenseTracker.v1";
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function createId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function createProjectCode() {
  let code = "";
  for (let i = 0; i < 6; i += 1) {
    code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  }
  return code;
}

function splitAmountCents(amountCents, participantIds) {
  const count = participantIds.length;
  if (!count) return new Map();
  const base = Math.floor(amountCents / count);
  const remainder = amountCents - base * count;
  const shares = new Map();
  participantIds.forEach((memberId, index) => {
    shares.set(memberId, base + (index < remainder ? 1 : 0));
  });
  return shares;
}

// 自訂分攤：fixedAmounts 是使用者自行輸入的金額（Map 或物件，單位：分），
// 其餘未指定的人平分剩下的金額。回傳每個人應付的金額 Map。
function redistributeShares(totalCents, participantIds, fixedAmounts = {}) {
  const fixed = fixedAmounts instanceof Map
    ? fixedAmounts
    : new Map(Object.entries(fixedAmounts || {}));
  const shares = new Map();
  const unfixedIds = [];
  let fixedTotal = 0;

  for (const memberId of participantIds) {
    if (fixed.has(memberId)) {
      const cents = Math.round(Number(fixed.get(memberId)) || 0);
      shares.set(memberId, cents);
      fixedTotal += cents;
    } else {
      unfixedIds.push(memberId);
    }
  }

  if (unfixedIds.length) {
    const remaining = totalCents - fixedTotal;
    if (remaining > 0) {
      for (const [memberId, cents] of splitAmountCents(remaining, unfixedIds)) {
        shares.set(memberId, cents);
      }
    } else {
      for (const memberId of unfixedIds) shares.set(memberId, 0);
    }
  }

  // 依 participantIds 順序回傳，方便顯示
  return new Map(participantIds.map((memberId) => [memberId, shares.get(memberId) || 0]));
}

// 一筆支出實際的分攤：有自訂金額就用自訂，沒有就平分（舊資料相容）
function expenseShares(expense) {
  const custom = expense.splitAmountsCents;
  if (custom && typeof custom === "object") {
    const shares = new Map(
      expense.participantIds.map((memberId) => [memberId, Math.round(Number(custom[memberId]) || 0)])
    );
    const total = [...shares.values()].reduce((sum, cents) => sum + cents, 0);
    if (total === expense.amountCents) return shares;
  }
  return splitAmountCents(expense.amountCents, expense.participantIds);
}

function calculateBalances(project) {
  const balances = new Map(
    project.members.map((member) => [
      member.id,
      { member, paidCents: 0, shareCents: 0, netCents: 0 }
    ])
  );

  for (const expense of project.expenses) {
    const payer = balances.get(expense.payerId);
    if (payer) payer.paidCents += expense.amountCents;

    const shares = expenseShares(expense);
    for (const [memberId, shareCents] of shares.entries()) {
      const balance = balances.get(memberId);
      if (balance) balance.shareCents += shareCents;
    }
  }

  for (const balance of balances.values()) {
    balance.netCents = balance.paidCents - balance.shareCents;
  }

  return [...balances.values()];
}

function calculateTransfers(balances) {
  const debtors = balances
    .filter((balance) => balance.netCents < 0)
    .map((balance) => ({ member: balance.member, remainingCents: -balance.netCents }))
    .sort((a, b) => b.remainingCents - a.remainingCents);

  const creditors = balances
    .filter((balance) => balance.netCents > 0)
    .map((balance) => ({ member: balance.member, remainingCents: balance.netCents }))
    .sort((a, b) => b.remainingCents - a.remainingCents);

  const transfers = [];
  let debtorIndex = 0;
  let creditorIndex = 0;

  while (debtorIndex < debtors.length && creditorIndex < creditors.length) {
    const debtor = debtors[debtorIndex];
    const creditor = creditors[creditorIndex];
    const amountCents = Math.min(debtor.remainingCents, creditor.remainingCents);

    if (amountCents > 0) {
      transfers.push({ from: debtor.member, to: creditor.member, amountCents });
    }

    debtor.remainingCents -= amountCents;
    creditor.remainingCents -= amountCents;
    if (debtor.remainingCents === 0) debtorIndex += 1;
    if (creditor.remainingCents === 0) creditorIndex += 1;
  }

  return transfers;
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { splitAmountCents, redistributeShares, expenseShares, calculateBalances, calculateTransfers };
}

if (typeof document !== "undefined") {
  const config = window.APP_CONFIG || {};
  const syncEnabled = Boolean(config.supabaseUrl && config.supabaseAnonKey);

  let state = loadState();
  let saveTimer = null;
  let toastTimer = null;
  // 使用者自行輸入過分攤金額的人（其餘人平分剩餘）；pendingShareAmounts 用於編輯既有支出時帶入原金額
  let fixedShareIds = new Set();
  let pendingShareAmounts = null;

  const elements = {
    syncStatus: document.querySelector("#syncStatus"),
    createProjectForm: document.querySelector("#createProjectForm"),
    projectName: document.querySelector("#projectName"),
    projectCurrency: document.querySelector("#projectCurrency"),
    joinProjectForm: document.querySelector("#joinProjectForm"),
    joinCode: document.querySelector("#joinCode"),
    projectList: document.querySelector("#projectList"),
    emptyState: document.querySelector("#emptyState"),
    projectView: document.querySelector("#projectView"),
    currentProjectName: document.querySelector("#currentProjectName"),
    currentProjectCode: document.querySelector("#currentProjectCode"),
    currentProjectCurrency: document.querySelector("#currentProjectCurrency"),
    copyShareLinkButton: document.querySelector("#copyShareLinkButton"),
    deleteProjectButton: document.querySelector("#deleteProjectButton"),
    totalExpense: document.querySelector("#totalExpense"),
    memberCount: document.querySelector("#memberCount"),
    expenseCount: document.querySelector("#expenseCount"),
    addMemberForm: document.querySelector("#addMemberForm"),
    memberName: document.querySelector("#memberName"),
    memberList: document.querySelector("#memberList"),
    expenseForm: document.querySelector("#expenseForm"),
    expenseFormTitle: document.querySelector("#expenseFormTitle"),
    editingExpenseId: document.querySelector("#editingExpenseId"),
    expenseTitle: document.querySelector("#expenseTitle"),
    expenseAmount: document.querySelector("#expenseAmount"),
    expensePayer: document.querySelector("#expensePayer"),
    expenseDate: document.querySelector("#expenseDate"),
    participantList: document.querySelector("#participantList"),
    selectAllParticipants: document.querySelector("#selectAllParticipants"),
    clearParticipants: document.querySelector("#clearParticipants"),
    resetSharesButton: document.querySelector("#resetSharesButton"),
    shareSummary: document.querySelector("#shareSummary"),
    expenseNote: document.querySelector("#expenseNote"),
    saveExpenseButton: document.querySelector("#saveExpenseButton"),
    cancelEditButton: document.querySelector("#cancelEditButton"),
    expenseList: document.querySelector("#expenseList"),
    checkoutButton: document.querySelector("#checkoutButton"),
    settlementResult: document.querySelector("#settlementResult"),
    transferList: document.querySelector("#transferList"),
    balanceList: document.querySelector("#balanceList"),
    toast: document.querySelector("#toast")
  };

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { projects: [], activeProjectId: null };
      const parsed = JSON.parse(raw);
      return {
        projects: Array.isArray(parsed.projects) ? parsed.projects : [],
        activeProjectId: parsed.activeProjectId || null
      };
    } catch {
      return { projects: [], activeProjectId: null };
    }
  }

  function saveLocalState() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  function activeProject() {
    return state.projects.find((project) => project.id === state.activeProjectId) || null;
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function formatMoney(cents, currency) {
    const hasCents = Math.abs(cents % 100) > 0;
    return new Intl.NumberFormat("zh-TW", {
      style: "currency",
      currency,
      minimumFractionDigits: hasCents ? 2 : 0,
      maximumFractionDigits: 2
    }).format(cents / 100);
  }

  function showToast(message) {
    elements.toast.textContent = message;
    elements.toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => elements.toast.classList.remove("show"), 3200);
  }

  function supabaseHeaders(extra = {}) {
    return {
      apikey: config.supabaseAnonKey,
      Authorization: `Bearer ${config.supabaseAnonKey}`,
      "Content-Type": "application/json",
      ...extra
    };
  }

  // 雲端存取一律透過必須帶專案代碼的 RPC 函式，
  // publishable key 本身無法直接列出或改寫整張資料表。
  async function fetchRemoteProject(code) {
    const url = `${config.supabaseUrl.replace(/\/$/, "")}/rest/v1/rpc/get_expense_project`;
    const response = await fetch(url, {
      method: "POST",
      headers: supabaseHeaders(),
      body: JSON.stringify({ p_code: code })
    });
    if (!response.ok) throw new Error(`讀取雲端專案失敗（${response.status}）`);
    const rows = await response.json();
    return rows[0] || null;
  }

  async function pushRemoteProject(project) {
    if (!syncEnabled) return;
    const url = `${config.supabaseUrl.replace(/\/$/, "")}/rest/v1/rpc/upsert_expense_project`;
    const response = await fetch(url, {
      method: "POST",
      headers: supabaseHeaders(),
      body: JSON.stringify({
        p_code: project.code,
        p_data: project,
        p_updated_at: new Date(project.updatedAt).toISOString()
      })
    });
    if (!response.ok) throw new Error(`同步到雲端失敗（${response.status}）`);
  }

  function scheduleSync(project) {
    if (!syncEnabled || !project) return;
    clearTimeout(saveTimer);
    elements.syncStatus.textContent = "同步中…";
    saveTimer = setTimeout(async () => {
      try {
        await pushRemoteProject(project);
        elements.syncStatus.textContent = "多人同步已開啟";
        elements.syncStatus.classList.add("online");
      } catch (error) {
        elements.syncStatus.textContent = "同步失敗，已先存在本機";
        elements.syncStatus.classList.remove("online");
        showToast(error.message);
      }
    }, 500);
  }

  function touchProject(project, { resetSettlement = false } = {}) {
    project.updatedAt = Date.now();
    if (resetSettlement) project.settledMemberIds = [];
    saveLocalState();
    scheduleSync(project);
  }

  function memberName(project, memberId) {
    return project.members.find((member) => member.id === memberId)?.name || "已移除成員";
  }

  function render() {
    elements.syncStatus.textContent = syncEnabled ? "多人同步已開啟" : "本機模式";
    elements.syncStatus.classList.toggle("online", syncEnabled);

    const project = activeProject();
    renderProjectList(project);
    elements.emptyState.hidden = Boolean(project);
    elements.projectView.hidden = !project;
    if (!project) return;

    elements.currentProjectName.textContent = project.name;
    elements.currentProjectCode.textContent = project.code;
    elements.currentProjectCurrency.textContent = project.currency;

    const totalCents = project.expenses.reduce((sum, expense) => sum + expense.amountCents, 0);
    elements.totalExpense.textContent = formatMoney(totalCents, project.currency);
    elements.memberCount.textContent = `${project.members.length} 人`;
    elements.expenseCount.textContent = `${project.expenses.length} 筆`;

    renderMembers(project);
    renderExpenseFormOptions(project);
    renderExpenses(project);
    renderSettlement(project);
  }

  function renderProjectList(currentProject) {
    if (!state.projects.length) {
      elements.projectList.innerHTML = '<p class="muted">還沒有專案，先在上面開一個。</p>';
      return;
    }

    elements.projectList.innerHTML = state.projects
      .map((project) => `
        <button type="button" class="project-item ${project.id === currentProject?.id ? "active" : ""}" data-project-id="${project.id}">
          <span>${escapeHtml(project.name)}</span>
          <small>代碼 ${escapeHtml(project.code)}・${project.members.length} 人・${project.expenses.length} 筆支出</small>
        </button>
      `)
      .join("");

    elements.projectList.querySelectorAll("[data-project-id]").forEach((button) => {
      button.addEventListener("click", () => {
        state.activeProjectId = button.dataset.projectId;
        saveLocalState();
        resetExpenseForm();
        render();
      });
    });
  }

  function renderMembers(project) {
    if (!project.members.length) {
      elements.memberList.innerHTML = '<p class="muted">還沒有成員，先把同行朋友加進來。</p>';
      return;
    }

    elements.memberList.innerHTML = project.members
      .map((member) => `
        <span class="member-chip">
          ${escapeHtml(member.name)}
          <button type="button" data-remove-member="${member.id}" aria-label="移除 ${escapeHtml(member.name)}">×</button>
        </span>
      `)
      .join("");

    elements.memberList.querySelectorAll("[data-remove-member]").forEach((button) => {
      button.addEventListener("click", () => removeMember(project, button.dataset.removeMember));
    });
  }

  function shareInputValue(cents) {
    return cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2);
  }

  function checkedParticipantIds() {
    return [...elements.participantList.querySelectorAll("input[data-participant]:checked")]
      .map((input) => input.value);
  }

  // 依總金額與已自訂的金額，重新計算每個人的分攤並更新畫面
  function updateShareAmounts() {
    const project = activeProject();
    const totalCents = Math.round(Number(elements.expenseAmount.value) * 100);
    const participantIds = checkedParticipantIds();
    const fixedAmounts = new Map();

    elements.participantList.querySelectorAll("input[data-share-for]").forEach((input) => {
      const memberId = input.dataset.shareFor;
      const checked = participantIds.includes(memberId);
      input.disabled = !checked;
      input.classList.toggle("custom", checked && fixedShareIds.has(memberId));
      if (checked && fixedShareIds.has(memberId)) {
        fixedAmounts.set(memberId, Math.round(Number(input.value) * 100) || 0);
      }
    });

    if (!Number.isFinite(totalCents) || totalCents <= 0 || !participantIds.length) {
      elements.shareSummary.textContent = participantIds.length
        ? "填入總金額後會先平分；改任一人的金額，其餘的人自動平分剩下的。"
        : "請至少選一位要分這筆帳的人。";
      elements.shareSummary.classList.remove("error");
      return;
    }

    const shares = redistributeShares(totalCents, participantIds, fixedAmounts);
    elements.participantList.querySelectorAll("input[data-share-for]").forEach((input) => {
      const memberId = input.dataset.shareFor;
      if (shares.has(memberId) && !fixedShareIds.has(memberId)) {
        input.value = shareInputValue(shares.get(memberId));
      }
    });

    const assigned = [...shares.values()].reduce((sum, cents) => sum + cents, 0);
    const currency = project?.currency || "TWD";
    const hasEmptyShare = participantIds.some((memberId) => {
      const input = elements.participantList.querySelector(`input[data-share-for="${memberId}"]`);
      return input && input.value === "";
    });
    if (hasEmptyShare) {
      elements.shareSummary.textContent = "輸入中…填完金額後，其餘的人會自動平分剩下的。";
      elements.shareSummary.classList.remove("error");
      return;
    }
    if (assigned === totalCents) {
      elements.shareSummary.textContent = fixedShareIds.size
        ? `已分配 ${formatMoney(assigned, currency)}，剛好等於總金額。`
        : `平分中：每人約 ${formatMoney(Math.round(totalCents / participantIds.length), currency)}。`;
      elements.shareSummary.classList.remove("error");
    } else if (assigned > totalCents) {
      elements.shareSummary.textContent = `自訂金額合計 ${formatMoney(assigned, currency)}，超出總金額 ${formatMoney(assigned - totalCents, currency)}，請調降。`;
      elements.shareSummary.classList.add("error");
    } else {
      elements.shareSummary.textContent = `還差 ${formatMoney(totalCents - assigned, currency)} 沒分配，請調整金額或按「恢復平分」。`;
      elements.shareSummary.classList.add("error");
    }
  }

  function renderExpenseFormOptions(project) {
    const editingExpense = project.expenses.find((expense) => expense.id === elements.editingExpenseId.value);
    const selectedPayer = elements.expensePayer.value || editingExpense?.payerId || project.members[0]?.id || "";
    const checkedParticipants = new Set(checkedParticipantIds());
    const participantIds = editingExpense && !checkedParticipants.size
      ? new Set(editingExpense.participantIds)
      : checkedParticipants;
    // 保留目前畫面上的分攤金額（同步重繪時不洗掉使用者輸入）
    const currentShareValues = new Map(
      [...elements.participantList.querySelectorAll("input[data-share-for]")]
        .map((input) => [input.dataset.shareFor, input.value])
    );

    elements.expensePayer.innerHTML = project.members.length
      ? project.members.map((member) => `<option value="${member.id}">${escapeHtml(member.name)}</option>`).join("")
      : '<option value="">請先新增成員</option>';
    elements.expensePayer.value = project.members.some((member) => member.id === selectedPayer)
      ? selectedPayer
      : project.members[0]?.id || "";

    elements.participantList.innerHTML = project.members.length
      ? project.members.map((member) => {
          const checked = participantIds.size === 0 || participantIds.has(member.id);
          const pending = pendingShareAmounts?.[member.id];
          const value = pending !== undefined
            ? shareInputValue(pending)
            : (currentShareValues.get(member.id) ?? "");
          return `
          <div class="participant-row">
            <label class="participant-option">
              <input type="checkbox" data-participant value="${member.id}" ${checked ? "checked" : ""} />
              ${escapeHtml(member.name)}
            </label>
            <input class="share-amount" type="number" min="0" step="0.01" inputmode="decimal"
              data-share-for="${member.id}" value="${escapeHtml(value)}"
              aria-label="${escapeHtml(member.name)} 要付多少" placeholder="平分" ${checked ? "" : "disabled"} />
          </div>
        `;
        }).join("")
      : '<p class="muted">新增成員後，這裡會出現可分帳的人。</p>';
    pendingShareAmounts = null;

    if (!elements.expenseDate.value) {
      elements.expenseDate.value = new Date().toLocaleDateString("en-CA");
    }
    updateShareAmounts();
  }

  function renderExpenses(project) {
    if (!project.expenses.length) {
      elements.expenseList.innerHTML = '<p class="muted">還沒有支出紀錄。</p>';
      return;
    }

    const expenses = [...project.expenses].sort((a, b) => (b.date || "").localeCompare(a.date || "") || b.createdAt - a.createdAt);
    elements.expenseList.innerHTML = expenses.map((expense) => {
      const shares = expenseShares(expense);
      const equal = splitAmountCents(expense.amountCents, expense.participantIds);
      const isCustom = expense.participantIds.some((id) => shares.get(id) !== equal.get(id));
      const shareText = isCustom
        ? `<br />自訂分攤：${expense.participantIds.map((id) => `${escapeHtml(memberName(project, id))} ${formatMoney(shares.get(id), project.currency)}`).join("、")}`
        : "";
      return `
      <article class="expense-item">
        <div>
          <h3>${escapeHtml(expense.title)}</h3>
          <div class="expense-meta">
            ${escapeHtml(memberName(project, expense.payerId))} 出錢・跟 ${expense.participantIds.map((id) => escapeHtml(memberName(project, id))).join("、")} 分${shareText}
            ${expense.date ? `<br />${escapeHtml(expense.date)}` : ""}
            ${expense.note ? `<br />${escapeHtml(expense.note)}` : ""}
          </div>
          <div class="expense-actions">
            <button type="button" data-edit-expense="${expense.id}">編輯</button>
            <button type="button" class="danger-outline" data-delete-expense="${expense.id}">刪除</button>
          </div>
        </div>
        <div class="expense-amount">${formatMoney(expense.amountCents, project.currency)}</div>
      </article>
    `;
    }).join("");

    elements.expenseList.querySelectorAll("[data-edit-expense]").forEach((button) => {
      button.addEventListener("click", () => startEditExpense(project, button.dataset.editExpense));
    });
    elements.expenseList.querySelectorAll("[data-delete-expense]").forEach((button) => {
      button.addEventListener("click", () => deleteExpense(project, button.dataset.deleteExpense));
    });
  }

  function renderSettlement(project) {
    const hasCheckout = Boolean(project.checkoutAt);
    elements.settlementResult.hidden = !hasCheckout;
    if (!hasCheckout) return;

    const balances = calculateBalances(project);
    const transfers = calculateTransfers(balances);

    elements.transferList.innerHTML = transfers.length
      ? transfers.map((transfer) => `
          <div class="transfer-item">
            <div><strong>${escapeHtml(transfer.from.name)}</strong> 要給 <strong>${escapeHtml(transfer.to.name)}</strong></div>
            <div class="transfer-amount">${formatMoney(transfer.amountCents, project.currency)}</div>
          </div>
        `).join("")
      : '<div class="transfer-item"><div>大家剛好打平，不用互相轉帳。</div></div>';

    elements.balanceList.innerHTML = balances.map((balance) => {
      const settled = project.settledMemberIds.includes(balance.member.id);
      const netText = balance.netCents > 0
        ? `應收 ${formatMoney(balance.netCents, project.currency)}`
        : balance.netCents < 0
          ? `應付 ${formatMoney(-balance.netCents, project.currency)}`
          : "剛好打平";

      return `
        <div class="balance-item ${settled ? "settled" : ""}">
          <div>
            <h3>${escapeHtml(balance.member.name)} <span class="badge ${settled ? "settled" : ""}">${settled ? "已結帳" : "未結帳"}</span></h3>
            <div class="balance-numbers">
              已出錢 ${formatMoney(balance.paidCents, project.currency)}・自己應分攤 ${formatMoney(balance.shareCents, project.currency)}・<strong>${netText}</strong>
            </div>
          </div>
          <button type="button" class="${settled ? "" : "primary"}" data-toggle-settled="${balance.member.id}">
            ${settled ? "取消已結帳" : "結帳完畢"}
          </button>
        </div>
      `;
    }).join("");

    elements.balanceList.querySelectorAll("[data-toggle-settled]").forEach((button) => {
      button.addEventListener("click", () => toggleSettled(project, button.dataset.toggleSettled));
    });
  }

  function removeMember(project, memberId) {
    const member = project.members.find((item) => item.id === memberId);
    if (!member) return;
    const involved = project.expenses.some(
      (expense) => expense.payerId === memberId || expense.participantIds.includes(memberId)
    );
    if (involved) {
      showToast(`${member.name} 已經出現在支出紀錄裡，請先編輯或刪除相關支出再移除。`);
      return;
    }
    if (!confirm(`確定要移除「${member.name}」嗎？`)) return;
    project.members = project.members.filter((item) => item.id !== memberId);
    project.settledMemberIds = project.settledMemberIds.filter((id) => id !== memberId);
    touchProject(project);
    render();
    showToast(`已移除 ${member.name}`);
  }

  function resetExpenseForm() {
    elements.expenseForm.reset();
    fixedShareIds = new Set();
    pendingShareAmounts = null;
    elements.editingExpenseId.value = "";
    elements.expenseFormTitle.textContent = "新增支出";
    elements.saveExpenseButton.textContent = "＋ 新增這筆";
    elements.cancelEditButton.hidden = true;
    elements.expenseDate.value = new Date().toLocaleDateString("en-CA");
  }

  function startEditExpense(project, expenseId) {
    const expense = project.expenses.find((item) => item.id === expenseId);
    if (!expense) return;
    elements.editingExpenseId.value = expense.id;
    elements.expenseTitle.value = expense.title;
    elements.expenseAmount.value = (expense.amountCents / 100).toFixed(2);
    elements.expenseDate.value = expense.date || "";
    elements.expenseNote.value = expense.note || "";
    elements.expenseFormTitle.textContent = "編輯支出";
    elements.saveExpenseButton.textContent = "儲存修改";
    elements.cancelEditButton.hidden = false;
    const shares = expenseShares(expense);
    const equal = splitAmountCents(expense.amountCents, expense.participantIds);
    const isCustom = expense.participantIds.some((id) => shares.get(id) !== equal.get(id));
    pendingShareAmounts = Object.fromEntries(shares);
    fixedShareIds = isCustom ? new Set(expense.participantIds) : new Set();
    elements.participantList.innerHTML = "";
    renderExpenseFormOptions(project);
    elements.expensePayer.value = expense.payerId;
    elements.participantList.querySelectorAll("input[data-participant]").forEach((input) => {
      input.checked = expense.participantIds.includes(input.value);
    });
    updateShareAmounts();
    elements.expenseForm.scrollIntoView({ behavior: "smooth", block: "start" });
    elements.expenseTitle.focus();
  }

  function deleteExpense(project, expenseId) {
    const expense = project.expenses.find((item) => item.id === expenseId);
    if (!expense) return;
    if (!confirm(`確定要刪除「${expense.title}」這筆支出嗎？`)) return;
    project.expenses = project.expenses.filter((item) => item.id !== expenseId);
    if (elements.editingExpenseId.value === expenseId) resetExpenseForm();
    touchProject(project, { resetSettlement: true });
    render();
    showToast("已刪除這筆支出");
  }

  function toggleSettled(project, memberId) {
    if (project.settledMemberIds.includes(memberId)) {
      project.settledMemberIds = project.settledMemberIds.filter((id) => id !== memberId);
    } else {
      project.settledMemberIds.push(memberId);
    }
    touchProject(project);
    render();
  }

  async function joinProjectByCode(code) {
    const normalizedCode = code.trim().toUpperCase();
    if (!normalizedCode) return;

    const localProject = state.projects.find((project) => project.code === normalizedCode);
    if (!syncEnabled) {
      if (!localProject) {
        showToast("目前是本機模式，找不到這個代碼。開啟多人同步後，朋友才能用代碼加入。");
        return;
      }
      state.activeProjectId = localProject.id;
      saveLocalState();
      render();
      return;
    }

    try {
      const remote = await fetchRemoteProject(normalizedCode);
      if (!remote?.data) {
        showToast("找不到這個專案代碼，請確認代碼是否正確。");
        return;
      }
      const remoteProject = remote.data;
      const existingIndex = state.projects.findIndex((project) => project.code === normalizedCode);
      if (existingIndex >= 0) state.projects[existingIndex] = remoteProject;
      else state.projects.unshift(remoteProject);
      state.activeProjectId = remoteProject.id;
      saveLocalState();
      resetExpenseForm();
      render();
      showToast(`已加入「${remoteProject.name}」`);
    } catch (error) {
      showToast(error.message);
    }
  }

  elements.createProjectForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const name = elements.projectName.value.trim();
    if (!name) return;

    let code = createProjectCode();
    while (state.projects.some((project) => project.code === code)) code = createProjectCode();

    if (syncEnabled) {
      try {
        while (await fetchRemoteProject(code)) code = createProjectCode();
      } catch (error) {
        showToast(error.message);
        return;
      }
    }

    const now = Date.now();
    const project = {
      id: createId(),
      code,
      name,
      currency: elements.projectCurrency.value,
      members: [],
      expenses: [],
      settledMemberIds: [],
      checkoutAt: null,
      createdAt: now,
      updatedAt: now
    };
    state.projects.unshift(project);
    state.activeProjectId = project.id;
    saveLocalState();
    scheduleSync(project);
    elements.createProjectForm.reset();
    resetExpenseForm();
    render();
    showToast(`已建立「${name}」，專案代碼 ${code}`);
  });

  elements.joinProjectForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    await joinProjectByCode(elements.joinCode.value);
    elements.joinCode.value = "";
  });

  elements.addMemberForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const project = activeProject();
    if (!project) return;
    const name = elements.memberName.value.trim();
    if (!name) return;
    if (project.members.some((member) => member.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
      showToast("這位成員已經在專案裡了。");
      return;
    }
    project.members.push({ id: createId(), name });
    elements.memberName.value = "";
    touchProject(project, { resetSettlement: true });
    render();
    elements.memberName.focus();
  });

  elements.selectAllParticipants.addEventListener("click", () => {
    elements.participantList.querySelectorAll("input[data-participant]").forEach((input) => { input.checked = true; });
    updateShareAmounts();
  });

  elements.clearParticipants.addEventListener("click", () => {
    elements.participantList.querySelectorAll("input[data-participant]").forEach((input) => { input.checked = false; });
    fixedShareIds = new Set();
    updateShareAmounts();
  });

  elements.resetSharesButton.addEventListener("click", () => {
    fixedShareIds = new Set();
    updateShareAmounts();
  });

  elements.expenseAmount.addEventListener("input", updateShareAmounts);

  elements.participantList.addEventListener("change", (event) => {
    if (event.target.matches("input[data-participant]")) {
      if (!event.target.checked) fixedShareIds.delete(event.target.value);
      updateShareAmounts();
    }
  });

  elements.participantList.addEventListener("input", (event) => {
    if (!event.target.matches("input[data-share-for]")) return;
    const memberId = event.target.dataset.shareFor;
    if (event.target.value === "") {
      // 刪到空白時先保留空白讓使用者繼續輸入，不要立刻跳回平分金額；
      // 離開欄位仍空白才恢復平分（見 focusout）
      const ids = checkedParticipantIds();
      if (ids.length > 1 && ids.every((id) => fixedShareIds.has(id))) {
        fixedShareIds = new Set([memberId]);
      } else {
        fixedShareIds.add(memberId);
      }
    } else {
      // 編輯既有自訂支出時全部人都是「已指定」；使用者一改某人，其餘人改回平分剩餘
      const ids = checkedParticipantIds();
      if (ids.length > 1 && ids.every((id) => fixedShareIds.has(id))) {
        fixedShareIds = new Set([memberId]);
      } else {
        fixedShareIds.add(memberId);
      }
    }
    updateShareAmounts();
  });

  // 點進金額欄位就全選原金額，直接打新數字即可，不用先逐字刪除
  elements.participantList.addEventListener("focusin", (event) => {
    if (event.target.matches("input[data-share-for]")) event.target.select();
  });

  // 離開欄位時若還是空白，恢復成平分金額
  elements.participantList.addEventListener("focusout", (event) => {
    if (event.target.matches("input[data-share-for]") && event.target.value === "") {
      fixedShareIds.delete(event.target.dataset.shareFor);
      updateShareAmounts();
    }
  });

  elements.cancelEditButton.addEventListener("click", () => {
    resetExpenseForm();
    render();
  });

  elements.expenseForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const project = activeProject();
    if (!project) return;
    if (!project.members.length) {
      showToast("請先新增成員。");
      return;
    }

    const title = elements.expenseTitle.value.trim();
    const amountCents = Math.round(Number(elements.expenseAmount.value) * 100);
    const payerId = elements.expensePayer.value;
    const participantIds = checkedParticipantIds();

    if (!title || !Number.isFinite(amountCents) || amountCents <= 0) {
      showToast("請填寫項目和大於 0 的金額。");
      return;
    }
    if (!payerId) {
      showToast("請選擇誰出錢。");
      return;
    }
    if (!participantIds.length) {
      showToast("請至少選一位要分這筆帳的人。");
      return;
    }

    updateShareAmounts();
    const splitAmountsCents = {};
    let assignedCents = 0;
    for (const memberId of participantIds) {
      const input = elements.participantList.querySelector(`input[data-share-for="${memberId}"]`);
      if (!input || input.value === "") {
        showToast("有人的分攤金額還沒填，請填完或按「恢復平分」。");
        return;
      }
      const cents = Math.round(Number(input.value) * 100);
      if (!Number.isFinite(cents) || cents < 0) {
        showToast("每個人的分攤金額都要是 0 或正數。");
        return;
      }
      splitAmountsCents[memberId] = cents;
      assignedCents += cents;
    }
    if (assignedCents !== amountCents) {
      showToast(`分攤金額合計要等於總金額（目前差 ${formatMoney(Math.abs(amountCents - assignedCents), project.currency)}），請調整或按「恢復平分」。`);
      return;
    }
    const equalShares = splitAmountCents(amountCents, participantIds);
    const isEqualSplit = participantIds.every((id) => splitAmountsCents[id] === equalShares.get(id));

    const editingId = elements.editingExpenseId.value;
    const now = Date.now();
    const expenseData = {
      title,
      amountCents,
      payerId,
      participantIds,
      splitAmountsCents: isEqualSplit ? null : splitAmountsCents,
      date: elements.expenseDate.value,
      note: elements.expenseNote.value.trim(),
      updatedAt: now
    };

    if (editingId) {
      const index = project.expenses.findIndex((expense) => expense.id === editingId);
      if (index >= 0) project.expenses[index] = { ...project.expenses[index], ...expenseData };
      showToast("已更新這筆支出");
    } else {
      project.expenses.unshift({ id: createId(), createdAt: now, ...expenseData });
      showToast("已新增支出");
    }

    touchProject(project, { resetSettlement: true });
    resetExpenseForm();
    render();
  });

  elements.checkoutButton.addEventListener("click", () => {
    const project = activeProject();
    if (!project) return;
    if (!project.members.length) {
      showToast("請先新增成員。");
      return;
    }
    if (!project.expenses.length) {
      showToast("還沒有支出可以結帳。");
      return;
    }
    project.checkoutAt = Date.now();
    touchProject(project);
    render();
    elements.settlementResult.scrollIntoView({ behavior: "smooth", block: "start" });
  });

  elements.copyShareLinkButton.addEventListener("click", async () => {
    const project = activeProject();
    if (!project) return;
    // 只保留網站路徑 + 專案代碼，避免把目前網址帶的追蹤參數（fbclid、utm 等）一起複製出去變長
    const url = new URL(window.location.pathname.replace(/index\.html$/, ""), window.location.origin);
    url.searchParams.set("project", project.code);
    try {
      await navigator.clipboard.writeText(url.toString());
      showToast(syncEnabled ? "分享連結已複製，朋友打開就能加入。" : "連結已複製；目前是本機模式，朋友還不能同步看到資料。");
    } catch {
      prompt("複製這個分享連結：", url.toString());
    }
  });

  elements.deleteProjectButton.addEventListener("click", () => {
    const project = activeProject();
    if (!project) return;
    if (!confirm(`確定要從這台裝置移除「${project.name}」嗎？雲端資料不會被刪除，之後仍可用代碼 ${project.code} 加入。`)) return;
    state.projects = state.projects.filter((item) => item.id !== project.id);
    state.activeProjectId = state.projects[0]?.id || null;
    saveLocalState();
    resetExpenseForm();
    render();
    showToast("已從這台裝置移除專案");
  });

  async function pollRemoteProject() {
    if (!syncEnabled || document.hidden) return;
    const project = activeProject();
    if (!project || elements.editingExpenseId.value) return;
    try {
      const remote = await fetchRemoteProject(project.code);
      if (remote?.data && remote.data.updatedAt > project.updatedAt) {
        const index = state.projects.findIndex((item) => item.id === project.id);
        if (index >= 0) state.projects[index] = remote.data;
        saveLocalState();
        render();
        showToast("已同步朋友的最新修改");
      }
    } catch {
      // 背景同步失敗時不打擾使用者，下一次輪詢會再試。
    }
  }

  resetExpenseForm();
  render();

  const sharedCode = new URLSearchParams(window.location.search).get("project");
  if (sharedCode) joinProjectByCode(sharedCode);
  if (syncEnabled) setInterval(pollRemoteProject, 8000);
}
