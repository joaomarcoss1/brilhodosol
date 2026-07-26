# Segurança v2.2

## Controles aplicados

- autenticação administrativa antes das rotas protegidas;
- permissões granulares e escopo de filial;
- validação Zod e listas brancas nos fluxos alterados;
- RPCs críticos `SECURITY DEFINER` revogados para `public`, `anon` e
  `authenticated`, com execução somente por `service_role`;
- validação de permissão repetida dentro dos RPCs;
- PIN com quatro dígitos transformado em bcrypt exclusivamente no backend;
- auditoria sem PIN, hash, token ou chave bancária completa;
- CSP, HSTS, anti-frame e política de permissões já existentes;
- nenhuma credencial ou `.env.local` incluído no pacote.

## Dependências

ExcelJS foi mantido por compatibilidade, mas seus componentes internos de ZIP
foram atualizados por `overrides` compatíveis. O smoke test criou e releu uma
planilha real. `npm audit --omit=dev` terminou com zero vulnerabilidades.

## Operação

A `SUPABASE_SERVICE_ROLE_KEY` deve existir apenas no ambiente do servidor da
Vercel. Qualquer suspeita de exposição exige rotação imediata no Supabase e
atualização das variáveis da Vercel.

O sistema reduz riscos técnicos, mas produção ainda exige backup, homologação,
monitoramento e revisão periódica de permissões.
