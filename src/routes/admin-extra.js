import { getClientIp, hashIp, jsonError, jsonOk, readJsonBody, verifyCsrf } from "../lib/http.js";
import {
  asBoolFlag,
  asEmail,
  asEnum,
  asInt,
  asString,
  rejectUnknownFields,
  ValidationError
} from "../lib/validate.js";
import { hashPassword, requireAuth } from "../lib/auth.js";
import { writeAuditLog } from "../lib/audit.js";
import { purgePublicCaches } from "../lib/cache.js";

function csvCell(val) {
  let str = String(val ?? "");
  // Prevent spreadsheet formula injection (=, +, -, @, tab, CR)
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

function validateTimezone(tz) {
  try {
    Intl.DateTimeFormat("en-US", { timeZone: tz }).format(new Date());
    return tz;
  } catch {
    throw new ValidationError({ timezone: "Invalid IANA timezone (e.g. Asia/Kolkata)." });
  }
}

export async function handleAdminExtraRoutes(request, env, url) {
  const path = url.pathname;
  const method = request.method.toUpperCase();

  if (method !== "GET") {
    const csrf = verifyCsrf(request);
    if (!csrf.ok) return csrf.response;
  }

  // ---- COUNCIL ----
  if (path === "/api/admin/council" && method === "GET") {
    const auth = await requireAuth(request, env, { allowedRoles: ["super_admin", "senior_editor"] });
    if (!auth.ok) return auth.response;
    const rows = await env.DB.prepare(
      `SELECT * FROM council_members
       ORDER BY academic_year DESC,
                CASE group_type WHEN 'faculty' THEN 1 WHEN 'senior' THEN 2 ELSE 3 END,
                sort_order ASC, name ASC
       LIMIT 200`
    ).all();
    return jsonOk({ members: rows.results || [] });
  }

  if (path === "/api/admin/council" && method === "POST") {
    const auth = await requireAuth(request, env, { allowedRoles: ["super_admin", "senior_editor"] });
    if (!auth.ok) return auth.response;

    const parsed = await readJsonBody(request, 8192);
    if (!parsed.ok) return parsed.response;
    rejectUnknownFields(parsed.data, [
      "name",
      "role",
      "groupType",
      "academicYear",
      "batchYear",
      "quote",
      "deptEmail",
      "sortOrder",
      "isVisible"
    ]);

    const name = asString(parsed.data.name, "name", { min: 2, max: 100 });
    const role = asString(parsed.data.role, "role", { min: 2, max: 100 });
    const groupType = asEnum(parsed.data.groupType, "groupType", ["faculty", "senior", "coordinator"]);
    const academicYear = asString(parsed.data.academicYear, "academicYear", { min: 4, max: 20 });
    const batchYear = asString(parsed.data.batchYear, "batchYear", { required: false, max: 20 });
    const quote = asString(parsed.data.quote, "quote", { required: false, max: 280 });
    const deptEmail = asEmail(parsed.data.deptEmail, "deptEmail", { required: false, max: 160 });
    const sortOrder = asInt(parsed.data.sortOrder, "sortOrder", { min: -1000, max: 10000, defaultValue: 0 });
    const isVisible = asBoolFlag(parsed.data.isVisible, "isVisible", { defaultValue: 1 });

    const id = `cm-${crypto.randomUUID().slice(0, 12)}`;
    await env.DB.prepare(
      `INSERT INTO council_members (
         id, name, role, group_type, academic_year, batch_year, quote, dept_email, sort_order, is_visible
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(id, name, role, groupType, academicYear, batchYear, quote, deptEmail, sortOrder, isVisible)
      .run();

    const ipHash = await hashIp(getClientIp(request), env.SESSION_SECRET);
    await writeAuditLog(env.DB, {
      actor: auth.user,
      action: "council.create",
      targetType: "council_member",
      targetId: id,
      details: { name, groupType, academicYear },
      ipHash
    });
    await purgePublicCaches();
    return jsonOk({ id }, 201);
  }

  const councilMatch = path.match(/^\/api\/admin\/council\/([^/]+)$/);
  if (councilMatch && method === "PATCH") {
    const auth = await requireAuth(request, env, { allowedRoles: ["super_admin", "senior_editor"] });
    if (!auth.ok) return auth.response;

    const id = decodeURIComponent(councilMatch[1]);
    const existing = await env.DB.prepare("SELECT * FROM council_members WHERE id = ?").bind(id).first();
    if (!existing) return jsonError(404, "NOT_FOUND", "Council member not found.");

    const parsed = await readJsonBody(request, 8192);
    if (!parsed.ok) return parsed.response;
    rejectUnknownFields(parsed.data, [
      "name",
      "role",
      "groupType",
      "academicYear",
      "batchYear",
      "quote",
      "deptEmail",
      "sortOrder",
      "isVisible"
    ]);

    const name = parsed.data.name !== undefined ? asString(parsed.data.name, "name", { min: 2, max: 100 }) : existing.name;
    const role = parsed.data.role !== undefined ? asString(parsed.data.role, "role", { min: 2, max: 100 }) : existing.role;
    const groupType = parsed.data.groupType !== undefined ? asEnum(parsed.data.groupType, "groupType", ["faculty", "senior", "coordinator"]) : existing.group_type;
    const academicYear = parsed.data.academicYear !== undefined ? asString(parsed.data.academicYear, "academicYear", { min: 4, max: 20 }) : existing.academic_year;
    const batchYear = parsed.data.batchYear !== undefined ? asString(parsed.data.batchYear, "batchYear", { required: false, max: 20 }) : existing.batch_year;
    const quote = parsed.data.quote !== undefined ? asString(parsed.data.quote, "quote", { required: false, max: 280 }) : existing.quote;
    const deptEmail = parsed.data.deptEmail !== undefined ? asEmail(parsed.data.deptEmail, "deptEmail", { required: false, max: 160 }) : existing.dept_email;
    const sortOrder = parsed.data.sortOrder !== undefined ? asInt(parsed.data.sortOrder, "sortOrder", { min: -1000, max: 10000 }) : existing.sort_order;
    const isVisible = parsed.data.isVisible !== undefined ? asBoolFlag(parsed.data.isVisible, "isVisible") : existing.is_visible;

    await env.DB.prepare(
      `UPDATE council_members
       SET name = ?, role = ?, group_type = ?, academic_year = ?, batch_year = ?,
           quote = ?, dept_email = ?, sort_order = ?, is_visible = ?, updated_at = ?
       WHERE id = ?`
    )
      .bind(name, role, groupType, academicYear, batchYear, quote, deptEmail, sortOrder, isVisible, new Date().toISOString(), id)
      .run();

    const ipHash = await hashIp(getClientIp(request), env.SESSION_SECRET);
    await writeAuditLog(env.DB, {
      actor: auth.user,
      action: "council.update",
      targetType: "council_member",
      targetId: id,
      details: { name, isVisible },
      ipHash
    });
    await purgePublicCaches();
    return jsonOk({ updated: true });
  }

  if (councilMatch && method === "DELETE") {
    const auth = await requireAuth(request, env, { allowedRoles: ["super_admin"] });
    if (!auth.ok) return auth.response;

    const id = decodeURIComponent(councilMatch[1]);
    const existing = await env.DB.prepare(
      "SELECT id, name, portrait_key, portrait_thumb_key FROM council_members WHERE id = ?"
    )
      .bind(id)
      .first();
    if (!existing) return jsonError(404, "NOT_FOUND", "Council member not found.");

    await env.DB.prepare("DELETE FROM council_members WHERE id = ?").bind(id).run();
    const keys = [existing.portrait_key, existing.portrait_thumb_key].filter(Boolean);
    if (env.MEDIA && keys.length > 0) {
      await Promise.allSettled(keys.map((k) => env.MEDIA.delete(k)));
    }

    const ipHash = await hashIp(getClientIp(request), env.SESSION_SECRET);
    await writeAuditLog(env.DB, {
      actor: auth.user,
      action: "council.delete",
      targetType: "council_member",
      targetId: id,
      details: { name: existing.name },
      ipHash
    });
    await purgePublicCaches();
    return jsonOk({ deleted: true });
  }

  // ---- GALLERY & DOCUMENTS ----
  if (path === "/api/admin/gallery" && method === "GET") {
    const auth = await requireAuth(request, env, { allowedRoles: ["super_admin", "senior_editor"] });
    if (!auth.ok) return auth.response;
    const festId = (url.searchParams.get("festId") || "").trim();
    const res = festId
      ? await env.DB.prepare("SELECT * FROM gallery_photos WHERE fest_id = ? ORDER BY sort_order ASC, created_at DESC LIMIT 200")
          .bind(festId)
          .all()
      : await env.DB.prepare("SELECT * FROM gallery_photos ORDER BY created_at DESC LIMIT 200").all();
    return jsonOk({ photos: res.results || [] });
  }

  const galleryMatch = path.match(/^\/api\/admin\/gallery\/([^/]+)$/);
  if (galleryMatch && method === "PATCH") {
    const auth = await requireAuth(request, env, { allowedRoles: ["super_admin", "senior_editor"] });
    if (!auth.ok) return auth.response;
    const id = decodeURIComponent(galleryMatch[1]);
    const existing = await env.DB.prepare("SELECT * FROM gallery_photos WHERE id = ?").bind(id).first();
    if (!existing) return jsonError(404, "NOT_FOUND", "Photo not found.");

    const parsed = await readJsonBody(request, 4096);
    if (!parsed.ok) return parsed.response;
    rejectUnknownFields(parsed.data, ["caption", "altText", "isCover", "isVisible", "sortOrder"]);

    const caption = parsed.data.caption !== undefined ? asString(parsed.data.caption, "caption", { required: false, max: 300 }) : existing.caption;
    const altText = parsed.data.altText !== undefined ? asString(parsed.data.altText, "altText", { min: 2, max: 300 }) : existing.alt_text;
    const isCover = parsed.data.isCover !== undefined ? asBoolFlag(parsed.data.isCover, "isCover") : existing.is_cover;
    const isVisible = parsed.data.isVisible !== undefined ? asBoolFlag(parsed.data.isVisible, "isVisible") : existing.is_visible;
    const sortOrder = parsed.data.sortOrder !== undefined ? asInt(parsed.data.sortOrder, "sortOrder", { min: -1000, max: 10000 }) : existing.sort_order;
    const nowIso = new Date().toISOString();

    const batch = [];
    if (isCover === 1) {
      batch.push(
        env.DB.prepare("UPDATE gallery_photos SET is_cover = 0, updated_at = ? WHERE fest_id = ? AND id != ?")
          .bind(nowIso, existing.fest_id, id)
      );
    }
    batch.push(
      env.DB.prepare(
        "UPDATE gallery_photos SET caption = ?, alt_text = ?, is_cover = ?, is_visible = ?, sort_order = ?, updated_at = ? WHERE id = ?"
      ).bind(caption, altText, isCover, isVisible, sortOrder, nowIso, id)
    );
    await env.DB.batch(batch);

    const ipHash = await hashIp(getClientIp(request), env.SESSION_SECRET);
    await writeAuditLog(env.DB, {
      actor: auth.user,
      action: "gallery.update",
      targetType: "gallery_photo",
      targetId: id,
      details: { isCover, isVisible },
      ipHash
    });
    await purgePublicCaches();
    return jsonOk({ updated: true });
  }

  if (galleryMatch && method === "DELETE") {
    const auth = await requireAuth(request, env, { allowedRoles: ["super_admin"] });
    if (!auth.ok) return auth.response;
    const id = decodeURIComponent(galleryMatch[1]);
    const existing = await env.DB.prepare("SELECT id, image_key, thumb_key FROM gallery_photos WHERE id = ?")
      .bind(id)
      .first();
    if (!existing) return jsonError(404, "NOT_FOUND", "Photo not found.");

    await env.DB.prepare("DELETE FROM gallery_photos WHERE id = ?").bind(id).run();
    const keys = [existing.image_key, existing.thumb_key].filter(Boolean);
    if (env.MEDIA && keys.length > 0) {
      await Promise.allSettled(keys.map((k) => env.MEDIA.delete(k)));
    }

    const ipHash = await hashIp(getClientIp(request), env.SESSION_SECRET);
    await writeAuditLog(env.DB, {
      actor: auth.user,
      action: "gallery.delete",
      targetType: "gallery_photo",
      targetId: id,
      ipHash
    });
    await purgePublicCaches();
    return jsonOk({ deleted: true });
  }

  if (path === "/api/admin/documents" && method === "GET") {
    const auth = await requireAuth(request, env, { allowedRoles: ["super_admin", "senior_editor"] });
    if (!auth.ok) return auth.response;
    const festId = (url.searchParams.get("festId") || "").trim();
    const res = festId
      ? await env.DB.prepare("SELECT * FROM documents WHERE fest_id = ? ORDER BY sort_order ASC LIMIT 100")
          .bind(festId)
          .all()
      : await env.DB.prepare("SELECT * FROM documents ORDER BY created_at DESC LIMIT 100").all();
    return jsonOk({ documents: res.results || [] });
  }

  const docMatch = path.match(/^\/api\/admin\/documents\/([^/]+)$/);
  if (docMatch && method === "PATCH") {
    const auth = await requireAuth(request, env, { allowedRoles: ["super_admin", "senior_editor"] });
    if (!auth.ok) return auth.response;
    const id = decodeURIComponent(docMatch[1]);
    const existing = await env.DB.prepare("SELECT * FROM documents WHERE id = ?").bind(id).first();
    if (!existing) return jsonError(404, "NOT_FOUND", "Document not found.");

    const parsed = await readJsonBody(request, 2048);
    if (!parsed.ok) return parsed.response;
    rejectUnknownFields(parsed.data, ["title", "isVisible", "sortOrder"]);

    const title = parsed.data.title !== undefined ? asString(parsed.data.title, "title", { min: 2, max: 120 }) : existing.title;
    const isVisible = parsed.data.isVisible !== undefined ? asBoolFlag(parsed.data.isVisible, "isVisible") : existing.is_visible;
    const sortOrder = parsed.data.sortOrder !== undefined ? asInt(parsed.data.sortOrder, "sortOrder", { min: -1000, max: 10000 }) : existing.sort_order;

    await env.DB.prepare("UPDATE documents SET title = ?, is_visible = ?, sort_order = ?, updated_at = ? WHERE id = ?")
      .bind(title, isVisible, sortOrder, new Date().toISOString(), id)
      .run();

    const ipHash = await hashIp(getClientIp(request), env.SESSION_SECRET);
    await writeAuditLog(env.DB, {
      actor: auth.user,
      action: "document.update",
      targetType: "document",
      targetId: id,
      details: { title, isVisible },
      ipHash
    });
    await purgePublicCaches();
    return jsonOk({ updated: true });
  }

  if (docMatch && method === "DELETE") {
    const auth = await requireAuth(request, env, { allowedRoles: ["super_admin"] });
    if (!auth.ok) return auth.response;
    const id = decodeURIComponent(docMatch[1]);
    const existing = await env.DB.prepare("SELECT id, title, file_key FROM documents WHERE id = ?").bind(id).first();
    if (!existing) return jsonError(404, "NOT_FOUND", "Document not found.");

    await env.DB.prepare("DELETE FROM documents WHERE id = ?").bind(id).run();
    if (env.MEDIA && existing.file_key) {
      await Promise.allSettled([env.MEDIA.delete(existing.file_key)]);
    }

    const ipHash = await hashIp(getClientIp(request), env.SESSION_SECRET);
    await writeAuditLog(env.DB, {
      actor: auth.user,
      action: "document.delete",
      targetType: "document",
      targetId: id,
      details: { title: existing.title },
      ipHash
    });
    await purgePublicCaches();
    return jsonOk({ deleted: true });
  }

  // ---- REGISTRATIONS & INQUIRIES ----
  if (path === "/api/admin/registrations" && method === "GET") {
    const auth = await requireAuth(request, env, { allowedRoles: ["super_admin", "senior_editor"] });
    if (!auth.ok) return auth.response;
    const eventId = (url.searchParams.get("eventId") || "").trim();
    const sql = eventId
      ? `SELECT r.*, e.title AS event_title FROM registrations r JOIN events e ON e.id = r.event_id
         WHERE r.event_id = ? ORDER BY r.created_at DESC LIMIT 300`
      : `SELECT r.*, e.title AS event_title FROM registrations r JOIN events e ON e.id = r.event_id
         ORDER BY r.created_at DESC LIMIT 300`;
    const res = eventId ? await env.DB.prepare(sql).bind(eventId).all() : await env.DB.prepare(sql).all();
    return jsonOk({ registrations: res.results || [] });
  }

  if (path === "/api/admin/registrations/export" && method === "GET") {
    const auth = await requireAuth(request, env, { allowedRoles: ["super_admin"] });
    if (!auth.ok) return auth.response;
    const eventId = (url.searchParams.get("eventId") || "").trim();
    const sql = eventId
      ? `SELECT r.created_at, e.title AS event_title, r.name, r.email, r.roll_number,
                r.department, r.study_year, r.team_name, r.team_members, r.status
         FROM registrations r JOIN events e ON e.id = r.event_id
         WHERE r.event_id = ? ORDER BY r.created_at DESC LIMIT 5000`
      : `SELECT r.created_at, e.title AS event_title, r.name, r.email, r.roll_number,
                r.department, r.study_year, r.team_name, r.team_members, r.status
         FROM registrations r JOIN events e ON e.id = r.event_id
         ORDER BY r.created_at DESC LIMIT 5000`;
    const res = eventId ? await env.DB.prepare(sql).bind(eventId).all() : await env.DB.prepare(sql).all();

    const header = [
      "Submitted At (UTC)",
      "Event",
      "Name",
      "Email",
      "Roll Number",
      "Department",
      "Year",
      "Team Name",
      "Team Members",
      "Status"
    ].map(csvCell).join(",");
    const lines = (res.results || []).map((r) =>
      [
        r.created_at,
        r.event_title,
        r.name,
        r.email,
        r.roll_number,
        r.department,
        r.study_year,
        r.team_name,
        r.team_members,
        r.status
      ].map(csvCell).join(",")
    );
    const csv = `${header}\r\n${lines.join("\r\n")}\r\n`;

    const ipHash = await hashIp(getClientIp(request), env.SESSION_SECRET);
    await writeAuditLog(env.DB, {
      actor: auth.user,
      action: "registrations.export_csv",
      targetType: "registration",
      targetId: eventId || "all",
      details: { count: lines.length },
      ipHash
    });

    return new Response(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="elakbp-registrations.csv"',
        "Cache-Control": "no-store"
      }
    });
  }

  const regMatch = path.match(/^\/api\/admin\/registrations\/([^/]+)$/);
  if (regMatch && method === "DELETE") {
    const auth = await requireAuth(request, env, { allowedRoles: ["super_admin"] });
    if (!auth.ok) return auth.response;
    const id = decodeURIComponent(regMatch[1]);
    const existing = await env.DB.prepare("SELECT id, email, event_id FROM registrations WHERE id = ?")
      .bind(id)
      .first();
    if (!existing) return jsonError(404, "NOT_FOUND", "Registration not found.");

    await env.DB.prepare("DELETE FROM registrations WHERE id = ?").bind(id).run();
    const ipHash = await hashIp(getClientIp(request), env.SESSION_SECRET);
    await writeAuditLog(env.DB, {
      actor: auth.user,
      action: "registration.delete",
      targetType: "registration",
      targetId: id,
      details: { eventId: existing.event_id },
      ipHash
    });
    await purgePublicCaches();
    return jsonOk({ deleted: true });
  }

  if (path === "/api/admin/inquiries" && method === "GET") {
    const auth = await requireAuth(request, env, { allowedRoles: ["super_admin", "senior_editor"] });
    if (!auth.ok) return auth.response;
    const status = (url.searchParams.get("status") || "").trim();
    const res = ["unread", "read", "resolved"].includes(status)
      ? await env.DB.prepare("SELECT * FROM inquiries WHERE status = ? ORDER BY created_at DESC LIMIT 200")
          .bind(status)
          .all()
      : await env.DB.prepare("SELECT * FROM inquiries ORDER BY created_at DESC LIMIT 200").all();
    return jsonOk({ inquiries: res.results || [] });
  }

  const inqMatch = path.match(/^\/api\/admin\/inquiries\/([^/]+)$/);
  if (inqMatch && method === "PATCH") {
    const auth = await requireAuth(request, env, { allowedRoles: ["super_admin", "senior_editor"] });
    if (!auth.ok) return auth.response;
    const id = decodeURIComponent(inqMatch[1]);
    const existing = await env.DB.prepare("SELECT id FROM inquiries WHERE id = ?").bind(id).first();
    if (!existing) return jsonError(404, "NOT_FOUND", "Inquiry not found.");

    const parsed = await readJsonBody(request, 1024);
    if (!parsed.ok) return parsed.response;
    rejectUnknownFields(parsed.data, ["status"]);
    const status = asEnum(parsed.data.status, "status", ["unread", "read", "resolved"]);

    await env.DB.prepare("UPDATE inquiries SET status = ?, updated_at = ? WHERE id = ?")
      .bind(status, new Date().toISOString(), id)
      .run();

    const ipHash = await hashIp(getClientIp(request), env.SESSION_SECRET);
    await writeAuditLog(env.DB, {
      actor: auth.user,
      action: "inquiry.update",
      targetType: "inquiry",
      targetId: id,
      details: { status },
      ipHash
    });
    return jsonOk({ updated: true });
  }

  if (inqMatch && method === "DELETE") {
    const auth = await requireAuth(request, env, { allowedRoles: ["super_admin"] });
    if (!auth.ok) return auth.response;
    const id = decodeURIComponent(inqMatch[1]);
    const existing = await env.DB.prepare("SELECT id FROM inquiries WHERE id = ?").bind(id).first();
    if (!existing) return jsonError(404, "NOT_FOUND", "Inquiry not found.");

    await env.DB.prepare("DELETE FROM inquiries WHERE id = ?").bind(id).run();
    const ipHash = await hashIp(getClientIp(request), env.SESSION_SECRET);
    await writeAuditLog(env.DB, {
      actor: auth.user,
      action: "inquiry.delete",
      targetType: "inquiry",
      targetId: id,
      ipHash
    });
    return jsonOk({ deleted: true });
  }

  // ---- USERS, SETTINGS, & AUDIT LOG (SUPER ADMIN ONLY) ----
  if (path === "/api/admin/users" && method === "GET") {
    const auth = await requireAuth(request, env, { allowedRoles: ["super_admin"] });
    if (!auth.ok) return auth.response;
    const res = await env.DB.prepare(
      `SELECT id, username, display_name, role, is_active, must_change_password, last_login_at, created_at
       FROM admin_users ORDER BY role ASC, created_at DESC LIMIT 100`
    ).all();
    return jsonOk({ users: res.results || [] });
  }

  if (path === "/api/admin/users" && method === "POST") {
    const auth = await requireAuth(request, env, { allowedRoles: ["super_admin"] });
    if (!auth.ok) return auth.response;

    const parsed = await readJsonBody(request, 4096);
    if (!parsed.ok) return parsed.response;
    rejectUnknownFields(parsed.data, ["username", "displayName", "role", "tempPassword"]);

    const username = asString(parsed.data.username, "username", { min: 3, max: 50 }).toLowerCase();
    if (!/^[a-z0-9._-]+$/.test(username)) {
      throw new ValidationError({ username: "Username may only use letters, numbers, dot, underscore, hyphen." });
    }
    const displayName = asString(parsed.data.displayName, "displayName", { min: 2, max: 100 });
    const role = asEnum(parsed.data.role, "role", ["senior_editor", "super_admin"]);
    const tempPassword = asString(parsed.data.tempPassword, "tempPassword", { min: 12, max: 128 });

    const dup = await env.DB.prepare("SELECT id FROM admin_users WHERE username = ?").bind(username).first();
    if (dup) throw new ValidationError({ username: "Username already exists." });

    const passwordHash = await hashPassword(tempPassword);
    const id = crypto.randomUUID();
    await env.DB.prepare(
      `INSERT INTO admin_users (id, username, display_name, role, password_hash, is_active, must_change_password)
       VALUES (?, ?, ?, ?, ?, 1, 1)`
    )
      .bind(id, username, displayName, role, passwordHash)
      .run();

    const ipHash = await hashIp(getClientIp(request), env.SESSION_SECRET);
    await writeAuditLog(env.DB, {
      actor: auth.user,
      action: "user.create",
      targetType: "admin_user",
      targetId: id,
      details: { username, role },
      ipHash
    });
    return jsonOk({ id }, 201);
  }

  const userLogoutMatch = path.match(/^\/api\/admin\/users\/([^/]+)\/logout-everywhere$/);
  if (userLogoutMatch && method === "POST") {
    const auth = await requireAuth(request, env, { allowedRoles: ["super_admin"] });
    if (!auth.ok) return auth.response;
    const id = decodeURIComponent(userLogoutMatch[1]);
    const target = await env.DB.prepare("SELECT id, username FROM admin_users WHERE id = ?").bind(id).first();
    if (!target) return jsonError(404, "NOT_FOUND", "User not found.");

    await env.DB.batch([
      env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(id),
      env.DB.prepare("UPDATE admin_users SET token_version = token_version + 1, updated_at = ? WHERE id = ?")
        .bind(new Date().toISOString(), id)
    ]);

    const ipHash = await hashIp(getClientIp(request), env.SESSION_SECRET);
    await writeAuditLog(env.DB, {
      actor: auth.user,
      action: "user.logout_everywhere",
      targetType: "admin_user",
      targetId: id,
      details: { username: target.username },
      ipHash
    });
    return jsonOk({ revoked: true });
  }

  const userMatch = path.match(/^\/api\/admin\/users\/([^/]+)$/);
  if (userMatch && method === "PATCH") {
    const auth = await requireAuth(request, env, { allowedRoles: ["super_admin"] });
    if (!auth.ok) return auth.response;
    const id = decodeURIComponent(userMatch[1]);
    const existing = await env.DB.prepare("SELECT * FROM admin_users WHERE id = ?").bind(id).first();
    if (!existing) return jsonError(404, "NOT_FOUND", "User not found.");

    const parsed = await readJsonBody(request, 4096);
    if (!parsed.ok) return parsed.response;
    rejectUnknownFields(parsed.data, ["displayName", "role", "isActive", "resetPassword"]);

    const displayName =
      parsed.data.displayName !== undefined
        ? asString(parsed.data.displayName, "displayName", { min: 2, max: 100 })
        : existing.display_name;
    const role =
      parsed.data.role !== undefined
        ? asEnum(parsed.data.role, "role", ["senior_editor", "super_admin"])
        : existing.role;
    const isActive =
      parsed.data.isActive !== undefined ? asBoolFlag(parsed.data.isActive, "isActive") : existing.is_active;

    if (id === auth.user.id && isActive === 0) {
      return jsonError(400, "CANNOT_DEACTIVATE_SELF", "You cannot deactivate your own active account.");
    }
    if (id === auth.user.id && role !== "super_admin") {
      return jsonError(400, "CANNOT_DEMOTE_SELF", "You cannot remove your own Super Admin role.");
    }

    const nowIso = new Date().toISOString();
    const statements = [];
    let passwordReset = false;

    if (parsed.data.resetPassword !== undefined && parsed.data.resetPassword !== "") {
      const nextPass = asString(parsed.data.resetPassword, "resetPassword", { min: 12, max: 128 });
      const nextHash = await hashPassword(nextPass);
      passwordReset = true;
      statements.push(
        env.DB.prepare(
          `UPDATE admin_users
           SET display_name = ?, role = ?, is_active = ?, password_hash = ?,
               must_change_password = 1, token_version = token_version + 1, updated_at = ?
           WHERE id = ?`
        ).bind(displayName, role, isActive, nextHash, nowIso, id)
      );
      statements.push(env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(id));
    } else {
      statements.push(
        env.DB.prepare(
          `UPDATE admin_users SET display_name = ?, role = ?, is_active = ?, updated_at = ? WHERE id = ?`
        ).bind(displayName, role, isActive, nowIso, id)
      );
      if (isActive === 0) {
        statements.push(env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(id));
      }
    }

    await env.DB.batch(statements);
    const ipHash = await hashIp(getClientIp(request), env.SESSION_SECRET);
    await writeAuditLog(env.DB, {
      actor: auth.user,
      action: "user.update",
      targetType: "admin_user",
      targetId: id,
      details: { username: existing.username, role, isActive, passwordReset },
      ipHash
    });
    return jsonOk({ updated: true });
  }

  if (path === "/api/admin/settings" && method === "GET") {
    const auth = await requireAuth(request, env, { allowedRoles: ["super_admin"] });
    if (!auth.ok) return auth.response;
    const rows = await env.DB.prepare("SELECT id, value FROM settings LIMIT 30").all();
    const settings = {};
    for (const r of rows.results || []) settings[r.id] = r.value;
    return jsonOk({ settings });
  }

  if (path === "/api/admin/settings" && method === "PATCH") {
    const auth = await requireAuth(request, env, { allowedRoles: ["super_admin"] });
    if (!auth.ok) return auth.response;
    const parsed = await readJsonBody(request, 4096);
    if (!parsed.ok) return parsed.response;
    rejectUnknownFields(parsed.data, [
      "site_name",
      "college_name",
      "dept_name",
      "dept_email",
      "takedown_email",
      "timezone"
    ]);

    const updates = [];
    const nowIso = new Date().toISOString();
    if (parsed.data.site_name !== undefined) {
      updates.push(["site_name", asString(parsed.data.site_name, "site_name", { min: 2, max: 80 })]);
    }
    if (parsed.data.college_name !== undefined) {
      updates.push(["college_name", asString(parsed.data.college_name, "college_name", { min: 2, max: 160 })]);
    }
    if (parsed.data.dept_name !== undefined) {
      updates.push(["dept_name", asString(parsed.data.dept_name, "dept_name", { min: 2, max: 160 })]);
    }
    if (parsed.data.dept_email !== undefined) {
      updates.push(["dept_email", asEmail(parsed.data.dept_email, "dept_email")]);
    }
    if (parsed.data.takedown_email !== undefined) {
      updates.push(["takedown_email", asEmail(parsed.data.takedown_email, "takedown_email")]);
    }
    if (parsed.data.timezone !== undefined) {
      const tz = validateTimezone(asString(parsed.data.timezone, "timezone", { min: 2, max: 64 }));
      updates.push(["timezone", tz]);
    }

    if (updates.length > 0) {
      await env.DB.batch(
        updates.map(([k, v]) =>
          env.DB.prepare(
            `INSERT INTO settings (id, value, updated_at) VALUES (?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
          ).bind(k, v, nowIso)
        )
      );
      const ipHash = await hashIp(getClientIp(request), env.SESSION_SECRET);
      await writeAuditLog(env.DB, {
        actor: auth.user,
        action: "settings.update",
        targetType: "settings",
        targetId: "global",
        details: { keys: updates.map(([k]) => k) },
        ipHash
      });
      await purgePublicCaches();
    }
    return jsonOk({ updated: true });
  }

  if (path === "/api/admin/audit" && method === "GET") {
    const auth = await requireAuth(request, env, { allowedRoles: ["super_admin"] });
    if (!auth.ok) return auth.response;
    const res = await env.DB.prepare(
      `SELECT id, actor_username, action, target_type, target_id, details_json, ip_hash, created_at
       FROM audit_log ORDER BY created_at DESC LIMIT 100`
    ).all();
    return jsonOk({ logs: res.results || [] });
  }

  return jsonError(404, "NOT_FOUND", "Admin route not found.");
}
