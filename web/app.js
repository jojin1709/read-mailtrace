import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  onAuthStateChanged,
  signOut
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js";
import { FIREBASE_CONFIG, WORKER_BASE_URL } from "./firebase-config.js";

const app = initializeApp(FIREBASE_CONFIG);
const auth = getAuth(app);
const provider = new GoogleAuthProvider();

const loginSection = document.getElementById("login-section");
const dashboardSection = document.getElementById("dashboard-section");
const navUserEmail = document.getElementById("nav-user-email");
const navAvatar = document.getElementById("nav-user-avatar");
const navFallback = document.getElementById("nav-user-fallback");
const authError = document.getElementById("auth-error");
const tbody = document.getElementById("emails-tbody");
const emptyState = document.getElementById("empty-state");
const tableContainer = document.getElementById("table-container");
const mainSearchInput = document.getElementById("search-input");
const sidebarSearchInput = document.getElementById("sidebar-search-input");
const pixelWarning = document.getElementById("pixel-warning");

const drawer = document.getElementById("detail-drawer");
const drawerBackdrop = document.getElementById("drawer-backdrop");
const drawerCloseBtn = document.getElementById("drawer-close-btn");

const settingsModal = document.getElementById("settings-modal");
const settingsBackdrop = document.getElementById("settings-backdrop");
const settingsCloseBtn = document.getElementById("settings-close-btn");
const saveSettingsBtn = document.getElementById("save-settings-btn");
const settingsStatus = document.getElementById("settings-status");

const clearSelectedBtn = document.getElementById("clear-selected-btn");
const clearAllBtn = document.getElementById("clear-all-btn");
const selectAllCheckbox = document.getElementById("select-all-checkbox");
const drawerDeleteBtn = document.getElementById("drawer-delete-btn");

const reportsModal = document.getElementById("reports-modal");
const reportsBackdrop = document.getElementById("reports-backdrop");
const reportsBody = document.getElementById("reports-body");
const guideModal = document.getElementById("guide-modal");
const guideBackdrop = document.getElementById("guide-backdrop");
const guideWorkerStatus = document.getElementById("guide-worker-status");

let pollTimer = null;
let allEmails = [];
let activeFilter = "all";
let currentUser = null;
let lastUserPayload = null;
let selectedRetentionDays = 7;
let selectedIds = new Set();
let activeDrawerTrackId = null;

function syncToExtension(userPayload) {
  lastUserPayload = userPayload;
  window.postMessage(
    {
      source: "PULSEMAIL_WEB_APP",
      type: "AUTH_STATE",
      user: userPayload
    },
    window.location.origin
  );
}

window.addEventListener("message", (event) => {
  if (event.source !== window) return;
  if (event.data?.source === "PULSEMAIL_EXTENSION" && event.data?.type === "REQUEST_AUTH_STATE") {
    syncToExtension(lastUserPayload);
  }
});

async function checkWorkerEndpoint() {
  if (!WORKER_BASE_URL || WORKER_BASE_URL.includes("YOUR_SUBDOMAIN")) {
    pixelWarning.classList.remove("hidden");
    return false;
  }
  try {
    const res = await fetch(`${WORKER_BASE_URL}/?ping=1`, { method: "GET", cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    const ok = res.ok && data.ok && data.kvBound;
    pixelWarning.classList.toggle("hidden", ok);
    return ok;
  } catch {
    pixelWarning.classList.remove("hidden");
    return false;
  }
}

async function fetchEmailsFromWorker() {
  if (!currentUser) return;
  if (!WORKER_BASE_URL || WORKER_BASE_URL.includes("YOUR_SUBDOMAIN")) return;

  try {
    const idToken = await currentUser.getIdToken();
    const res = await fetch(`${WORKER_BASE_URL}/emails`, {
      method: "GET",
      headers: { Authorization: `Bearer ${idToken}` }
    });
    if (!res.ok) return;
    const data = await res.json();
    allEmails = data.emails || [];
    updateStats(allEmails);
    renderFilteredRows();
  } catch {
    // Worker offline or unreachable
  }
}

function updateStats(items) {
  const total = items.length;
  let opened = 0;
  let totalOpens = 0;

  items.forEach((item) => {
    const c = Number(item.openCount || 0);
    if (c > 0) opened += 1;
    totalOpens += c;
  });

  const rate = total > 0 ? Math.round((opened / total) * 100) : 0;
  document.getElementById("stat-total").textContent = String(total);
  document.getElementById("stat-opened").textContent = String(opened);
  document.getElementById("stat-rate").textContent = `${rate}%`;
  document.getElementById("stat-total-opens").textContent = String(totalOpens);
}

function formatDate(iso) {
  if (!iso) return "-";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "-" : d.toLocaleString();
}

function openDetailDrawer(item) {
  activeDrawerTrackId = item.trackId || null;
  const recipient = item.recipient || "Unknown";
  const count = Number(item.openCount || 0);
  const clicks = Number(item.clickCount || 0);

  document.getElementById("drawer-avatar").textContent = recipient.charAt(0).toUpperCase();
  document.getElementById("drawer-recipient").textContent = recipient;
  document.getElementById("drawer-subject").textContent = item.subject || "(No subject)";
  document.getElementById("drawer-status").textContent = count > 0 ? `Seen (${count} opens)` : "Sent (Waiting)";
  document.getElementById("drawer-clicks").textContent =
    clicks > 0 ? `${clicks} click${clicks === 1 ? "" : "s"}` : "0";
  document.getElementById("drawer-client").textContent = item.lastClient || "-";
  document.getElementById("drawer-sent").textContent = formatDate(item.sentAt);
  document.getElementById("drawer-trackid").textContent = item.trackId || "-";

  const timeline = document.getElementById("drawer-timeline");
  timeline.textContent = "";

  const sentLi = document.createElement("li");
  sentLi.className = "timeline-item";
  sentLi.textContent = `Sent — ${formatDate(item.sentAt)}`;
  timeline.appendChild(sentLi);

  if (Array.isArray(item.events) && item.events.length > 0) {
    item.events.forEach((ev, idx) => {
      const li = document.createElement("li");
      li.className = "timeline-item";
      li.textContent = `Open #${idx + 1} (${ev.client || "Client"}) — ${formatDate(ev.at)}`;
      timeline.appendChild(li);
    });
  } else if (count > 0) {
    const openLi = document.createElement("li");
    openLi.className = "timeline-item";
    openLi.textContent = `Last Seen (${count}x) — ${formatDate(item.lastOpenedAt)}`;
    timeline.appendChild(openLi);
  }

  if (clicks > 0) {
    const clickLi = document.createElement("li");
    clickLi.className = "timeline-item";
    clickLi.textContent = `Link Clicked (${clicks}x) — ${formatDate(item.lastClickedAt)}`;
    timeline.appendChild(clickLi);
  }

  drawer.classList.remove("hidden");
  drawerBackdrop.classList.remove("hidden");
}

function closeDetailDrawer() {
  drawer.classList.add("hidden");
  drawerBackdrop.classList.add("hidden");
}

drawerCloseBtn.addEventListener("click", closeDetailDrawer);
drawerBackdrop.addEventListener("click", closeDetailDrawer);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    closeDetailDrawer();
    closeSettingsModal();
    closeReportsModal();
    closeGuideModal();
  }
});

function openReportsModal() {
  reportsBody.textContent = "";

  const totalClicks = allEmails.reduce((sum, it) => sum + Number(it.clickCount || 0), 0);
  const clientCounts = new Map();
  const recipientOpens = new Map();

  allEmails.forEach((it) => {
    if (it.lastClient) {
      clientCounts.set(it.lastClient, (clientCounts.get(it.lastClient) || 0) + 1);
    }
    const rec = it.recipient || "Unknown";
    const opens = Number(it.openCount || 0);
    if (opens > 0) {
      recipientOpens.set(rec, (recipientOpens.get(rec) || 0) + opens);
    }
  });

  const makeBlock = (title, entries, emptyText) => {
    const div = document.createElement("div");
    div.className = "report-block";
    const h3 = document.createElement("h3");
    h3.textContent = title;
    div.appendChild(h3);

    const ul = document.createElement("ul");
    ul.className = "report-list";
    if (entries.length === 0) {
      const li = document.createElement("li");
      li.className = "report-item";
      li.textContent = emptyText;
      ul.appendChild(li);
    } else {
      entries.forEach(([label, val]) => {
        const li = document.createElement("li");
        li.className = "report-item";
        const spanL = document.createElement("span");
        spanL.textContent = label;
        const spanR = document.createElement("strong");
        spanR.textContent = String(val);
        li.append(spanL, spanR);
        ul.appendChild(li);
      });
    }
    div.appendChild(ul);
    return div;
  };

  const topRecipients = Array.from(recipientOpens.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([k, v]) => [k, `${v} open${v === 1 ? "" : "s"}`]);

  const clients = Array.from(clientCounts.entries())
    .sort((a, b) => b[1] - a[1]);

  reportsBody.append(
    makeBlock("Engagement", [["Total Link Clicks", totalClicks], ["Tracked Emails", allEmails.length]], ""),
    makeBlock("Top Recipients", topRecipients, "No opens recorded yet"),
    makeBlock("Reader Clients", clients, "No client data yet")
  );

  reportsModal.classList.remove("hidden");
  reportsBackdrop.classList.remove("hidden");
}

function closeReportsModal() {
  reportsModal.classList.add("hidden");
  reportsBackdrop.classList.add("hidden");
}

async function openGuideModal() {
  guideModal.classList.remove("hidden");
  guideBackdrop.classList.remove("hidden");
  const ok = await checkWorkerEndpoint();
  guideWorkerStatus.textContent = ok ? "Online" : "Offline";
  guideWorkerStatus.className = ok ? "status-pill status-pill--seen" : "status-pill status-pill--sent";
}

function closeGuideModal() {
  guideModal.classList.add("hidden");
  guideBackdrop.classList.add("hidden");
}

document.getElementById("nav-reports").addEventListener("click", (e) => {
  e.preventDefault();
  openReportsModal();
});
document.getElementById("reports-close-btn").addEventListener("click", closeReportsModal);
reportsBackdrop.addEventListener("click", closeReportsModal);

document.getElementById("nav-guide").addEventListener("click", (e) => {
  e.preventDefault();
  openGuideModal();
});
document.getElementById("guide-close-btn").addEventListener("click", closeGuideModal);
guideBackdrop.addEventListener("click", closeGuideModal);

function setRetentionSelection(days) {
  selectedRetentionDays = Number(days) || 7;
  document.querySelectorAll(".retention-opt").forEach((btn) => {
    btn.classList.toggle("active", Number(btn.dataset.days) === selectedRetentionDays);
  });
}

function syncSettingsToExtension(settings) {
  window.postMessage(
    {
      source: "PULSEMAIL_WEB_APP",
      type: "SETTINGS_STATE",
      settings
    },
    window.location.origin
  );
}

const optDefaultOpens = document.getElementById("opt-default-opens");
const optLinkClicks = document.getElementById("opt-link-clicks");
const optDesktopNotif = document.getElementById("opt-desktop-notif");
const optSelfBlock = document.getElementById("opt-self-block");

function applySettingsToForm(s) {
  setRetentionSelection(s.retentionDays || 7);
  optDefaultOpens.checked = s.defaultTrackOpens !== false;
  optLinkClicks.checked = s.trackLinkClicks !== false;
  optDesktopNotif.checked = s.desktopNotifications !== false;
  optSelfBlock.checked = s.blockSelfOpens !== false;
}

async function fetchAndSyncSettings() {
  if (!currentUser || !WORKER_BASE_URL || WORKER_BASE_URL.includes("YOUR_SUBDOMAIN")) return;
  try {
    const idToken = await currentUser.getIdToken();
    const res = await fetch(`${WORKER_BASE_URL}/settings`, {
      headers: { Authorization: `Bearer ${idToken}` }
    });
    if (res.ok) {
      const data = await res.json();
      applySettingsToForm(data);
      syncSettingsToExtension(data);
    }
  } catch {
    // Keep current selection
  }
}

async function openSettingsModal() {
  settingsStatus.textContent = "";
  settingsModal.classList.remove("hidden");
  settingsBackdrop.classList.remove("hidden");
  await fetchAndSyncSettings();
}

function closeSettingsModal() {
  settingsModal.classList.add("hidden");
  settingsBackdrop.classList.add("hidden");
}

document.getElementById("nav-settings").addEventListener("click", (e) => {
  e.preventDefault();
  openSettingsModal();
});
settingsCloseBtn.addEventListener("click", closeSettingsModal);
settingsBackdrop.addEventListener("click", closeSettingsModal);

document.querySelectorAll(".retention-opt").forEach((btn) => {
  btn.addEventListener("click", () => {
    setRetentionSelection(btn.dataset.days);
    settingsStatus.textContent = "";
  });
});

document.getElementById("settings-clear-all-btn").addEventListener("click", async () => {
  if (!window.confirm("Clear all tracked emails? This cannot be undone.")) return;
  await deleteEmails({ all: true });
  settingsStatus.textContent = "All tracked emails cleared";
});

saveSettingsBtn.addEventListener("click", async () => {
  if (!currentUser) return;
  settingsStatus.textContent = "Saving...";
  const payload = {
    retentionDays: selectedRetentionDays,
    defaultTrackOpens: optDefaultOpens.checked,
    trackLinkClicks: optLinkClicks.checked,
    desktopNotifications: optDesktopNotif.checked,
    blockSelfOpens: optSelfBlock.checked
  };
  try {
    const idToken = await currentUser.getIdToken();
    const res = await fetch(`${WORKER_BASE_URL}/settings`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${idToken}`
      },
      body: JSON.stringify(payload)
    });
    if (res.ok) {
      const saved = await res.json();
      syncSettingsToExtension(saved);
      settingsStatus.textContent = "Settings saved!";
    } else {
      settingsStatus.textContent = "Failed to save";
    }
  } catch {
    settingsStatus.textContent = "Network error";
  }
});

function updateClearButtons(visibleItems) {
  const count = selectedIds.size;
  clearSelectedBtn.textContent = `Clear Selected (${count})`;
  clearSelectedBtn.classList.toggle("hidden", count === 0);
  clearAllBtn.classList.toggle("hidden", allEmails.length === 0);

  if (visibleItems.length > 0) {
    const allVisibleSelected = visibleItems.every((it) => selectedIds.has(it.trackId));
    selectAllCheckbox.checked = allVisibleSelected;
  } else {
    selectAllCheckbox.checked = false;
  }
}

async function deleteEmails(payload) {
  if (!currentUser || !WORKER_BASE_URL || WORKER_BASE_URL.includes("YOUR_SUBDOMAIN")) return;
  const idToken = await currentUser.getIdToken();
  const res = await fetch(`${WORKER_BASE_URL}/emails`, {
    method: "DELETE",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`
    },
    body: JSON.stringify(payload)
  });
  if (res.ok) {
    if (payload.all) {
      selectedIds.clear();
    } else if (Array.isArray(payload.trackIds)) {
      payload.trackIds.forEach((id) => selectedIds.delete(id));
    }
    await fetchEmailsFromWorker();
  }
}

function renderFilteredRows() {
  const term = (mainSearchInput.value || "").trim().toLowerCase();
  const filtered = allEmails.filter((item) => {
    const count = Number(item.openCount || 0);
    if (activeFilter === "opened" && count === 0) return false;
    if (activeFilter === "unopened" && count > 0) return false;
    if (!term) return true;
    return (
      (item.subject || "").toLowerCase().includes(term) ||
      (item.recipient || "").toLowerCase().includes(term)
    );
  });

  updateClearButtons(filtered);

  tbody.textContent = "";
  if (filtered.length === 0) {
    emptyState.classList.remove("hidden");
    tableContainer.classList.add("hidden");
    return;
  }

  emptyState.classList.add("hidden");
  tableContainer.classList.remove("hidden");

  filtered.forEach((data) => {
    const count = Number(data.openCount || 0);
    const recipient = data.recipient || "Unknown";
    const tr = document.createElement("tr");
    tr.addEventListener("click", () => openDetailDrawer(data));

    const tdCheck = document.createElement("td");
    tdCheck.className = "col-check";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.className = "nb-checkbox";
    cb.checked = selectedIds.has(data.trackId);
    cb.setAttribute("aria-label", `Select ${data.subject || "email"}`);
    cb.addEventListener("click", (e) => e.stopPropagation());
    cb.addEventListener("change", () => {
      if (cb.checked) selectedIds.add(data.trackId);
      else selectedIds.delete(data.trackId);
      updateClearButtons(filtered);
    });
    tdCheck.appendChild(cb);

    const tdRec = document.createElement("td");
    const recWrap = document.createElement("div");
    recWrap.className = "recipient-cell";
    const av = document.createElement("span");
    av.className = "row-avatar";
    av.textContent = recipient.charAt(0).toUpperCase();
    const link = document.createElement("span");
    link.className = "recipient-link";
    link.textContent = recipient;
    recWrap.append(av, link);
    tdRec.appendChild(recWrap);

    const tdSubj = document.createElement("td");
    tdSubj.textContent = data.subject || "(No subject)";

    const tdStatus = document.createElement("td");
    const badge = document.createElement("span");
    const clicks = Number(data.clickCount || 0);
    badge.className = count > 0 ? "status-pill status-pill--seen" : "status-pill status-pill--sent";
    const baseLabel = count > 0 ? `Seen (${count})` : "Sent";
    badge.textContent = clicks > 0 ? `${baseLabel} · ${clicks}c` : baseLabel;
    tdStatus.appendChild(badge);

    const tdSent = document.createElement("td");
    tdSent.textContent = formatDate(data.sentAt);

    tr.append(tdCheck, tdRec, tdSubj, tdStatus, tdSent);
    tbody.appendChild(tr);
  });
}

selectAllCheckbox.addEventListener("change", () => {
  const term = (mainSearchInput.value || "").trim().toLowerCase();
  const visible = allEmails.filter((item) => {
    const count = Number(item.openCount || 0);
    if (activeFilter === "opened" && count === 0) return false;
    if (activeFilter === "unopened" && count > 0) return false;
    if (!term) return true;
    return (
      (item.subject || "").toLowerCase().includes(term) ||
      (item.recipient || "").toLowerCase().includes(term)
    );
  });
  if (selectAllCheckbox.checked) {
    visible.forEach((it) => selectedIds.add(it.trackId));
  } else {
    visible.forEach((it) => selectedIds.delete(it.trackId));
  }
  renderFilteredRows();
});

clearSelectedBtn.addEventListener("click", async () => {
  if (selectedIds.size === 0) return;
  await deleteEmails({ trackIds: Array.from(selectedIds) });
});

clearAllBtn.addEventListener("click", async () => {
  if (allEmails.length === 0) return;
  if (!window.confirm("Clear all tracked emails? This cannot be undone.")) return;
  await deleteEmails({ all: true });
});

drawerDeleteBtn.addEventListener("click", async () => {
  if (!activeDrawerTrackId) return;
  await deleteEmails({ trackIds: [activeDrawerTrackId] });
  closeDetailDrawer();
});

function handleSearchSync(source, target) {
  target.value = source.value;
  renderFilteredRows();
}

mainSearchInput.addEventListener("input", () => handleSearchSync(mainSearchInput, sidebarSearchInput));
sidebarSearchInput.addEventListener("input", () => handleSearchSync(sidebarSearchInput, mainSearchInput));

document.querySelectorAll(".filter-pill").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".filter-pill").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    activeFilter = btn.dataset.filter || "all";
    renderFilteredRows();
  });
});

onAuthStateChanged(auth, async (user) => {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  currentUser = user || null;

  if (!user) {
    allEmails = [];
    loginSection.classList.remove("hidden");
    dashboardSection.classList.add("hidden");
    syncToExtension(null);
    return;
  }

  const tokenResult = await user.getIdTokenResult();
  syncToExtension({
    uid: user.uid,
    email: user.email,
    displayName: user.displayName,
    photoURL: user.photoURL,
    idToken: tokenResult.token,
    refreshToken: user.refreshToken,
    expiresAt: new Date(tokenResult.expirationTime).getTime()
  });

  navUserEmail.textContent = user.email || "";
  if (user.photoURL) {
    navAvatar.src = user.photoURL;
    navAvatar.classList.remove("hidden");
    navFallback.classList.add("hidden");
  } else {
    navAvatar.classList.add("hidden");
    navFallback.classList.remove("hidden");
    navFallback.textContent = (user.email || "U").charAt(0).toUpperCase();
  }

  loginSection.classList.add("hidden");
  dashboardSection.classList.remove("hidden");

  await checkWorkerEndpoint();
  await fetchAndSyncSettings();
  await fetchEmailsFromWorker();
  pollTimer = setInterval(fetchEmailsFromWorker, 15000);
});

window.addEventListener("focus", () => {
  fetchEmailsFromWorker();
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    fetchEmailsFromWorker();
  }
});

document.getElementById("google-login-btn").addEventListener("click", async () => {
  authError.classList.add("hidden");
  try {
    await signInWithPopup(auth, provider);
  } catch (err) {
    authError.textContent = err?.message || "Google sign-in failed.";
    authError.classList.remove("hidden");
  }
});

document.getElementById("signout-btn").addEventListener("click", () => {
  signOut(auth);
});
