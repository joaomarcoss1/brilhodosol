# Atualização v2.4 sem perda de dados

## Garantia estrutural

As migrations são aditivas e transacionais. Não há `TRUNCATE`, `DROP TABLE`,
`DROP COLUMN`, seed, reset de autenticação, alteração de PIN, atualização de
filial nem mudança de coordenadas GPS. A substituição de itens ocorre somente
quando um período de folha aberto é recalculado e fica limitada ao ID daquele
período; folhas fechadas e pagas são bloqueadas.

## Sequência segura

1. Confirme que `system_releases` contém a versão `2.3.0`.
2. Faça backup completo e teste a restauração.
3. Execute `PRECHECK_V240.sql` e exporte os resultados.
4. Aplique `023`, `024`, `025`, `026`, `027` e `028`, nessa ordem.
5. Publique o código v2.4 imediatamente após a migration `026`. O código v2.3
   tentava editar lançamentos do banco de horas; a v2.4 usa estornos imutáveis.
6. Execute `POSTCHECK_V240.sql` e compare contagens, salários e GPS.
7. No painel **Regras da folha**, configure divisores contratuais.
8. RH e contabilidade devem conferir e homologar regras/tabelas legais.
9. Recalcule uma competência aberta e confira a memória por rubrica.
10. Feche uma folha piloto apenas quando o checklist não tiver críticas.

## Vercel

Não mude `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` nem
`SUPABASE_SERVICE_ROLE_KEY`. Confirme que a service role existe somente no
servidor. Publicar código no Git/Vercel não apaga dados do Supabase.

## Retorno operacional

O retorno preferencial é redeploy da versão anterior do código, mantendo as
estruturas aditivas. Se for indispensável operar temporariamente com o código
v2.3, o responsável do banco deverá avaliar a remoção do trigger
`protect_hour_bank_ledger_v240`; isso reduz a garantia de imutabilidade e não
deve ser automatizado. Nunca reverta migrations apagando as novas tabelas.

## Fontes legais de referência

- INSS 2026: https://www.gov.br/inss/pt-br/direitos-e-deveres/inscricao-e-contribuicao/tabela-de-contribuicao-mensal
- IRRF 2026: https://www.gov.br/receitafederal/pt-br/assuntos/meu-imposto-de-renda/tabelas/2026
- FGTS: https://www.gov.br/trabalho-e-emprego/pt-br/servicos/trabalhador/fgts/fundo-de-garantia-do-tempo-de-servico-fgts

Essas referências entram como rascunho. Particularidades de categoria,
convenção coletiva, aprendizagem, afastamento e incidência de rubrica exigem
validação profissional.
