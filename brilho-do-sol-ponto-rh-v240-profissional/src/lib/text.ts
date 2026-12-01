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
