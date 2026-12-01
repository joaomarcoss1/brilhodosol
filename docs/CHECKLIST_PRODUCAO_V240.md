# Checklist de produção v2.4

## Antes

- [ ] Backup e restauração testados.
- [ ] `PRECHECK_V240.sql` salvo.
- [ ] Mesmas variáveis do Supabase atual confirmadas na Vercel.
- [ ] Migrations `023` a `028` aprovadas em staging.
- [ ] Janela de atualização comunicada.

## Validação técnica

- [ ] `npm ci`
- [ ] `npm run migrations:check`
- [ ] `npm run typecheck`
- [ ] `npm test`
- [ ] `npm run lint`
- [ ] `npm audit --omit=dev`
- [ ] `npm run build`
- [ ] `POSTCHECK_V240.sql` sem redução de contagens.
- [ ] GPS, endereço e raio das quatro unidades iguais ao pré-check.

## Homologação de folha

- [ ] Divisor de hora/dia revisado por funcionário.
- [ ] Regra por filial e convenção revisada.
- [ ] INSS, IRRF e FGTS homologados pela contabilidade.
- [ ] Rubricas com incidências e vigência conferidas.
- [ ] Hora extra comum, domingo, feriado, folga e noturna testada.
- [ ] Destinos pagar, banco e divisão testados.
- [ ] Estorno do banco de horas mantém o lançamento anterior.
- [ ] Ajuste de folha cria nova rubrica e não sobrescreve a original.
- [ ] Pendente de ponto bloqueia o fluxo normal.
- [ ] Aprovação RH e financeira testadas com perfis diferentes.
- [ ] PDF e Excel conferidos contra a memória de cálculo.
- [ ] Folha fechada/paga bloqueia alterações retroativas.

## Mobile e operação

- [ ] Ponto com GPS em Android e iPhone reais.
- [ ] Teclado, rolagem, botões e cards funcionam em 360 px.
- [ ] Admin web testado em notebook e monitor grande.
- [ ] Piloto executado em uma loja antes das quatro unidades.
