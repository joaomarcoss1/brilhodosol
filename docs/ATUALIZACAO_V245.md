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
