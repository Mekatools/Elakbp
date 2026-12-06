import {
  getClientIp,
  hashIp,
  jsonError,
  jsonOk,
  readJsonBody,
  verifyCsrf
} from "../lib/http.js";
import {
  asEmail,
  asEnum,
  asString,
  rejectUnknownFields,
  ValidationError
} from "../lib/validate.js";
import { verifyTurnstileToken } from "../lib/turnstile.js";
import { checkPublicRateLimit } from "../lib/ratelimit.js";
import { purgePublicCaches } from "../lib/cache.js";

export async function handlePublicSubmitRoutes(request, env, url) {
  if (request.method.toUpperCase() !== "POST") {
    return jsonError(405, "METHOD_NOT_ALLOWED", "Only POST is allowed.");
  }

  const csrf = verifyCsrf(request, { requireCustomHeader: true });
  if (!csrf.ok) return csrf.response;

  const clientIp = getClientIp(request);
  const ipHash = await hashIp(clientIp, env.SESSION_SECRET);

  if (url.pathname === "/api/public/registrations") {
    const rate = await checkPublicRateLimit(env.DB, "register_ip", ipHash, 10, 600);
    if (!rate.allowed) {
      return jsonError(
        429,
        "RATE_LIMITED",
        `Too many registration attempts. Please wait ${rate.retryAfterSec} seconds.`,
        { retryAfterSec: rate.retryAfterSec },
        { "Retry-After": String(rate.retryAfterSec) }
      );
    }

    const parsed = await readJsonBody(request, 8192);
    if (!parsed.ok) return parsed.response;

    rejectUnknownFields(parsed.data, [
      "eventId",
      "name",
      "email",
      "rollNumber",
      "department",
      "studyYear",
      "teamName",
      "teamMembers",
      "consentGiven",
      "turnstileToken"
    ]);

    const eventId = asString(parsed.data.eventId, "eventId", { min: 1, max: 64 });
    const name = asString(parsed.data.name, "name", { min: 2, max: 100 });
    const email = asEmail(parsed.data.email, "email", { max: 160 });
    const rollNumber = asString(parsed.data.rollNumber, "rollNumber", { min: 2, max: 40 }).toUpperCase();
    const department = asString(parsed.data.department, "department", { min: 2, max: 80 });
    const studyYear = asEnum(parsed.data.studyYear, "studyYear", [
      "1st Year",
      "2nd Year",
      "3rd Year",
      "4th Year",
      "PG / Other"
    ]);
    const teamName = asString(parsed.data.teamName, "teamName", { required: false, max: 100 });
    const teamMembers = asString(parsed.data.teamMembers, "teamMembers", {
      required: false,
      max: 500,
      multiline: true
    });
    if (parsed.data.consentGiven !== true) {
      throw new ValidationError({ consentGiven: "Please confirm registration consent to continue." });
    }
    const turnstileToken = asString(parsed.data.turnstileToken, "turnstileToken", {
      min: 1,
      max: 2048
    });

    const turnstile = await verifyTurnstileToken(turnstileToken, clientIp, env);
    if (!turnstile.ok) {
      return jsonError(400, "TURNSTILE_FAILED", turnstile.reason);
    }

    const ev = await env.DB.prepare(
      `SELECT e.id, e.title, e.registration_mode, e.capacity, e.registration_deadline,
              e.is_team_event, e.is_published, f.status AS fest_status, f.registration_status
       FROM events e
       JOIN fests f ON f.id = e.fest_id
       WHERE e.id = ? LIMIT 1`
    )
      .bind(eventId)
      .first();

    if (!ev || Number(ev.is_published) !== 1 || ev.fest_status !== "published") {
      return jsonError(404, "NOT_FOUND", "Event not found or unavailable.");
    }
    if (ev.registration_mode !== "onsite") {
      return jsonError(400, "NOT_ONSITE", "This event does not use onsite registration.");
    }
    if (ev.registration_status !== "open") {
      return jsonError(400, "REGISTRATION_CLOSED", "Festival registration is currently closed.");
    }
    if (ev.registration_deadline && ev.registration_deadline <= new Date().toISOString()) {
      return jsonError(400, "DEADLINE_PASSED", "Registration deadline for this event has passed.");
    }
    if (Number(ev.is_team_event) === 1 && teamName.length < 2) {
      throw new ValidationError({ teamName: "Team name is required for team events." });
    }

    const [dupRow, countRow] = await Promise.all([
      env.DB.prepare(
        "SELECT id FROM registrations WHERE event_id = ? AND (email = ? OR roll_number = ?) LIMIT 1"
      )
        .bind(eventId, email, rollNumber)
        .first(),
      env.DB.prepare(
        "SELECT COUNT(*) AS cnt FROM registrations WHERE event_id = ? AND status = 'confirmed'"
      )
        .bind(eventId)
        .first()
    ]);

    if (dupRow) {
      return jsonError(
        409,
        "DUPLICATE_REGISTRATION",
        "This email or roll number is already registered for this event."
      );
    }
    if (ev.capacity !== null && Number(countRow?.cnt || 0) >= Number(ev.capacity)) {
      return jsonError(409, "EVENT_FULL", "Sorry, this event has reached full capacity.");
    }

    const id = `reg-${crypto.randomUUID().slice(0, 12)}`;
    try {
      await env.DB.prepare(
        `INSERT INTO registrations (
           id, event_id, name, email, roll_number, department, study_year,
           team_name, team_members, consent_given, status
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'confirmed')`
      )
        .bind(id, eventId, name, email, rollNumber, department, studyYear, teamName, teamMembers)
        .run();
    } catch (err) {
      if (String(err?.message || "").includes("UNIQUE")) {
        return jsonError(
          409,
          "DUPLICATE_REGISTRATION",
          "This email or roll number is already registered for this event."
        );
      }
      throw err;
    }

    await purgePublicCaches();
    return jsonOk({ registrationId: id, eventTitle: ev.title }, 201);
  }

  if (url.pathname === "/api/public/inquiries") {
    const rate = await checkPublicRateLimit(env.DB, "inquiry_ip", ipHash, 5, 600);
    if (!rate.allowed) {
      return jsonError(
        429,
        "RATE_LIMITED",
        `Too many messages sent. Please wait ${rate.retryAfterSec} seconds.`,
        { retryAfterSec: rate.retryAfterSec },
        { "Retry-After": String(rate.retryAfterSec) }
      );
    }

    const parsed = await readJsonBody(request, 8192);
    if (!parsed.ok) return parsed.response;

    rejectUnknownFields(parsed.data, [
      "name",
      "email",
      "subject",
      "message",
      "category",
      "consentGiven",
      "turnstileToken"
    ]);

    const name = asString(parsed.data.name, "name", { min: 2, max: 100 });
    const email = asEmail(parsed.data.email, "email", { max: 160 });
    const subject = asString(parsed.data.subject, "subject", { min: 2, max: 140 });
    const message = asString(parsed.data.message, "message", { min: 5, max: 2000, multiline: true });
    const category = asEnum(
      parsed.data.category,
      "category",
      ["general", "registration", "photo_removal", "sponsorship"],
      { defaultValue: "general" }
    );
    if (parsed.data.consentGiven !== true) {
      throw new ValidationError({ consentGiven: "Please confirm consent before submitting." });
    }
    const turnstileToken = asString(parsed.data.turnstileToken, "turnstileToken", {
      min: 1,
      max: 2048
    });

    const turnstile = await verifyTurnstileToken(turnstileToken, clientIp, env);
    if (!turnstile.ok) {
      return jsonError(400, "TURNSTILE_FAILED", turnstile.reason);
    }

    const id = `inq-${crypto.randomUUID().slice(0, 12)}`;
    await env.DB.prepare(
      `INSERT INTO inquiries (id, name, email, subject, message, category, consent_given, status)
       VALUES (?, ?, ?, ?, ?, ?, 1, 'unread')`
    )
      .bind(id, name, email, subject, message, category)
      .run();

    return jsonOk({ inquiryId: id }, 201);
  }

  return jsonError(404, "NOT_FOUND", "Submission endpoint not found.");
}
