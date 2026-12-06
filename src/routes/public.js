import { jsonError } from "../lib/http.js";
import { cachedPublicJson } from "../lib/cache.js";
import { escapeLike } from "../lib/validate.js";

async function loadSettingsMap(db, env) {
  const rows = await db.prepare("SELECT id, value FROM settings LIMIT 30").all();
  const map = {
    site_name: "Elakbp",
    college_name: "KBP College, Vashi",
    dept_name: "Event & Festival Management Department",
    dept_email: "fest-office@kbpcollegevashi.edu.in",
    takedown_email: "fest-privacy@kbpcollegevashi.edu.in",
    timezone: env.SITE_TIMEZONE || "Asia/Kolkata"
  };
  for (const row of rows.results || []) {
    map[row.id] = row.value;
  }
  return {
    ...map,
    turnstileSiteKey: env.TURNSTILE_SITE_KEY || ""
  };
}

async function resolveTargetFest(db, requestedFestId) {
  if (requestedFestId) {
    return db
      .prepare(
        `SELECT id, slug, title, tagline, description, venue, starts_at, ends_at,
                poster_key, poster_width, poster_height, registration_status, status, is_active
         FROM fests WHERE id = ? AND status != 'draft' LIMIT 1`
      )
      .bind(requestedFestId)
      .first();
  }
  const active = await db
    .prepare(
      `SELECT id, slug, title, tagline, description, venue, starts_at, ends_at,
              poster_key, poster_width, poster_height, registration_status, status, is_active
       FROM fests WHERE is_active = 1 AND status = 'published' LIMIT 1`
    )
    .first();
  if (active) return active;

  return db
    .prepare(
      `SELECT id, slug, title, tagline, description, venue, starts_at, ends_at,
              poster_key, poster_width, poster_height, registration_status, status, is_active
       FROM fests WHERE status = 'published' ORDER BY starts_at DESC LIMIT 1`
    )
    .first();
}

export async function handlePublicRoutes(request, env, ctx, url) {
  if (request.method.toUpperCase() !== "GET") {
    return jsonError(405, "METHOD_NOT_ALLOWED", "Only GET is allowed on this endpoint.");
  }

  const path = url.pathname;

  if (path === "/api/public/overview") {
    return cachedPublicJson(request, ctx, { ttlSeconds: 60 }, async () => {
      const nowIso = new Date().toISOString();
      const [settings, activeFest, festsRes, annRes, councilRes] = await Promise.all([
        loadSettingsMap(env.DB, env),
        env.DB.prepare(
          `SELECT id, slug, title, tagline, description, venue, starts_at, ends_at,
                  poster_key, poster_width, poster_height, registration_status, status, is_active
           FROM fests WHERE is_active = 1 AND status = 'published' LIMIT 1`
        ).first(),
        env.DB.prepare(
          `SELECT id, slug, title, starts_at, ends_at, registration_status, status, is_active
           FROM fests WHERE status = 'published' ORDER BY is_active DESC, starts_at DESC LIMIT 20`
        ).all(),
        env.DB.prepare(
          `SELECT id, fest_id, message, severity, pinned, starts_at, expires_at
           FROM announcements
           WHERE is_published = 1
             AND starts_at <= ?
             AND (expires_at IS NULL OR expires_at > ?)
           ORDER BY pinned DESC, starts_at DESC
           LIMIT 10`
        )
          .bind(nowIso, nowIso)
          .all(),
        env.DB.prepare(
          `SELECT id, name, role, group_type, academic_year, batch_year, quote,
                  portrait_key, portrait_thumb_key, portrait_width, portrait_height
           FROM council_members
           WHERE is_visible = 1
             AND group_type IN ('faculty', 'senior')
             AND academic_year = (
               SELECT academic_year FROM council_members WHERE is_visible = 1
               ORDER BY academic_year DESC LIMIT 1
             )
           ORDER BY CASE group_type WHEN 'faculty' THEN 1 ELSE 2 END, sort_order ASC, name ASC
           LIMIT 12`
        ).all()
      ]);

      let upcomingSlots = [];
      let openEventsCount = 0;

      if (activeFest) {
        const [slotsRes, openCountRow] = await Promise.all([
          env.DB.prepare(
            `SELECT s.id, s.event_id, s.day_number, s.day_label, s.venue, s.starts_at, s.ends_at,
                    e.title AS event_title, e.category
             FROM event_slots s
             JOIN events e ON e.id = s.event_id
             WHERE s.fest_id = ? AND e.is_published = 1 AND s.ends_at >= ?
             ORDER BY s.starts_at ASC
             LIMIT 8`
          )
            .bind(activeFest.id, nowIso)
            .all(),
          activeFest.registration_status === "open"
            ? env.DB.prepare(
                `SELECT COUNT(*) AS cnt FROM events
                 WHERE fest_id = ? AND is_published = 1 AND registration_mode != 'none'
                   AND (registration_deadline IS NULL OR registration_deadline > ?)`
              )
                .bind(activeFest.id, nowIso)
                .first()
            : Promise.resolve({ cnt: 0 })
        ]);
        upcomingSlots = slotsRes.results || [];
        openEventsCount = Number(openCountRow?.cnt || 0);
      }

      return {
        settings,
        activeFest: activeFest || null,
        publishedFests: festsRes.results || [],
        announcements: annRes.results || [],
        tributeCouncil: councilRes.results || [],
        upcomingSlots,
        openEventsCount
      };
    });
  }

  if (path === "/api/public/announcements") {
    return cachedPublicJson(request, ctx, { ttlSeconds: 30 }, async () => {
      const nowIso = new Date().toISOString();
      const annRes = await env.DB.prepare(
        `SELECT id, fest_id, message, severity, pinned, starts_at, expires_at
         FROM announcements
         WHERE is_published = 1
           AND starts_at <= ?
           AND (expires_at IS NULL OR expires_at > ?)
         ORDER BY pinned DESC, starts_at DESC
         LIMIT 10`
      )
        .bind(nowIso, nowIso)
        .all();
      return { announcements: annRes.results || [] };
    });
  }

  if (path === "/api/public/events") {
    return cachedPublicJson(request, ctx, { ttlSeconds: 60 }, async () => {
      const festIdParam = (url.searchParams.get("festId") || "").trim();
      const category = (url.searchParams.get("category") || "").trim();
      const dayParam = url.searchParams.get("day");
      const openOnly = url.searchParams.get("openOnly") === "1";
      const q = (url.searchParams.get("q") || "").trim().slice(0, 60);
      const limit = Math.min(50, Math.max(1, Number(url.searchParams.get("limit")) || 50));

      const [settings, fest, publishedFestsRes] = await Promise.all([
        loadSettingsMap(env.DB, env),
        resolveTargetFest(env.DB, festIdParam),
        env.DB.prepare(
          `SELECT id, slug, title, starts_at, ends_at, registration_status, is_active
           FROM fests WHERE status = 'published' ORDER BY is_active DESC, starts_at DESC LIMIT 20`
        ).all()
      ]);

      if (!fest) {
        return { settings, fest: null, fests: publishedFestsRes.results || [], events: [] };
      }

      const where = ["e.fest_id = ?", "e.is_published = 1"];
      const binds = [fest.id];

      if (["cultural", "technical", "sports", "workshops"].includes(category)) {
        where.push("e.category = ?");
        binds.push(category);
      }

      if (dayParam !== null && dayParam !== "") {
        const dayNum = Number(dayParam);
        if (Number.isInteger(dayNum) && dayNum >= 1 && dayNum <= 30) {
          where.push(
            "EXISTS (SELECT 1 FROM event_slots s WHERE s.event_id = e.id AND s.day_number = ?)"
          );
          binds.push(dayNum);
        }
      }

      if (q) {
        const pattern = `%${escapeLike(q)}%`;
        where.push("(e.title LIKE ? ESCAPE '\\' OR e.summary LIKE ? ESCAPE '\\')");
        binds.push(pattern, pattern);
      }

      if (openOnly) {
        const nowIso = new Date().toISOString();
        if (fest.registration_status !== "open") {
          return { settings, fest, fests: publishedFestsRes.results || [], events: [] };
        }
        where.push("e.registration_mode != 'none'");
        where.push("(e.registration_deadline IS NULL OR e.registration_deadline > ?)");
        binds.push(nowIso);
      }

      binds.push(limit);

      const [eventsRes, slotsRes] = await Promise.all([
        env.DB.prepare(
          `SELECT e.id, e.fest_id, e.title, e.category, e.summary, e.rules, e.prizes,
                  e.registration_mode, e.registration_url, e.capacity, e.registration_deadline,
                  e.is_team_event, e.team_size_min, e.team_size_max, e.sort_order,
                  COALESCE(rc.reg_count, 0) AS registered_count
           FROM events e
           LEFT JOIN (
             SELECT event_id, COUNT(*) AS reg_count
             FROM registrations
             WHERE status = 'confirmed'
             GROUP BY event_id
           ) rc ON rc.event_id = e.id
           WHERE ${where.join(" AND ")}
           ORDER BY e.sort_order ASC, e.title ASC
           LIMIT ?`
        )
          .bind(...binds)
          .all(),
        env.DB.prepare(
          `SELECT id, event_id, day_number, day_label, venue, starts_at, ends_at
           FROM event_slots
           WHERE fest_id = ?
           ORDER BY starts_at ASC
           LIMIT 200`
        )
          .bind(fest.id)
          .all()
      ]);

      const slotsByEvent = new Map();
      for (const slot of slotsRes.results || []) {
        if (!slotsByEvent.has(slot.event_id)) slotsByEvent.set(slot.event_id, []);
        slotsByEvent.get(slot.event_id).push(slot);
      }

      let events = (eventsRes.results || []).map((ev) => ({
        ...ev,
        slots: slotsByEvent.get(ev.id) || []
      }));

      if (openOnly) {
        events = events.filter(
          (ev) => ev.capacity === null || Number(ev.registered_count) < Number(ev.capacity)
        );
      }

      return {
        settings,
        fest,
        fests: publishedFestsRes.results || [],
        events
      };
    });
  }

  if (path === "/api/public/schedule") {
    return cachedPublicJson(request, ctx, { ttlSeconds: 60 }, async () => {
      const festIdParam = (url.searchParams.get("festId") || "").trim();
      const [settings, fest] = await Promise.all([
        loadSettingsMap(env.DB, env),
        resolveTargetFest(env.DB, festIdParam)
      ]);

      if (!fest) {
        return { settings, fest: null, slots: [] };
      }

      const slotsRes = await env.DB.prepare(
        `SELECT s.id, s.event_id, s.day_number, s.day_label, s.venue, s.starts_at, s.ends_at,
                e.title AS event_title, e.category, e.summary, e.registration_mode
         FROM event_slots s
         JOIN events e ON e.id = s.event_id
         WHERE s.fest_id = ? AND e.is_published = 1
         ORDER BY s.starts_at ASC, s.day_number ASC
         LIMIT 200`
      )
        .bind(fest.id)
        .all();

      return {
        settings,
        fest,
        slots: slotsRes.results || []
      };
    });
  }

  if (path === "/api/public/council") {
    return cachedPublicJson(request, ctx, { ttlSeconds: 60 }, async () => {
      const [settings, membersRes] = await Promise.all([
        loadSettingsMap(env.DB, env),
        env.DB.prepare(
          `SELECT id, name, role, group_type, academic_year, batch_year, quote, dept_email,
                  portrait_key, portrait_thumb_key, portrait_width, portrait_height
           FROM council_members
           WHERE is_visible = 1
           ORDER BY academic_year DESC,
                    CASE group_type WHEN 'faculty' THEN 1 WHEN 'senior' THEN 2 ELSE 3 END,
                    sort_order ASC,
                    name ASC
           LIMIT 150`
        ).all()
      ]);

      return {
        settings,
        members: membersRes.results || []
      };
    });
  }

  if (path === "/api/public/archive") {
    return cachedPublicJson(request, ctx, { ttlSeconds: 60 }, async () => {
      const nowIso = new Date().toISOString();
      const festIdParam = (url.searchParams.get("festId") || "").trim();
      const cursor = (url.searchParams.get("cursor") || "").trim();

      const [settings, festsRes] = await Promise.all([
        loadSettingsMap(env.DB, env),
        env.DB.prepare(
          `SELECT id, slug, title, tagline, description, venue, starts_at, ends_at,
                  poster_key, poster_width, poster_height, status
           FROM fests
           WHERE status = 'archived'
              OR (status = 'published' AND is_active = 0 AND ends_at IS NOT NULL AND ends_at < ?)
           ORDER BY starts_at DESC
           LIMIT 30`
        )
          .bind(nowIso)
          .all()
      ]);

      const archivedFests = festsRes.results || [];
      const selectedFest =
        (festIdParam && archivedFests.find((f) => f.id === festIdParam)) || archivedFests[0] || null;

      if (!selectedFest) {
        return {
          settings,
          fests: [],
          selectedFest: null,
          photos: [],
          nextCursor: null,
          documents: []
        };
      }

      let photoQuery = `
        SELECT id, fest_id, image_key, thumb_key, width, height, caption, alt_text, is_cover, sort_order
        FROM gallery_photos
        WHERE fest_id = ? AND is_visible = 1
      `;
      const photoBinds = [selectedFest.id];

      if (cursor) {
        const parts = cursor.split(":");
        const cOrder = Number(parts[0]);
        const cId = parts.slice(1).join(":");
        if (Number.isInteger(cOrder) && cId) {
          photoQuery += " AND (sort_order > ? OR (sort_order = ? AND id > ?))";
          photoBinds.push(cOrder, cOrder, cId);
        }
      }

      photoQuery += " ORDER BY sort_order ASC, id ASC LIMIT 25";

      const [photosRes, docsRes] = await Promise.all([
        env.DB.prepare(photoQuery).bind(...photoBinds).all(),
        env.DB.prepare(
          `SELECT id, fest_id, title, file_key, bytes, sort_order
           FROM documents
           WHERE fest_id = ? AND is_visible = 1
           ORDER BY sort_order ASC, title ASC
           LIMIT 20`
        )
          .bind(selectedFest.id)
          .all()
      ]);

      const rawPhotos = photosRes.results || [];
      const hasMore = rawPhotos.length > 24;
      const photos = hasMore ? rawPhotos.slice(0, 24) : rawPhotos;
      const last = photos[photos.length - 1];
      const nextCursor = hasMore && last ? `${last.sort_order}:${last.id}` : null;

      return {
        settings,
        fests: archivedFests,
        selectedFest,
        photos,
        nextCursor,
        documents: docsRes.results || []
      };
    });
  }

  return jsonError(404, "NOT_FOUND", "Public API route not found.");
}
