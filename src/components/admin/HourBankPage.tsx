"use client";
import { ResourceManager } from "@/components/admin/ResourceManager";
import { Badge } from "@/components/ui/badge";
import { minutesToHourText } from "@/lib/format";
import { dateKeyInTimezone } from "@/lib/calculations";

const fields = [
  { name: "employee_id", label: "Funcionário", type: "select" as const, optionsEndpoint: "/api/admin/options/employees", optionsKey: "employees", optionLabel: "full_name" },
  { name: "branch_id", label: "Filial", type: "select" as const, optionsEndpoint: "/api/admin/branches?status=active", optionsKey: "branches", optionLabel: "name" },
  { name: "movement_date", label: "Data", type: "date" as const },
  { name: "minutes", label: "Minutos (+ crédito / - débito)", type: "number" as const },
  { name: "movement_type", label: "Tipo", type: "select" as const, options: [ { label: "Crédito de hora", value: "credit" }, { label: "Compensação", value: "compensation" }, { label: "Ajuste manual", value: "manual_adjustment" } ] },
  { name: "expires_on", label: "Validade do saldo", type: "date" as const },
  { name: "reason", label: "Motivo" }
];
const columns = [
  { key: "employees", label: "Funcionário", render: (item: any) => item.employees?.full_name || "-" },
  { key: "branches", label: "Filial", render: (item: any) => item.branches?.name || "-" },
  { key: "movement_date", label: "Data" },
  { key: "minutes", label: "Saldo", render: (item: any) => <Badge tone={Number(item.minutes) >= 0 ? "green" : "red"}>{minutesToHourText(item.minutes)}</Badge> },
  { key: "movement_type", label: "Tipo" },
  { key: "expires_on", label: "Validade", render: (item: any) => item.expires_on || "Sem expiração" },
  { key: "reason", label: "Motivo" }
];
export function HourBankPage() { return <ResourceManager title="Banco de horas" description="Livro-razão imutável: cada crédito ou débito permanece no histórico. Para corrigir um lançamento, registre outro movimento inverso com a justificativa correspondente." endpoint="/api/admin/hour-bank" collectionKey="movements" fields={fields} columns={columns} defaultValues={{ movement_date: dateKeyInTimezone(), movement_type: "manual_adjustment" }} createLabel="Novo movimento" createTitle="Registrar movimento" saveLabel="Registrar movimento" allowEdit={false} allowDeactivate={false} />; }
