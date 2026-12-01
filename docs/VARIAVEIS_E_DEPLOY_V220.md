# Variáveis, Git, Vercel e Supabase

## Variáveis

Obrigatórias:

```env
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
MASTER_ADMIN_EMAIL=
MASTER_ADMIN_NAME=
MASTER_ADMIN_PASSWORD=
MASTER_SETUP_TOKEN=
NEXT_PUBLIC_APP_URL=
DEFAULT_TIMEZONE=America/Fortaleza
```

Opcionais:

```env
COMPANY_REPORT_NAME=Brilho do Sol Supermercado
NEXT_PUBLIC_GOOGLE_MAPS_API_KEY=
```

## Supabase

Em uma base v2.1, cole e execute somente
`supabase/migrations/021_v220_integridade_escalas_performance.sql` no SQL
Editor. Faça backup e rode os scripts de pré e pós-check.

## Git

```bash
git add .
git status
git commit -m "release: Brilho do Sol Ponto RH v2.2.0"
git push origin sua-branch
```

Antes do commit, confirme que `.env`, `.env.local`, dumps, planilhas e dados
reais não aparecem em `git status`.

## Vercel

1. Importe ou atualize o repositório.
2. Use o preset Next.js e Node.js 20 ou superior.
3. Cadastre as variáveis em Production.
4. Confirme que a URL Supabase é a mesma da produção atual.
5. Publique somente depois da migration.
6. Teste `/admin/login`, `/`, `/admin/filiais` e `/admin/horarios`.

Build command: `npm run build`. Install command: `npm ci`.
