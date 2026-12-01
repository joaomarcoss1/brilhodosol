/**
 * Normaliza texto para busca: remove acentos, ignora maiúsculas/minúsculas,
 * hífens, pontos e espaços repetidos. "Antonio" encontra "Antônio" e
 * "bsm004" encontra "BSM-004".
 */
export function normalizeSearchText(value: unknown) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Retorna true quando todas as palavras digitadas aparecem no nome
 * (em qualquer ordem) ou quando o termo compacto aparece na matrícula.
 */
export function matchesEmployeeSearch(
  term: string,
  employee: { full_name?: string | null; registration_code?: string | null }
) {
  const normalizedTerm = normalizeSearchText(term);
  if (!normalizedTerm) return false;
  const name = normalizeSearchText(employee.full_name);
  const words = normalizedTerm.split(" ");
  if (words.every((word) => name.includes(word))) return true;
  const code = normalizeSearchText(employee.registration_code).replace(/\s/g, "");
  return Boolean(code) && code.includes(normalizedTerm.replace(/\s/g, ""));
}

// Primeiro e segundo nome + inicial do último sobrenome: "Antônio Carlos C.",
// "Antônio Santana C.". Só o primeiro nome deixava três "Antônio" iguais na lista.
export function shortName(fullName: string) {
  const connectors = new Set(["da", "das", "de", "do", "dos", "e"]);
  const parts = String(fullName || "").trim().split(/\s+/).filter((part) => part && !connectors.has(part.toLowerCase()));
  if (!parts.length) return "Funcionário";
  if (parts.length === 1) return parts[0];
  if (parts.length === 2) return `${parts[0]} ${parts[1].charAt(0).toUpperCase()}.`;
  return `${parts[0]} ${parts[1]} ${parts[parts.length - 1].charAt(0).toUpperCase()}.`;
}
