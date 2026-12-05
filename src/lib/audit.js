export async function writeAuditLog(db, { actor, action, targetType, targetId = null, details = {}, ipHash }) {
  const id = crypto.randomUUID();
  const detailsJson = JSON.stringify(details || {}).slice(0, 4000);
  await db
    .prepare(
      `INSERT INTO audit_log (id, actor_id, actor_username, action, target_type, target_id, details_json, ip_hash)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      actor?.id || null,
      actor?.username || "system",
      action,
      targetType,
      targetId,
      detailsJson,
      ipHash || "unknown"
    )
    .run();
}
