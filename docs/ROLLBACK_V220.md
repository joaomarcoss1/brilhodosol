# Rollback seguro v2.2

## Código

Se o problema estiver somente na aplicação, republique na Vercel o último
deployment estável ou reverta o commit da v2.2. Não troque as variáveis do
Supabase. As colunas novas são aditivas e não impedem o código v2.1 de consultar
as colunas antigas.

## Banco

Não tente desfazer a migration removendo colunas ou tabelas durante um
incidente. Isso cria risco maior que manter estruturas novas sem uso.

1. Interrompa temporariamente as mutações.
2. Salve logs, horário e operação que falhou.
3. Compare o pós-check com o pré-check.
4. Se não houve alteração indevida nos dados, mantenha a migration e volte
   somente o código.
5. Se houve divergência confirmada, restaure o backup em um projeto de
   recuperação controlado.
6. Valide a restauração antes de alterar o projeto de produção.

A restauração completa deve seguir o procedimento oficial do Supabase e a
política da empresa. Nunca use `supabase db reset` em produção.
