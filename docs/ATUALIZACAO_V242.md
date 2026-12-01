# Atualização v2.4.2

Esta versão corrige:

- edição de funcionários com bloqueio de campos internos;
- divergência entre filial selecionada e filial definida pela escala;
- uso profissional de escalas publicadas em outra filial;
- mensagens genéricas no registro do ponto;
- atualização da filial do ponto antes da validação do GPS;
- cache antigo do aplicativo instalado no celular;
- erro do `closure_checklist` da folha incluído na migration 029;
- sintaxe da migration 022 com alias reservado corrigida no projeto.

## Preservação dos dados

As migrations 029 e 030 são incrementais. Elas não removem funcionários,
salários, históricos salariais, pontos existentes, filiais, matriz, endereços,
coordenadas ou configurações de GPS.

## Ordem para quem já aplicou até a migration 029

Execute somente:

`supabase/migrations/030_v242_integridade_escala_registro_ponto.sql`

Depois envie o código ao GitHub e aguarde o novo deploy da Vercel.

## Validação após o deploy

1. Abra o app no celular e atualize a página.
2. Se o app estiver instalado, feche e abra novamente para ativar o novo cache.
3. Escolha o funcionário e informe o PIN.
4. Toque em **Continuar**.
5. Confirme que aparece “Filial definida automaticamente pela escala publicada”.
6. Teste o GPS e registre o próximo ponto recomendado.

Se a escala publicada apontar para outra filial, o sistema passa a selecionar
essa unidade antes de calcular o GPS. A própria escala publicada é reconhecida
como autorização formal da jornada, sem remover a opção de autorização
temporária administrativa.
