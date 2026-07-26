# Changelog v2.2.0

## Banco e integridade

- migration incremental `021`;
- RPCs transacionais para funcionários, lotes, PINs, pontos e escalas;
- versionamento de escala e instantâneo aplicado ao ponto;
- índices adicionais de consulta;
- preservação explícita das filiais e coordenadas GPS.

## Escalas

- construtor semanal de 1 a 7 dias;
- entrada, saída, intervalo, folga e jornada noturna por dia;
- publicação ou rascunho;
- substituição controlada de conflitos;
- ciclos de revezamento com data âncora;
- justificativa e histórico de versões.

## Funcionários e importação

- validação estrita de campos;
- campos ausentes não limpam cadastros existentes;
- comparação antes/depois na prévia;
- confirmação explícita;
- limites de arquivo e lote;
- salário e PIN protegidos por permissões específicas.

## Desempenho e segurança

- cache e deduplicação de GETs administrativos;
- timeout de rede com mensagem recuperável;
- dependências transitivas de XLSX atualizadas;
- auditoria de produção sem vulnerabilidades conhecidas;
- documentação operacional de atualização e reversão.
