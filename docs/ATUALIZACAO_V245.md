# Atualização v2.4.5 — fluxo de justificativa

- O pedido de justificativa (atraso, saída antecipada, almoço fora do previsto) aparece no lugar dos
  botões de ponto, com o cursor no campo, contador do mínimo de caracteres e opção de cancelar.
  Antes o botão "Registrar agora" continuava ativo e fixo no rodapé, cobrindo o pedido; o funcionário
  tocava nele de novo e recebia o mesmo pedido em loop.
- Mensagens informam o horário previsto na escala (ex.: "Entrada 120 min depois do horário da escala (06:00)").
- Cache do app renovado (`brilho-ponto-v245`).

## Causa da fila de revisões (604 pontos em 02/12/2026)

Cerca de 90% das pendências vêm de escalas que não correspondem ao horário real de trabalho
(Natália, Arnaldo, Edvânia e Alannys): o sistema gera "atraso" ou "retorno do almoço atrasado" todos os dias.
Ajustar essas escalas no painel elimina as ocorrências falsas daqui para frente.

## v2.4.6 — mensagens de erro do painel administrativo

- Alterar uma escala já usada retornava "500 — não puderam ser atualizados" sem explicar o motivo.
  Agora o painel mostra a regra do banco (ex.: alteração retroativa) e como proceder: informar a nova
  data de início, e a escala anterior é encerrada automaticamente.
- 18 validações em 15 rotas do painel (escalas, turnos, folha, eventos, horários de filial, cobertura,
  solicitações, setores, banco de horas…) mostravam apenas "Revise os dados" em produção; agora mostram
  o campo e o problema.

## Ações administrativas de 02/12/2026

- Escalas de Arnaldo, Alannys, Edvânia e Natália ajustadas ao horário real a partir de 02/12 (versão 2;
  a versão anterior foi encerrada em 01/12 e permanece no histórico).
- 604 pontos pendentes de revisão aprovados em lote, por decisão do gestor.
