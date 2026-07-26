# Checklist de produção v2.2

## Antes da migration

- [ ] Backup completo do Supabase concluído e identificado
- [ ] Projeto Supabase atual confirmado pela URL
- [ ] Variáveis da Vercel exportadas/conferidas
- [ ] Resultado de `PRECHECK_V220.sql` salvo
- [ ] Migration v2.1 confirmada
- [ ] Janela de manutenção comunicada

## Depois da migration

- [ ] `POSTCHECK_V220.sql` sem falhas
- [ ] Totais de funcionários, salários, pontos, folhas e filiais preservados
- [ ] Assinatura GPS idêntica ao pré-check
- [ ] Registro `2.2.0` presente em `system_releases`
- [ ] Build de produção aprovado

## Homologação

- [ ] Login master e perfis limitados
- [ ] Matriz e todas as filiais no mapa
- [ ] Ponto com GPS em HTTPS/aparelho real
- [ ] Histórico e justificativa
- [ ] Cadastro, edição e importação de funcionário
- [ ] Semana flexível com horários diferentes
- [ ] Ciclo rotativo 12x36
- [ ] Ajuste de ponto e bloqueio de folha fechada
- [ ] Prévia da folha e relatórios
- [ ] Auditoria sem PIN ou dados bancários sensíveis

## Publicação

- [ ] `.env.local` ausente do Git
- [ ] `npm ci` executado em ambiente limpo
- [ ] Vercel usando Node.js 20+
- [ ] Variáveis configuradas em Production
- [ ] Smoke test após deploy
- [ ] Monitoramento de erros nas primeiras 24 horas
