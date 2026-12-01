# Atualização v2.4.3 — correções no registro de ponto

Diagnóstico feito com os dados reais de produção (logs de tentativas de PIN e pontos gravados).
Nenhuma migration nova: basta publicar o código.

## Problemas encontrados e corrigidos

1. **PIN do colega ficava no campo.** Ao trocar de funcionário no mesmo aparelho, o PIN anterior
   continuava preenchido (4 dígitos, campo travado). O próximo funcionário não conseguia digitar o
   próprio PIN e recebia "PIN inválido". Agora o PIN, a jornada e a justificativa são limpos ao trocar
   de funcionário, ao tocar em **Concluir** e após 2 minutos sem uso. O campo não aceita mais
   preenchimento automático de senha do navegador. Também corrigido em Histórico e Justificativa.
2. **Busca sensível a acentos.** "Antonio", "Natalia", "Edvania", "Jose", "Joao" não encontravam
   ninguém. A busca agora ignora acentos, maiúsculas e hífens da matrícula, e aceita nome + sobrenome.
3. **Busca filtrada pela filial selecionada.** O campo "Filial de validação" filtrava a busca;
   funcionários de outra filial "sumiam". A busca agora mostra todos os ativos.
4. **Funcionário anterior continuava selecionado** escondendo os resultados de uma nova busca.
   Digitar outro nome troca de funcionário automaticamente.
5. **Nomes indistinguíveis na lista.** Todas as matrículas apareciam como "BS••••". Agora a lista mostra
   primeiro nome + inicial do sobrenome e os 3 últimos caracteres da matrícula.
6. **Erro de GPS genérico.** O erro do GPS do celular não era reconhecido e aparecia
   "Não foi possível concluir o registro". Agora há mensagens específicas (permissão negada, GPS
   desligado, tempo esgotado) e uma segunda tentativa automática com localização de rede/Wi-Fi.
7. **Escala em filial diferente do cadastro.** Quando a escala publicada aponta para outra filial e o
   funcionário está dentro do raio da filial do próprio cadastro, o ponto é aceito na filial do
   cadastro e vai para revisão (`filial_divergente_da_escala`) em vez de ser recusado.
8. **Diagnóstico.** Recusas do servidor após o PIN são gravadas em `pin_attempt_logs` com
   `reason = 'clock_rejected'` e o código em `attempted_name`. Falhas de GPS no aparelho são gravadas
   com `reason = 'client_gps_error'`.
9. Falha na consulta do limite de tentativas não bloqueia mais o ponto (antes: erro 503).
10. Autorização temporária duplicada para a mesma filial não gera mais erro 500.
11. Cálculo de minutos entre 00:00 e 00:59 protegido contra o formato "24h" de alguns navegadores.
12. Cache do app instalado renovado (`brilho-ponto-v243`).
13. Jornada sem almoço previsto (ex.: 13h às 19h) recomenda "Encerrar expediente" depois da entrada,
    em vez de "Início do almoço".

## Ajustes de cadastro recomendados (feitos pelo RH no painel)

Escalas publicadas em filial diferente do cadastro do funcionário — confirme qual está certa:

| Funcionário | Filial no cadastro | Filial na escala |
|---|---|---|
| Givanilson Rodrigues de Oliveira | Matriz | Construção |
| Gilvan Fernandes Ramos | Depósito | Filial 1° de Maio |
| Marcos Paulos Lopes dos Santos | Vila Biné | Matriz |
| Emerson Kenio da Silva Santos | Depósito | Construção |
| Antônio Domingos da Conceição | Depósito | Construção |

Funcionários que só tiveram PIN inválido (provavelmente não sabem o PIN): Ediane Monteiro Silva,
Alba Rejane Martins Borges e Antônio Domingos da Conceição. Redefina o PIN e informe a cada um.
Nunca tentaram usar o sistema: Daiane Borges Vieira, Valdeci Souza dos Santos e Emerson Kenio da Silva Santos.

## Como ver por que alguém não conseguiu bater o ponto

```sql
select created_at at time zone 'America/Fortaleza' as horario, e.full_name, l.reason, l.attempted_name
from pin_attempt_logs l left join employees e on e.id = l.employee_id
where l.reason in ('clock_rejected', 'client_gps_error', 'invalid_pin_state', 'invalid_pin_register')
order by l.created_at desc limit 100;
```
