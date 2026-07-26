"use client";

import { AdminShell } from "@/components/admin/AdminShell";
import { ResourceManager, activeBadge } from "@/components/admin/ResourceManager";
import { Badge } from "@/components/ui/badge";

export default function Page() {
  return (
    <AdminShell>
      <ResourceManager
        disableShell
        title="Eventos da prévia gerencial"
        description="Configure bonificações, adicionais, descontos e referências. Encargos legais não são apresentados como definitivos."
        endpoint="/api/admin/payroll-events"
        collectionKey="payrollEvents"
        createLabel="Novo evento gerencial"
        createTitle="Criar evento gerencial"
        editTitle="Editar evento gerencial"
        saveLabel="Salvar evento"
        fields={[
          { name: "code", label: "Código", required: true },
          { name: "name", label: "Nome do evento", required: true },
          {
            name: "event_type", label: "Natureza", type: "select",
            options: [{ label: "Acréscimo", value: "earning" }, { label: "Desconto", value: "discount" }, { label: "Informativo", value: "informational" }]
          },
          {
            name: "calculation_type", label: "Forma de cálculo", type: "select",
            options: [{ label: "Valor fixo", value: "fixed" }, { label: "Percentual", value: "percentage" }, { label: "Quantidade", value: "quantity" }, { label: "Manual", value: "manual" }]
          },
          { name: "percentage", label: "Percentual", type: "number" },
          { name: "fixed_value", label: "Valor fixo", type: "number" },
          { name: "branch_id", label: "Filial específica", type: "select", optionsEndpoint: "/api/admin/options/branches?status=all", optionsKey: "branches", optionLabel: "name" },
          { name: "effective_from", label: "Início da vigência", type: "date" },
          { name: "effective_until", label: "Fim da vigência", type: "date" },
          { name: "esocial_nature_code", label: "Natureza eSocial" },
          { name: "incidence_inss", label: "Incide INSS", type: "checkbox" },
          { name: "incidence_irrf", label: "Incide IRRF", type: "checkbox" },
          { name: "incidence_fgts", label: "Incide FGTS", type: "checkbox" },
          {
            name: "homologation_status", label: "Homologação", type: "select",
            options: [{ label: "Rascunho", value: "draft" }, { label: "Homologado", value: "homologated" }, { label: "Inativo", value: "inactive" }]
          },
          { name: "taxable", label: "Sinalizar para conferência tributária", type: "checkbox" },
          { name: "active", label: "Evento ativo", type: "checkbox" }
        ]}
        columns={[
          { key: "code", label: "Código" },
          { key: "name", label: "Evento" },
          { key: "event_type", label: "Natureza", render: (item) => <Badge tone={item.event_type === "earning" ? "green" : item.event_type === "discount" ? "red" : "neutral"}>{item.event_type === "earning" ? "Acréscimo" : item.event_type === "discount" ? "Desconto" : "Informativo"}</Badge> },
          { key: "calculation_type", label: "Cálculo" },
          { key: "homologation_status", label: "Homologação", render: (item) => <Badge tone={item.homologation_status === "homologated" ? "green" : "yellow"}>{item.homologation_status || "draft"}</Badge> },
          { key: "active", label: "Status", render: (item) => activeBadge(item.active) }
        ]}
        defaultValues={{ event_type: "earning", calculation_type: "manual", taxable: false, incidence_inss: false, incidence_irrf: false, incidence_fgts: false, homologation_status: "draft", effective_from: new Date().toISOString().slice(0, 10), active: true }}
        omitFieldNamesOnSave={["created_at", "updated_at"]}
      />
    </AdminShell>
  );
}
