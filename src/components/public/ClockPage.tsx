"use client";

import { CheckCircle2, Clock3, LocateFixed, MapPin, Navigation, ShieldAlert, Sparkles, ChevronDown } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, Select, Textarea } from "@/components/ui/field";
import { EmployeeSearch } from "@/components/public/EmployeeSearch";
import { PinInput } from "@/components/public/PinInput";
import { PublicShell } from "@/components/public/PublicShell";
import { actionLabels, statusLabels } from "@/lib/constants";
import { formatDateTime } from "@/lib/format";
import type { PublicEmployee, TimeAction, TimeEntryStatus } from "@/types/domain";

type BranchOption = { id: string; name: string; type: string };
type GeoState = "idle" | "searching" | "inside" | "outside" | "denied";

class GpsError extends Error {
  constructor(message: string, readonly gpsCode: number) {
    super(message);
    this.name = "GpsError";
  }
}

function gpsErrorMessage(code: number) {
  if (code === 1) {
    return "A localização está bloqueada para este site. Toque no cadeado ao lado do endereço, permita \"Localização\" e tente novamente.";
  }
  if (code === 3) {
    return "O GPS demorou para responder. Confirme que a Localização do celular está ligada, vá para perto de uma porta ou janela e tente novamente.";
  }
  return "Não foi possível obter sua localização. Ligue a Localização (GPS) do celular e tente novamente.";
}

function readPosition(options: PositionOptions): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, options);
  });
}

// GeolocationPositionError não é uma instância de Error: antes o funcionário via
// apenas uma mensagem genérica, sem saber que o problema era o GPS do aparelho.
// Agora a primeira tentativa usa alta precisão e, se o GPS não responder (comum
// dentro de lojas), uma segunda tentativa aceita a localização de rede/Wi-Fi.
async function getPosition(): Promise<GeolocationPosition> {
  if (typeof navigator === "undefined" || !navigator.geolocation) {
    throw new GpsError("Este aparelho não oferece localização pelo navegador. Use outro celular ou atualize o navegador.", 2);
  }
  try {
    return await readPosition({ enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
  } catch (firstError) {
    const firstCode = Number((firstError as GeolocationPositionError)?.code || 2);
    if (firstCode === 1) throw new GpsError(gpsErrorMessage(1), 1);
    try {
      return await readPosition({ enableHighAccuracy: false, timeout: 20000, maximumAge: 60000 });
    } catch (secondError) {
      const secondCode = Number((secondError as GeolocationPositionError)?.code || firstCode);
      throw new GpsError(gpsErrorMessage(secondCode), secondCode);
    }
  }
}

function reportClientEvent(payload: { employeeId?: string | null; event: string; code?: string | number }) {
  try {
    void fetch("/api/public/clock/client-event", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      keepalive: true
    }).catch(() => undefined);
  } catch {
    // Diagnóstico não pode atrapalhar o registro.
  }
}

async function readResponseData(response: Response) {
  const text = await response.text();
  if (!text) {
    return {
      error: response.ok
        ? "O servidor respondeu sem os dados esperados."
        : `O servidor não concluiu a solicitação (HTTP ${response.status}).`
    };
  }
  try {
    return JSON.parse(text);
  } catch {
    return {
      error: `O servidor retornou uma resposta inválida (HTTP ${response.status}). Atualize a página e tente novamente.`
    };
  }
}

function requestErrorMessage(error: unknown, fallback: string) {
  if (!(error instanceof Error)) return fallback;
  if (/failed to fetch|networkerror|load failed|network request failed/i.test(error.message)) {
    return "Sem conexão com o servidor. Confira a internet e tente novamente; nenhuma batida foi duplicada.";
  }
  if (/abort|timeout/i.test(error.message)) {
    return "O servidor demorou para responder. Aguarde alguns segundos e tente novamente.";
  }
  return error.message || fallback;
}

type DeviceKind = "samsung" | "android" | "iphone" | "computer" | "other";

function detectDevice(): DeviceKind {
  if (typeof navigator === "undefined") return "other";
  const ua = navigator.userAgent || "";
  if (/SamsungBrowser/i.test(ua)) return "samsung";
  if (/Android/i.test(ua)) return "android";
  if (/iPhone|iPad|iPod/i.test(ua)) return "iphone";
  if (/Windows NT|Macintosh|X11|CrOS/i.test(ua)) return "computer";
  return "other";
}

const gpsSteps: Record<DeviceKind, string[]> = {
  samsung: [
    "Toque no cadeado à esquerda do endereço do site.",
    "Toque em Permissões (ou Configurações do site) › Localização › Permitir.",
    "Puxe a barra do topo da tela e confirme que Localização está ligada.",
    "Se não aparecer a opção: Configurações do celular › Aplicativos › Samsung Internet › Permissões › Localização › Permitir.",
    "Volte aqui e toque em Tentar novamente."
  ],
  android: [
    "Toque no ícone à esquerda do endereço do site (cadeado ou ajustes).",
    "Toque em Permissões › Localização › Permitir.",
    "Puxe a barra do topo da tela e confirme que Localização está ligada.",
    "Se continuar: Configurações do celular › Apps › Chrome › Permissões › Localização › Permitir durante o uso e ative \"Usar localização precisa\".",
    "Volte aqui e toque em Tentar novamente."
  ],
  iphone: [
    "Abra Ajustes › Privacidade e Segurança › Serviços de Localização e deixe ligado.",
    "Na mesma tela, toque em Sites do Safari (ou Safari) › Durante o Uso e ative Localização Exata.",
    "Volte ao Safari, toque em \"aA\" no endereço › Ajustes do Site › Localização › Permitir.",
    "Toque em Tentar novamente."
  ],
  computer: [
    "Computador não tem GPS: sempre que possível, bata o ponto pelo celular.",
    "Para usar este computador, clique no cadeado ao lado do endereço › Localização › Permitir.",
    "O ponto feito pelo computador usa localização aproximada e vai para revisão do RH."
  ],
  other: [
    "Abra as configurações do navegador e permita a Localização para este site.",
    "Confirme que a Localização (GPS) do aparelho está ligada.",
    "Toque em Tentar novamente."
  ]
};

function GpsHelp({ device }: { device: DeviceKind }) {
  return (
    <section className="rounded-3xl border-2 border-amber-300 bg-amber-50 p-4" aria-live="polite">
      <div className="flex items-start gap-3">
        <ShieldAlert className="mt-0.5 h-6 w-6 shrink-0 text-amber-700" />
        <div className="grid min-w-0 gap-2">
          <h2 className="font-black text-amber-950">Libere a localização para bater o ponto</h2>
          <p className="text-sm font-semibold text-amber-900">
            O navegador está bloqueando a localização deste site. Depois de bloqueada, ela não é pedida de novo: siga os passos abaixo.
          </p>
          <ol className="grid list-decimal gap-1 pl-5 text-sm font-semibold text-amber-950">
            {gpsSteps[device].map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          <Button type="button" variant="secondary" className="mt-1 w-full rounded-2xl" onClick={() => window.location.reload()}>
            Tentar novamente
          </Button>
        </div>
      </div>
    </section>
  );
}

const MIN_JUSTIFICATION_LENGTH = 8;

// O pedido de justificativa aparece no lugar dos botões de ponto. Antes ele surgia
// abaixo da tela enquanto o botão "Registrar agora" continuava ativo e fixo no
// rodapé: o funcionário tocava de novo no botão e recebia o mesmo pedido em loop.
function JustificationPrompt({
  action,
  message,
  value,
  onChange,
  onSubmit,
  onCancel,
  loading
}: {
  action: TimeAction;
  message: string;
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
  loading: boolean;
}) {
  const remaining = Math.max(0, MIN_JUSTIFICATION_LENGTH - value.trim().length);
  return (
    <section className="grid gap-3 rounded-3xl border-2 border-amber-300 bg-amber-50 p-4" aria-live="assertive">
      <div className="flex items-start gap-3">
        <ShieldAlert className="mt-1 h-6 w-6 shrink-0 text-amber-700" />
        <div className="min-w-0">
          <h2 className="font-black text-amber-950">Justifique para registrar: {actionLabels[action]}</h2>
          <p className="text-sm font-semibold text-amber-900">{message}</p>
        </div>
      </div>
      <Textarea
        autoFocus
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="Ex.: ônibus atrasou, consulta médica, combinado com o gerente"
        className="min-h-24"
      />
      <p className="text-xs font-bold text-amber-800">
        {remaining > 0 ? `Escreva mais ${remaining} caractere${remaining === 1 ? "" : "s"} para liberar o envio.` : "Pronto para enviar."}
      </p>
      <Button type="button" size="lg" variant="secondary" className="w-full rounded-2xl" disabled={loading || remaining > 0} loading={loading} onClick={onSubmit}>
        Enviar justificativa e registrar
      </Button>
      <button type="button" disabled={loading} onClick={onCancel} className="text-sm font-bold text-amber-900 underline underline-offset-2">
        Cancelar
      </button>
    </section>
  );
}

function LocationChip({ state, distance }: { state: GeoState; distance?: number }) {
  const label =
    state === "searching"
      ? "Buscando localização"
      : state === "inside"
        ? `Dentro do raio${distance ? ` • ${distance}m` : ""}`
        : state === "outside"
          ? `Fora do raio${distance ? ` • ${distance}m` : ""}`
          : state === "denied"
            ? "Permissão de GPS negada"
            : "GPS pronto";
  const tone = state === "inside" ? "green" : state === "outside" || state === "denied" ? "red" : state === "searching" ? "yellow" : "blue";
  return (
    <div className="flex items-center gap-2 rounded-2xl bg-slate-50 px-3 py-2.5 text-sm font-bold text-slate-700">
      <Navigation className="h-4 w-4 text-brand-700" />
      <Badge tone={tone as any}>{label}</Badge>
    </div>
  );
}

function DayTimeline({ entries }: { entries: any[] }) {
  const registered = new Set(entries.map((entry) => entry.action));
  const actions = Object.keys(actionLabels) as TimeAction[];
  return (
    <div className="grid gap-3">
      <h2 className="font-black text-slate-950">Linha do tempo de hoje</h2>
      <div className="grid gap-2">
        {actions.map((action) => {
          const entry = entries.find((item) => item.action === action);
          const done = registered.has(action);
          return (
            <div key={action} className="flex items-center gap-3 rounded-2xl bg-slate-50 p-3">
              <span className={`grid h-9 w-9 place-items-center rounded-full ${done ? "bg-brand-600 text-white" : "bg-white text-slate-400"}`}>
                {done ? <CheckCircle2 className="h-5 w-5" /> : <Clock3 className="h-5 w-5" />}
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-black text-slate-900">{actionLabels[action]}</p>
                <p className="text-xs font-semibold text-slate-500">{entry ? formatDateTime(entry.entry_timestamp) : "Pendente"}</p>
              </div>
              {entry ? <Badge tone={entry.status === "valid" ? "green" : entry.status === "pending_review" ? "yellow" : "red"}>{statusLabels[entry.status as TimeEntryStatus]}</Badge> : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function ClockPage() {
  const [employee, setEmployee] = useState<PublicEmployee | null>(null);
  const [pin, setPin] = useState("");
  const [branchId, setBranchId] = useState("");
  const [branches, setBranches] = useState<BranchOption[]>([]);
  const [state, setState] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [branchError, setBranchError] = useState("");
  const [pendingAction, setPendingAction] = useState<TimeAction | null>(null);
  const [justification, setJustification] = useState("");
  const [geoState, setGeoState] = useState<GeoState>("idle");
  const [lastConfirmation, setLastConfirmation] = useState<any>(null);
  const [showOtherActions, setShowOtherActions] = useState(false);
  const [device, setDevice] = useState<DeviceKind>("other");

  useEffect(() => {
    setDevice(detectDevice());
    // Se o navegador já bloqueou a localização, mostra o passo a passo antes
    // mesmo da primeira tentativa (o Chrome não volta a perguntar).
    try {
      navigator.permissions
        ?.query({ name: "geolocation" as PermissionName })
        .then((status) => {
          if (status.state === "denied") setGeoState("denied");
          status.onchange = () => setGeoState(status.state === "denied" ? "denied" : "idle");
        })
        .catch(() => undefined);
    } catch {
      // Navegadores sem Permissions API seguem o fluxo normal.
    }
  }, []);

  useEffect(() => {
    fetch("/api/public/branches")
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Não foi possível carregar filiais.");
        setBranches(data.branches || []);
        setBranchError("");
      })
      .catch((err) => setBranchError(err instanceof Error ? err.message : "Não foi possível carregar filiais."));
  }, []);

  useEffect(() => {
    // Trocar de funcionário encerra a sessão anterior por completo. Antes o PIN do
    // colega continuava no campo (travado em 4 dígitos) e o próximo funcionário
    // recebia "PIN inválido" sem conseguir digitar o próprio PIN.
    setPin("");
    setState(null);
    setMessage("");
    setError("");
    setPendingAction(null);
    setJustification("");
    setShowOtherActions(false);
    setGeoState("idle");
    setBranchId(employee?.branch_id || "");
  }, [employee]);

  // Em aparelho compartilhado, a sessão validada não pode ficar aberta para o
  // próximo funcionário: após 2 minutos sem uso, o PIN e a jornada são limpos.
  useEffect(() => {
    if (!state && !pin) return;
    const timer = window.setTimeout(() => {
      setPin("");
      setState(null);
      setPendingAction(null);
      setJustification("");
      setMessage("");
    }, 2 * 60 * 1000);
    return () => window.clearTimeout(timer);
  }, [state, pin, pendingAction, justification]);

  function finishSession() {
    setLastConfirmation(null);
    setPin("");
    setState(null);
    setPendingAction(null);
    setJustification("");
    setShowOtherActions(false);
  }

  async function loadState() {
    if (!employee || pin.length !== 4) {
      setError("Selecione seu nome e informe o PIN com 4 dígitos.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/public/clock/state", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ employeeId: employee.id, pin })
      });
      const data = await readResponseData(response);
      if (!response.ok) throw new Error(data.error || "Não foi possível validar o PIN.");
      if (data.clockBranch?.id) setBranchId(data.clockBranch.id);
      setState(data);
      setMessage("");
    } catch (err) {
      setError(requestErrorMessage(err, "Erro ao carregar os dados da jornada."));
    } finally {
      setLoading(false);
    }
  }

  async function register(action: TimeAction, forcedJustification?: string) {
    if (!employee) return;
    setLoading(true);
    setError("");
    setGeoState("searching");
    setMessage("Capturando GPS com alta precisão...");
    try {
      const position = await getPosition();
      setMessage("Validando raio da filial...");
      const response = await fetch("/api/public/clock/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          employeeId: employee.id,
          pin,
          branchId,
          action,
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          justificationText: forcedJustification,
          deviceInfo: navigator.userAgent,
          gpsAccuracyMeters: Math.round(position.coords.accuracy || 0),
          idempotencyKey: `${employee.id}:${action}:${Date.now()}:${Math.random().toString(36).slice(2)}`
        })
      });
      const data = await readResponseData(response);
      if (response.status === 202 && data.requiresJustification) {
        setGeoState("idle");
        setPendingAction(action);
        setMessage(data.message || (data.can_clock_in ? "GPS confirmado." : "GPS ainda não está apto para ponto."));
        return;
      }
      if (!response.ok) {
        if (data.requiredBranch?.id) setBranchId(data.requiredBranch.id);
        throw new Error(data.error || `O registro não foi concluído (HTTP ${response.status}).`);
      }
      setGeoState((data.insideAllowedRadius || data.inside_radius || data.approximateLocation || data.approximate_location) ? "inside" : "outside");
      setLastConfirmation({
        action,
        confirmation: data.confirmation,
        distanceMeters: data.distanceMeters,
        accuracyMeters: data.accuracyMeters,
        radiusMeters: data.radiusMeters,
        status: data.status,
        branchName: data.branch?.name || state?.clockBranch?.name || branches.find((branch) => branch.id === branchId)?.name || employee.branch_name || "Filial",
        approximateLocation: Boolean(data.approximateLocation),
        timestamp: new Date().toISOString()
      });
      setMessage(`${data.confirmation} Distância: ${data.distanceMeters}m. Precisão GPS: ${data.accuracyMeters || "não informada"}m.`);
      setPendingAction(null);
      setJustification("");
      await loadState();
    } catch (err) {
      if (err instanceof GpsError) {
        setGeoState(err.gpsCode === 1 ? "denied" : "idle");
        reportClientEvent({ employeeId: employee.id, event: "gps_error", code: err.gpsCode });
      } else {
        setGeoState("idle");
      }
      setError(requestErrorMessage(err, "Não foi possível concluir o registro do ponto."));
      setMessage("");
    } finally {
      setLoading(false);
    }
  }

  async function testGps() {
    if (!branchId) {
      setError("Selecione a filial para testar o GPS.");
      return;
    }
    setLoading(true);
    setError("");
    setMessage("Testando GPS da filial selecionada...");
    setGeoState("searching");
    try {
      const position = await getPosition();
      const response = await fetch("/api/public/gps/diagnostic", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branchId,
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          gpsAccuracyMeters: Math.round(position.coords.accuracy || 0),
        }),
      });
      const data = await readResponseData(response);
      if (!response.ok) throw new Error(data.error || "Não foi possível testar o GPS.");
      setGeoState((data.insideAllowedRadius || data.inside_radius || data.approximateLocation || data.approximate_location) ? "inside" : "outside");
      setLastConfirmation({
        action: "gps_test",
        confirmation: data.message,
        distanceMeters: data.distanceMeters ?? data.calculated_distance_meters,
        accuracyMeters: data.current?.gpsAccuracyMeters ?? data.gps_accuracy,
        radiusMeters: data.radiusMeters ?? data.allowed_radius_meters,
        status: data.status,
        branchName: data.branch?.name || selectedBranch?.name || "Filial",
        timestamp: new Date().toISOString(),
      });
      setMessage(data.message || (data.can_clock_in ? "GPS confirmado." : "GPS ainda não está apto para ponto."));
    } catch (err) {
      setGeoState(err instanceof GpsError && err.gpsCode === 1 ? "denied" : "idle");
      if (err instanceof GpsError) reportClientEvent({ employeeId: employee?.id, event: "gps_test_error", code: err.gpsCode });
      setError(requestErrorMessage(err, "Erro ao testar o GPS."));
      setMessage("");
    } finally {
      setLoading(false);
    }
  }



  const actions = Object.keys(actionLabels) as TimeAction[];
  const allowed = state?.next?.allowed || [];
  const nextLabel = state?.nextLabel || "Valide seu PIN";
  const selectedBranch = useMemo(() => branches.find((branch) => branch.id === branchId), [branches, branchId]);
  const recommendedAction = (state?.next?.recommended || allowed[0]) as TimeAction | undefined;
  const secondaryActions = actions.filter((action) => action !== recommendedAction);

  return (
    <PublicShell eyebrow="Ponto mobile" title="Registro de Ponto" subtitle="Informe seu nome e PIN para registrar sua jornada.">
      <div className="grid gap-4">
        <EmployeeSearch selected={employee} onSelect={setEmployee} />
        <PinInput value={pin} onChange={setPin} disabled={loading} />

        <Field label="Filial de validação" hint="Use outra filial somente com autorização temporária do admin.">
          <Select value={branchId} onChange={(event) => setBranchId(event.target.value)} className="rounded-2xl">
            <option value="">Selecione</option>
            {branches.map((branch) => (
              <option key={branch.id} value={branch.id}>
                {branch.name}
              </option>
            ))}
          </Select>
        </Field>
        {branchError ? <p className="rounded-2xl border border-amber-200 bg-amber-50 p-3 text-sm font-bold text-amber-900">{branchError}</p> : null}

        <LocationChip state={geoState} distance={lastConfirmation?.distanceMeters} />
        {geoState === "denied" ? <GpsHelp device={device} /> : null}
        {device === "computer" && geoState !== "denied" ? (
          <p className="rounded-2xl border border-amber-200 bg-amber-50 p-3 text-xs font-bold text-amber-900">
            Você está usando um computador, que não tem GPS. O ponto usará localização aproximada e irá para revisão do RH. Sempre que possível, use o celular.
          </p>
        ) : null}
        <Button type="button" variant="ghost" onClick={testGps} disabled={loading || !branchId} loading={loading && geoState === "searching"} className="w-full rounded-2xl border border-brand-100 bg-white text-brand-800 hover:bg-brand-50">
          <Navigation className="h-4 w-4" />
          Testar GPS da filial
        </Button>
        {lastConfirmation?.accuracyMeters ? (
          <p className="rounded-2xl border border-slate-200 bg-white p-3 text-xs font-bold text-slate-600">Precisão do GPS: {lastConfirmation.accuracyMeters}m • Raio da unidade: {lastConfirmation.radiusMeters || 900}m</p>
        ) : null}

        <Button type="button" size="lg" onClick={loadState} disabled={loading || !employee || pin.length !== 4} loading={loading && !state} className="w-full rounded-2xl">
          <Sparkles className="h-5 w-5" />
          Continuar
        </Button>

        {state ? (
          <section className="grid gap-4 rounded-[1.4rem] border border-brand-100 bg-gradient-to-br from-brand-50 to-white p-4 shadow-[0_18px_50px_rgba(7,141,58,0.09)] sm:rounded-3xl">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <p className="text-sm font-bold text-brand-700">Próximo ponto recomendado</p>
                <h2 className="text-2xl font-black text-brand-900">{nextLabel}</h2>
                <p className="mt-1 flex items-center gap-1 text-xs font-semibold text-brand-700">
                  <MapPin className="h-3.5 w-3.5" />
                  {state.clockBranch?.name || selectedBranch?.name || state.employee?.branch_name || "Filial selecionada"}
                </p>
                {state.clockBranch?.source === "schedule" ? (
                  <p className="mt-1 text-xs font-bold text-brand-700">
                    Filial definida automaticamente pela escala publicada
                  </p>
                ) : null}
              </div>
              <Badge tone="green">{state.today}</Badge>
            </div>
            {pendingAction ? (
              <JustificationPrompt
                action={pendingAction}
                message={message}
                value={justification}
                onChange={setJustification}
                loading={loading}
                onSubmit={() => register(pendingAction, justification)}
                onCancel={() => {
                  setPendingAction(null);
                  setJustification("");
                  setMessage("");
                }}
              />
            ) : (
              <>
              {recommendedAction ? (
                <Button
                  type="button"
                  size="lg"
                  variant="secondary"
                  disabled={loading || (!allowed.includes(recommendedAction) && state.next?.recommended !== recommendedAction)}
                  loading={loading}
                  onClick={() => register(recommendedAction)}
                  className="sticky bottom-24 z-10 w-full rounded-2xl shadow-[0_18px_44px_rgba(244,197,66,0.25)] sm:static"
                >
                  <LocateFixed className="h-5 w-5" />
                  Registrar agora: {actionLabels[recommendedAction]}
                </Button>
              ) : null}
              <button type="button" onClick={() => setShowOtherActions((value) => !value)} className="flex items-center justify-center gap-2 rounded-2xl border border-brand-100 bg-white px-4 py-3 text-sm font-black text-brand-800">
                Outras opções de ponto
                <ChevronDown className={`h-4 w-4 transition ${showOtherActions ? "rotate-180" : ""}`} />
              </button>
              {showOtherActions ? (
                <div className="grid gap-3">
                  {secondaryActions.map((action) => (
                    <Button
                      key={action}
                      type="button"
                      size="lg"
                      variant="ghost"
                      disabled={loading || !allowed.includes(action)}
                      loading={loading && pendingAction === action}
                      onClick={() => register(action)}
                      className="w-full rounded-2xl shadow-none"
                    >
                      <LocateFixed className="h-5 w-5" />
                      {actionLabels[action]}
                    </Button>
                  ))}
                </div>
              ) : null}
              </>
            )}
          </section>
        ) : null}


        {state?.entries?.length ? <DayTimeline entries={state.entries} /> : null}
        {message && !pendingAction ? <p className="rounded-2xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-bold text-emerald-900">{message}</p> : null}
        {error ? <p className="rounded-2xl border border-red-200 bg-red-50 p-3 text-sm font-bold text-red-800">{error}</p> : null}
      </div>

      {lastConfirmation ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/45 px-4 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-[28px] bg-white p-5 text-center shadow-[0_32px_100px_rgba(0,0,0,0.28)]">
            <div className="mx-auto grid h-20 w-20 place-items-center rounded-full bg-emerald-100 text-emerald-700">
              <CheckCircle2 className="h-11 w-11" />
            </div>
            <h2 className="mt-4 text-2xl font-black text-slate-950">{lastConfirmation.confirmation}</h2>
            <div className="mt-4 grid gap-2 rounded-2xl bg-slate-50 p-3 text-left text-sm font-semibold text-slate-700">
              <p>Ação: {actionLabels[lastConfirmation.action as TimeAction]}</p>
              <p>Horário: {formatDateTime(lastConfirmation.timestamp)}</p>
              <p>Filial: {lastConfirmation.branchName}</p>
              <p>Distância: {lastConfirmation.distanceMeters}m</p>
              <p>Precisão GPS: {lastConfirmation.accuracyMeters || "-"}m</p>
              <p>Raio validado: {lastConfirmation.radiusMeters || 900}m</p>
              <p>Status: {statusLabels[lastConfirmation.status as TimeEntryStatus] || lastConfirmation.status}</p>
              {lastConfirmation.approximateLocation ? (
                <p className="font-bold text-amber-800">Localização aproximada: o RH vai conferir este ponto.</p>
              ) : null}
            </div>
            <Button className="mt-4 w-full rounded-2xl" onClick={lastConfirmation.action === "gps_test" ? () => setLastConfirmation(null) : finishSession}>
              Concluir
            </Button>
          </div>
        </div>
      ) : null}
    </PublicShell>
  );
}
