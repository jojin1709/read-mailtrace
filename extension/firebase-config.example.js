// Default public client configuration for Read Mailtrace.
// Replace with your own Firebase/Worker values only if self-hosting a separate instance.
const APP_CONFIG = {
  firebase: {
    apiKey: "AIzaSyA5Ce_DQsFAQlrHx5oyFLU4wTJHV2WSfuo",
    authDomain: "read-mailtrace.firebaseapp.com",
    projectId: "read-mailtrace",
    storageBucket: "read-mailtrace.firebasestorage.app",
    messagingSenderId: "850541284294",
    appId: "1:850541284294:web:7ed3b4c5665eed432cc0c7"
  },
  webAppUrl: "https://read-mailtraces.web.app",
  workerBaseUrl: "https://read-mailtrace-pixel.jojin-cs-tinos.workers.dev"
};

if (typeof globalThis !== "undefined") {
  globalThis.APP_CONFIG = APP_CONFIG;
}
