const state = {
  role: "family",
  overview: null
};

const roleSelect = document.querySelector("#roleSelect");
const statsGrid = document.querySelector("#statsGrid");
const reservationList = document.querySelector("#reservationList");
const bedGrid = document.querySelector("#bedGrid");
const form = document.querySelector("#reservationForm");
const refreshBtn = document.querySelector("#refreshBtn");
const toast = document.querySelector("#toast");

const careLabels = {
  low: "低护理",
  medium: "中护理",
  high: "高护理"
};

const bedStatusLabels = {
  available: "可用",
  reserved: "预占",
  occupied: "入住",
  maintenance: "维护"
};

function showToast(message) {
  toast.textContent = message;
  toast.hidden = false;
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => {
    toast.hidden = true;
  }, 2600);
}

async function request(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      "X-Role": state.role,
      ...(options.headers || {})
    }
  });
  const payload = await response.json();
  if (!response.ok) {
    throw new Error(payload.error || "请求失败");
  }
  return payload;
}

async function loadOverview() {
  state.overview = await request("/api/overview");
  render();
}

function render() {
  renderStats();
  renderReservations();
  renderBeds();
  form.querySelector("button").disabled = state.role !== "family";
}

function renderStats() {
  const stats = state.overview.stats;
  const items = [
    ["床位总数", stats.bedsTotal],
    ["可用床位", stats.bedsAvailable],
    ["预占床位", stats.bedsReserved],
    ["已入住", stats.bedsOccupied],
    ["待处理", stats.pendingReservations],
    ["已驳回", stats.rejectedReservations],
    ["已确认押金", `¥${stats.confirmedDepositAmount}`]
  ];
  statsGrid.innerHTML = items.map(([label, value]) => `
    <article class="stat">
      <span>${label}</span>
      <strong>${value}</strong>
    </article>
  `).join("");
}

function renderReservations() {
  reservationList.innerHTML = state.overview.reservations.map(item => {
    const actions = getActions(item).map(action => `
      <button class="${action.className || ""}" data-id="${item.id}" data-action="${action.name}" data-version="${item.version}">
        ${action.label}
      </button>
    `).join("");
    const history = item.history.slice(0, 4).map(entry => `
      <li>${formatTime(entry.createdAt)} ${entry.actorName}：${entry.note}</li>
    `).join("");
    const attachments = item.attachments.map(entry => `
      <span class="attachment">${entry.name}</span>
    `).join("");

    return `
      <article class="reservation-card">
        <div class="reservation-head">
          <div>
            <h3>${item.elderName} / ${item.applicantName}</h3>
            <p>${item.id} · 版本 ${item.version}</p>
          </div>
          <span class="badge">${item.statusLabel}</span>
        </div>
        <div class="meta-grid">
          <div class="meta"><span>护理等级</span><strong>${careLabels[item.careLevel]}</strong></div>
          <div class="meta"><span>床位</span><strong>${item.bed ? item.bed.code : "未占用"}</strong></div>
          <div class="meta"><span>押金</span><strong>¥${item.depositAmount}</strong></div>
          <div class="meta"><span>更新时间</span><strong>${formatTime(item.updatedAt)}</strong></div>
        </div>
        ${item.rejectReason ? `<div class="meta"><span>驳回原因</span><strong>${item.rejectReason}</strong></div>` : ""}
        <div class="attachments">${attachments}</div>
        <div class="actions">${actions || "<span class=\"muted\">当前角色暂无可操作动作</span>"}</div>
        <ul class="history">${history}</ul>
      </article>
    `;
  }).join("");
}

function renderBeds() {
  bedGrid.innerHTML = state.overview.beds.map(item => `
    <article class="bed ${item.status}">
      <strong>${item.code}</strong>
      <span>${item.room} 房间 · ${careLabels[item.careLevel]}</span>
      <span>${bedStatusLabels[item.status]}</span>
      <span>${item.reservationId || "无预约占用"}</span>
    </article>
  `).join("");
}

function getActions(item) {
  const role = state.role;
  if (role === "family") {
    if (["submitted", "reception_approved", "nurse_approved"].includes(item.status)) {
      return [{ name: "withdraw", label: "撤回", className: "secondary" }];
    }
    if (item.status === "rejected") {
      return [{ name: "resubmit", label: "补材料重提" }];
    }
  }
  if (role === "reception" && item.status === "submitted") {
    return [
      { name: "approve_reception", label: "初审通过" },
      { name: "reject_reception", label: "驳回", className: "danger" }
    ];
  }
  if (role === "nurse" && item.status === "reception_approved") {
    return [
      { name: "approve_nurse", label: "评估通过" },
      { name: "reject_nurse", label: "驳回", className: "danger" }
    ];
  }
  if (role === "finance" && item.status === "nurse_approved") {
    return [
      { name: "confirm_deposit", label: "确认押金" },
      { name: "reject_finance", label: "驳回", className: "danger" }
    ];
  }
  return [];
}

async function submitReservation(event) {
  event.preventDefault();
  const body = Object.fromEntries(new FormData(form).entries());
  try {
    const payload = await request("/api/reservations", {
      method: "POST",
      body: JSON.stringify(body)
    });
    state.overview = payload.overview;
    render();
    showToast("预约已提交，床位已预占");
  } catch (error) {
    showToast(error.message);
  }
}

async function runAction(event) {
  const button = event.target.closest("button[data-action]");
  if (!button) {
    return;
  }

  const action = button.dataset.action;
  const body = { version: Number(button.dataset.version) };
  if (action.startsWith("reject")) {
    const reason = window.prompt("请输入驳回原因", "材料不完整，请补充后重提");
    if (!reason) {
      return;
    }
    body.reason = reason;
  }
  if (action === "resubmit") {
    const names = window.prompt("请输入补充附件名称，多个用英文逗号分隔", "supplement-health-report.pdf");
    if (!names) {
      return;
    }
    body.attachmentNames = names;
  }

  try {
    const payload = await request(`/api/reservations/${button.dataset.id}/actions/${action}`, {
      method: "POST",
      body: JSON.stringify(body)
    });
    state.overview = payload.overview;
    render();
    showToast("操作已完成，统计和历史已同步");
  } catch (error) {
    showToast(error.message);
  }
}

function formatTime(value) {
  return new Date(value).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit"
  });
}

roleSelect.addEventListener("change", event => {
  state.role = event.target.value;
  render();
});
form.addEventListener("submit", submitReservation);
reservationList.addEventListener("click", runAction);
refreshBtn.addEventListener("click", () => loadOverview().catch(error => showToast(error.message)));

loadOverview().catch(error => showToast(error.message));
