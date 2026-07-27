import { describe, expect, it } from "vitest";
import { buildResourceSavePayload } from "@/lib/client/resource-payload";

describe("buildResourceSavePayload", () => {
  it("envia somente os campos declarados pelo formulário", () => {
    const payload = buildResourceSavePayload({
      fields: [{ name: "full_name" }, { name: "role" }],
      form: {
        full_name: "Funcionário Teste",
        role: "Operador",
        schedule_confirmed: true,
        salary_hour_divisor: 220,
        branches: { name: "Matriz" }
      },
      editingId: "employee-id"
    });

    expect(payload).toEqual({
      full_name: "Funcionário Teste",
      role: "Operador",
      id: "employee-id"
    });
  });

  it("respeita campos omitidos por permissão", () => {
    const payload = buildResourceSavePayload({
      fields: [{ name: "full_name" }, { name: "monthly_salary" }],
      form: {
        full_name: "Funcionário Teste",
        monthly_salary: 2500
      },
      editingId: "employee-id",
      omitFieldNames: ["monthly_salary"]
    });

    expect(payload).toEqual({
      full_name: "Funcionário Teste",
      id: "employee-id"
    });
  });
});
