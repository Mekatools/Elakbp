import {
  getClientIp,
  hashIp,
  jsonError,
  jsonOk,
  readJsonBody,
  verifyCsrf
} from "../lib/http.js";
import { asString, rejectUnknownFields } from "../lib/validate.js";
import { verifyTurnstileToken } from "../lib/turnstile.js";
import {
  checkLoginLockout,
  clearLoginFailures,
  recordLoginFailure
} from "../lib/ratelimit.js";
import {
  buildSessionCookieHeader,
  createSession,
  dummyPasswordVerify,
  hashPassword,
  requireAuth,
  verifyPassword
} from "../lib/auth.js";
import { writeAuditLog } from "../lib/audit.js";

export async function handleAuthRoutes(request, env, url) {
  const path = url.pathname;
  const method = request.method.toUpperCase();

  if (path === "/api/admin/auth/me" && method === "GET") {
    const auth = await requireAuth(request, env, { allowMustChangePassword: true });
    if (!auth.ok) return auth.response;
    return jsonOk({ user: auth.user }, 200, { "Cache-Control": "no-store" });
  }

  // Every state-changing auth route enforces Origin + custom CSRF header
  const csrf = verifyCsrf(request);
  if (!csrf.ok) return csrf.response;

  if (path === "/api/admin/auth/login" && method === "POST") {
    const parsed = await readJsonBody(request, 8192);
    if (!parsed.ok) return parsed.response;

    rejectUnknownFields(parsed.data, ["username", "password", "turnstileToken"]);
    const username = asString(parsed.data.username, "username", { min: 3, max: 50 }).toLowerCase();
    const password = asString(parsed.data.password, "password", { min: 1, max: 128 });
    const turnstileToken = asString(parsed.data.turnstileToken, "turnstileToken", { min: 1, max: 2048 });

    const clientIp = getClientIp(request);
    const ipHash = await hashIp(clientIp, env.SESSION_SECRET);

    const lockout = await checkLoginLockout(env.DB, ipHash, username);
    if (lockout.blocked) {
      return jsonError(
        429,
        "RATE_LIMITED",
        `Too many failed attempts. Try again in ${lockout.retryAfterSec} seconds.`,
        { retryAfterSec: lockout.retryAfterSec },
        { "Retry-After": String(lockout.retryAfterSec) }
      );
    }

    const turnstile = await verifyTurnstileToken(turnstileToken, clientIp, env);
    if (!turnstile.ok) {
      return jsonError(400, "TURNSTILE_FAILED", turnstile.reason);
    }

    const user = await env.DB.prepare(
      `SELECT id, username, display_name, role, password_hash, is_active, must_change_password
       FROM admin_users WHERE username = ?`
    )
      .bind(username)
      .first();

    let passwordValid = false;
    if (user && Number(user.is_active) === 1) {
      passwordValid = await verifyPassword(password, user.password_hash);
    } else {
      await dummyPasswordVerify(password);
    }

    if (!passwordValid || !user || Number(user.is_active) !== 1) {
      await recordLoginFailure(env.DB, ipHash, username);
      return jsonError(401, "INVALID_CREDENTIALS", "Invalid username or password.");
    }

    await clearLoginFailures(env.DB, ipHash, username);
    const nowIso = new Date().toISOString();
    await env.DB.prepare("UPDATE admin_users SET last_login_at = ?, updated_at = ? WHERE id = ?")
      .bind(nowIso, nowIso, user.id)
      .run();

    const session = await createSession(request, env, user.id, clientIp);
    await writeAuditLog(env.DB, {
      actor: { id: user.id, username: user.username },
      action: "auth.login",
      targetType: "admin_user",
      targetId: user.id,
      details: { role: user.role },
      ipHash
    });

    return jsonOk(
      {
        user: {
          id: user.id,
          username: user.username,
          displayName: user.display_name,
          role: user.role,
          mustChangePassword: Number(user.must_change_password) === 1
        }
      },
      200,
      {
        "Set-Cookie": session.cookieHeader,
        "Cache-Control": "no-store"
      }
    );
  }

  if (path === "/api/admin/auth/logout" && method === "POST") {
    const auth = await requireAuth(request, env, { allowMustChangePassword: true });
    if (!auth.ok) return auth.response;

    const ipHash = await hashIp(getClientIp(request), env.SESSION_SECRET);
    await env.DB.prepare("DELETE FROM sessions WHERE id = ?").bind(auth.sessionIdHash).run();
    await writeAuditLog(env.DB, {
      actor: auth.user,
      action: "auth.logout",
      targetType: "session",
      targetId: auth.sessionIdHash.slice(0, 16),
      ipHash
    });

    return jsonOk(
      { loggedOut: true },
      200,
      {
        "Set-Cookie": buildSessionCookieHeader(request, "", 0),
        "Cache-Control": "no-store"
      }
    );
  }

  if (path === "/api/admin/auth/logout-all" && method === "POST") {
    const auth = await requireAuth(request, env, { allowMustChangePassword: true });
    if (!auth.ok) return auth.response;

    const ipHash = await hashIp(getClientIp(request), env.SESSION_SECRET);
    await env.DB.batch([
      env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(auth.user.id),
      env.DB.prepare("UPDATE admin_users SET token_version = token_version + 1, updated_at = ? WHERE id = ?")
        .bind(new Date().toISOString(), auth.user.id)
    ]);

    await writeAuditLog(env.DB, {
      actor: auth.user,
      action: "auth.logout_all",
      targetType: "admin_user",
      targetId: auth.user.id,
      ipHash
    });

    return jsonOk(
      { loggedOutAll: true },
      200,
      {
        "Set-Cookie": buildSessionCookieHeader(request, "", 0),
        "Cache-Control": "no-store"
      }
    );
  }

  if (path === "/api/admin/auth/change-password" && method === "POST") {
    const auth = await requireAuth(request, env, { allowMustChangePassword: true });
    if (!auth.ok) return auth.response;

    const parsed = await readJsonBody(request, 4096);
    if (!parsed.ok) return parsed.response;

    rejectUnknownFields(parsed.data, ["currentPassword", "newPassword"]);
    const currentPassword = asString(parsed.data.currentPassword, "currentPassword", { min: 1, max: 128 });
    const newPassword = asString(parsed.data.newPassword, "newPassword", { min: 12, max: 128 });

    if (currentPassword === newPassword) {
      return jsonError(400, "SAME_PASSWORD", "New password must be different from your current password.");
    }

    const row = await env.DB.prepare("SELECT password_hash FROM admin_users WHERE id = ?")
      .bind(auth.user.id)
      .first();
    if (!row || !(await verifyPassword(currentPassword, row.password_hash))) {
      return jsonError(401, "INVALID_CREDENTIALS", "Current password is incorrect.");
    }

    const nextHash = await hashPassword(newPassword);
    const nowIso = new Date().toISOString();
    const clientIp = getClientIp(request);
    const ipHash = await hashIp(clientIp, env.SESSION_SECRET);

    // Rotate sessions: revoke all previous sessions, then issue a fresh one
    await env.DB.batch([
      env.DB.prepare(
        `UPDATE admin_users
         SET password_hash = ?, must_change_password = 0, token_version = token_version + 1, updated_at = ?
         WHERE id = ?`
      ).bind(nextHash, nowIso, auth.user.id),
      env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(auth.user.id)
    ]);

    const nextSession = await createSession(request, env, auth.user.id, clientIp);
    await writeAuditLog(env.DB, {
      actor: auth.user,
      action: "auth.change_password",
      targetType: "admin_user",
      targetId: auth.user.id,
      ipHash
    });

    return jsonOk(
      { passwordUpdated: true },
      200,
      {
        "Set-Cookie": nextSession.cookieHeader,
        "Cache-Control": "no-store"
      }
    );
  }

  return jsonError(404, "NOT_FOUND", "Auth route not found.");
}
