import { constantTimeEqual, hashIp, jsonError, sha256Hex } from "./http.js";

const PBKDF2_ITERATIONS = 100000;
const IDLE_TIMEOUT_MS = 2 * 60 * 60 * 1000;       // 2 hours idle
const ABSOLUTE_TIMEOUT_MS = 24 * 60 * 60 * 1000;  // 24 hours max
const LAST_SEEN_REFRESH_MS = 5 * 60 * 1000;       // throttle D1 writes

function toBase64Url(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(str) {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: PBKDF2_ITERATIONS, hash: "SHA-256" },
    key,
    256
  );
  return `pbkdf2-sha256$${PBKDF2_ITERATIONS}$${toBase64Url(salt)}$${toBase64Url(new Uint8Array(bits))}`;
}

export async function verifyPassword(password, storedHash) {
  if (typeof storedHash !== "string") return false;
  const parts = storedHash.split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2-sha256") return false;

  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 10000 || iterations > PBKDF2_ITERATIONS) {
    return false;
  }

  let salt;
  let expectedB64;
  try {
    salt = fromBase64Url(parts[2]);
    expectedB64 = parts[3];
    if (salt.length < 16 || !expectedB64) return false;
  } catch {
    return false;
  }

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
    key,
    256
  );
  const actualB64 = toBase64Url(new Uint8Array(bits));
  return constantTimeEqual(actualB64, expectedB64);
}

// Used when username does not exist so response timing matches a real PBKDF2 check
export async function dummyPasswordVerify(password) {
  const fakeSalt = new Uint8Array(16);
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password || "dummy-password"),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: fakeSalt, iterations: PBKDF2_ITERATIONS, hash: "SHA-256" },
    key,
    256
  );
}

async function importHmacKey(secret) {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

async function signSessionToken(rawId, secret) {
  const key = await importHmacKey(secret);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawId));
  return `${rawId}.${toBase64Url(new Uint8Array(sig))}`;
}

async function verifySessionToken(cookieVal, secret) {
  if (typeof cookieVal !== "string") return null;
  const parts = cookieVal.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  try {
    const key = await importHmacKey(secret);
    const sigBytes = fromBase64Url(parts[1]);
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      sigBytes,
      new TextEncoder().encode(parts[0])
    );
    return valid ? parts[0] : null;
  } catch {
    return null;
  }
}

export function getSessionCookieName(request) {
  const isHttps = new URL(request.url).protocol === "https:";
  // __Host- requires Secure + Path=/ + no Domain; local http://localhost dev falls back cleanly.
  return isHttps ? "__Host-elakbp_session" : "elakbp_session";
}

export function buildSessionCookieHeader(request, tokenValue, maxAgeSeconds) {
  const isHttps = new URL(request.url).protocol === "https:";
  const name = getSessionCookieName(request);
  const parts = [
    `${name}=${tokenValue}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    `Max-Age=${maxAgeSeconds}`
  ];
  if (isHttps) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

function readCookie(request, cookieName) {
  const header = request.headers.get("Cookie");
  if (!header) return null;
  const pairs = header.split(";");
  for (const pair of pairs) {
    const idx = pair.indexOf("=");
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    if (key === cookieName) {
      return pair.slice(idx + 1).trim();
    }
  }
  return null;
}

export async function createSession(request, env, userId, clientIp) {
  const rawBytes = crypto.getRandomValues(new Uint8Array(32));
  const rawId = toBase64Url(rawBytes);
  const sessionIdHash = await sha256Hex(rawId);
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const expiresIso = new Date(nowMs + ABSOLUTE_TIMEOUT_MS).toISOString();
  const ipHash = await hashIp(clientIp, env.SESSION_SECRET);
  const ua = (request.headers.get("User-Agent") || "").slice(0, 300);

  await env.DB.prepare(
    `INSERT INTO sessions (id, user_id, ip_hash, user_agent, last_seen_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  )
    .bind(sessionIdHash, userId, ipHash, ua, nowIso, expiresIso)
    .run();

  const signedToken = await signSessionToken(rawId, env.SESSION_SECRET);
  return {
    sessionIdHash,
    cookieHeader: buildSessionCookieHeader(request, signedToken, Math.floor(ABSOLUTE_TIMEOUT_MS / 1000))
  };
}

export async function requireAuth(
  request,
  env,
  { allowedRoles = ["super_admin", "senior_editor"], allowMustChangePassword = false } = {}
) {
  if (!env.SESSION_SECRET) {
    return {
      ok: false,
      response: jsonError(500, "CONFIG_ERROR", "Session configuration missing.")
    };
  }

  const cookieName = getSessionCookieName(request);
  const cookieVal = readCookie(request, cookieName);
  const rawId = await verifySessionToken(cookieVal, env.SESSION_SECRET);
  if (!rawId) {
    return { ok: false, response: jsonError(401, "UNAUTHORIZED", "Authentication required.") };
  }

  const sessionIdHash = await sha256Hex(rawId);
  const row = await env.DB.prepare(
    `SELECT
       s.id AS session_id,
       s.last_seen_at,
       s.expires_at,
       u.id AS user_id,
       u.username,
       u.display_name,
       u.role,
       u.is_active,
       u.must_change_password,
       u.token_version
     FROM sessions s
     JOIN admin_users u ON u.id = s.user_id
     WHERE s.id = ?`
  )
    .bind(sessionIdHash)
    .first();

  if (!row || Number(row.is_active) !== 1) {
    return {
      ok: false,
      response: jsonError(401, "UNAUTHORIZED", "Session is invalid or revoked.", {}, {
        "Set-Cookie": buildSessionCookieHeader(request, "", 0)
      })
    };
  }

  const nowMs = Date.now();
  const expiresMs = Date.parse(row.expires_at);
  const lastSeenMs = Date.parse(row.last_seen_at);

  if (Number.isNaN(expiresMs) || nowMs >= expiresMs || Number.isNaN(lastSeenMs) || nowMs - lastSeenMs > IDLE_TIMEOUT_MS) {
    await env.DB.prepare("DELETE FROM sessions WHERE id = ?").bind(sessionIdHash).run();
    return {
      ok: false,
      response: jsonError(401, "SESSION_EXPIRED", "Your session expired. Please log in again.", {}, {
        "Set-Cookie": buildSessionCookieHeader(request, "", 0)
      })
    };
  }

  if (Number(row.must_change_password) === 1 && !allowMustChangePassword) {
    return {
      ok: false,
      response: jsonError(403, "PASSWORD_CHANGE_REQUIRED", "Please set a new password before continuing.")
    };
  }

  if (!allowedRoles.includes(row.role)) {
    return {
      ok: false,
      response: jsonError(403, "FORBIDDEN", "You do not have permission for this action.")
    };
  }

  if (nowMs - lastSeenMs > LAST_SEEN_REFRESH_MS) {
    await env.DB.prepare("UPDATE sessions SET last_seen_at = ?, updated_at = ? WHERE id = ?")
      .bind(new Date(nowMs).toISOString(), new Date(nowMs).toISOString(), sessionIdHash)
      .run();
  }

  return {
    ok: true,
    sessionIdHash,
    user: {
      id: row.user_id,
      username: row.username,
      displayName: row.display_name,
      role: row.role,
      mustChangePassword: Number(row.must_change_password) === 1
    }
  };
}
