export function serverNow() {
  return new Date().toISOString();
}

export function jsonOk(data = {}, status = 200, extraHeaders = {}) {
  const headers = new Headers(extraHeaders);
  headers.set("Content-Type", "application/json; charset=utf-8");
  return new Response(
    JSON.stringify({
      ok: true,
      serverNow: serverNow(),
      ...data
    }),
    { status, headers }
  );
}

export function jsonError(status, code, message, extra = {}, extraHeaders = {}) {
  const headers = new Headers(extraHeaders);
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  return new Response(
    JSON.stringify({
      ok: false,
      error: {
        code,
        message,
        ...extra
      },
      serverNow: serverNow()
    }),
    { status, headers }
  );
}

export async function readJsonBody(request, maxBytes = 65536) {
  const contentType = request.headers.get("Content-Type") || "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return {
      ok: false,
      response: jsonError(415, "UNSUPPORTED_MEDIA_TYPE", "Content-Type must be application/json.")
    };
  }

  let rawText = "";
  try {
    rawText = await request.text();
  } catch {
    return {
      ok: false,
      response: jsonError(400, "INVALID_BODY", "Unable to read request body.")
    };
  }

  const byteLength = new TextEncoder().encode(rawText).byteLength;
  if (byteLength > maxBytes) {
    return {
      ok: false,
      response: jsonError(413, "PAYLOAD_TOO_LARGE", "Request body is too large.")
    };
  }

  if (!rawText.trim()) {
    return {
      ok: false,
      response: jsonError(400, "EMPTY_BODY", "Request body cannot be empty.")
    };
  }

  try {
    const parsed = JSON.parse(rawText);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {
        ok: false,
        response: jsonError(400, "INVALID_JSON", "JSON body must be an object.")
      };
    }
    return { ok: true, data: parsed };
  } catch {
    return {
      ok: false,
      response: jsonError(400, "INVALID_JSON", "Malformed JSON body.")
    };
  }
}

export function verifyCsrf(request, { requireCustomHeader = true } = {}) {
  const method = request.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    return { ok: true };
  }

  const expectedOrigin = new URL(request.url).origin;
  const origin = request.headers.get("Origin");
  if (!origin || origin !== expectedOrigin) {
    return {
      ok: false,
      response: jsonError(403, "FORBIDDEN_ORIGIN", "Cross-origin requests are not allowed.")
    };
  }

  if (requireCustomHeader) {
    const requestedWith = request.headers.get("X-Elakbp-Requested-With");
    if (requestedWith !== "fetch") {
      return {
        ok: false,
        response: jsonError(403, "MISSING_CSRF_HEADER", "Missing required request header.")
      };
    }
  }

  return { ok: true };
}

export function getClientIp(request) {
  return request.headers.get("CF-Connecting-IP") || "0.0.0.0";
}

export async function sha256Hex(input) {
  const bytes = new TextEncoder().encode(String(input));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function hashIp(ip, saltSecret) {
  return sha256Hex(`ip:${saltSecret || "dev-fallback"}:${ip}`);
}

export async function constantTimeEqual(a, b) {
  const enc = new TextEncoder();
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(String(a))),
    crypto.subtle.digest("SHA-256", enc.encode(String(b)))
  ]);
  const bytesA = new Uint8Array(hashA);
  const bytesB = new Uint8Array(hashB);
  return crypto.subtle.timingSafeEqual(bytesA, bytesB) && String(a).length === String(b).length;
}
