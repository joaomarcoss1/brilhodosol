import type { SupabaseClient } from "@supabase/supabase-js";
import type { AdminContext } from "@/lib/server/auth";
import { fail } from "@/lib/server/http";

const LEGACY_ROLE_PERMISSIONS: Record<string, Set<string>> = {
  master_admin: new Set(["*"]),
  admin: new Set([
    "employees.view", "employees.create", "employees.update",
    "schedules.view", "schedules.create", "schedules.update", "schedules.publish",
    "time_entries.view", "time_entries.review", "justifications.review",
    "branch_authorizations.manage", "audit.view"
  ]),
  admin_geral: new Set([
    "employees.view", "employees.create", "employees.update",
    "schedules.view", "schedules.create", "schedules.update", "schedules.publish",
    "time_entries.view", "time_entries.review", "justifications.review",
    "branch_authorizations.manage", "hour_bank.view", "hour_bank.manage",
    "branches.manage", "audit.view"
  ]),
  gerente_filial: new Set([
    "employees.view", "schedules.view", "schedules.create", "schedules.update",
    "schedules.publish", "time_entries.view", "time_entries.review",
    "justifications.review", "branch_authorizations.manage", "hour_bank.view"
  ]),
  rh_financeiro: new Set([
    "employees.view", "employees.create", "employees.update",
    "schedules.view", "schedules.create", "schedules.update", "schedules.publish",
    "time_entries.view", "time_entries.review", "time_entries.adjust",
    "justifications.review", "branch_authorizations.manage",
    "employees.import", "employees.pin_reset", "employees.terminate", "financial.edit",
    "hour_bank.view", "hour_bank.manage", "overtime.review",
    "payroll.view", "payroll.calculate", "payroll.approve", "payroll.close", "audit.view"
  ])
};

export async function hasPermission(params: {
  supabase: SupabaseClient;
  context: AdminContext;
  permission: string;
}) {
  if (params.context.role === "master_admin") return true;
  const legacyFallback = LEGACY_ROLE_PERMISSIONS[params.context.role]?.has(params.permission) === true;

  const { data: override, error: overrideError } = await params.supabase
    .from("admin_permission_overrides")
    .select("granted")
    .eq("admin_user_id", params.context.id)
    .eq("permission", params.permission)
    .maybeSingle();
  if (!overrideError && override) return Boolean(override.granted);

  const { data: rolePermission, error: roleError } = await params.supabase
    .from("role_permissions")
    .select("granted")
    .eq("role", params.context.role)
    .eq("permission", params.permission)
    .maybeSingle();
  if (!roleError && rolePermission) return Boolean(rolePermission.granted);

  // Compatibilidade durante deploy progressivo: enquanto a migration nova ainda
  // não foi executada, as permissões antigas continuam funcionando sem abrir
  // acesso adicional a nenhum perfil.
  return legacyFallback;
}

export async function requirePermission(params: {
  supabase: SupabaseClient;
  context: AdminContext;
  permission: string;
}) {
  if (await hasPermission(params)) return null;
  return fail(`Permissão necessária: ${params.permission}.`, 403);
}
