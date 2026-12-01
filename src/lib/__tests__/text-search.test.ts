import { describe, expect, it } from "vitest";
import { matchesEmployeeSearch, normalizeSearchText } from "@/lib/text";

describe("busca pública de funcionários", () => {
  it("ignora acentos e maiúsculas", () => {
    expect(normalizeSearchText("Antônio CONCEIÇÃO")).toBe("antonio conceicao");
    expect(matchesEmployeeSearch("antonio", { full_name: "Antônio Santana da Costa" })).toBe(true);
    expect(matchesEmployeeSearch("Natalia", { full_name: "Natália Ferreira da Silva" })).toBe(true);
    expect(matchesEmployeeSearch("edvania", { full_name: "Edvânia Ribeiro Pereira" })).toBe(true);
    expect(matchesEmployeeSearch("joao", { full_name: "João Marcos" })).toBe(true);
  });

  it("aceita nome e sobrenome em qualquer ordem", () => {
    expect(matchesEmployeeSearch("costa antonio", { full_name: "Antônio Santana da Costa" })).toBe(true);
    expect(matchesEmployeeSearch("antonio silva", { full_name: "Antônio Santana da Costa" })).toBe(false);
  });

  it("encontra pela matrícula com ou sem hífen", () => {
    expect(matchesEmployeeSearch("bsm004", { full_name: "X", registration_code: "BSM-004" })).toBe(true);
    expect(matchesEmployeeSearch("BSM-004", { full_name: "X", registration_code: "BSM-004" })).toBe(true);
    expect(matchesEmployeeSearch("004", { full_name: "X", registration_code: "BSM-004" })).toBe(true);
  });

  it("não casa termo vazio", () => {
    expect(matchesEmployeeSearch("  ", { full_name: "Bruna Ferreira" })).toBe(false);
  });
});

import { shortName } from "@/lib/text";

describe("nome exibido na busca pública", () => {
  it("diferencia funcionários com o mesmo primeiro nome", () => {
    expect(shortName("Antônio Carlos Silva da Conceição")).toBe("Antônio Carlos C.");
    expect(shortName("Antônio Domingos da Conceição")).toBe("Antônio Domingos C.");
    expect(shortName("Antônio Santana da Costa")).toBe("Antônio Santana C.");
    expect(shortName("Bruna Ferreira")).toBe("Bruna F.");
    expect(shortName("Maria")).toBe("Maria");
  });
});
