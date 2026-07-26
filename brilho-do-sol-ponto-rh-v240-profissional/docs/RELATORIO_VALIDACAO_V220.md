# Relatório de validação v2.2

Data de preparação: 25/07/2026.

## Resultado local

- TypeScript (`tsc --noEmit`): aprovado
- ESLint: aprovado
- Testes automatizados: 37 aprovados em 7 arquivos
- Verificador de migrations: aprovado
- Build Next.js 15.5.21: aprovado
- Smoke test XLSX de escrita e leitura: aprovado
- `npm audit --omit=dev`: 0 vulnerabilidades conhecidas

## Escopo coberto

- jornadas diurnas e noturnas;
- múltiplos intervalos;
- folgas e rascunhos;
- horários diferentes por dia;
- ciclo rotativo 12x36;
- cálculo de folha e horas extras;
- feriados e decisões operacionais;
- validação de payloads;
- preservação estática de dados nas migrations.

## Limite da validação

O pacote não possui credenciais nem uma cópia do banco de produção. A migration
foi verificada estruturalmente e deve ser executada primeiro em uma cópia ou
ambiente de homologação do Supabase, usando os scripts de pré e pós-check. GPS
deve ser homologado em HTTPS e em aparelho real, pois o navegador e o sistema
operacional influenciam a precisão.
