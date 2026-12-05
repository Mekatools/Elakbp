function getLockDurationSeconds(failCount) {
  if (failCount < 5) return 0;
  if (failCount === 5) return 60;      // 1 minute
  if (failCount === 6) return 180;     // 3 minutes
  if (failCount === 7) return 600;     // 10 minutes
  return 1800;                         // 30 minutes cap
}

export async function checkLoginLockout(db, ipHash, username) {
  const nowIso = new Date().toISOString();
  const rows = await db
    .prepare(
      `SELECT scope, locked_until FROM login_attempts
       WHERE ((scope = 'login_ip' AND attempt_key = ?)
           OR (scope = 'login_user' AND attempt_key = ?))
         AND locked_until IS NOT NULL
         AND locked_until > ?`
    )
    .bind(ipHash, username.toLowerCase(), nowIso)
    .all();

  let maxLockedUntil = null;
  for (const row of rows.results || []) {
    if (!maxLockedUntil || row.locked_until > maxLockedUntil) {
      maxLockedUntil = row.locked_until;
    }
  }

  if (maxLockedUntil) {
    const retryAfterSec = Math.max(1, Math.ceil((Date.parse(maxLockedUntil) - Date.now()) / 1000));
    return { blocked: true, retryAfterSec };
  }
  return { blocked: false, retryAfterSec: 0 };
}

async function bumpFailure(db, scope, attemptKey) {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const windowCutoffIso = new Date(nowMs - 30 * 60 * 1000).toISOString();

  const existing = await db
    .prepare("SELECT id, fail_count, window_start FROM login_attempts WHERE scope = ? AND attempt_key = ?")
    .bind(scope, attemptKey)
    .first();

  if (!existing) {
    const id = crypto.randomUUID();
    await db
      .prepare(
        `INSERT INTO login_attempts (id, scope, attempt_key, fail_count, window_start, locked_until)
         VALUES (?, ?, ?, 1, ?, NULL)`
      )
      .bind(id, scope, attemptKey, nowIso)
      .run();
    return;
  }

  const nextCount = existing.window_start < windowCutoffIso ? 1 : Number(existing.fail_count) + 1;
  const lockSec = getLockDurationSeconds(nextCount);
  const lockedUntil = lockSec > 0 ? new Date(nowMs + lockSec * 1000).toISOString() : null;
  const nextWindowStart = existing.window_start < windowCutoffIso ? nowIso : existing.window_start;

  await db
    .prepare(
      `UPDATE login_attempts
       SET fail_count = ?, window_start = ?, locked_until = ?, updated_at = ?
       WHERE id = ?`
    )
    .bind(nextCount, nextWindowStart, lockedUntil, nowIso, existing.id)
    .run();
}

export async function recordLoginFailure(db, ipHash, username) {
  await Promise.all([
    bumpFailure(db, "login_ip", ipHash),
    bumpFailure(db, "login_user", username.toLowerCase())
  ]);
}

export async function clearLoginFailures(db, ipHash, username) {
  await db
    .prepare(
      `DELETE FROM login_attempts
       WHERE (scope = 'login_ip' AND attempt_key = ?)
          OR (scope = 'login_user' AND attempt_key = ?)`
    )
    .bind(ipHash, username.toLowerCase())
    .run();
}

export async function checkPublicRateLimit(db, scope, ipHash, maxRequests, windowSeconds) {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const windowCutoffIso = new Date(nowMs - windowSeconds * 1000).toISOString();

  const existing = await db
    .prepare("SELECT id, fail_count, window_start FROM login_attempts WHERE scope = ? AND attempt_key = ?")
    .bind(scope, ipHash)
    .first();

  if (!existing) {
    await db
      .prepare(
        `INSERT INTO login_attempts (id, scope, attempt_key, fail_count, window_start, locked_until)
         VALUES (?, ?, ?, 1, ?, NULL)`
      )
      .bind(crypto.randomUUID(), scope, ipHash, nowIso)
      .run();
    return { allowed: true };
  }

  if (existing.window_start < windowCutoffIso) {
    await db
      .prepare(
        `UPDATE login_attempts
         SET fail_count = 1, window_start = ?, locked_until = NULL, updated_at = ?
         WHERE id = ?`
      )
      .bind(nowIso, nowIso, existing.id)
      .run();
    return { allowed: true };
  }

  if (Number(existing.fail_count) >= maxRequests) {
    const retryAfterSec = Math.max(
      1,
      Math.ceil((Date.parse(existing.window_start) + windowSeconds * 1000 - nowMs) / 1000)
    );
    return { allowed: false, retryAfterSec };
  }

  await db
    .prepare("UPDATE login_attempts SET fail_count = fail_count + 1, updated_at = ? WHERE id = ?")
    .bind(nowIso, existing.id)
    .run();
  return { allowed: true };
}

export async function cleanupSecurityTables(db) {
  const nowIso = new Date().toISOString();
  const idleCutoffIso = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
  const staleWindowIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

  await db.batch([
    db.prepare("DELETE FROM sessions WHERE expires_at <= ? OR last_seen_at <= ?").bind(nowIso, idleCutoffIso),
    db
      .prepare(
        "DELETE FROM login_attempts WHERE window_start <= ? AND (locked_until IS NULL OR locked_until <= ?)"
      )
      .bind(staleWindowIso, nowIso)
  ]);
}
