// Bridges Firebase Auth state from your own Firebase Hosting website to the extension.
(function () {
  "use strict";

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    if (event.data?.source !== "PULSEMAIL_WEB_APP") return;

    if (event.data.type === "AUTH_STATE") {
      chrome.runtime.sendMessage({
        type: "AUTH_SYNC",
        authUser: event.data.user || null
      });
    }

    if (event.data.type === "SETTINGS_STATE" && event.data.settings) {
      chrome.storage.local.set({
        trackingEnabled: event.data.settings.defaultTrackOpens !== false,
        userSettings: event.data.settings
      });
    }
  });

  // Request current auth state in case the web app initialized before this script
  window.postMessage(
    { source: "PULSEMAIL_EXTENSION", type: "REQUEST_AUTH_STATE" },
    window.location.origin
  );
})();
