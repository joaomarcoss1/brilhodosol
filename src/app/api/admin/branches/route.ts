import { NextRequest } from "next/server";
import { requireAdmin } from "@/lib/server/auth";
import { writeAuditLog } from "@/lib/server/audit";
import { canAccessBranch, canManageBranches, scopeByBranch } from "@/lib/server/branch-permissions";
import { fail, ok, readJson } from "@/lib/server/http";
import { branchMutationSchema, zodErrorMessage } from "@/lib/validation/schemas";

function normalizeBranchPayload(body: any, contextUserId?: string, oldData?: any) {
  const latitude = body.latitude;
  const longitude = body.longitude;
  const radius = body.allowed_radius_meters;
  const hasCoordinates = latitude !== null && longitude !== null;
  const coordinatesChanged = !oldData ||
    Number(oldData.latitude) !== Number(latitude) ||
    Number(oldData.longitude) !== Number(longitude) ||
    Number(oldData.allowed_radius_meters) !== Number(radius);
  const explicitlyConfirmed = Boolean(body.confirm_geolocation && hasCoordinates && body.geofence_enabled);
  const keepConfirmation = Boolean(oldData && !coordinatesChanged && oldData.geolocation_status === "confirmed");
  const confirmed = explicitlyConfirmed || keepConfirmation;
  const now = new Date().toISOString();
  return {
    name: body.name,
    type: body.type,
    address: body.address,
    latitude,
    longitude,
    allowed_radius_meters: radius,
    google_maps_url: body.google_maps_url,
    map_place_id: body.map_place_id,
    geofence_enabled: body.geofence_enabled,
    geolocation_configured_at: hasCoordinates
      ? coordinatesChanged ? now : oldData?.geolocation_configured_at || now
      : null,
    geolocation_configured_by: hasCoordinates
      ? coordinatesChanged ? contextUserId || null : oldData?.geolocation_configured_by || contextUserId || null
      : null,
    geolocation_confirmed_at: confirmed
      ? explicitlyConfirmed ? now : oldData?.geolocation_confirmed_at || now
      : null,
    geolocation_confirmed_by: confirmed
      ? explicitlyConfirmed ? contextUserId || null : oldData?.geolocation_confirmed_by || contextUserId || null
      : null,
    geolocation_status: confirmed ? "confirmed" : "pending",
    gps_ready: confirmed,
    active: body.active
  };
}

export async function GET(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const status = request.nextUrl.searchParams.get("status");
  const q = request.nextUrl.searchParams.get("q");
  let query = auth.supabase.from("branches").select("*").order("name", { ascending: true });
  query = scopeByBranch(query, auth.context, "id");
  if (status === "active") query = query.eq("active", true);
  if (status === "inactive") query = query.eq("active", false);
  if (q) query = query.ilike("name", `%${q}%`);
  const [{ data, error }, employeesRes] = await Promise.all([
    query,
    scopeByBranch(auth.supabase.from("employees").select("id,branch_id").eq("active", true), auth.context, "branch_id")
  ]);
  if (error) return fail("Erro ao listar filiais.", 500, error.message);
  if (employeesRes.error) return fail("Erro ao calcular funcionários por filial.", 500, employeesRes.error.message);
  const employees = employeesRes.data || [];
  const branches = (data || []).map((branch: any) => ({
    ...branch,
    employee_count: employees.filter((employee: any) => employee.branch_id === branch.id).length
  }));
  return ok({ branches });
}

export async function POST(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const parsed = branchMutationSchema.safeParse(await readJson<unknown>(request));
  if (!parsed.success) return fail(zodErrorMessage(parsed.error), 400);
  const body = parsed.data;
  const payload = normalizeBranchPayload(body, auth.context.userId);
  if (!canManageBranches(auth.context)) return fail("Você não tem permissão para criar unidades.", 403);
  const { data, error } = await auth.supabase.from("branches").insert(payload).select("*").single();
  if (error) return fail("Erro ao criar filial.", 500, error.message);
  await writeAuditLog({ supabase: auth.supabase, context: auth.context, action: "create_geolocated", entity: "branches", entityId: data.id, newData: data });
  return ok({ branch: data });
}

export async function PUT(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const parsed = branchMutationSchema.safeParse(await readJson<unknown>(request));
  if (!parsed.success) return fail(zodErrorMessage(parsed.error), 400);
  const body = parsed.data;
  if (!body.id) return fail("ID da filial obrigatório.", 400);
  if (!canManageBranches(auth.context)) return fail("Você não tem permissão para editar unidades.", 403);
  if (!canAccessBranch(auth.context, body.id)) return fail("Você não tem acesso a esta filial.", 403);
  const { data: oldData, error: oldError } = await auth.supabase.from("branches").select("*").eq("id", body.id).maybeSingle();
  if (oldError || !oldData) return fail("Filial não encontrada.", 404, oldError?.message);
  const payload = normalizeBranchPayload(body, auth.context.userId, oldData);
  const { data, error } = await auth.supabase.from("branches").update(payload).eq("id", body.id).select("*").single();
  if (error) return fail("Erro ao atualizar filial.", 500, error.message);
  await writeAuditLog({ supabase: auth.supabase, context: auth.context, action: "update_geolocation", entity: "branches", entityId: data.id, oldData, newData: data });
  return ok({ branch: data });
}

export async function DELETE(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;
  const id = request.nextUrl.searchParams.get("id");
  if (!id) return fail("ID da filial obrigatório.", 400);
  if (!canManageBranches(auth.context)) return fail("Você não tem permissão para desativar unidades.", 403);
  if (!canAccessBranch(auth.context, id)) return fail("Você não tem acesso a esta filial.", 403);
  const { data: oldData } = await auth.supabase.from("branches").select("*").eq("id", id).maybeSingle();
  const { data, error } = await auth.supabase.from("branches").update({ active: false }).eq("id", id).select("*").single();
  if (error) return fail("Erro ao desativar filial.", 500, error.message);
  await writeAuditLog({ supabase: auth.supabase, context: auth.context, action: "deactivate", entity: "branches", entityId: id, oldData, newData: data });
  return ok({ branch: data });
}
