import { jsonError } from "./lib/http.js";
import { ValidationError } from "./lib/validate.js";

function buildCsp(env) {
  const analyticsScript = env.WEB_ANALYTICS_TOKEN ? " https://static.cloudflareinsights.com" : "";
  const analyticsConnect = env.WEB_ANALYTICS_TOKEN ? " https://cloudflareinsights.com" : "";

  return [
    "default-src 'self'",
    `script-src 'self' https://challenges.cloudflare.com${analyticsScript}`,
    "frame-src https://challenges.cloudflare.com",
    `connect-src 'self'${analyticsConnect}`,
    "img-src 'self' data: blob:",
    "style-src 'self'",
    "font-src 'self'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'"
  ].join("; ");
}

function applySecurityHeaders(response, request, env) {
  const url = new URL(request.url);
  const headers = new Headers(response.headers);

  headers.set("X-Frame-Options", "DENY");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()"
  );
  headers.set("Content-Security-Policy", buildCsp(env));

  if (url.pathname.startsWith("/api/admin") || url.pathname === "/admin" || url.pathname.startsWith("/admin/")) {
    headers.set("Cache-Control", "no-store");
    headers.set("X-Robots-Tag", "noindex, nofollow");
  } else if (url.pathname.startsWith("/api/")) {
    headers.set("X-Robots-Tag", "noindex, nofollow");
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

export async function withMiddleware(request, env, ctx, handler) {
  const url = new URL(request.url);
  try {
    const response = await handler(request, env, ctx, url);
    return applySecurityHeaders(response, request, env);
  } catch (err) {
    if (err instanceof ValidationError) {
      return applySecurityHeaders(
        jsonError(400, "VALIDATION_ERROR", err.message, { fields: err.fields }),
        request,
        env
      );
    }

    console.error("Unhandled Worker error", {
      path: url.pathname,
      method: request.method,
      message: err?.message || String(err)
    });

    if (url.pathname.startsWith("/api/")) {
      return applySecurityHeaders(
        jsonError(500, "INTERNAL_ERROR", "Something went wrong. Please try again."),
        request,
        env
      );
    }

    return applySecurityHeaders(
      new Response("Service temporarily unavailable. Please try again shortly.", {
        status: 500,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "no-store"
        }
      }),
      request,
      env
    );
  }
}
