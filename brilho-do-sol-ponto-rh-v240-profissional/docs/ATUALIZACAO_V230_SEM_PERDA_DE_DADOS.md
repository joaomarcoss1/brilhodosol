# Atualização v2.3 sem perda de dados

Esta versão foi projetada para usar o mesmo projeto Supabase que já está em
produção. A migration `022_v230_atomicidade_homologacao.sql` não executa
`DELETE`, `TRUNCATE`, `DROP TABLE`, `DROP COLUMN`, `UPDATE branches` ou
recadastramento de dados.

São preservados:

- funcionários, IDs, matrículas, PINs e documentos;
- salários atuais e histórico salarial;
- todos os pontos e respectivos instantâneos de GPS e escala;
- folhas, eventos, justificativas e banco de horas;
- matriz, filiais, endereços, latitude, longitude e raio.

## Procedimento recomendado

1. Confirme que Git/Vercel continuam usando o mesmo
   `NEXT_PUBLIC_SUPABASE_URL`.
2. Faça backup lógico ou snapshot no Supabase.
3. Execute `docs/PRECHECK_V230.sql` e guarde o resultado.
4. Em banco já atualizado para v2.2, aplique somente
   `supabase/migrations/022_v230_atomicidade_homologacao.sql`.
5. Execute `docs/POSTCHECK_V230.sql` e compare as contagens.
6. Publique o código na Vercel mantendo todas as variáveis atuais.
7. Homologue em uma filial piloto: login, GPS, sequência completa de ponto,
   ponto manual, escala flexível, 12x36, relatório e prévia de folha.

As novas restrições de GPS usam `NOT VALID`: não alteram nem bloqueiam a
migration por causa de linhas antigas, mas protegem inserções e mudanças
futuras. Se latitude, longitude ou raio forem editados, a unidade passa a
“GPS pendente” até o RH confirmar o marcador e o raio.

## Reversão

Em caso de falha no código, reverta a implantação da Vercel para a versão
anterior. Não restaure um banco antigo por rotina. As funções e restrições da
v2.3 são compatíveis com os dados existentes; qualquer reversão estrutural deve
ser planejada e testada em staging por um responsável pelo banco.
