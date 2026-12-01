# Relatório de correções v2.2

## Integridade

- funcionários, salário inicial e escala inicial passaram a compartilhar uma
  transação;
- edição cadastral, PIN e histórico salarial passaram a compartilhar uma
  transação;
- edição em massa possui lista branca, limite de 200, validação integral de
  escopo e rollback do lote;
- ajustes preservam o ponto original e criam uma substituição auditável;
- folhas fechadas ou pagas bloqueiam mudanças de salário, ponto e escala.

## Importação

- parser CSV compatível com aspas, separadores e quebras de linha;
- células ausentes mantêm o valor existente;
- prévia mostra antes/depois;
- cada campo alterado pode ser desmarcado;
- salário, PIN, filial, status, banco, escala e admissão exigem confirmações
  específicas;
- limites de 10 MB e 1.000 linhas;
- hash de PIN nunca retorna ao cliente.

## Escalas

- semana completa com regra independente por dia;
- folgas, jornada noturna e intervalos;
- ciclos rotativos e data âncora;
- versionamento de regras publicadas;
- instantâneo da escala usado no ponto;
- conflitos, competências fechadas e permissões validados no backend.

## Fluidez e manutenção

- cache de opções e consultas administrativas;
- deduplicação de requisições GET;
- timeout e mensagens recuperáveis;
- paginação nas listagens principais;
- rotas e formulários responsivos;
- documentação de instalação, migração, rollback e produção.
