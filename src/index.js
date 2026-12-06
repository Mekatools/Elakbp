import { withMiddleware } from "./middleware.js";
import { jsonOk, jsonError } from "./lib/http.js";
import { handleAuthRoutes } from "./routes/auth.js";
import { handlePublicRoutes } from "./routes/public.js";
import { handlePublicSubmitRoutes } from "./routes/public-submit.js";
import { handleAdminCoreRoutes } from "./routes/admin-core.js";
import { handleAdminExtraRoutes } from "./routes/admin-extra.js";
import { handleMediaGet, handleMediaUpload } from "./routes/media.js";
import { handleOverviewPage } from "./routes/overview-ssr.js";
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

      if (url.pathname.startsWith("/media/")) {
        return handleMediaGet(req, workerEnv, execCtx, url);
      }

      if (
        url.pathname === "/api/public/registrations" ||
        url.pathname === "/api/public/inquiries"
      ) {
        return handlePublicSubmitRoutes(req, workerEnv, url);
      }

      if (url.pathname.startsWith("/api/public/")) {
        return handlePublicRoutes(req, workerEnv, execCtx, url);
      }

      if (url.pathname.startsWith("/api/admin/auth/")) {
        return handleAuthRoutes(req, workerEnv, url);
      }

      if (url.pathname === "/api/admin/upload") {
        return handleMediaUpload(req, workerEnv);
      }

      if (
        url.pathname.startsWith("/api/admin/fests") ||
        url.pathname.startsWith("/api/admin/events") ||
        url.pathname.startsWith("/api/admin/slots") ||
        url.pathname.startsWith("/api/admin/announcements")
      ) {
        return handleAdminCoreRoutes(req, workerEnv, url);
      }

      if (
        url.pathname.startsWith("/api/admin/council") ||
        url.pathname.startsWith("/api/admin/gallery") ||
        url.pathname.startsWith("/api/admin/documents") ||
        url.pathname.startsWith("/api/admin/registrations") ||
        url.pathname.startsWith("/api/admin/inquiries") ||
        url.pathname.startsWith("/api/admin/users") ||
        url.pathname.startsWith("/api/admin/settings") ||
        url.pathname.startsWith("/api/admin/audit")
      ) {
        return handleAdminExtraRoutes(req, workerEnv, url);
      }

      if (url.pathname.startsWith("/api/")) {
        return jsonError(404, "NOT_FOUND", "API route not found.");
      }

      if ((url.pathname === "/" || url.pathname === "/index.html") && req.method === "GET") {
        return handleOverviewPage(req, workerEnv);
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
