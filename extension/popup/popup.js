(function () {
  "use strict";

  const authView = document.getElementById("auth-view");
  const appView = document.getElementById("app-view");
  const userNameEl = document.getElementById("user-name");
  const userEmailEl = document.getElementById("user-email");
  const trackingToggle = document.getElementById("tracking-toggle");
  const emailListEl = document.getElementById("email-list");

  function openWebApp() {
    const url = globalThis.APP_CONFIG?.webAppUrl;
    if (!url || url.includes("YOUR_PROJECT_ID") || url.includes("YOUR_HOSTING_DOMAIN")) {
      alert("Please set webAppUrl in extension/firebase-config.js first.");
      return;
    }
    chrome.tabs.create({ url });
  }

  function renderEmails(emails) {
    emailListEl.textContent = "";
    if (!emails || emails.length === 0) {
      const empty = document.createElement("li");
      empty.className = "pm-list-item";
      empty.textContent = "No tracked emails yet.";
      emailListEl.appendChild(empty);
      return;
    }

    emails.forEach((item) => {
      const li = document.createElement("li");
      li.className = "pm-list-item";

      const main = document.createElement("div");
      main.className = "pm-item-main";

      const subj = document.createElement("div");
      subj.className = "pm-item-subject";
      subj.textContent = item.subject || "(No subject)";

      const rec = document.createElement("div");
      rec.className = "pm-item-recipient";
      rec.textContent = item.recipient || "Unknown";

      const pill = document.createElement("span");
      const count = Number(item.openCount || 0);
      pill.className = count > 0 ? "pm-open-pill pm-open-pill--read" : "pm-open-pill";
      pill.textContent = count > 0 ? `✓✓ Seen (${count})` : "✓ Sent";

      main.appendChild(subj);
      main.appendChild(rec);
      li.appendChild(main);
      li.appendChild(pill);
      emailListEl.appendChild(li);
    });
  }

  function loadEmails() {
    chrome.runtime.sendMessage({ type: "GET_TRACKED_EMAILS", limit: 15 }, (res) => {
      renderEmails(res?.emails || []);
    });
  }

  function renderState(data) {
    const user = data.authUser;
    trackingToggle.checked = data.trackingEnabled !== false;

    if (!user?.uid) {
      authView.classList.remove("hidden");
      appView.classList.add("hidden");
      return;
    }

    authView.classList.add("hidden");
    appView.classList.remove("hidden");
    userNameEl.textContent = user.displayName || "Signed in";
    userEmailEl.textContent = user.email || "";
    loadEmails();
  }

  document.getElementById("google-signin-btn").addEventListener("click", openWebApp);
  document.getElementById("open-dashboard-btn").addEventListener("click", openWebApp);
  document.getElementById("refresh-btn").addEventListener("click", loadEmails);

  trackingToggle.addEventListener("change", () => {
    chrome.storage.local.set({ trackingEnabled: trackingToggle.checked });
  });

  document.getElementById("signout-btn").addEventListener("click", () => {
    chrome.runtime.sendMessage({ type: "SIGN_OUT" }, () => {
      renderState({ authUser: null, trackingEnabled: trackingToggle.checked });
    });
  });

  chrome.storage.local.get(["authUser", "trackingEnabled"], renderState);
})();
