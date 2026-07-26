# Checklist de produção v2.3

## Antes da atualização

- [ ] Backup/snapshot do projeto Supabase concluído.
- [ ] Resultado de `PRECHECK_V230.sql` salvo.
- [ ] Projeto Supabase de staging atualizado e validado.
- [ ] Vercel continua apontando para o mesmo `NEXT_PUBLIC_SUPABASE_URL`.
- [ ] `SUPABASE_SERVICE_ROLE_KEY` existe somente no ambiente servidor.
- [ ] `MASTER_SETUP_TOKEN` removido ou bootstrap bloqueado após a configuração.

## Banco

- [ ] Migration `022_v230_atomicidade_homologacao.sql` aplicada sem erro.
- [ ] `POSTCHECK_V230.sql` confirma a release `2.3.0`.
- [ ] Totais de funcionários, salários, pontos, folhas e filiais não diminuíram.
- [ ] Endereços, coordenadas e raios são iguais ao pré-check.

## Aplicação

- [ ] `npm ci`
- [ ] `npm test`
- [ ] `npm run typecheck`
- [ ] `npm run lint`
- [ ] `npm run migrations:check`
- [ ] `npm audit --omit=dev`
- [ ] `npm run build`

## Homologação operacional

- [ ] Login e permissões de Master, RH e gerente de filial.
- [ ] Início, almoço, retorno, pausa adicional e fim de jornada.
- [ ] Duplo clique/reenvio não cria ponto duplicado.
- [ ] Duas requisições concorrentes não quebram a ordem da jornada.
- [ ] GPS dentro, fora do raio e com baixa precisão em aparelho físico.
- [ ] Alterar coordenada deixa a unidade pendente até confirmação explícita.
- [ ] Escala com horários diferentes em cada dia.
- [ ] Folga vence escala recorrente no mesmo dia.
- [ ] Cobertura temporária aponta para a filial correta.
- [ ] Ciclo 12x36 respeita a data âncora.
- [ ] Importação com uma linha inválida não altera nenhuma linha do lote.
- [ ] Ponto manual e ajuste aparecem na auditoria.
- [ ] Folha fechada/paga bloqueia alteração retroativa.
- [ ] Relatórios PDF/XLSX são gerados sem dados fora do escopo.

## Publicação gradual

- [ ] Piloto em uma filial por pelo menos um ciclo completo de jornada.
- [ ] Equipe orientada a não trocar o projeto Supabase na Vercel.
- [ ] Plano de retorno da Vercel para a versão anterior disponível.
- [ ] Responsável de RH e contabilidade aprovou a prévia gerencial da folha.
