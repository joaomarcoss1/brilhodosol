import { NextRequest } from "next/server";
import { getSupabaseAdmin } from "@/lib/server/db";
import { fail, ok } from "@/lib/server/http";
import { getClientIp, recordPinAttempt } from "@/lib/server/pin";
import { matchesEmployeeSearch, normalizeSearchText } from "@/lib/text";

function shortName(fullName: string) {
  const parts = String(fullName || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "Funcionário";
  const connectors = new Set(["da", "das", "de", "do", "dos", "e"]);
  const surnames = parts.slice(1).filter((part) => !connectors.has(part.toLowerCase()));
  const lastInitial = surnames.length ? ` ${surnames[surnames.length - 1].charAt(0).toUpperCase()}.` : "";
  return `${parts[0]}${lastInitial}`;
}

// Mostra apenas o final da matrícula. Todas as matrículas começam com "BS",
// então exibir o início deixava todos os funcionários com o mesmo "BS••••".
function maskRegistration(code?: string | null) {
  const raw = String(code || "").trim();
  if (!raw) return null;
  if (raw.length <= 3) return raw;
  return `•••${raw.slice(-3)}`;
}

export async function GET(request: NextRequest) {
  try {
    const query = (request.nextUrl.searchParams.get("q") || "").trim();
    const branchId = request.nextUrl.searchParams.get("branchId") || "";
    if (query.length < 2) return ok({ employees: [], hint: "Digite pelo menos 2 letras ou sua matrícula." });

    const supabase = getSupabaseAdmin();
    const ip = getClientIp(request.headers);
    const since = new Date(Date.now() - 60 * 1000).toISOString();
    const { count } = await supabase
      .from("pin_attempt_logs")
      .select("id", { count: "exact", head: true })
      .eq("ip_address", ip)
      .eq("reason", "public_employee_search")
      .gte("created_at", since);
    if (Number(count || 0) > 40) return fail("Muitas buscas em sequência. Aguarde alguns instantes.", 429);
    await recordPinAttempt({ supabase, attemptedName: query || branchId, headers: request.headers, deviceInfo: request.headers.get("user-agent"), success: true, reason: "public_employee_search" });

    // A busca é feita em memória para ignorar acentos: "Antonio" encontra
    // "Antônio", "Natalia" encontra "Natália". O ilike do Postgres é sensível
    // a acentos e deixava vários funcionários sem conseguir achar o próprio nome.
    let builder = supabase
      .from("employees")
      .select("id, registration_code, full_name, role, branch_id, branches:branches!employees_branch_id_fkey(name)")
      .eq("active", true)
      .order("full_name", { ascending: true })
      .limit(2000);

    if (branchId) builder = builder.eq("branch_id", branchId);

    const { data: allEmployees, error } = await builder;
    if (error) return fail("Não foi possível buscar funcionários.", 500, error.message);

    const normalizedQuery = normalizeSearchText(query);
    const data = (allEmployees || [])
      .filter((employee: any) => matchesEmployeeSearch(query, employee))
      .sort((left: any, right: any) => {
        const leftStarts = normalizeSearchText(left.full_name).startsWith(normalizedQuery) ? 0 : 1;
        const rightStarts = normalizeSearchText(right.full_name).startsWith(normalizedQuery) ? 0 : 1;
        return leftStarts - rightStarts || String(left.full_name).localeCompare(String(right.full_name), "pt-BR");
      })
      .slice(0, 10);

    const employees = (data || []).map((employee: any) => {
      const code = String(employee.registration_code || "").trim();
      return {
        id: employee.id,
        registration_code_masked: maskRegistration(code),
        display_name: shortName(employee.full_name),
        role: employee.role,
        branch_id: employee.branch_id,
        branch_name: employee.branches?.name
      };
    });

    return ok({ employees });
  } catch (error) {
    return fail(error instanceof Error ? error.message : "Erro inesperado.", 500);
  }
}
