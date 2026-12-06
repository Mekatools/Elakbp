import { getClientIp, hashIp, jsonError, jsonOk, verifyCsrf } from "../lib/http.js";
import { asBoolFlag, asInt, asString, ValidationError } from "../lib/validate.js";
import { requireAuth } from "../lib/auth.js";
import { writeAuditLog } from "../lib/audit.js";
import { purgePublicCaches } from "../lib/cache.js";

const MAX_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB strict byte cap
const MAX_PDF_BYTES = 5 * 1024 * 1024;   // 5 MB strict byte cap for rulebooks

const ALLOWED_MEDIA_MIMES = new Set([
  "image/webp",
  "image/jpeg",
  "image/png",
  "application/pdf"
]);

function detectMagicType(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 5) return null;

  // WebP: "RIFF" .... "WEBP"
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return { mime: "image/webp", ext: "webp", isImage: true };
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mime: "image/jpeg", ext: "jpg", isImage: true };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    return { mime: "image/png", ext: "png", isImage: true };
  }

  // PDF: "%PDF-"
  if (
    bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 &&
    bytes[3] === 0x46 && bytes[4] === 0x2d
  ) {
    return { mime: "application/pdf", ext: "pdf", isPdf: true };
  }

  return null;
}

async function readAndValidateFile(fileEntry, { expect, maxBytes, fieldName }) {
  if (!fileEntry || typeof fileEntry === "string" || typeof fileEntry.arrayBuffer !== "function") {
    throw new ValidationError({ [fieldName]: "Please choose a file to upload." });
  }

  const buffer = await fileEntry.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  if (bytes.byteLength === 0) {
    throw new ValidationError({ [fieldName]: "Uploaded file is empty." });
  }
  if (bytes.byteLength > maxBytes) {
    const limitMb = Math.round(maxBytes / (1024 * 1024));
    throw new ValidationError({
      [fieldName]: `File exceeds the ${limitMb} MB limit (${bytes.byteLength} bytes).`
    });
  }

  const detected = detectMagicType(bytes);
  if (!detected) {
    throw new ValidationError({
      [fieldName]: "Unsupported or invalid file format. Only WebP, JPEG, PNG, or PDF are allowed."
    });
  }
  if (expect === "image" && !detected.isImage) {
    throw new ValidationError({ [fieldName]: "File content must be a valid WebP, JPEG, or PNG image." });
  }
  if (expect === "pdf" && !detected.isPdf) {
    throw new ValidationError({ [fieldName]: "File content must be a valid PDF (%PDF-)." });
  }

  return { bytes, byteLength: bytes.byteLength, mime: detected.mime, ext: detected.ext };
}

export async function handleMediaUpload(request, env) {
  if (request.method.toUpperCase() !== "POST") {
    return jsonError(405, "METHOD_NOT_ALLOWED", "Only POST is allowed.");
  }

  const csrf = verifyCsrf(request, { requireCustomHeader: true });
  if (!csrf.ok) return csrf.response;

  const auth = await requireAuth(request, env, { allowedRoles: ["super_admin", "senior_editor"] });
  if (!auth.ok) return auth.response;

  const declaredLen = Number(request.headers.get("Content-Length") || 0);
  if (declaredLen > 12 * 1024 * 1024) {
    return jsonError(413, "PAYLOAD_TOO_LARGE", "Upload payload exceeds limit.");
  }

  let form;
  try {
    form = await request.formData();
  } catch {
    return jsonError(400, "INVALID_FORM_DATA", "Expected multipart/form-data upload.");
  }

  const kind = asString(form.get("kind"), "kind", { min: 2, max: 32 });
  const ipHash = await hashIp(getClientIp(request), env.SESSION_SECRET);

  if (kind === "fest_poster") {
    if (auth.user.role !== "super_admin") {
      return jsonError(403, "FORBIDDEN", "Only Super Admin can change fest posters.");
    }
    const festId = asString(form.get("festId"), "festId", { min: 1, max: 64 });
    const width = asInt(form.get("width"), "width", { required: true, min: 100, max: 5000 });
    const height = asInt(form.get("height"), "height", { required: true, min: 100, max: 5000 });

    const fest = await env.DB.prepare("SELECT id, poster_key FROM fests WHERE id = ?").bind(festId).first();
    if (!fest) return jsonError(404, "NOT_FOUND", "Fest not found.");

    const img = await readAndValidateFile(form.get("file"), {
      expect: "image",
      maxBytes: MAX_IMAGE_BYTES,
      fieldName: "file"
    });

    const key = `posters/${festId}/${crypto.randomUUID()}.${img.ext}`;
    await env.MEDIA.put(key, img.bytes, { metadata: { contentType: img.mime } });

    try {
      await env.DB.prepare(
        `UPDATE fests SET poster_key = ?, poster_width = ?, poster_height = ?, poster_bytes = ?, poster_mime = ?, updated_at = ?
         WHERE id = ?`
      )
        .bind(key, width, height, img.byteLength, img.mime, new Date().toISOString(), festId)
        .run();
    } catch (err) {
      await Promise.allSettled([env.MEDIA.delete(key)]);
      throw err;
    }

    if (fest.poster_key && fest.poster_key !== key) {
      await Promise.allSettled([env.MEDIA.delete(fest.poster_key)]);
    }

    await writeAuditLog(env.DB, {
      actor: auth.user,
      action: "fest.upload_poster",
      targetType: "fest",
      targetId: festId,
      details: { key, bytes: img.byteLength, mime: img.mime },
      ipHash
    });
    await purgePublicCaches();
    return jsonOk({ key, mime: img.mime, bytes: img.byteLength }, 201);
  }

  if (kind === "council_portrait") {
    const memberId = asString(form.get("memberId"), "memberId", { min: 1, max: 64 });
    const consent = asBoolFlag(form.get("consent"), "consent", { defaultValue: 0 });
    if (consent !== 1) {
      throw new ValidationError({ consent: "Portrait consent confirmation is required." });
    }
    const width = asInt(form.get("width"), "width", { required: true, min: 100, max: 3000 });
    const height = asInt(form.get("height"), "height", { required: true, min: 100, max: 3000 });

    const member = await env.DB.prepare(
      "SELECT id, portrait_key, portrait_thumb_key FROM council_members WHERE id = ?"
    )
      .bind(memberId)
      .first();
    if (!member) return jsonError(404, "NOT_FOUND", "Council member not found.");

    const img = await readAndValidateFile(form.get("file"), {
      expect: "image",
      maxBytes: MAX_IMAGE_BYTES,
      fieldName: "file"
    });

    const thumbEntry = form.get("thumb");
    const thumb = thumbEntry
      ? await readAndValidateFile(thumbEntry, {
          expect: "image",
          maxBytes: MAX_IMAGE_BYTES,
          fieldName: "thumb"
        })
      : null;

    const key = `portraits/${memberId}/${crypto.randomUUID()}.${img.ext}`;
    const thumbKey = thumb ? `portraits/${memberId}/${crypto.randomUUID()}-thumb.${thumb.ext}` : key;

    await env.MEDIA.put(key, img.bytes, { metadata: { contentType: img.mime } });
    if (thumb) {
      try {
        await env.MEDIA.put(thumbKey, thumb.bytes, { metadata: { contentType: thumb.mime } });
      } catch (err) {
        await Promise.allSettled([env.MEDIA.delete(key)]);
        throw err;
      }
    }

    try {
      await env.DB.prepare(
        `UPDATE council_members
         SET portrait_key = ?, portrait_thumb_key = ?, portrait_width = ?, portrait_height = ?,
             portrait_bytes = ?, portrait_mime = ?, portrait_consent = 1, updated_at = ?
         WHERE id = ?`
      )
        .bind(key, thumbKey, width, height, img.byteLength, img.mime, new Date().toISOString(), memberId)
        .run();
    } catch (err) {
      const cleanup = thumb ? [key, thumbKey] : [key];
      await Promise.allSettled(cleanup.map((k) => env.MEDIA.delete(k)));
      throw err;
    }

    const oldKeys = [member.portrait_key, member.portrait_thumb_key].filter(
      (k) => k && k !== key && k !== thumbKey
    );
    if (oldKeys.length > 0) {
      await Promise.allSettled(oldKeys.map((k) => env.MEDIA.delete(k)));
    }

    await writeAuditLog(env.DB, {
      actor: auth.user,
      action: "council.upload_portrait",
      targetType: "council_member",
      targetId: memberId,
      details: { key, bytes: img.byteLength },
      ipHash
    });
    await purgePublicCaches();
    return jsonOk({ key, thumbKey, mime: img.mime, bytes: img.byteLength }, 201);
  }

  if (kind === "gallery_photo") {
    const festId = asString(form.get("festId"), "festId", { min: 1, max: 64 });
    const altText = asString(form.get("altText"), "altText", { min: 2, max: 300 });
    const caption = asString(form.get("caption"), "caption", { required: false, max: 300 });
    const width = asInt(form.get("width"), "width", { required: true, min: 100, max: 5000 });
    const height = asInt(form.get("height"), "height", { required: true, min: 100, max: 5000 });
    const sortOrder = asInt(form.get("sortOrder"), "sortOrder", { min: -1000, max: 10000, defaultValue: 0 });
    const isCover = asBoolFlag(form.get("isCover"), "isCover", { defaultValue: 0 });

    const fest = await env.DB.prepare("SELECT id FROM fests WHERE id = ?").bind(festId).first();
    if (!fest) return jsonError(404, "NOT_FOUND", "Fest not found.");

    const img = await readAndValidateFile(form.get("file"), {
      expect: "image",
      maxBytes: MAX_IMAGE_BYTES,
      fieldName: "file"
    });
    const thumbEntry = form.get("thumb");
    const thumb = thumbEntry
      ? await readAndValidateFile(thumbEntry, {
          expect: "image",
          maxBytes: MAX_IMAGE_BYTES,
          fieldName: "thumb"
        })
      : null;

    const key = `gallery/${festId}/${crypto.randomUUID()}.${img.ext}`;
    const thumbKey = thumb ? `gallery/${festId}/${crypto.randomUUID()}-thumb.${thumb.ext}` : key;

    await env.MEDIA.put(key, img.bytes, { metadata: { contentType: img.mime } });
    if (thumb) {
      try {
        await env.MEDIA.put(thumbKey, thumb.bytes, { metadata: { contentType: thumb.mime } });
      } catch (err) {
        await Promise.allSettled([env.MEDIA.delete(key)]);
        throw err;
      }
    }

    const photoId = `pho-${crypto.randomUUID().slice(0, 12)}`;
    const nowIso = new Date().toISOString();
    try {
      const batch = [];
      if (isCover === 1) {
        batch.push(
          env.DB.prepare("UPDATE gallery_photos SET is_cover = 0, updated_at = ? WHERE fest_id = ?").bind(
            nowIso,
            festId
          )
        );
      }
      batch.push(
        env.DB.prepare(
          `INSERT INTO gallery_photos (
             id, fest_id, image_key, thumb_key, width, height, bytes, mime,
             caption, alt_text, is_cover, is_visible, sort_order
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
        ).bind(photoId, festId, key, thumbKey, width, height, img.byteLength, img.mime, caption, altText, isCover, sortOrder)
      );
      await env.DB.batch(batch);
    } catch (err) {
      const cleanup = thumb ? [key, thumbKey] : [key];
      await Promise.allSettled(cleanup.map((k) => env.MEDIA.delete(k)));
      throw err;
    }

    await writeAuditLog(env.DB, {
      actor: auth.user,
      action: "gallery.upload",
      targetType: "gallery_photo",
      targetId: photoId,
      details: { festId, key, bytes: img.byteLength },
      ipHash
    });
    await purgePublicCaches();
    return jsonOk({ id: photoId, key, thumbKey, mime: img.mime, bytes: img.byteLength }, 201);
  }

  if (kind === "rulebook_pdf") {
    const festId = asString(form.get("festId"), "festId", { min: 1, max: 64 });
    const title = asString(form.get("title"), "title", { min: 2, max: 120 });
    const sortOrder = asInt(form.get("sortOrder"), "sortOrder", { min: -1000, max: 10000, defaultValue: 0 });

    const fest = await env.DB.prepare("SELECT id FROM fests WHERE id = ?").bind(festId).first();
    if (!fest) return jsonError(404, "NOT_FOUND", "Fest not found.");

    const pdf = await readAndValidateFile(form.get("file"), {
      expect: "pdf",
      maxBytes: MAX_PDF_BYTES,
      fieldName: "file"
    });

    const key = `docs/${festId}/${crypto.randomUUID()}.pdf`;
    await env.MEDIA.put(key, pdf.bytes, { metadata: { contentType: "application/pdf" } });

    const docId = `doc-${crypto.randomUUID().slice(0, 12)}`;
    try {
      await env.DB.prepare(
        `INSERT INTO documents (id, fest_id, title, file_key, bytes, mime, is_visible, sort_order)
         VALUES (?, ?, ?, ?, ?, 'application/pdf', 1, ?)`
      )
        .bind(docId, festId, title, key, pdf.byteLength, sortOrder)
        .run();
    } catch (err) {
      await Promise.allSettled([env.MEDIA.delete(key)]);
      throw err;
    }

    await writeAuditLog(env.DB, {
      actor: auth.user,
      action: "document.upload",
      targetType: "document",
      targetId: docId,
      details: { festId, title, bytes: pdf.byteLength },
      ipHash
    });
    await purgePublicCaches();
    return jsonOk({ id: docId, key, bytes: pdf.byteLength }, 201);
  }

  return jsonError(400, "INVALID_UPLOAD_KIND", "Unsupported upload kind.");
}

export async function handleMediaGet(request, env, ctx, url) {
  if (request.method.toUpperCase() !== "GET" && request.method.toUpperCase() !== "HEAD") {
    return jsonError(405, "METHOD_NOT_ALLOWED", "Method not allowed.");
  }

  const key = decodeURIComponent(url.pathname.slice("/media/".length));
  if (!key || key.length > 255 || key.includes("..") || key.startsWith("/") || !/^[a-zA-Z0-9/_\-.]+$/.test(key)) {
    return new Response("Not found", { status: 404 });
  }

  const cache = typeof caches !== "undefined" ? caches.default : null;
  const cacheKey = new Request(`https://elakbp-media-cache.internal/${key}`, { method: "GET" });

  if (cache) {
    try {
      const hit = await cache.match(cacheKey);
      if (hit) return hit;
    } catch {
      // Ignore cache error
    }
  }

  const { value, metadata } = await env.MEDIA.getWithMetadata(key, "arrayBuffer");
  if (!value) {
    return new Response("Media not found", {
      status: 404,
      headers: { "Cache-Control": "no-store" }
    });
  }

  const rawMime = metadata?.contentType;
  const contentType = ALLOWED_MEDIA_MIMES.has(rawMime) ? rawMime : "application/octet-stream";
  const headers = new Headers({
    "Content-Type": contentType,
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "public, max-age=31536000, immutable"
  });

  if (contentType === "application/pdf") {
    const safeName = (url.searchParams.get("name") || "elakbp-rulebook.pdf")
      .replace(/[^a-zA-Z0-9._-]/g, "_")
      .slice(0, 80);
    const finalName = safeName.toLowerCase().endsWith(".pdf") ? safeName : `${safeName}.pdf`;
    headers.set("Content-Disposition", `attachment; filename="${finalName}"`);
  }

  const response = new Response(value, { status: 200, headers });
  if (cache) {
    ctx.waitUntil(cache.put(cacheKey, response.clone()));
  }
  return response;
}
