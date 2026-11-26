// Copy this file to firebase-config.js and fill in your own Firebase Web App config.
const APP_CONFIG = {
  firebase: {
    apiKey: "YOUR_FIREBASE_API_KEY",
    authDomain: "YOUR_PROJECT_ID.firebaseapp.com",
    projectId: "YOUR_PROJECT_ID",
    storageBucket: "YOUR_PROJECT_ID.firebasestorage.app",
    messagingSenderId: "YOUR_SENDER_ID",
    appId: "YOUR_APP_ID"
  },
  webAppUrl: "https://YOUR_HOSTING_DOMAIN.web.app",
  workerBaseUrl: "https://your-worker.workers.dev"
};

if (typeof globalThis !== "undefined") {
  globalThis.APP_CONFIG = APP_CONFIG;
}
