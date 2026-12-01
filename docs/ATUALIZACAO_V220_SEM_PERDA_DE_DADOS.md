# Atualização v2.2 sem perda de dados

## O que esta atualização preserva

A migration `021_v220_integridade_escalas_performance.sql` é aditiva e
transacional. Ela não contém `DELETE`, `TRUNCATE`, `DROP TABLE`, `DROP COLUMN`
nem `UPDATE public.branches`. Portanto, não redefine:

- funcionários ou PINs;
- salários e histórico;
- marcações e ajustes de ponto;
- folhas e itens;
- matriz, filiais, endereços ou coordenadas GPS.

Os dados não ficam dentro do ZIP ou do Git: permanecem no Supabase. Publicar o
frontend na Vercel não apaga o banco. O risco operacional real é apontar a
Vercel para outro projeto Supabase ou executar scripts antigos/destrutivos.

## Sequência obrigatória

1. Programe uma janela de manutenção curta.
2. Gere um backup completo pelo Supabase e confirme que ele pode ser restaurado.
3. Confirme que as variáveis da Vercel apontam para o projeto atual.
4. Execute `docs/PRECHECK_V220.sql` e exporte os resultados.
5. Confirme a presença de `save_work_schedule_v021`.
6. Execute apenas `supabase/migrations/021_v220_integridade_escalas_performance.sql`.
7. Execute `docs/POSTCHECK_V220.sql`.
8. Compare as contagens e assinaturas de funcionários, salários, pontos e GPS.
9. Publique o código e faça a homologação da filial piloto.

Se o pré-check indicar que a função v2.1 não existe, não force a migration:
aplique e valide primeiro `020_v021_professional_integrity.sql`.

## Variáveis que devem continuar iguais

```env
NEXT_PUBLIC_SUPABASE_URL
NEXT_PUBLIC_SUPABASE_ANON_KEY
SUPABASE_SERVICE_ROLE_KEY
```

Na Vercel, revise separadamente os ambientes Production, Preview e Development.
Nunca copie a `service_role` para uma variável `NEXT_PUBLIC_*`.

## Homologação mínima

- abrir matriz e cada filial e conferir endereço, marcador e raio;
- registrar entrada e saída com GPS em aparelho real;
- consultar o histórico do funcionário;
- cadastrar e editar um funcionário de teste;
- criar uma semana com horários diferentes e uma folga;
- validar um ciclo 12x36;
- importar uma planilha de teste e revisar a prévia;
- calcular uma folha de teste sem fechar a competência;
- conferir auditoria e escopo de um gerente de filial.

## Reversão

O código anterior pode ser republicado pelo Git/Vercel. A migration é aditiva;
não remova colunas novas durante uma emergência. Caso o pós-check demonstre
divergência de dados, interrompa o uso, preserve evidências e restaure o backup
em um projeto controlado antes de qualquer correção manual.
