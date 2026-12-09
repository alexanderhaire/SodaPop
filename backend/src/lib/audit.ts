import type { Queryable } from "../db/index.ts";
import { newId } from "./security.ts";

export interface AuditEvent {
  actorUserId: string | null;
  action: string;
  entity: string;
  entityId?: string | null;
  detail?: Record<string, unknown>;
}

/** Record who did what. Call inside the same transaction as the change it describes. */
export async function audit(db: Queryable, event: AuditEvent): Promise<void> {
  await db.query(
    `INSERT INTO audit_log (id, actor_user_id, action, entity, entity_id, detail)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      newId(),
      event.actorUserId,
      event.action,
      event.entity,
      event.entityId ?? null,
      event.detail ? JSON.stringify(event.detail) : null,
    ],
  );
}
