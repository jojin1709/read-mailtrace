(function () {
  "use strict";

  let trackingEnabled = true;
  let trackLinkClicks = true;
  let authUser = null;
  let trackedById = new Map();
  let trackedBySubject = new Map();

  chrome.storage.local.get(["trackingEnabled", "authUser", "userSettings"], (res) => {
    trackingEnabled = res.trackingEnabled !== false;
    trackLinkClicks = res.userSettings?.trackLinkClicks !== false;
    authUser = res.authUser || null;
    refreshTrackedEmails();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.trackingEnabled) {
      trackingEnabled = changes.trackingEnabled.newValue !== false;
      updateAllComposePills();
    }
    if (changes.userSettings) {
      trackLinkClicks = changes.userSettings.newValue?.trackLinkClicks !== false;
    }
    if (changes.authUser) {
      authUser = changes.authUser.newValue || null;
      updateAllComposePills();
      refreshTrackedEmails();
    }
  });

  function generateTrackId() {
    if (crypto?.randomUUID) return crypto.randomUUID().replace(/-/g, "");
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  }

  function isContextValid() {
    return Boolean(typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.id);
  }

  function refreshTrackedEmails() {
    if (!isContextValid()) {
      cleanupOrphanedListeners();
      return;
    }
    if (!authUser?.uid) {
      trackedById.clear();
      trackedBySubject.clear();
      return;
    }
    try {
      chrome.runtime.sendMessage({ type: "GET_TRACKED_EMAILS", limit: 50 }, (res) => {
        if (chrome.runtime.lastError || !res?.emails) return;
        const byId = new Map();
        const bySubj = new Map();
        res.emails.forEach((item) => {
          if (item.trackId) byId.set(item.trackId, item);
          const key = (item.subject || "").trim().toLowerCase();
          if (key && !bySubj.has(key)) bySubj.set(key, item);
        });
        trackedById = byId;
        trackedBySubject = bySubj;
        annotateGmailRows();
        annotateOpenThread();
      });
    } catch {
      cleanupOrphanedListeners();
    }
  }

  function updateAllComposePills() {
    document.querySelectorAll(".rm-track-pill").forEach((pill) => {
      const isReady = trackingEnabled && Boolean(authUser?.uid);
      pill.classList.toggle("rm-track-pill--active", isReady);
      pill.textContent = !authUser?.uid
        ? "Sign in to track"
        : trackingEnabled
          ? "Track: ON"
          : "Track: OFF";
    });
  }

  function extractRecipient(dialog) {
    const chips = dialog.querySelectorAll("[data-hovercard-id], [email]");
    const emails = [];
    chips.forEach((el) => {
      const val = el.getAttribute("email") || el.getAttribute("data-hovercard-id");
      if (val && val.includes("@") && !emails.includes(val)) {
        emails.push(val);
      }
    });
    if (emails.length > 0) return emails.join(", ");

    const input = dialog.querySelector('input[peoplekit-id], input[name="to"], textarea[name="to"]');
    if (input?.value?.trim()) return input.value.trim();
    return "Recipient";
  }

  function handleSendTrigger(dialog) {
    if (dialog.dataset.rmSentFired === "1") return;
    if (!trackingEnabled || !authUser?.uid) return;

    const bodyEl = dialog.querySelector('[role="textbox"][contenteditable="true"]');
    if (!bodyEl) return;

    const workerBase = globalThis.APP_CONFIG?.workerBaseUrl;
    if (!workerBase || workerBase.includes("YOUR_SUBDOMAIN")) return;

    dialog.dataset.rmSentFired = "1";

    const trackId = generateTrackId();
    // Wrap outbound http/https links for click tracking if enabled
    if (trackLinkClicks) {
      bodyEl.querySelectorAll('a[href^="http"]').forEach((anchor) => {
        const orig = anchor.getAttribute("href") || "";
        if (!orig || orig.startsWith(workerBase)) return;
        anchor.setAttribute(
          "href",
          `${workerBase}/click?id=${encodeURIComponent(trackId)}&u=${encodeURIComponent(authUser.uid)}&url=${encodeURIComponent(orig)}`
        );
      });
    }

    if (!bodyEl.querySelector('img[data-rm-pixel="1"]')) {
      const pixel = document.createElement("img");
      pixel.setAttribute("data-rm-pixel", "1");
      pixel.src = `${workerBase}/track?id=${encodeURIComponent(trackId)}&u=${encodeURIComponent(authUser.uid)}`;
      pixel.width = 1;
      pixel.height = 1;
      pixel.alt = "";
      pixel.style.cssText = "width:1px;height:1px;opacity:0;pointer-events:none;position:absolute;";
      bodyEl.appendChild(pixel);
    }

    const subjectEl = dialog.querySelector('input[name="subjectbox"]');
    const subject = subjectEl?.value?.trim() || "(no subject)";
    const recipient = extractRecipient(dialog);

    chrome.runtime.sendMessage(
      {
        type: "REGISTER_EMAIL",
        payload: { trackId, recipient, subject }
      },
      (res) => {
        if (chrome.runtime.lastError || !res?.ok) {
          console.warn(
            "[Read Mailtrace] Failed to register email:",
            chrome.runtime.lastError?.message || res?.error
          );
          return;
        }
        setTimeout(refreshTrackedEmails, 1000);
      }
    );
  }

  function injectComposeControl(dialog) {
    if (dialog.dataset.rmWired === "1") return;
    const sendBtn = dialog.querySelector(
      '[role="button"][data-tooltip*="Send"], [role="button"][aria-label*="Send"], div.aoO[role="button"]'
    );
    if (!sendBtn) return;

    const toolbarSlot = sendBtn.parentElement?.parentElement;
    if (!toolbarSlot || toolbarSlot.querySelector(".rm-track-pill")) {
      dialog.dataset.rmWired = "1";
      return;
    }

    dialog.dataset.rmWired = "1";

    const pill = document.createElement("button");
    pill.type = "button";
    pill.className = "rm-track-pill";
    pill.title = "Toggle Read Mailtrace tracking";
    pill.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!authUser?.uid) {
        const webUrl = globalThis.APP_CONFIG?.webAppUrl;
        if (webUrl && !webUrl.includes("YOUR_PROJECT_ID") && !webUrl.includes("YOUR_HOSTING_DOMAIN")) {
          window.open(webUrl, "_blank", "noopener");
        }
        return;
      }
      trackingEnabled = !trackingEnabled;
      chrome.storage.local.set({ trackingEnabled });
    });

    sendBtn.parentElement?.parentElement?.appendChild(pill);
    updateAllComposePills();

    sendBtn.addEventListener("mousedown", () => handleSendTrigger(dialog), true);
    sendBtn.addEventListener("click", () => handleSendTrigger(dialog), true);

    dialog.addEventListener(
      "keydown",
      (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
          handleSendTrigger(dialog);
        }
      },
      true
    );
  }

  function createStatusBadge(item) {
    const badge = document.createElement("span");
    const count = Number(item.openCount || 0);
    badge.className = count > 0 ? "rm-row-badge rm-row-badge--seen" : "rm-row-badge";
    badge.textContent = count > 0 ? `✓✓ Seen (${count})` : "✓ Sent";
    badge.title = count > 0 ? `Opened ${count} time(s)` : "Tracked — waiting for open";
    return badge;
  }

  function annotateGmailRows() {
    if (trackedBySubject.size === 0) return;

    document.querySelectorAll("tr.zA").forEach((row) => {
      const subjEl = row.querySelector("span.bog");
      if (!subjEl) return;

      const key = (subjEl.textContent || "").trim().toLowerCase();
      const match = trackedBySubject.get(key);
      if (!match) return;

      const existing = row.querySelector(".rm-row-badge");
      const count = Number(match.openCount || 0);
      const expectedText = count > 0 ? `✓✓ Seen (${count})` : "✓ Sent";
      if (existing) {
        if (existing.textContent !== expectedText) {
          existing.textContent = expectedText;
          existing.className = count > 0 ? "rm-row-badge rm-row-badge--seen" : "rm-row-badge";
        }
        return;
      }

      subjEl.parentElement?.insertBefore(createStatusBadge(match), subjEl);
    });
  }

  function annotateOpenThread() {
    const subjHeader = document.querySelector("h2.hP");
    if (!subjHeader) return;

    let match = null;
    // Prefer exact match via tracking pixel id in the opened message body
    const pixelImg = document.querySelector('img[src*="/track?"]');
    if (pixelImg) {
      try {
        const u = new URL(pixelImg.src);
        const tid = u.searchParams.get("id");
        if (tid && trackedById.has(tid)) {
          match = trackedById.get(tid);
        }
      } catch {
        // ignore invalid URL
      }
    }

    if (!match) {
      const key = (subjHeader.textContent || "").trim().toLowerCase();
      match = trackedBySubject.get(key) || null;
    }

    if (!match) return;

    const existing = subjHeader.parentElement?.querySelector(".rm-row-badge");
    const count = Number(match.openCount || 0);
    const expectedText = count > 0 ? `✓✓ Seen (${count})` : "✓ Sent";
    if (existing) {
      if (existing.textContent !== expectedText) {
        existing.textContent = expectedText;
        existing.className = count > 0 ? "rm-row-badge rm-row-badge--seen" : "rm-row-badge";
      }
      return;
    }

    subjHeader.parentElement?.appendChild(createStatusBadge(match));
  }

  const observer = new MutationObserver(() => {
    if (!isContextValid()) {
      cleanupOrphanedListeners();
      return;
    }
    document.querySelectorAll('[role="dialog"], .M9').forEach(injectComposeControl);
    annotateGmailRows();
    annotateOpenThread();
  });

  document.querySelectorAll('[role="dialog"], .M9').forEach(injectComposeControl);
  observer.observe(document.body, { childList: true, subtree: true });
  const pollIntervalId = setInterval(refreshTrackedEmails, 20000);

  function onVisibilityChange() {
    if (document.visibilityState === "visible") refreshTrackedEmails();
  }
  document.addEventListener("visibilitychange", onVisibilityChange);

  function cleanupOrphanedListeners() {
    clearInterval(pollIntervalId);
    observer.disconnect();
    document.removeEventListener("visibilitychange", onVisibilityChange);
  }
})();
