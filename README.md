> [!NOTE]
> **[Read Mailtrace Live Dashboard](https://read-mailtraces.web.app):** Track Gmail opens, link clicks, reader clients, and custom retention policies (`24h` / `7d` / `30d`) powered by **Firebase Auth** and **Cloudflare Workers**.

<div align="center">

<img src="./extension/images/icon-128.png" alt="Read Mailtrace Logo" width="84" height="84" />

# Read Mailtrace

### A private, Neo-Brutalist Gmail open &amp; link-click tracker you own end-to-end.

Combines a **Manifest V3 Chrome Extension**, **Firebase Google Sign-In**, and a **Cloudflare Worker + KV** backend—so your email tracking data never touches third-party SaaS trackers.

<p><strong>Live Dashboard</strong></p>

```text
https://read-mailtraces.web.app
```

<sub>Built by <strong>JOJIN JOHN</strong> &bull; Powered by Cloudflare Workers &amp; Firebase</sub>

---

</div>

> [!TIP]
> **Self-hosted &amp; Free-Tier Friendly:** Uses Firebase **Spark ($0/month)** for Authentication &amp; Hosting and Cloudflare **Workers + KV ($0/month)** for tracking pixels, link redirects, and per-user data retention.

## Table of Contents

- [Table of Contents](#table-of-contents)
- [What is Read Mailtrace?](#what-is-read-mailtrace)
  - [Why Read Mailtrace Exists](#why-read-mailtrace-exists)
  - [Privacy &amp; Security by Design](#privacy--security-by-design)
- [Quick Start](#quick-start)
  - [Prerequisites](#prerequisites)
  - [1. Configure Firebase &amp; Cloudflare](#1-configure-firebase--cloudflare)
  - [2. Deploy Backend &amp; Dashboard](#2-deploy-backend--dashboard)
  - [3. Load the Chrome Extension](#3-load-the-chrome-extension)
- [Key Capabilities](#key-capabilities)
- [Architecture](#architecture)
- [Project Structure](#project-structure)
- [Security Controls](#security-controls)
- [License](#license)
- [Common Questions](#common-questions)
  - [Can I use this on the free Firebase Spark plan?](#can-i-use-this-on-the-free-firebase-spark-plan)
  - [Does viewing my own Sent folder trigger false opens?](#does-viewing-my-own-sent-folder-trigger-false-opens)
  - [How long are tracked emails stored?](#how-long-are-tracked-emails-stored)
  - [Are my Firebase config keys safe in `web/firebase-config.js`?](#are-my-firebase-config-keys-safe-in-webfirebase-configjs)

## What is Read Mailtrace?

**Read Mailtrace** is an open-source Gmail read-receipt and link-tracking system developed by **JOJIN JOHN**. It pairs a lightweight Chrome Extension (`extension/`) with a Neo-Brutalist web analytics dashboard (`web/`) and an edge-hosted Cloudflare Worker (`read-mailtrace-jojin/`).

<a id="why-read-mailtrace-exists"></a>
<details>
<summary><strong>Why Read Mailtrace Exists</strong></summary>

Most browser-based email trackers route your email metadata, contacts, and open events through proprietary third-party servers. Read Mailtrace gives you full ownership of the extension, the dashboard UI, the authentication layer, and the tracking pixel endpoint—running entirely on your own Firebase and Cloudflare accounts.

</details>

<a id="privacy--security-by-design"></a>
<details>
<summary><strong>Privacy &amp; Security by Design</strong></summary>

- **Firebase for Auth Only:** Firebase Authentication handles Google Sign-In/Sign-Up; your tracked email records live in your own Cloudflare KV namespace.
- **JWT Verification:** Every `/emails` and `/settings` request verifies the user's Firebase RS256 ID token against Google's public JWKS.
- **Self-Open Blocking:** A `declarativeNetRequest` session rule blocks your own browser from loading your tracking pixels inside Gmail tabs.

</details>

## Quick Start

### Prerequisites

- **Google Chrome** (or Chromium-based browser with Developer Mode)
- **Node.js 20+**
- **Firebase Project** (Spark plan, Google Sign-In enabled)
- **Cloudflare Account** (Free Workers + KV namespace)

### 1. Configure Firebase &amp; Cloudflare

Copy the example config files and add your project credentials:

```bash
cp web/firebase-config.example.js web/firebase-config.js
cp extension/firebase-config.example.js extension/firebase-config.js
```

Update `read-mailtrace-jojin/wrangler.toml` with your `FIREBASE_PROJECT_ID` and `TRACKER_KV` namespace ID:

```bash
cd read-mailtrace-jojin
npx wrangler kv namespace create TRACKER_KV
```

### 2. Deploy Backend &amp; Dashboard

```bash
# Deploy Cloudflare Worker (pixel, click tracking, emails & settings API)
cd read-mailtrace-jojin
npx wrangler deploy

# Deploy Neo-Brutalist dashboard to Firebase Hosting
cd ..
npx firebase-tools deploy --only hosting
```

### 3. Load the Chrome Extension

1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select the `extension/` folder.
3. Open your deployed Firebase Hosting URL and click **Continue with Google** to sync your session automatically.

## Key Capabilities

- **Gmail Compose Integration**: Injects a `Track: ON / OFF` pill into Gmail compose popups and inline replies, supporting both button clicks and `Ctrl/Cmd + Enter`.
- **Sent &amp; Seen Badges in Gmail**: Displays `✓ Sent` and `✓✓ Seen (N)` badges directly in Gmail's Sent list and inside opened email threads.
- **Link Click Tracking**: Rewrites outbound `http` / `https` links through `/click` (with safe protocol validation) and logs click counts and timestamps.
- **Reader Client Detection**: Identifies reader clients from `User-Agent` (*Gmail Image Proxy*, *Apple Mail*, *Outlook*, *Thunderbird*, *Mobile/Desktop*) in the **Open Events Timeline**.
- **Desktop Open Notifications**: Uses `chrome.alarms` and `chrome.notifications` to alert you when a recipient opens your email.
- **Neo-Brutalist Dashboard**: Two-column Gumroad/Figma-inspired UI with 2x2 KPI cards, search, `All / Opened / Unopened` filters, slide-over **Detail Drawer**, **Analytics Report** modal, **Guide &amp; Status**, **Clear Selected / Clear All**, and **Settings** (`24 Hours`, `7 Days`, `30 Days` retention + synced extension toggles).

## Architecture

```mermaid
flowchart TD
    G["Gmail (Chrome Extension)"] -- "1. Insert 1x1 pixel + wrap links" --> R["Recipient Email Client"]
    G -- "2. POST /emails (Firebase JWT)" --> W["Cloudflare Worker"]
    R -- "3. GET /track or /click" --> W
    W -- "4. Read/Write with TTL" --> KV["Cloudflare KV (index + records)"]
    D["Web Dashboard (Firebase Hosting)"] -- "5. Google Sign-In" --> FA["Firebase Auth"]
    D -- "6. GET/DELETE /emails &amp; /settings (Firebase JWT)" --> W
```

## Project Structure

| Path | Purpose |
| --- | --- |
| `extension/` | Chrome MV3 extension (`manifest.json`, `background.js`, `content/gmail.js`, `content/auth-bridge.js`, `popup/`) |
| `web/` | Neo-Brutalist dashboard (`index.html`, `styles.css`, `app.js`, `404.html`, `500.html`) |
| `read-mailtrace-jojin/` | Cloudflare Worker (`index.js`, `wrangler.toml`) handling `/track`, `/click`, `/emails`, and `/settings` |
| `firebase.json` | Firebase Hosting configuration and HTTP security headers (`CSP`, `X-Frame-Options`, `nosniff`) |
| `.gitignore` | Excludes local `firebase-config.js`, `.env*`, service accounts, `.wrangler/`, `.firebase/`, and `node_modules/` |

## Security Controls

- **Strict CORS**: Worker API routes (`/emails`, `/settings`) restrict `Access-Control-Allow-Origin` to your authorized Hosting origins.
- **Input &amp; Redirect Validation**: `trackId` and `uid` are validated against `^[a-zA-Z0-9_-]{6,128}$`; `/click` permits only `http:` and `https:` destinations.
- **Unauthenticated Write Protection**: `/track` and `/click` update only existing records created by an authenticated `POST /emails` request.
- **XSS &amp; Clickjacking Prevention**: All DOM rendering uses `.textContent` (no `innerHTML`), paired with `Content-Security-Policy` and `X-Frame-Options: DENY` headers in `firebase.json`.

See [SECURITY.md](./SECURITY.md) for responsible disclosure.

## License

**Read Mailtrace** is licensed under a **Source-Available Use-Only License** ([LICENSE](./LICENSE)).

- You **may** view and use the unmodified software for personal use.
- You **may not** modify, create derivative works, or redistribute this software without written permission from **JOJIN JOHN**.

## Common Questions

<a id="can-i-use-this-on-the-free-firebase-spark-plan"></a>
<details>
<summary><strong>Can I use this on the free Firebase Spark plan?</strong></summary>

Yes. Firebase Authentication and Firebase Hosting are both included on the free Spark plan, and the tracking pixel, link-click endpoint, and KV storage run on Cloudflare Workers' free tier.

</details>

<a id="does-viewing-my-own-sent-folder-trigger-false-opens"></a>
<details>
<summary><strong>Does viewing my own Sent folder trigger false opens?</strong></summary>

No, as long as **Block Self-Opens** is enabled in **Settings**. `background.js` installs a `declarativeNetRequest` session rule on your Gmail tabs that blocks requests matching `/track?...u=<your-uid>`.

</details>

<a id="how-long-are-tracked-emails-stored"></a>
<details>
<summary><strong>How long are tracked emails stored?</strong></summary>

You can choose **24 Hours**, **7 Days** (default), or **30 Days** inside the dashboard **Settings** modal. Records automatically expire via Cloudflare KV `expirationTtl`, and you can also delete individual emails or **Clear All** at any time.

</details>

<a id="are-my-firebase-config-keys-safe-in-webfirebase-configjs"></a>
<details>
<summary><strong>Are my Firebase config keys safe in `web/firebase-config.js`?</strong></summary>

Yes. Firebase Web App `firebaseConfig` values are public client identifiers required by the browser—never admin secrets. User data is protected by Firebase JWT signature verification on the Worker, plus HTTP referrer restrictions on your Google API key in Google Cloud Console. `web/firebase-config.js` and `extension/firebase-config.js` are also excluded from Git via `.gitignore`.

</details>

---

<div align="center">
  <strong>Developed by <a href="https://www.linkedin.com/in/jojin-john/">JOJIN JOHN</a></strong> &bull;
  <a href="https://www.linkedin.com/in/jojin-john/">LinkedIn</a> &bull;
  Powered by Cloudflare &amp; Firebase
</div>
