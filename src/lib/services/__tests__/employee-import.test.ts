import { describe, expect, it } from "vitest";
import { parseEmployeeImportFile } from "@/lib/services/employee-import";

describe("importação protegida de funcionários", () => {
  it("interpreta CSV com separador, aspas e valor monetário brasileiro", async () => {
    const csv = [
      "matricula;nome_completo;cargo;filial;tipo_contratacao;salario;pin_opcional",
      '001;"Ana; Maria";Caixa;Matriz;mensalista;"2.500,75";1234'
    ].join("\r\n");
    const rows = await parseEmployeeImportFile(new File([csv], "funcionarios.csv", { type: "text/csv" }));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      registration_code: "001",
      full_name: "Ana; Maria",
      monthly_salary: 2500.75,
      pin: "1234",
      errors: []
    });
  });

  it("mantém a lista exata de campos presentes para não limpar dados existentes", async () => {
    const csv = [
      "matricula;cargo",
      "001;Operador"
    ].join("\n");
    const [row] = await parseEmployeeImportFile(new File([csv], "atualizacao.csv", { type: "text/csv" }));
    expect(row.present_fields).toEqual(["registration_code", "role"]);
    expect(row.present_fields).not.toContain("monthly_salary");
  });

  it("rejeita o formato binário legado .xls com orientação segura", async () => {
    await expect(parseEmployeeImportFile(new File(["arquivo"], "legado.xls"))).rejects.toThrow(".xlsx");
  });
});
