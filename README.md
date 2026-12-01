# Brilho do Sol Ponto e RH v2.4.3

Sistema web e mobile para ponto, RH, escalas flexíveis, banco de horas, quatro
unidades, GPS e folha profissional explicável.

## Estrutura do repositório

- O código da versão em produção fica na raiz (`src`, `supabase`, `public`).
  A cópia antiga v1.9.1 que ficava na raiz foi removida e a antiga subpasta
  `brilho-do-sol-ponto-rh-v240-profissional/` passou a ser a raiz. Na Vercel, a
  pasta de origem (Root Directory) do projeto é a raiz.
- `docs/ATUALIZACAO_V243.md`: correções do registro de ponto da versão atual.
- `docs/historico/`: relatórios e checklists das versões anteriores.

> **Dados pessoais:** nunca versione CPF, salário, PIN ou planilhas de
> colaboradores neste repositório. Cadastre e importe pelo painel
> administrativo. PINs são gravados somente como hash no banco.

## Atualização preservando o banco atual

A v2.4 é incremental. As migrations `023` a `028` não recriam o banco, não
executam seed e não apagam funcionários, salários, histórico salarial, pontos,
PINs, folhas fechadas, matriz, filiais, endereços, latitude, longitude ou raio
GPS.

Use o mesmo projeto Supabase e mantenha na Vercel exatamente a mesma
`NEXT_PUBLIC_SUPABASE_URL`. Apontar o aplicativo para outro projeto Supabase
fará os dados parecerem ausentes, mesmo que o banco original continue intacto.

Se a produção já recebeu a v2.3, faça backup, execute
`docs/PRECHECK_V240.sql` e aplique, nesta ordem:

```text
023_v240_folha_profissional_schema.sql
024_v240_folha_transacional.sql
025_v240_regras_contratuais.sql
026_v240_banco_horas_ledger.sql
027_v240_ajuste_folha_transacional.sql
028_v240_versionamento_regras_folha.sql
```

Depois execute `docs/POSTCHECK_V240.sql`. Não reaplique migrations antigas e
não use scripts de reset/seed em produção.

## O que mudou

- folha por rubricas com memória de cálculo, bases, incidências e versão;
- valores monetários calculados com precisão decimal e arredondamento no fim;
- tabelas de INSS, IRRF e FGTS versionadas e inicialmente em rascunho;
- homologação explícita de tabelas legais e regras por administrador master;
- divisor de salário-hora e salário-dia versionado por funcionário;
- horas extras classificadas por dia comum, domingo, feriado, folga e período noturno;
- valor calculado e valor aprovado separados, com justificativa obrigatória;
- banco de horas imutável: correções são lançamentos inversos rastreáveis;
- ajustes de folha como rubricas separadas, sem sobrescrever o cálculo original;
- conciliação do líquido do sistema com o total externo da contabilidade;
- fluxo de cálculo, conferência, aprovação RH, aprovação financeira, fechamento e pagamento;
- relatórios assinados com hash, bruto, INSS, IRRF, FGTS, líquido e versão do cálculo;
- interface responsiva reorganizada para desktop e celular.

As tabelas legais incluídas são referências oficiais de 2026, mas ficam com
status `draft`. O sistema não as aplica até o responsável contábil conferir as
fontes e homologá-las em **Administração → Regras da folha**.

## Abrir no VS Code

Requisitos: Node.js 20+, npm 10+, Supabase/PostgreSQL e HTTPS em produção.

```bash
npm ci
cp .env.example .env.local
npm run dev
```

Acesse `http://localhost:3000`.

Variáveis obrigatórias:

```env
NEXT_PUBLIC_SUPABASE_URL=https://seu-projeto.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=sua-chave-anon
SUPABASE_SERVICE_ROLE_KEY=sua-chave-service-role-apenas-no-servidor
MASTER_ADMIN_EMAIL=admin@empresa.com
MASTER_ADMIN_NAME=Administrador Master
MASTER_ADMIN_PASSWORD=uma-senha-forte
MASTER_SETUP_TOKEN=um-token-longo-e-seguro
NEXT_PUBLIC_APP_URL=http://localhost:3000
DEFAULT_TIMEZONE=America/Fortaleza
```

Nunca exponha `SUPABASE_SERVICE_ROLE_KEY` em variável `NEXT_PUBLIC_*`. O
`.env.local` é ignorado pelo Git.

## Rotas principais

- `/` — ponto mobile com PIN e GPS
- `/historico` e `/justificativa`
- `/admin` — dashboard
- `/admin/funcionarios` e `/admin/funcionarios/importar`
- `/admin/horarios` — horários por dia, semana flexível e ciclos
- `/admin/pontos`, `/admin/revisoes-ponto` e `/admin/horas-extras`
- `/admin/banco-de-horas`
- `/admin/folha`, `/admin/eventos-folha` e `/admin/regras-folha`
- `/admin/filiais`, `/admin/relatorios` e `/admin/auditoria`

## Validação local

```bash
npm run migrations:check
npm run typecheck
npm test
npm run lint
npm audit --omit=dev
npm run build
```

## Publicação

1. Congele alterações administrativas durante a janela de atualização.
2. Faça backup completo do Supabase.
3. Salve o resultado do pré-check v2.4.
4. Aplique as migrations `023` a `028` em staging e depois em produção.
5. Publique este código no Git/Vercel sem mudar as variáveis do Supabase.
6. Rode o pós-check e compare todas as contagens e coordenadas.
7. Homologue divisores, regras e tabelas legais com RH/contabilidade.
8. Teste uma folha piloto antes do primeiro fechamento real.

Consulte `docs/ATUALIZACAO_V240_SEM_PERDA_DE_DADOS.md` e
`docs/CHECKLIST_PRODUCAO_V240.md`.
