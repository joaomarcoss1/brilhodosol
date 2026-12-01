import { NextRequest } from "next/server";
import { getSupabaseAdmin } from "@/lib/server/db";
import { ok } from "@/lib/server/http";
import { getClientIp, recordPinAttempt } from "@/lib/server/pin";

// Registra falhas que acontecem no aparelho antes do ponto chegar ao servidor
// (GPS negado, GPS sem sinal, tempo esgotado). Sem isso o RH não tem como saber
// por que um funcionário validou o PIN e não conseguiu registrar.
const allowedEvents = new Set(["gps_error", "gps_test_error"]);
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_EVENTS_PER_MINUTE = 20;

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => ({}))) as { employeeId?: unknown; event?: unknown; code?: unknown };
    const event = typeof body.event === "string" ? body.event : "";
    if (!allowedEvents.has(event)) return ok({ recorded: false });
    const employeeId = typeof body.employeeId === "string" && uuidPattern.test(body.employeeId) ? body.employeeId : null;
    const code = String(body.code ?? "").replace(/[^a-z0-9_-]/gi, "").slice(0, 20);

    const supabase = getSupabaseAdmin();
    const since = new Date(Date.now() - 60 * 1000).toISOString();
    const { count } = await supabase
      .from("pin_attempt_logs")
      .select("id", { count: "exact", head: true })
      .eq("ip_address", getClientIp(request.headers))
      .like("reason", "client_%")
      .gte("created_at", since);
    if (Number(count || 0) >= MAX_EVENTS_PER_MINUTE) return ok({ recorded: false });

    await recordPinAttempt({
      supabase,
      employeeId,
      attemptedName: code ? `${event}:${code}` : event,
      headers: request.headers,
      deviceInfo: request.headers.get("user-agent"),
      // success=true: não é falha de PIN e não pode contar para bloqueio.
      success: true,
      reason: `client_${event}`
    });
    return ok({ recorded: true });
  } catch {
    return ok({ recorded: false });
  }
}
