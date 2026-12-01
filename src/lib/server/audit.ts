import type { SupabaseClient } from "@supabase/supabase-js";
import type { AdminContext } from "@/lib/server/auth";

export async function writeAuditLog(params: {
  supabase: SupabaseClient;
  context?: AdminContext;
  action: string;
  entity: string;
  entityId?: string | null;
  oldData?: unknown;
  newData?: unknown;
  reason?: string | null;
  operationOrigin?: string;
}) {
  const { supabase, context, action, entity, entityId, oldData, newData, reason, operationOrigin } = params;
  const { error } = await supabase.from("audit_logs").insert({
    user_id: context?.userId || null,
    admin_user_id: context?.id || null,
    user_email: context?.email || "sistema",
    actor_role: context?.role || "system",
    branch_id: context?.branchId || null,
    action,
    entity,
    entity_id: entityId || null,
    old_data: oldData ?? null,
    new_data: newData ?? null,
    reason: reason || null,
    operation_origin: operationOrigin || "application"
  });
  if (error) throw new Error(`Falha ao registrar auditoria: ${error.message}`);
}
