import { withMiddleware } from "./middleware.js";
import { jsonOk, jsonError } from "./lib/http.js";
import { handleAuthRoutes } from "./routes/auth.js";
import { handlePublicRoutes } from "./routes/public.js";
import { handleAdminCoreRoutes } from "./routes/admin-core.js";
import { cleanupSecurityTables } from "./lib/ratelimit.js";

async function handleHealth(env) {
  let dbOk = false;
  let festCount = 0;
  let mediaOk = false;

  if (env.DB) {
    try {
      const row = await env.DB.prepare("SELECT COUNT(*) AS count FROM fests").first();
      dbOk = true;
      festCount = Number(row?.count ?? 0);
    } catch {
      dbOk = false;
    }
  }

  if (env.MEDIA) {
    try {
      await env.MEDIA.get("__health_probe__");
      mediaOk = true;
    } catch {
      mediaOk = false;
    }
  }

  const healthy = dbOk && mediaOk;
  const payload = {
    status: healthy ? "healthy" : "degraded",
    site: "Elakbp",
    college: "KBP College, Vashi",
    environment: env.ENVIRONMENT || "unknown",
    bindings: {
      db: dbOk,
      media: mediaOk,
      sessionSecretSet: Boolean(env.SESSION_SECRET),
      turnstileConfigured: Boolean(env.TURNSTILE_SECRET && env.TURNSTILE_SITE_KEY)
    },
    festCount
  };

  if (!healthy) {
    return jsonError(503, "HEALTH_CHECK_FAILED", "One or more bindings are unavailable.", payload);
  }

  return jsonOk(payload, 200, { "Cache-Control": "no-store" });
}

export default {
  async fetch(request, env, ctx) {
    return withMiddleware(request, env, ctx, async (req, workerEnv, execCtx, url) => {
      if (url.pathname === "/api/health" && req.method === "GET") {
        return handleHealth(workerEnv);
      }

      if (url.pathname.startsWith("/api/public/")) {
        return handlePublicRoutes(req, workerEnv, execCtx, url);
      }

      if (url.pathname.startsWith("/api/admin/auth/")) {
        return handleAuthRoutes(req, workerEnv, url);
      }

      if (
        url.pathname.startsWith("/api/admin/fests") ||
        url.pathname.startsWith("/api/admin/events") ||
        url.pathname.startsWith("/api/admin/slots") ||
        url.pathname.startsWith("/api/admin/announcements")
      ) {
        return handleAdminCoreRoutes(req, workerEnv, url);
      }

      if (url.pathname.startsWith("/api/")) {
        return jsonError(404, "NOT_FOUND", "API route not found.");
      }

      return workerEnv.ASSETS.fetch(req);
    });
  },

  async scheduled(_controller, env, ctx) {
    if (env.DB) {
      ctx.waitUntil(cleanupSecurityTables(env.DB));
    }
  }
};
