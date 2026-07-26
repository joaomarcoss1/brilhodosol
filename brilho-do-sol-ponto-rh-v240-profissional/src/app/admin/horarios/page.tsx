"use client";

import { useState } from "react";
import { AdminShell } from "@/components/admin/AdminShell";
import { ResourceManager, activeBadge } from "@/components/admin/ResourceManager";
import { ScheduleActionCenter } from "@/components/admin/ScheduleActionCenter";
import { CoverageOverview } from "@/components/admin/CoverageOverview";
import { FlexibleWeekBuilder } from "@/components/admin/FlexibleWeekBuilder";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { formatWorkDays, WEEKDAY_LABELS } from "@/lib/services/professional-schedule";
import { dateKeyInTimezone } from "@/lib/calculations";

const employeeSelect = {
  type: "select" as const,
  optionsEndpoint: "/api/admin/options/employees",
  optionsKey: "employees",
  optionLabel: "full_name"
};
const branchSelect = {
  type: "select" as const,
  optionsEndpoint: "/api/admin/branches?status=active",
  optionsKey: "branches",
  optionLabel: "name"
};
const departmentSelect = {
  type: "select" as const,
  optionsEndpoint: "/api/admin/departments?status=active",
  optionsKey: "departments",
  optionLabel: "name"
};
const templateSelect = {
  type: "select" as const,
  optionsEndpoint: "/api/admin/shift-templates?status=active",
  optionsKey: "shiftTemplates",
  optionLabel: "name"
};
const weekdayOptions = WEEKDAY_LABELS.map((label, value) => ({ label, value }));

const tabs = [
  { id: "planning", label: "Planejamento" },
  { id: "turns", label: "Modelos de turno" },
  { id: "branches", label: "Funcionamento das filiais" },
  { id: "coverage", label: "Setores e cobertura" },
  { id: "special", label: "Feriados e outras filiais" }
] as const;
type Tab = typeof tabs[number]["id"];

export default function Page() {
  const [tab, setTab] = useState<Tab>("planning");
  return (
    <AdminShell>
      <div className="grid gap-5">
        <Card className="overflow-hidden bg-gradient-to-r from-brand-800 via-brand-700 to-emerald-700 text-white">
          <p className="text-xs font-black uppercase tracking-[0.18em] text-sun-300">Operação de supermercado</p>
          <h1 className="mt-2 text-2xl font-black sm:text-3xl">Horários, turnos e escalas</h1>
          <p className="mt-2 max-w-3xl text-sm font-medium text-white/80">
            Planeje jornadas recorrentes ou por data, escalone almoços, controle cobertura e publique alterações com rastreabilidade.
          </p>
          <div className="mt-5 flex gap-2 overflow-x-auto pb-1">
            {tabs.map((item) => (
              <Button
                key={item.id}
                variant={tab === item.id ? "secondary" : "ghost"}
                size="sm"
                className={tab === item.id ? "" : "border-white/20 bg-white/10 text-white hover:bg-white/20 hover:text-white"}
                onClick={() => setTab(item.id)}
              >
                {item.label}
              </Button>
            ))}
          </div>
        </Card>

        {tab === "planning" ? (
          <>
            <FlexibleWeekBuilder />
            <ScheduleActionCenter />
            <ResourceManager
              disableShell
              title="Escalas planejadas"
              description="Crie jornadas recorrentes, temporárias, por data ou noturnas. A carga líquida é calculada pelos horários e intervalos."
              endpoint="/api/admin/work-schedules"
              collectionKey="schedules"
              serverPagination
              pageSize={50}
              createLabel="Nova escala"
              createTitle="Planejar nova escala"
              editTitle="Alterar escala"
              saveLabel="Salvar escala"
              fields={[
                { name: "employee_id", label: "Funcionário", ...employeeSelect, required: true },
                { name: "branch_id", label: "Filial da jornada", ...branchSelect },
                { name: "department_id", label: "Setor", ...departmentSelect },
                { name: "shift_template_id", label: "Modelo de turno (opcional)", ...templateSelect },
                { name: "title", label: "Nome da escala", required: true },
                {
                  name: "schedule_type", label: "Tipo de escala", type: "select",
                  options: [
                    { label: "Semanal recorrente", value: "recurring" },
                    { label: "Data específica", value: "specific_date" },
                    { label: "Temporária por período", value: "temporary" },
                    { label: "Folga", value: "day_off" },
                    { label: "Feriado/dispensa", value: "holiday" },
                    { label: "Cobertura extraordinária", value: "coverage" }
                  ]
                },
                { name: "work_days", label: "Dias trabalhados", type: "multiselect", options: weekdayOptions },
                { name: "specific_date", label: "Data específica", type: "date" },
                { name: "expected_start_time", label: "Entrada", type: "time", required: true },
                { name: "expected_end_time", label: "Saída", type: "time", required: true },
                { name: "ends_next_day", label: "A saída ocorre no dia seguinte", type: "checkbox" },
                { name: "expected_lunch_start_time", label: "Início do almoço", type: "time" },
                { name: "expected_lunch_end_time", label: "Fim do almoço", type: "time" },
                { name: "secondary_break_start_time", label: "Início da pausa adicional", type: "time" },
                { name: "secondary_break_end_time", label: "Fim da pausa adicional", type: "time" },
                { name: "secondary_break_minutes", label: "Duração da pausa adicional", type: "number" },
                { name: "effective_from", label: "Vigente desde", type: "date", required: true },
                { name: "effective_until", label: "Vigente até", type: "date" },
                { name: "rotation_cycle_days", label: "Ciclo total em dias (ex.: 2 para 12x36)", type: "number" },
                { name: "rotation_work_days", label: "Dias trabalhados no ciclo (ex.: 1 para 12x36)", type: "number" },
                { name: "rotation_anchor_date", label: "Data inicial do ciclo", type: "date" },
                {
                  name: "schedule_status", label: "Publicação", type: "select",
                  options: [{ label: "Rascunho", value: "draft" }, { label: "Publicada", value: "published" }]
                },
                { name: "notes", label: "Observações e motivo", type: "textarea" },
                { name: "change_reason", label: "Justificativa da criação/alteração", type: "textarea" },
                { name: "active", label: "Escala ativa", type: "checkbox" }
              ]}
              columns={[
                { key: "employees", label: "Funcionário", render: (item) => item.employees?.full_name || "-" },
                { key: "specific_date", label: "Período", render: (item) => item.specific_date || `${item.effective_from}${item.effective_until ? ` a ${item.effective_until}` : ""}` },
                { key: "work_days", label: "Dias", render: (item) => item.specific_date ? WEEKDAY_LABELS[new Date(`${item.specific_date}T12:00:00Z`).getUTCDay()] : formatWorkDays(item.work_days) },
                { key: "expected_start_time", label: "Jornada", render: (item) => `${String(item.expected_start_time).slice(0, 5)}–${String(item.expected_end_time).slice(0, 5)}${item.ends_next_day ? " (+1 dia)" : ""}` },
                { key: "expected_lunch_start_time", label: "Almoço", render: (item) => item.expected_lunch_start_time ? `${String(item.expected_lunch_start_time).slice(0, 5)}–${String(item.expected_lunch_end_time).slice(0, 5)}` : "Sem intervalo fixo" },
                { key: "version", label: "Versão", render: (item) => `v${item.version || 1}` },
                { key: "schedule_status", label: "Status", render: (item) => <Badge tone={item.schedule_status === "published" ? "green" : "yellow"}>{item.schedule_status === "published" ? "Publicada" : "Rascunho"}</Badge> }
              ]}
              defaultValues={{
                active: true,
                title: "Escala de trabalho",
                schedule_type: "recurring",
                schedule_status: "draft",
                work_days: [1, 2, 3, 4, 5, 6],
                expected_start_time: "08:00",
                expected_end_time: "17:00",
                expected_lunch_start_time: "12:00",
                expected_lunch_end_time: "13:00",
                expected_lunch_minutes: 60,
                secondary_break_minutes: 15,
                effective_from: dateKeyInTimezone(),
                priority: 10
              }}
              omitFieldNamesOnSave={["employees", "branches", "departments", "shift_templates", "schedule_breaks", "created_at", "updated_at"]}
            />
          </>
        ) : null}

        {tab === "turns" ? (
          <ResourceManager
            disableShell
            title="Modelos reutilizáveis de turno"
            description="Padronize abertura, intermediário, fechamento e jornadas noturnas com tolerâncias e almoço."
            endpoint="/api/admin/shift-templates"
            collectionKey="shiftTemplates"
            createLabel="Novo modelo de turno"
            createTitle="Criar modelo de turno"
            editTitle="Editar modelo de turno"
            saveLabel="Salvar modelo"
            fields={[
              { name: "name", label: "Nome do turno", required: true },
              { name: "code", label: "Código curto", required: true },
              { name: "branch_id", label: "Filial (vazio = todas)", ...branchSelect },
              { name: "department_id", label: "Setor (opcional)", ...departmentSelect },
              { name: "start_time", label: "Entrada", type: "time", required: true },
              { name: "end_time", label: "Saída", type: "time", required: true },
              { name: "ends_next_day", label: "Termina no dia seguinte", type: "checkbox" },
              { name: "lunch_start_time", label: "Início do almoço", type: "time" },
              { name: "lunch_end_time", label: "Fim do almoço", type: "time" },
              { name: "lunch_minutes", label: "Duração do almoço", type: "number" },
              { name: "entry_tolerance_minutes", label: "Tolerância de entrada", type: "number" },
              { name: "exit_tolerance_minutes", label: "Tolerância de saída", type: "number" },
              { name: "overtime_allowed", label: "Permite hora extra", type: "checkbox" },
              { name: "effective_from", label: "Vigente desde", type: "date", required: true },
              { name: "effective_until", label: "Vigente até", type: "date" },
              { name: "active", label: "Modelo ativo", type: "checkbox" }
            ]}
            columns={[
              { key: "name", label: "Modelo" },
              { key: "code", label: "Código" },
              { key: "start_time", label: "Jornada", render: (item) => `${String(item.start_time).slice(0, 5)}–${String(item.end_time).slice(0, 5)}${item.ends_next_day ? " (+1 dia)" : ""}` },
              { key: "lunch_start_time", label: "Almoço", render: (item) => item.lunch_start_time ? `${String(item.lunch_start_time).slice(0, 5)}–${String(item.lunch_end_time).slice(0, 5)}` : "Flexível" },
              { key: "daily_minutes", label: "Carga líquida", render: (item) => `${Math.floor(item.daily_minutes / 60)}h${String(item.daily_minutes % 60).padStart(2, "0")}` },
              { key: "active", label: "Status", render: (item) => activeBadge(item.active) }
            ]}
            defaultValues={{
              active: true,
              overtime_allowed: true,
              start_time: "08:00",
              end_time: "17:00",
              lunch_start_time: "12:00",
              lunch_end_time: "13:00",
              lunch_minutes: 60,
              entry_tolerance_minutes: 15,
              exit_tolerance_minutes: 15,
              effective_from: dateKeyInTimezone()
            }}
            omitFieldNamesOnSave={["branches", "departments", "created_at", "updated_at", "daily_minutes"]}
          />
        ) : null}

        {tab === "branches" ? (
          <div className="grid gap-6">
          <ResourceManager
            disableShell
            title="Funcionamento de cada filial"
            description="O horário comercial e operacional da unidade não substitui a jornada individual dos funcionários."
            endpoint="/api/admin/branch-operating-hours"
            collectionKey="operatingHours"
            createLabel="Configurar dia da semana"
            createTitle="Configurar funcionamento"
            editTitle="Alterar funcionamento"
            saveLabel="Salvar horário da filial"
            fields={[
              { name: "branch_id", label: "Filial", ...branchSelect, required: true },
              { name: "weekday", label: "Dia da semana", type: "select", options: weekdayOptions, required: true },
              { name: "public_open_time", label: "Abertura ao público", type: "time" },
              { name: "public_close_time", label: "Fechamento ao público", type: "time" },
              { name: "internal_open_time", label: "Início da operação interna", type: "time" },
              { name: "internal_close_time", label: "Fim da operação interna", type: "time" },
              { name: "crosses_midnight", label: "Operação atravessa a meia-noite", type: "checkbox" },
              { name: "is_closed", label: "Filial fechada neste dia", type: "checkbox" },
              { name: "effective_from", label: "Vigente desde", type: "date", required: true },
              { name: "effective_until", label: "Vigente até", type: "date" }
            ]}
            columns={[
              { key: "branches", label: "Filial", render: (item) => item.branches?.name || "-" },
              { key: "weekday", label: "Dia", render: (item) => WEEKDAY_LABELS[item.weekday] },
              { key: "public_open_time", label: "Público", render: (item) => item.is_closed ? "Fechada" : `${String(item.public_open_time).slice(0, 5)}–${String(item.public_close_time).slice(0, 5)}` },
              { key: "internal_open_time", label: "Operação interna", render: (item) => item.is_closed ? "-" : `${String(item.internal_open_time).slice(0, 5)}–${String(item.internal_close_time).slice(0, 5)}` },
              { key: "effective_from", label: "Vigência", render: (item) => `${item.effective_from}${item.effective_until ? ` a ${item.effective_until}` : ""}` }
            ]}
            defaultValues={{
              weekday: 1,
              public_open_time: "07:00",
              public_close_time: "22:00",
              internal_open_time: "05:30",
              internal_close_time: "23:00",
              effective_from: dateKeyInTimezone()
            }}
            omitFieldNamesOnSave={["branches", "created_at", "updated_at"]}
          />
          <ResourceManager
            disableShell
            title="Exceções e horários especiais"
            description="Configure domingos, feriados, inventários e mudanças pontuais sem alterar a semana padrão."
            endpoint="/api/admin/branch-operating-exceptions"
            collectionKey="operatingExceptions"
            createLabel="Novo horário especial"
            createTitle="Criar horário especial"
            editTitle="Editar horário especial"
            saveLabel="Salvar exceção"
            fields={[
              { name: "branch_id", label: "Filial", ...branchSelect, required: true },
              { name: "exception_date", label: "Data especial", type: "date", required: true },
              { name: "public_open_time", label: "Abertura ao público", type: "time" },
              { name: "public_close_time", label: "Fechamento ao público", type: "time" },
              { name: "internal_open_time", label: "Início da operação interna", type: "time" },
              { name: "internal_close_time", label: "Fim da operação interna", type: "time" },
              { name: "crosses_midnight", label: "Atravessa a meia-noite", type: "checkbox" },
              { name: "is_closed", label: "Filial fechada nesta data", type: "checkbox" },
              { name: "reason", label: "Motivo", type: "textarea", required: true }
            ]}
            columns={[
              { key: "exception_date", label: "Data" },
              { key: "branches", label: "Filial", render: (item) => item.branches?.name || "-" },
              { key: "public_open_time", label: "Horário público", render: (item) => item.is_closed ? "Fechada" : `${String(item.public_open_time).slice(0, 5)}–${String(item.public_close_time).slice(0, 5)}` },
              { key: "reason", label: "Motivo" }
            ]}
            defaultValues={{ public_open_time: "08:00", public_close_time: "18:00", internal_open_time: "07:00", internal_close_time: "19:00" }}
            omitFieldNamesOnSave={["branches", "created_at", "updated_at"]}
          />
          </div>
        ) : null}

        {tab === "coverage" ? (
          <div className="grid gap-6">
            <CoverageOverview />
            <ResourceManager
              disableShell
              title="Setores operacionais"
              description="Cadastre frente de caixa, açougue, padaria, hortifruti, reposição e demais áreas."
              endpoint="/api/admin/departments"
              collectionKey="departments"
              createLabel="Novo setor"
              createTitle="Cadastrar setor"
              editTitle="Editar setor"
              saveLabel="Salvar setor"
              fields={[
                { name: "branch_id", label: "Filial (vazio = setor global)", ...branchSelect },
                { name: "name", label: "Nome do setor", required: true },
                { name: "code", label: "Código interno" },
                { name: "active", label: "Setor ativo", type: "checkbox" }
              ]}
              columns={[
                { key: "name", label: "Setor" },
                { key: "code", label: "Código" },
                { key: "branches", label: "Filial", render: (item) => item.branches?.name || "Todas" },
                { key: "active", label: "Status", render: (item) => activeBadge(item.active) }
              ]}
              defaultValues={{ active: true }}
              omitFieldNamesOnSave={["branches", "created_at", "updated_at"]}
            />
            <ResourceManager
              disableShell
              title="Cobertura mínima por setor"
              description="Defina quantos funcionários são necessários em cada faixa de horário."
              endpoint="/api/admin/staffing-requirements"
              collectionKey="staffingRequirements"
              createLabel="Nova regra de cobertura"
              createTitle="Definir cobertura"
              editTitle="Alterar cobertura"
              saveLabel="Salvar cobertura"
              fields={[
                { name: "branch_id", label: "Filial", ...branchSelect, required: true },
                { name: "department_id", label: "Setor", ...departmentSelect, required: true },
                { name: "weekday", label: "Dia da semana", type: "select", options: weekdayOptions, required: true },
                { name: "start_time", label: "Início da faixa", type: "time", required: true },
                { name: "end_time", label: "Fim da faixa", type: "time", required: true },
                { name: "crosses_midnight", label: "Faixa atravessa a meia-noite", type: "checkbox" },
                { name: "minimum_employees", label: "Quantidade mínima", type: "number", required: true },
                { name: "ideal_employees", label: "Quantidade ideal", type: "number", required: true },
                { name: "effective_from", label: "Vigente desde", type: "date", required: true },
                { name: "effective_until", label: "Vigente até", type: "date" },
                { name: "active", label: "Regra ativa", type: "checkbox" }
              ]}
              columns={[
                { key: "branches", label: "Filial", render: (item) => item.branches?.name || "-" },
                { key: "departments", label: "Setor", render: (item) => item.departments?.name || "-" },
                { key: "weekday", label: "Dia", render: (item) => WEEKDAY_LABELS[item.weekday] },
                { key: "start_time", label: "Faixa", render: (item) => `${String(item.start_time).slice(0, 5)}–${String(item.end_time).slice(0, 5)}` },
                { key: "minimum_employees", label: "Cobertura", render: (item) => `Mín. ${item.minimum_employees} · Ideal ${item.ideal_employees}` },
                { key: "active", label: "Status", render: (item) => activeBadge(item.active) }
              ]}
              defaultValues={{ active: true, weekday: 1, start_time: "08:00", end_time: "12:00", minimum_employees: 1, ideal_employees: 2, effective_from: dateKeyInTimezone() }}
              omitFieldNamesOnSave={["branches", "departments", "created_at", "updated_at"]}
            />
          </div>
        ) : null}

        {tab === "special" ? (
          <div className="grid gap-6">
            <ResourceManager
              disableShell
              title="Feriados, folgas e dias especiais"
              description="Integre o funcionamento excepcional à escala sem gerar falta enquanto a operação estiver pendente."
              endpoint="/api/admin/holidays"
              collectionKey="holidays"
              createLabel="Novo dia especial"
              createTitle="Cadastrar dia especial"
              editTitle="Editar dia especial"
              saveLabel="Salvar dia especial"
              fields={[
                { name: "branch_id", label: "Filial (vazio = todas)", ...branchSelect },
                { name: "holiday_date", label: "Data", type: "date" },
                { name: "title", label: "Descrição" },
                { name: "type", label: "Tipo", type: "select", options: [{ label: "Feriado", value: "holiday" }, { label: "Folga", value: "day_off" }, { label: "Sem expediente", value: "no_work" }] },
                { name: "active", label: "Ativo", type: "checkbox" }
              ]}
              columns={[
                { key: "holiday_date", label: "Data" },
                { key: "title", label: "Descrição" },
                { key: "type", label: "Tipo" },
                { key: "branches", label: "Filial", render: (item) => item.branches?.name || "Todas" },
                { key: "active", label: "Status", render: (item) => activeBadge(item.active) }
              ]}
              defaultValues={{ type: "holiday", active: true }}
              omitFieldNamesOnSave={["branches", "created_at", "updated_at"]}
            />
            <ResourceManager
              disableShell
              title="Autorização temporária em outra filial"
              description="Libera o ponto e registra a cobertura em outra unidade dentro de um período."
              endpoint="/api/admin/branch-authorizations"
              collectionKey="authorizations"
              createLabel="Nova autorização"
              createTitle="Autorizar outra filial"
              editTitle="Editar autorização"
              saveLabel="Salvar autorização"
              fields={[
                { name: "employee_id", label: "Funcionário", ...employeeSelect },
                { name: "branch_id", label: "Filial autorizada", ...branchSelect },
                { name: "starts_on", label: "Início", type: "date" },
                { name: "ends_on", label: "Fim", type: "date" },
                { name: "reason", label: "Motivo", type: "textarea" },
                { name: "active", label: "Autorização ativa", type: "checkbox" }
              ]}
              columns={[
                { key: "employees", label: "Funcionário", render: (item) => item.employees?.full_name || "-" },
                { key: "branches", label: "Filial", render: (item) => item.branches?.name || "-" },
                { key: "starts_on", label: "Período", render: (item) => `${item.starts_on} a ${item.ends_on}` },
                { key: "active", label: "Status", render: (item) => activeBadge(item.active) }
              ]}
              defaultValues={{ active: true }}
              omitFieldNamesOnSave={["employees", "branches", "created_at", "updated_at"]}
            />
          </div>
        ) : null}
      </div>
    </AdminShell>
  );
}
