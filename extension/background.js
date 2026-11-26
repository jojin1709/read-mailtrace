importScripts("firebase-config.js");

const SELF_OPEN_RULE_ID = 1001;

chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === "install") {
    const url = globalThis.APP_CONFIG?.webAppUrl;
    if (url && !url.includes("YOUR_PROJECT_ID")) {
      chrome.tabs.create({ url: `${url}/?ext=1` });
    }
  }
  chrome.alarms.create("checkOpens", { periodInMinutes: 1 });
  syncSelfOpenBlocker();
});

chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.create("checkOpens", { periodInMinutes: 1 });
  syncSelfOpenBlocker();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "checkOpens") {
    fetchTrackedEmails();
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && (changes.authUser || changes.userSettings)) {
    syncSelfOpenBlocker();
  }
});

async function syncSelfOpenBlocker() {
  const { authUser, userSettings } = await chrome.storage.local.get(["authUser", "userSettings"]);
  const uid = authUser?.uid;
  const blockEnabled = userSettings?.blockSelfOpens !== false;

  if (!uid || !blockEnabled) {
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [SELF_OPEN_RULE_ID]
    });
    return;
  }

  const gmailTabs = await chrome.tabs.query({ url: "https://mail.google.com/*" });
  const tabIds = gmailTabs.map((t) => t.id).filter(Boolean);

  const rule = {
    id: SELF_OPEN_RULE_ID,
    priority: 1,
    action: { type: chrome.declarativeNetRequest.RuleActionType.BLOCK },
    condition: {
      regexFilter: `.*\\/track\\?.*u=${escapeRegex(uid)}(?:&|$)`,
      resourceTypes: [chrome.declarativeNetRequest.ResourceType.IMAGE]
    }
  };

  if (tabIds.length > 0) {
    rule.condition.tabIds = tabIds;
  }

  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [SELF_OPEN_RULE_ID],
    addRules: [rule]
  });
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function getValidIdToken() {
  const { authUser } = await chrome.storage.local.get("authUser");
  if (!authUser?.idToken) return null;

  const now = Date.now();
  if (authUser.expiresAt && now < authUser.expiresAt - 60000) {
    return authUser.idToken;
  }

  if (!authUser.refreshToken) return authUser.idToken;

  const apiKey = globalThis.APP_CONFIG?.firebase?.apiKey;
  if (!apiKey || apiKey.includes("YOUR_FIREBASE")) return authUser.idToken;

  try {
    const res = await fetch(
      `https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(authUser.refreshToken)}`
      }
    );
    if (!res.ok) return null;
    const data = await res.json();
    const updated = {
      ...authUser,
      idToken: data.id_token,
      refreshToken: data.refresh_token || authUser.refreshToken,
      expiresAt: Date.now() + Number(data.expires_in || 3600) * 1000
    };
    await chrome.storage.local.set({ authUser: updated });
    return updated.idToken;
  } catch {
    return null;
  }
}

async function registerTrackedEmail(payload) {
  const workerBase = globalThis.APP_CONFIG?.workerBaseUrl;
  if (!workerBase || workerBase.includes("YOUR_SUBDOMAIN")) {
    return { ok: false, error: "Cloudflare Worker URL not configured." };
  }

  const idToken = await getValidIdToken();
  if (!idToken) {
    return { ok: false, error: "Not signed in. Please sign in again." };
  }

  const res = await fetch(`${workerBase}/emails`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`
    },
    body: JSON.stringify(payload)
  });

  if (!res.ok) {
    return { ok: false, error: await res.text() };
  }
  return { ok: true };
}

async function checkAndNotifyOpens(emails) {
  if (!Array.isArray(emails) || emails.length === 0) return;
  const { lastKnownOpens = {}, userSettings } = await chrome.storage.local.get([
    "lastKnownOpens",
    "userSettings"
  ]);
  const notificationsEnabled = userSettings?.desktopNotifications !== false;
  const isFirstSync = Object.keys(lastKnownOpens).length === 0;
  const nextKnown = { ...lastKnownOpens };

  for (const item of emails) {
    if (!item.trackId) continue;
    const prev = Number(lastKnownOpens[item.trackId] || 0);
    const curr = Number(item.openCount || 0);
    if (notificationsEnabled && !isFirstSync && curr > prev) {
      chrome.notifications.create(`open_${item.trackId}_${curr}`, {
        type: "basic",
        iconUrl: "images/icon-128.png",
        title: `Email Opened — ${item.recipient || "Recipient"}`,
        message: `${item.subject || "(no subject)"} (${curr} open${curr === 1 ? "" : "s"})`
      });
    }
    nextKnown[item.trackId] = curr;
  }

  await chrome.storage.local.set({ lastKnownOpens: nextKnown });
}

async function fetchTrackedEmails() {
  const workerBase = globalThis.APP_CONFIG?.workerBaseUrl;
  if (!workerBase || workerBase.includes("YOUR_SUBDOMAIN")) {
    return { ok: false, emails: [] };
  }

  const idToken = await getValidIdToken();
  if (!idToken) return { ok: false, emails: [] };

  const res = await fetch(`${workerBase}/emails`, {
    method: "GET",
    headers: { Authorization: `Bearer ${idToken}` }
  });

  if (!res.ok) return { ok: false, emails: [] };
  const data = await res.json();
  const emails = data.emails || [];
  await checkAndNotifyOpens(emails);
  return { ok: true, emails };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "AUTH_SYNC") {
    chrome.storage.local.set({ authUser: message.authUser || null }).then(() => {
      sendResponse({ ok: true });
    });
    return true;
  }

  if (message?.type === "REGISTER_EMAIL") {
    registerTrackedEmail(message.payload).then(sendResponse);
    return true;
  }

  if (message?.type === "GET_TRACKED_EMAILS") {
    fetchTrackedEmails().then(sendResponse);
    return true;
  }

  if (message?.type === "SIGN_OUT") {
    chrome.storage.local.remove("authUser").then(() => {
      sendResponse({ ok: true });
    });
    return true;
  }

  return false;
});
