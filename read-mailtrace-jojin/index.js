// Cloudflare Worker: Firebase Auth (JWT) for login verification + Cloudflare KV for email tracking.
// Supports per-user retention policy: 1 day (24h), 7 days, or 30 days.

const PIXEL_BYTES = Uint8Array.from(
  atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII="),
  (c) => c.charCodeAt(0)
);

const ALLOWED_ORIGINS = new Set([
  "https://read-mailtraces.web.app",
  "https://read-mailtraces.firebaseapp.com"
]);

function getCorsHeaders(request) {
  const origin = request.headers.get("Origin") || "";
  const allowedOrigin = ALLOWED_ORIGINS.has(origin) ? origin : "https://read-mailtraces.web.app";
  return {
    "Access-Control-Allow-Origin": allowedOrigin,
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Vary": "Origin"
  };
}

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{6,128}$/;

const ALLOWED_RETENTION_DAYS = new Set([1, 7, 30]);
const DEFAULT_RETENTION_DAYS = 7;

let cachedJwks = null;
let cachedJwksExp = 0;

function base64UrlToBytes(b64url) {
  const b64 = b64url.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((b64url.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

async function getFirebaseJwks() {
  const now = Date.now();
  if (cachedJwks && now < cachedJwksExp) return cachedJwks;

  const res = await fetch(
    "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com"
  );
  if (!res.ok) throw new Error("Failed to fetch Firebase JWKS");
  const data = await res.json();
  cachedJwks = data.keys || [];
  cachedJwksExp = now + 3600 * 1000;
  return cachedJwks;
}

async function verifyFirebaseToken(authHeader, projectId) {
  if (!authHeader || !authHeader.startsWith("Bearer ")) return null;
  const token = authHeader.slice(7).trim();
  const parts = token.split(".");
  if (parts.length !== 3) return null;

  const header = JSON.parse(new TextDecoder().decode(base64UrlToBytes(parts[0])));
  const payload = JSON.parse(new TextDecoder().decode(base64UrlToBytes(parts[1])));

  const nowSec = Math.floor(Date.now() / 1000);
  if (
    payload.aud !== projectId ||
    payload.iss !== `https://securetoken.google.com/${projectId}` ||
    !payload.sub ||
    payload.exp <= nowSec
  ) {
    return null;
  }

  const keys = await getFirebaseJwks();
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) return null;

  const cryptoKey = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"]
  );

  const valid = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    cryptoKey,
    base64UrlToBytes(parts[2]),
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
  );

  return valid ? payload.sub : null;
}

async function getUserSettings(kv, uid) {
  const saved = (await kv.get(`settings:${uid}`, "json")) || {};
  const days = Number(saved.retentionDays);
  return {
    retentionDays: ALLOWED_RETENTION_DAYS.has(days) ? days : DEFAULT_RETENTION_DAYS,
    defaultTrackOpens: saved.defaultTrackOpens !== false,
    trackLinkClicks: saved.trackLinkClicks !== false,
    desktopNotifications: saved.desktopNotifications !== false,
    blockSelfOpens: saved.blockSelfOpens !== false
  };
}

async function updateIndexRecord(kv, uid, updater, retentionDays) {
  const indexKey = `index:${uid}`;
  const list = (await kv.get(indexKey, "json").catch(() => null)) || [];
  const next = updater(Array.isArray(list) ? list : []);
  const now = Date.now();
  const maxAgeMs = retentionDays * 86400 * 1000;
  const pruned = next
    .filter((it) => it && it.trackId && (!it.sentAt || now - new Date(it.sentAt).getTime() <= maxAgeMs))
    .slice(0, 50);
  await kv.put(indexKey, JSON.stringify(pruned));
  return pruned;
}

async function getUserRetentionDays(kv, uid) {
  const s = await getUserSettings(kv, uid);
  return s.retentionDays;
}
function detectClient(ua) {
  const s = (ua || "").toLowerCase();
  if (!s) return "Unknown client";
  if (s.includes("googleimageproxy")) return "Gmail Image Proxy";
  if (s.includes("applewebkit") && (s.includes("iphone") || s.includes("ipad"))) return "Apple Mail (iOS)";
  if (s.includes("macintosh") && s.includes("applewebkit") && !s.includes("chrome")) return "Apple Mail (macOS)";
  if (s.includes("outlook") || s.includes("microsoft")) return "Outlook";
  if (s.includes("thunderbird")) return "Thunderbird";
  if (s.includes("android") || s.includes("mobile")) return "Mobile Client";
  return "Desktop Client";
}

function isSafeRedirectUrl(raw) {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

function jsonResponse(request, data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...getCorsHeaders(request), "Content-Type": "application/json" }
  });
}

export default {
  async fetch(request, env, ctx) {
    try {
      const cors = getCorsHeaders(request);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (url.searchParams.get("ping") === "1" || path === "/ping") {
      return jsonResponse(request, { ok: true, kvBound: Boolean(env.TRACKER_KV) });
    }

    // 1) Link click tracking endpoint: GET /click?id=...&u=...&url=...
    if (path === "/click") {
      const trackId = (url.searchParams.get("id") || "").trim();
      const uid = (url.searchParams.get("u") || "").trim();
      const target = (url.searchParams.get("url") || "").trim();

      if (!isSafeRedirectUrl(target)) {
        return jsonResponse(request, { error: "Invalid target URL" }, 400);
      }

      if (SAFE_ID_RE.test(trackId) && SAFE_ID_RE.test(uid) && env.TRACKER_KV) {
        const client = detectClient(request.headers.get("User-Agent"));
        ctx.waitUntil(
          (async () => {
            const key = `email:${uid}:${trackId}`;
            const [existing, retentionDays] = await Promise.all([
              env.TRACKER_KV.get(key, "json"),
              getUserRetentionDays(env.TRACKER_KV, uid)
            ]);
            if (!existing) return;
            existing.clickCount = Number(existing.clickCount || 0) + 1;
            existing.lastClickedAt = new Date().toISOString();
            existing.lastClickUrl = target.slice(0, 300);
            existing.lastClient = client;
            await env.TRACKER_KV.put(key, JSON.stringify(existing), {
              expirationTtl: retentionDays * 86400
            });
            await updateIndexRecord(
              env.TRACKER_KV,
              uid,
              (arr) => arr.map((it) => (it.trackId === trackId ? existing : it)),
              retentionDays
            );
          })().catch((err) => console.error("Click log error:", err))
        );
      }

      return Response.redirect(target, 302);
    }

    // 2) Tracking pixel endpoint: GET /track?id=...&u=...
    if (path === "/track" || url.searchParams.has("id")) {
      const trackId = (url.searchParams.get("id") || "").trim();
      const uid = (url.searchParams.get("u") || "").trim();

      if (SAFE_ID_RE.test(trackId) && SAFE_ID_RE.test(uid) && env.TRACKER_KV) {
        const client = detectClient(request.headers.get("User-Agent"));
        ctx.waitUntil(
          (async () => {
            const key = `email:${uid}:${trackId}`;
            const [existing, retentionDays] = await Promise.all([
              env.TRACKER_KV.get(key, "json"),
              getUserRetentionDays(env.TRACKER_KV, uid)
            ]);
            if (!existing) return;
            existing.openCount = Number(existing.openCount || 0) + 1;
            existing.lastOpenedAt = new Date().toISOString();
            existing.lastClient = client;
            const events = Array.isArray(existing.events) ? existing.events : [];
            events.push({ at: existing.lastOpenedAt, client });
            existing.events = events.slice(-10);
            await env.TRACKER_KV.put(key, JSON.stringify(existing), {
              expirationTtl: retentionDays * 86400
            });
            await updateIndexRecord(
              env.TRACKER_KV,
              uid,
              (arr) => arr.map((it) => (it.trackId === trackId ? existing : it)),
              retentionDays
            );
          })().catch((err) => console.error("Pixel log error:", err))
        );
      }

      return new Response(PIXEL_BYTES, {
        status: 200,
        headers: {
          "Content-Type": "image/png",
          "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0",
          "X-Content-Type-Options": "nosniff",
          Pragma: "no-cache",
          Expires: "0"
        }
      });
    }

    // Protected routes require Firebase Auth JWT
    if (!env.TRACKER_KV) {
      return jsonResponse(request, { error: "TRACKER_KV namespace not bound" }, 500);
    }

    const uid = await verifyFirebaseToken(
      request.headers.get("Authorization"),
      env.FIREBASE_PROJECT_ID
    );
    if (!uid) {
      return jsonResponse(request, { error: "Unauthorized" }, 401);
    }

    // 3) Retention & tracking settings API: /settings
    if (path === "/settings") {
      if (request.method === "GET") {
        const settings = await getUserSettings(env.TRACKER_KV, uid);
        return jsonResponse(request, { ok: true, ...settings });
      }

      if (request.method === "POST") {
        const body = await request.json().catch(() => ({}));
        const current = await getUserSettings(env.TRACKER_KV, uid);
        const days = body.retentionDays !== undefined ? Number(body.retentionDays) : current.retentionDays;
        if (!ALLOWED_RETENTION_DAYS.has(days)) {
          return jsonResponse(request, { error: "retentionDays must be 1, 7, or 30" }, 400);
        }
        const next = {
          retentionDays: days,
          defaultTrackOpens:
            body.defaultTrackOpens !== undefined ? Boolean(body.defaultTrackOpens) : current.defaultTrackOpens,
          trackLinkClicks:
            body.trackLinkClicks !== undefined ? Boolean(body.trackLinkClicks) : current.trackLinkClicks,
          desktopNotifications:
            body.desktopNotifications !== undefined ? Boolean(body.desktopNotifications) : current.desktopNotifications,
          blockSelfOpens:
            body.blockSelfOpens !== undefined ? Boolean(body.blockSelfOpens) : current.blockSelfOpens
        };
        await env.TRACKER_KV.put(`settings:${uid}`, JSON.stringify(next));
        return jsonResponse(request, { ok: true, ...next });
      }
    }

    // 3) Emails API: /emails (GET list, POST register, DELETE clear)
    if (path === "/emails") {
      if (request.method === "POST") {
        const body = await request.json().catch(() => ({}));
        const trackId = String(body.trackId || "").trim();
        if (!SAFE_ID_RE.test(trackId)) return jsonResponse(request, { error: "Invalid trackId" }, 400);

        const retentionDays = await getUserRetentionDays(env.TRACKER_KV, uid);
        const record = {
          trackId,
          recipient: String(body.recipient || "Recipient").slice(0, 200),
          subject: String(body.subject || "(No subject)").slice(0, 300),
          sentAt: new Date().toISOString(),
          openCount: 0,
          lastOpenedAt: null
        };
        await env.TRACKER_KV.put(`email:${uid}:${trackId}`, JSON.stringify(record), {
          expirationTtl: retentionDays * 86400
        });
        await updateIndexRecord(
          env.TRACKER_KV,
          uid,
          (arr) => [record, ...arr.filter((it) => it.trackId !== trackId)],
          retentionDays
        );
        return jsonResponse(request, { ok: true, record, retentionDays });
      }

      if (request.method === "GET") {
        const retentionDays = await getUserRetentionDays(env.TRACKER_KV, uid);
        const cached = await env.TRACKER_KV.get(`index:${uid}`, "json").catch(() => null);
        if (Array.isArray(cached)) {
          const now = Date.now();
          const maxAgeMs = retentionDays * 86400 * 1000;
          const emails = cached
            .filter((it) => it && (!it.sentAt || now - new Date(it.sentAt).getTime() <= maxAgeMs))
            .sort((a, b) => new Date(b.sentAt || 0).getTime() - new Date(a.sentAt || 0).getTime());
          return jsonResponse(request, { ok: true, emails });
        }

        // Fallback one-time migration from KV.list if index doesn't exist yet
        let emails = [];
        try {
          const list = await env.TRACKER_KV.list({ prefix: `email:${uid}:`, limit: 40 });
          const items = await Promise.all(
            list.keys.map((k) => env.TRACKER_KV.get(k.name, "json").catch(() => null))
          );
          emails = items
            .filter(Boolean)
            .sort((a, b) => new Date(b.sentAt || 0).getTime() - new Date(a.sentAt || 0).getTime());
          await env.TRACKER_KV.put(`index:${uid}`, JSON.stringify(emails));
        } catch {
          emails = [];
        }
        return jsonResponse(request, { ok: true, emails });
      }

      if (request.method === "DELETE") {
        const body = await request.json().catch(() => ({}));
        if (body.all === true) {
          await env.TRACKER_KV.put(`index:${uid}`, JSON.stringify([]));
          try {
            const list = await env.TRACKER_KV.list({ prefix: `email:${uid}:`, limit: 40 });
            await Promise.all(list.keys.map((k) => env.TRACKER_KV.delete(k.name)));
          } catch {
            // index already cleared
          }
          return jsonResponse(request, { ok: true, deleted: "all" });
        }

        const ids = Array.isArray(body.trackIds)
          ? body.trackIds.map((id) => String(id).trim()).filter((id) => SAFE_ID_RE.test(id))
          : [];
        if (ids.length === 0) {
          return jsonResponse(request, { error: "Provide trackIds array or all: true" }, 400);
        }
        const idSet = new Set(ids);
        const retentionDays = await getUserRetentionDays(env.TRACKER_KV, uid);
        await updateIndexRecord(
          env.TRACKER_KV,
          uid,
          (arr) => arr.filter((it) => !idSet.has(it.trackId)),
          retentionDays
        );
        await Promise.all(ids.map((id) => env.TRACKER_KV.delete(`email:${uid}:${id}`).catch(() => {})));
        return jsonResponse(request, { ok: true, deleted: ids.length });
      }
    }

    return jsonResponse(request, { error: "Not found" }, 404);
    } catch (err) {
      console.error("Worker error:", err);
      return jsonResponse(request, { error: "Internal server error" }, 500);
    }
  }
};
