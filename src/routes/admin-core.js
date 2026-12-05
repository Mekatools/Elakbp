import { getClientIp, hashIp, jsonError, jsonOk, readJsonBody, verifyCsrf } from "../lib/http.js";
import {
  asBoolFlag,
  asEnum,
  asHttpsUrl,
  asInt,
  asIsoUtc,
  asString,
  rejectUnknownFields,
  ValidationError
} from "../lib/validate.js";
import { requireAuth } from "../lib/auth.js";
import { writeAuditLog } from "../lib/audit.js";
import { purgePublicCaches } from "../lib/cache.js";

function normalizeSlug(raw) {
  const slug = asString(raw, "slug", { min: 2, max: 80 }).toLowerCase();
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    throw new ValidationError({
      slug: "Slug may only contain lowercase letters, numbers, and hyphens."
    });
  }
  return slug;
}

function validateEventFields(data) {
  rejectUnknownFields(data, [
    "festId",
    "title",
    "category",
    "summary",
    "rules",
    "prizes",
    "registrationMode",
    "registrationUrl",
    "capacity",
    "registrationDeadline",
    "isTeamEvent",
    "teamSizeMin",
    "teamSizeMax",
    "isPublished",
    "sortOrder"
  ]);

  const festId = asString(data.festId, "festId", { min: 1, max: 64 });
  const title = asString(data.title, "title", { min: 2, max: 120 });
  const category = asEnum(data.category, "category", ["cultural", "technical", "sports", "workshops"]);
  const summary = asString(data.summary, "summary", { required: false, max: 300 });
  const rules = asString(data.rules, "rules", { required: false, max: 8000, multiline: true });
  const prizes = asString(data.prizes, "prizes", { required: false, max: 500 });
  const registrationMode = asEnum(data.registrationMode, "registrationMode", ["none", "link", "onsite"], {
    defaultValue: "none"
  });
  const registrationUrl = asHttpsUrl(data.registrationUrl, "registrationUrl", {
    required: registrationMode === "link"
  });
  const capacity = asInt(data.capacity, "capacity", { required: false, min: 1, max: 100000 });
  const registrationDeadline = asIsoUtc(data.registrationDeadline, "registrationDeadline", {
    required: false
  });
  const isTeamEvent = asBoolFlag(data.isTeamEvent, "isTeamEvent", { defaultValue: 0 });
  const teamSizeMin = asInt(data.teamSizeMin, "teamSizeMin", {
    required: false,
    min: 1,
    max: 100,
    defaultValue: 1
  });
  const teamSizeMax = asInt(data.teamSizeMax, "teamSizeMax", {
    required: false,
    min: 1,
    max: 100,
    defaultValue: 1
  });
  if (teamSizeMax < teamSizeMin) {
    throw new ValidationError({ teamSizeMax: "Maximum team size cannot be smaller than minimum." });
  }
  const isPublished = asBoolFlag(data.isPublished, "isPublished", { defaultValue: 1 });
  const sortOrder = asInt(data.sortOrder, "sortOrder", {
    required: false,
    min: -10000,
    max: 10000,
    defaultValue: 0
  });

  return {
    festId,
    title,
    category,
    summary,
    rules,
    prizes,
    registrationMode,
    registrationUrl: registrationMode === "link" ? registrationUrl : null,
    capacity,
    registrationDeadline,
    isTeamEvent,
    teamSizeMin,
    teamSizeMax,
    isPublished,
    sortOrder
  };
}

export async function handleAdminCoreRoutes(request, env, url) {
  const path = url.pathname;
  const method = request.method.toUpperCase();

  if (method !== "GET") {
    const csrf = verifyCsrf(request);
    if (!csrf.ok) return csrf.response;
  }

  // ---- FESTS ----
  if (path === "/api/admin/fests" && method === "GET") {
    const auth = await requireAuth(request, env, { allowedRoles: ["super_admin", "senior_editor"] });
    if (!auth.ok) return auth.response;

    const rows = await env.DB.prepare(
      `SELECT id, slug, title, tagline, description, venue, starts_at, ends_at,
              poster_key, poster_width, poster_height, registration_status, status, is_active,
              created_at, updated_at
       FROM fests
       ORDER BY is_active DESC, starts_at DESC, created_at DESC
       LIMIT 50`
    ).all();
    return jsonOk({ fests: rows.results || [] });
  }

  if (path === "/api/admin/fests" && method === "POST") {
    const auth = await requireAuth(request, env, { allowedRoles: ["super_admin"] });
    if (!auth.ok) return auth.response;

    const parsed = await readJsonBody(request, 16384);
    if (!parsed.ok) return parsed.response;

    rejectUnknownFields(parsed.data, [
      "slug",
      "title",
      "tagline",
      "description",
      "venue",
      "startsAt",
      "endsAt",
      "registrationStatus",
      "status"
    ]);

    const slug = normalizeSlug(parsed.data.slug);
    const title = asString(parsed.data.title, "title", { min: 2, max: 120 });
    const tagline = asString(parsed.data.tagline, "tagline", { required: false, max: 200 });
    const description = asString(parsed.data.description, "description", {
      required: false,
      max: 2000,
      multiline: true
    });
    const venue = asString(parsed.data.venue, "venue", { required: false, max: 160 });
    const startsAt = asIsoUtc(parsed.data.startsAt, "startsAt", { required: false });
    const endsAt = asIsoUtc(parsed.data.endsAt, "endsAt", { required: false });
    if (startsAt && endsAt && endsAt <= startsAt) {
      throw new ValidationError({ endsAt: "End date must be after start date." });
    }
    const registrationStatus = asEnum(
      parsed.data.registrationStatus,
      "registrationStatus",
      ["open", "coming_soon", "closed"],
      { defaultValue: "coming_soon" }
    );
    const status = asEnum(parsed.data.status, "status", ["draft", "published", "archived"], {
      defaultValue: "draft"
    });

    const dup = await env.DB.prepare("SELECT id FROM fests WHERE slug = ?").bind(slug).first();
    if (dup) {
      throw new ValidationError({ slug: "A fest with this slug already exists." });
    }

    const id = `fest-${crypto.randomUUID().slice(0, 12)}`;
    await env.DB.prepare(
      `INSERT INTO fests (id, slug, title, tagline, description, venue, starts_at, ends_at, registration_status, status, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
    )
      .bind(id, slug, title, tagline, description, venue, startsAt, endsAt, registrationStatus, status)
      .run();

    const ipHash = await hashIp(getClientIp(request), env.SESSION_SECRET);
    await writeAuditLog(env.DB, {
      actor: auth.user,
      action: "fest.create",
      targetType: "fest",
      targetId: id,
      details: { slug, title, status },
      ipHash
    });
    await purgePublicCaches();

    return jsonOk({ id }, 201);
  }

  const festActionMatch = path.match(/^\/api\/admin\/fests\/([^/]+)\/set-live$/);
  if (festActionMatch && method === "POST") {
    const auth = await requireAuth(request, env, { allowedRoles: ["super_admin"] });
    if (!auth.ok) return auth.response;

    const targetId = decodeURIComponent(festActionMatch[1]);
    const target = await env.DB.prepare("SELECT id, title, status, is_active FROM fests WHERE id = ?")
      .bind(targetId)
      .first();
    if (!target) return jsonError(404, "NOT_FOUND", "Fest not found.");
    if (target.status !== "published") {
      return jsonError(400, "FEST_NOT_PUBLISHED", "Only a published fest can be set as Live.");
    }
    if (Number(target.is_active) === 1) {
      return jsonOk({ changed: false, activeFestId: target.id });
    }

    const prevActive = await env.DB.prepare(
      "SELECT id, title, ends_at FROM fests WHERE is_active = 1 AND id != ?"
    )
      .bind(targetId)
      .first();

    const nowIso = new Date().toISOString();
    const statements = [];
    let prevAction = "none";

    if (prevActive) {
      const hasEnded = prevActive.ends_at && prevActive.ends_at < nowIso;
      prevAction = hasEnded ? "archived" : "kept_published";
      if (hasEnded) {
        statements.push(
          env.DB.prepare(
            "UPDATE fests SET is_active = 0, status = 'archived', updated_at = ? WHERE id = ?"
          ).bind(nowIso, prevActive.id)
        );
      } else {
        statements.push(
          env.DB.prepare("UPDATE fests SET is_active = 0, updated_at = ? WHERE id = ?").bind(
            nowIso,
            prevActive.id
          )
        );
      }
    }

    statements.push(
      env.DB.prepare("UPDATE fests SET is_active = 1, updated_at = ? WHERE id = ?").bind(
        nowIso,
        targetId
      )
    );

    await env.DB.batch(statements);

    const ipHash = await hashIp(getClientIp(request), env.SESSION_SECRET);
    await writeAuditLog(env.DB, {
      actor: auth.user,
      action: "fest.set_live",
      targetType: "fest",
      targetId,
      details: {
        newLiveTitle: target.title,
        previousLiveId: prevActive?.id || null,
        previousLiveAction: prevAction
      },
      ipHash
    });
    await purgePublicCaches();

    return jsonOk({
      changed: true,
      activeFestId: targetId,
      previousLiveAction: prevAction
    });
  }

  const festIdMatch = path.match(/^\/api\/admin\/fests\/([^/]+)$/);
  if (festIdMatch && method === "PATCH") {
    const auth = await requireAuth(request, env, { allowedRoles: ["super_admin"] });
    if (!auth.ok) return auth.response;

    const id = decodeURIComponent(festIdMatch[1]);
    const existing = await env.DB.prepare("SELECT * FROM fests WHERE id = ?").bind(id).first();
    if (!existing) return jsonError(404, "NOT_FOUND", "Fest not found.");

    const parsed = await readJsonBody(request, 16384);
    if (!parsed.ok) return parsed.response;

    rejectUnknownFields(parsed.data, [
      "slug",
      "title",
      "tagline",
      "description",
      "venue",
      "startsAt",
      "endsAt",
      "registrationStatus",
      "status"
    ]);

    const slug = parsed.data.slug !== undefined ? normalizeSlug(parsed.data.slug) : existing.slug;
    const title = parsed.data.title !== undefined ? asString(parsed.data.title, "title", { min: 2, max: 120 }) : existing.title;
    const tagline = parsed.data.tagline !== undefined ? asString(parsed.data.tagline, "tagline", { required: false, max: 200 }) : existing.tagline;
    const description = parsed.data.description !== undefined ? asString(parsed.data.description, "description", { required: false, max: 2000, multiline: true }) : existing.description;
    const venue = parsed.data.venue !== undefined ? asString(parsed.data.venue, "venue", { required: false, max: 160 }) : existing.venue;
    const startsAt = parsed.data.startsAt !== undefined ? asIsoUtc(parsed.data.startsAt, "startsAt", { required: false }) : existing.starts_at;
    const endsAt = parsed.data.endsAt !== undefined ? asIsoUtc(parsed.data.endsAt, "endsAt", { required: false }) : existing.ends_at;
    if (startsAt && endsAt && endsAt <= startsAt) {
      throw new ValidationError({ endsAt: "End date must be after start date." });
    }
    const registrationStatus =
      parsed.data.registrationStatus !== undefined
        ? asEnum(parsed.data.registrationStatus, "registrationStatus", ["open", "coming_soon", "closed"])
        : existing.registration_status;
    const status =
      parsed.data.status !== undefined
        ? asEnum(parsed.data.status, "status", ["draft", "published", "archived"])
        : existing.status;

    if (Number(existing.is_active) === 1 && status !== "published") {
      return jsonError(
        400,
        "ACTIVE_FEST_STATUS",
        "The currently Live Fest must remain published. Set another fest live first."
      );
    }

    if (slug !== existing.slug) {
      const dup = await env.DB.prepare("SELECT id FROM fests WHERE slug = ? AND id != ?")
        .bind(slug, id)
        .first();
      if (dup) throw new ValidationError({ slug: "Another fest already uses this slug." });
    }

    await env.DB.prepare(
      `UPDATE fests
       SET slug = ?, title = ?, tagline = ?, description = ?, venue = ?,
           starts_at = ?, ends_at = ?, registration_status = ?, status = ?, updated_at = ?
       WHERE id = ?`
    )
      .bind(
        slug,
        title,
        tagline,
        description,
        venue,
        startsAt,
        endsAt,
        registrationStatus,
        status,
        new Date().toISOString(),
        id
      )
      .run();

    const ipHash = await hashIp(getClientIp(request), env.SESSION_SECRET);
    await writeAuditLog(env.DB, {
      actor: auth.user,
      action: "fest.update",
      targetType: "fest",
      targetId: id,
      details: { title, status, registrationStatus },
      ipHash
    });
    await purgePublicCaches();

    return jsonOk({ updated: true });
  }

  if (festIdMatch && method === "DELETE") {
    const auth = await requireAuth(request, env, { allowedRoles: ["super_admin"] });
    if (!auth.ok) return auth.response;

    const id = decodeURIComponent(festIdMatch[1]);
    const existing = await env.DB.prepare("SELECT id, title, is_active, poster_key FROM fests WHERE id = ?")
      .bind(id)
      .first();
    if (!existing) return jsonError(404, "NOT_FOUND", "Fest not found.");
    if (Number(existing.is_active) === 1) {
      return jsonError(400, "CANNOT_DELETE_LIVE_FEST", "Cannot delete the currently Live Fest.");
    }

    const parsed = await readJsonBody(request, 2048);
    if (!parsed.ok) return parsed.response;
    rejectUnknownFields(parsed.data, ["confirmTitle"]);
    const confirmTitle = asString(parsed.data.confirmTitle, "confirmTitle", { min: 1, max: 120 });
    if (confirmTitle !== existing.title) {
      return jsonError(400, "CONFIRMATION_MISMATCH", "Typed fest name does not match.");
    }

    const [photosRes, docsRes] = await Promise.all([
      env.DB.prepare("SELECT image_key, thumb_key FROM gallery_photos WHERE fest_id = ?").bind(id).all(),
      env.DB.prepare("SELECT file_key FROM documents WHERE fest_id = ?").bind(id).all()
    ]);

    const mediaKeys = [];
    if (existing.poster_key) mediaKeys.push(existing.poster_key);
    for (const p of photosRes.results || []) {
      if (p.image_key) mediaKeys.push(p.image_key);
      if (p.thumb_key) mediaKeys.push(p.thumb_key);
    }
    for (const d of docsRes.results || []) {
      if (d.file_key) mediaKeys.push(d.file_key);
    }

    await env.DB.prepare("DELETE FROM fests WHERE id = ?").bind(id).run();

    if (env.MEDIA && mediaKeys.length > 0) {
      await Promise.allSettled(mediaKeys.map((k) => env.MEDIA.delete(k)));
    }

    const ipHash = await hashIp(getClientIp(request), env.SESSION_SECRET);
    await writeAuditLog(env.DB, {
      actor: auth.user,
      action: "fest.delete",
      targetType: "fest",
      targetId: id,
      details: { title: existing.title, deletedMediaCount: mediaKeys.length },
      ipHash
    });
    await purgePublicCaches();

    return jsonOk({ deleted: true });
  }

  // ---- EVENTS & SLOTS ----
  if (path === "/api/admin/events" && method === "GET") {
    const auth = await requireAuth(request, env, { allowedRoles: ["super_admin", "senior_editor"] });
    if (!auth.ok) return auth.response;

    const festId = (url.searchParams.get("festId") || "").trim();
    const eventsSql = festId
      ? `SELECT e.*, COALESCE(rc.cnt, 0) AS registered_count
         FROM events e
         LEFT JOIN (SELECT event_id, COUNT(*) AS cnt FROM registrations WHERE status = 'confirmed' GROUP BY event_id) rc
           ON rc.event_id = e.id
         WHERE e.fest_id = ?
         ORDER BY e.sort_order ASC, e.title ASC LIMIT 100`
      : `SELECT e.*, COALESCE(rc.cnt, 0) AS registered_count
         FROM events e
         LEFT JOIN (SELECT event_id, COUNT(*) AS cnt FROM registrations WHERE status = 'confirmed' GROUP BY event_id) rc
           ON rc.event_id = e.id
         ORDER BY e.created_at DESC LIMIT 100`;

    const slotsSql = festId
      ? "SELECT * FROM event_slots WHERE fest_id = ? ORDER BY starts_at ASC LIMIT 300"
      : "SELECT * FROM event_slots ORDER BY starts_at ASC LIMIT 300";

    const [eventsRes, slotsRes] = await Promise.all([
      festId ? env.DB.prepare(eventsSql).bind(festId).all() : env.DB.prepare(eventsSql).all(),
      festId ? env.DB.prepare(slotsSql).bind(festId).all() : env.DB.prepare(slotsSql).all()
    ]);

    const slotsByEvent = new Map();
    for (const s of slotsRes.results || []) {
      if (!slotsByEvent.has(s.event_id)) slotsByEvent.set(s.event_id, []);
      slotsByEvent.get(s.event_id).push(s);
    }

    const events = (eventsRes.results || []).map((ev) => ({
      ...ev,
      slots: slotsByEvent.get(ev.id) || []
    }));
    return jsonOk({ events });
  }

  if (path === "/api/admin/events" && method === "POST") {
    const auth = await requireAuth(request, env, { allowedRoles: ["super_admin", "senior_editor"] });
    if (!auth.ok) return auth.response;

    const parsed = await readJsonBody(request, 24576);
    if (!parsed.ok) return parsed.response;

    const ev = validateEventFields(parsed.data);
    const fest = await env.DB.prepare("SELECT id FROM fests WHERE id = ?").bind(ev.festId).first();
    if (!fest) throw new ValidationError({ festId: "Selected fest does not exist." });

    const id = `evt-${crypto.randomUUID().slice(0, 12)}`;
    await env.DB.prepare(
      `INSERT INTO events (
         id, fest_id, title, category, summary, rules, prizes,
         registration_mode, registration_url, capacity, registration_deadline,
         is_team_event, team_size_min, team_size_max, is_published, sort_order
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        id,
        ev.festId,
        ev.title,
        ev.category,
        ev.summary,
        ev.rules,
        ev.prizes,
        ev.registrationMode,
        ev.registrationUrl,
        ev.capacity,
        ev.registrationDeadline,
        ev.isTeamEvent,
        ev.teamSizeMin,
        ev.teamSizeMax,
        ev.isPublished,
        ev.sortOrder
      )
      .run();

    const ipHash = await hashIp(getClientIp(request), env.SESSION_SECRET);
    await writeAuditLog(env.DB, {
      actor: auth.user,
      action: "event.create",
      targetType: "event",
      targetId: id,
      details: { festId: ev.festId, title: ev.title },
      ipHash
    });
    await purgePublicCaches();

    return jsonOk({ id }, 201);
  }

  const eventSlotsMatch = path.match(/^\/api\/admin\/events\/([^/]+)\/slots$/);
  if (eventSlotsMatch && method === "POST") {
    const auth = await requireAuth(request, env, { allowedRoles: ["super_admin", "senior_editor"] });
    if (!auth.ok) return auth.response;

    const eventId = decodeURIComponent(eventSlotsMatch[1]);
    const ev = await env.DB.prepare("SELECT id, fest_id, title FROM events WHERE id = ?")
      .bind(eventId)
      .first();
    if (!ev) return jsonError(404, "NOT_FOUND", "Event not found.");

    const parsed = await readJsonBody(request, 4096);
    if (!parsed.ok) return parsed.response;
    rejectUnknownFields(parsed.data, ["dayNumber", "dayLabel", "venue", "startsAt", "endsAt"]);

    const dayNumber = asInt(parsed.data.dayNumber, "dayNumber", { required: true, min: 1, max: 30 });
    const dayLabel = asString(parsed.data.dayLabel, "dayLabel", { required: false, max: 60 });
    const venue = asString(parsed.data.venue, "venue", { min: 1, max: 160 });
    const startsAt = asIsoUtc(parsed.data.startsAt, "startsAt", { required: true });
    const endsAt = asIsoUtc(parsed.data.endsAt, "endsAt", { required: true });
    if (endsAt <= startsAt) {
      throw new ValidationError({ endsAt: "Slot end time must be after start time." });
    }

    const id = `slot-${crypto.randomUUID().slice(0, 12)}`;
    await env.DB.prepare(
      `INSERT INTO event_slots (id, event_id, fest_id, day_number, day_label, venue, starts_at, ends_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(id, ev.id, ev.fest_id, dayNumber, dayLabel, venue, startsAt, endsAt)
      .run();

    const ipHash = await hashIp(getClientIp(request), env.SESSION_SECRET);
    await writeAuditLog(env.DB, {
      actor: auth.user,
      action: "slot.create",
      targetType: "event_slot",
      targetId: id,
      details: { eventId: ev.id, dayNumber, venue },
      ipHash
    });
    await purgePublicCaches();

    return jsonOk({ id }, 201);
  }

  const eventIdMatch = path.match(/^\/api\/admin\/events\/([^/]+)$/);
  if (eventIdMatch && method === "PATCH") {
    const auth = await requireAuth(request, env, { allowedRoles: ["super_admin", "senior_editor"] });
    if (!auth.ok) return auth.response;

    const id = decodeURIComponent(eventIdMatch[1]);
    const existing = await env.DB.prepare("SELECT * FROM events WHERE id = ?").bind(id).first();
    if (!existing) return jsonError(404, "NOT_FOUND", "Event not found.");

    const parsed = await readJsonBody(request, 24576);
    if (!parsed.ok) return parsed.response;

    const merged = {
      festId: parsed.data.festId ?? existing.fest_id,
      title: parsed.data.title ?? existing.title,
      category: parsed.data.category ?? existing.category,
      summary: parsed.data.summary ?? existing.summary,
      rules: parsed.data.rules ?? existing.rules,
      prizes: parsed.data.prizes ?? existing.prizes,
      registrationMode: parsed.data.registrationMode ?? existing.registration_mode,
      registrationUrl:
        parsed.data.registrationUrl !== undefined
          ? parsed.data.registrationUrl
          : existing.registration_url,
      capacity: parsed.data.capacity !== undefined ? parsed.data.capacity : existing.capacity,
      registrationDeadline:
        parsed.data.registrationDeadline !== undefined
          ? parsed.data.registrationDeadline
          : existing.registration_deadline,
      isTeamEvent: parsed.data.isTeamEvent ?? existing.is_team_event,
      teamSizeMin: parsed.data.teamSizeMin ?? existing.team_size_min,
      teamSizeMax: parsed.data.teamSizeMax ?? existing.team_size_max,
      isPublished: parsed.data.isPublished ?? existing.is_published,
      sortOrder: parsed.data.sortOrder ?? existing.sort_order
    };
    const ev = validateEventFields(merged);

    await env.DB.prepare(
      `UPDATE events
       SET title = ?, category = ?, summary = ?, rules = ?, prizes = ?,
           registration_mode = ?, registration_url = ?, capacity = ?, registration_deadline = ?,
           is_team_event = ?, team_size_min = ?, team_size_max = ?, is_published = ?, sort_order = ?, updated_at = ?
       WHERE id = ?`
    )
      .bind(
        ev.title,
        ev.category,
        ev.summary,
        ev.rules,
        ev.prizes,
        ev.registrationMode,
        ev.registrationUrl,
        ev.capacity,
        ev.registrationDeadline,
        ev.isTeamEvent,
        ev.teamSizeMin,
        ev.teamSizeMax,
        ev.isPublished,
        ev.sortOrder,
        new Date().toISOString(),
        id
      )
      .run();

    const ipHash = await hashIp(getClientIp(request), env.SESSION_SECRET);
    await writeAuditLog(env.DB, {
      actor: auth.user,
      action: "event.update",
      targetType: "event",
      targetId: id,
      details: { title: ev.title, isPublished: ev.isPublished },
      ipHash
    });
    await purgePublicCaches();

    return jsonOk({ updated: true });
  }

  if (eventIdMatch && method === "DELETE") {
    const auth = await requireAuth(request, env, { allowedRoles: ["super_admin"] });
    if (!auth.ok) return auth.response;

    const id = decodeURIComponent(eventIdMatch[1]);
    const existing = await env.DB.prepare("SELECT id, title FROM events WHERE id = ?").bind(id).first();
    if (!existing) return jsonError(404, "NOT_FOUND", "Event not found.");

    await env.DB.prepare("DELETE FROM events WHERE id = ?").bind(id).run();
    const ipHash = await hashIp(getClientIp(request), env.SESSION_SECRET);
    await writeAuditLog(env.DB, {
      actor: auth.user,
      action: "event.delete",
      targetType: "event",
      targetId: id,
      details: { title: existing.title },
      ipHash
    });
    await purgePublicCaches();
    return jsonOk({ deleted: true });
  }

  const slotIdMatch = path.match(/^\/api\/admin\/slots\/([^/]+)$/);
  if (slotIdMatch && method === "PATCH") {
    const auth = await requireAuth(request, env, { allowedRoles: ["super_admin", "senior_editor"] });
    if (!auth.ok) return auth.response;

    const id = decodeURIComponent(slotIdMatch[1]);
    const existing = await env.DB.prepare("SELECT * FROM event_slots WHERE id = ?").bind(id).first();
    if (!existing) return jsonError(404, "NOT_FOUND", "Schedule slot not found.");

    const parsed = await readJsonBody(request, 4096);
    if (!parsed.ok) return parsed.response;
    rejectUnknownFields(parsed.data, ["dayNumber", "dayLabel", "venue", "startsAt", "endsAt"]);

    const dayNumber =
      parsed.data.dayNumber !== undefined
        ? asInt(parsed.data.dayNumber, "dayNumber", { required: true, min: 1, max: 30 })
        : existing.day_number;
    const dayLabel =
      parsed.data.dayLabel !== undefined
        ? asString(parsed.data.dayLabel, "dayLabel", { required: false, max: 60 })
        : existing.day_label;
    const venue =
      parsed.data.venue !== undefined
        ? asString(parsed.data.venue, "venue", { min: 1, max: 160 })
        : existing.venue;
    const startsAt =
      parsed.data.startsAt !== undefined
        ? asIsoUtc(parsed.data.startsAt, "startsAt", { required: true })
        : existing.starts_at;
    const endsAt =
      parsed.data.endsAt !== undefined
        ? asIsoUtc(parsed.data.endsAt, "endsAt", { required: true })
        : existing.ends_at;
    if (endsAt <= startsAt) {
      throw new ValidationError({ endsAt: "Slot end time must be after start time." });
    }

    await env.DB.prepare(
      `UPDATE event_slots SET day_number = ?, day_label = ?, venue = ?, starts_at = ?, ends_at = ?, updated_at = ?
       WHERE id = ?`
    )
      .bind(dayNumber, dayLabel, venue, startsAt, endsAt, new Date().toISOString(), id)
      .run();

    const ipHash = await hashIp(getClientIp(request), env.SESSION_SECRET);
    await writeAuditLog(env.DB, {
      actor: auth.user,
      action: "slot.update",
      targetType: "event_slot",
      targetId: id,
      details: { dayNumber, venue },
      ipHash
    });
    await purgePublicCaches();
    return jsonOk({ updated: true });
  }

  if (slotIdMatch && method === "DELETE") {
    const auth = await requireAuth(request, env, { allowedRoles: ["super_admin"] });
    if (!auth.ok) return auth.response;

    const id = decodeURIComponent(slotIdMatch[1]);
    const existing = await env.DB.prepare("SELECT id, event_id FROM event_slots WHERE id = ?").bind(id).first();
    if (!existing) return jsonError(404, "NOT_FOUND", "Schedule slot not found.");

    await env.DB.prepare("DELETE FROM event_slots WHERE id = ?").bind(id).run();
    const ipHash = await hashIp(getClientIp(request), env.SESSION_SECRET);
    await writeAuditLog(env.DB, {
      actor: auth.user,
      action: "slot.delete",
      targetType: "event_slot",
      targetId: id,
      details: { eventId: existing.event_id },
      ipHash
    });
    await purgePublicCaches();
    return jsonOk({ deleted: true });
  }

  // ---- ANNOUNCEMENTS ----
  if (path === "/api/admin/announcements" && method === "GET") {
    const auth = await requireAuth(request, env, { allowedRoles: ["super_admin", "senior_editor"] });
    if (!auth.ok) return auth.response;

    const rows = await env.DB.prepare(
      `SELECT id, fest_id, message, severity, pinned, starts_at, expires_at, is_published, created_at, updated_at
       FROM announcements
       ORDER BY pinned DESC, starts_at DESC
       LIMIT 100`
    ).all();
    return jsonOk({ announcements: rows.results || [] });
  }

  if (path === "/api/admin/announcements" && method === "POST") {
    const auth = await requireAuth(request, env, { allowedRoles: ["super_admin", "senior_editor"] });
    if (!auth.ok) return auth.response;

    const parsed = await readJsonBody(request, 4096);
    if (!parsed.ok) return parsed.response;

    rejectUnknownFields(parsed.data, [
      "festId",
      "message",
      "severity",
      "pinned",
      "startsAt",
      "expiresAt",
      "isPublished"
    ]);

    const festId = parsed.data.festId ? asString(parsed.data.festId, "festId", { min: 1, max: 64 }) : null;
    const message = asString(parsed.data.message, "message", { min: 2, max: 280 });
    const severity = asEnum(parsed.data.severity, "severity", ["info", "urgent"], {
      defaultValue: "info"
    });
    const pinned = asBoolFlag(parsed.data.pinned, "pinned", { defaultValue: 0 });
    const startsAt = asIsoUtc(parsed.data.startsAt, "startsAt", { required: false }) || new Date().toISOString();
    const expiresAt = asIsoUtc(parsed.data.expiresAt, "expiresAt", { required: false });
    if (expiresAt && expiresAt <= startsAt) {
      throw new ValidationError({ expiresAt: "Expiry must be after start time." });
    }
    const isPublished = asBoolFlag(parsed.data.isPublished, "isPublished", { defaultValue: 1 });

    const id = `ann-${crypto.randomUUID().slice(0, 12)}`;
    await env.DB.prepare(
      `INSERT INTO announcements (id, fest_id, message, severity, pinned, starts_at, expires_at, is_published)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(id, festId, message, severity, pinned, startsAt, expiresAt, isPublished)
      .run();

    const ipHash = await hashIp(getClientIp(request), env.SESSION_SECRET);
    await writeAuditLog(env.DB, {
      actor: auth.user,
      action: "announcement.create",
      targetType: "announcement",
      targetId: id,
      details: { severity, pinned },
      ipHash
    });
    await purgePublicCaches();

    return jsonOk({ id }, 201);
  }

  const annIdMatch = path.match(/^\/api\/admin\/announcements\/([^/]+)$/);
  if (annIdMatch && method === "PATCH") {
    const auth = await requireAuth(request, env, { allowedRoles: ["super_admin", "senior_editor"] });
    if (!auth.ok) return auth.response;

    const id = decodeURIComponent(annIdMatch[1]);
    const existing = await env.DB.prepare("SELECT * FROM announcements WHERE id = ?").bind(id).first();
    if (!existing) return jsonError(404, "NOT_FOUND", "Announcement not found.");

    const parsed = await readJsonBody(request, 4096);
    if (!parsed.ok) return parsed.response;
    rejectUnknownFields(parsed.data, [
      "festId",
      "message",
      "severity",
      "pinned",
      "startsAt",
      "expiresAt",
      "isPublished"
    ]);

    const festId =
      parsed.data.festId !== undefined
        ? parsed.data.festId
          ? asString(parsed.data.festId, "festId", { min: 1, max: 64 })
          : null
        : existing.fest_id;
    const message =
      parsed.data.message !== undefined
        ? asString(parsed.data.message, "message", { min: 2, max: 280 })
        : existing.message;
    const severity =
      parsed.data.severity !== undefined
        ? asEnum(parsed.data.severity, "severity", ["info", "urgent"])
        : existing.severity;
    const pinned =
      parsed.data.pinned !== undefined ? asBoolFlag(parsed.data.pinned, "pinned") : existing.pinned;
    const startsAt =
      parsed.data.startsAt !== undefined
        ? asIsoUtc(parsed.data.startsAt, "startsAt", { required: true })
        : existing.starts_at;
    const expiresAt =
      parsed.data.expiresAt !== undefined
        ? asIsoUtc(parsed.data.expiresAt, "expiresAt", { required: false })
        : existing.expires_at;
    if (expiresAt && expiresAt <= startsAt) {
      throw new ValidationError({ expiresAt: "Expiry must be after start time." });
    }
    const isPublished =
      parsed.data.isPublished !== undefined
        ? asBoolFlag(parsed.data.isPublished, "isPublished")
        : existing.is_published;

    await env.DB.prepare(
      `UPDATE announcements
       SET fest_id = ?, message = ?, severity = ?, pinned = ?, starts_at = ?, expires_at = ?, is_published = ?, updated_at = ?
       WHERE id = ?`
    )
      .bind(festId, message, severity, pinned, startsAt, expiresAt, isPublished, new Date().toISOString(), id)
      .run();

    const ipHash = await hashIp(getClientIp(request), env.SESSION_SECRET);
    await writeAuditLog(env.DB, {
      actor: auth.user,
      action: "announcement.update",
      targetType: "announcement",
      targetId: id,
      details: { severity, isPublished },
      ipHash
    });
    await purgePublicCaches();

    return jsonOk({ updated: true });
  }

  if (annIdMatch && method === "DELETE") {
    const auth = await requireAuth(request, env, { allowedRoles: ["super_admin"] });
    if (!auth.ok) return auth.response;

    const id = decodeURIComponent(annIdMatch[1]);
    const existing = await env.DB.prepare("SELECT id FROM announcements WHERE id = ?").bind(id).first();
    if (!existing) return jsonError(404, "NOT_FOUND", "Announcement not found.");

    await env.DB.prepare("DELETE FROM announcements WHERE id = ?").bind(id).run();
    const ipHash = await hashIp(getClientIp(request), env.SESSION_SECRET);
    await writeAuditLog(env.DB, {
      actor: auth.user,
      action: "announcement.delete",
      targetType: "announcement",
      targetId: id,
      ipHash
    });
    await purgePublicCaches();
    return jsonOk({ deleted: true });
  }

  return jsonError(404, "NOT_FOUND", "Admin route not found.");
}
