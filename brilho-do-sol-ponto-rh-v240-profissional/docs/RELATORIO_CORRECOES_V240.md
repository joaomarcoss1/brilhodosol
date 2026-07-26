# Relatório de correções v2.4

## Dados preservados

As migrations são incrementais e transacionais. O verificador automatizado
bloqueia truncamento, remoção de tabelas/colunas, alteração de PIN, pontos,
histórico salarial, filiais e GPS. Pré e pós-check permitem comparar contagens,
salários, endereços e coordenadas.

## Folha

- precisão decimal com arredondamento monetário final;
- salário mensal/quinzenal/diarista e proporcionalidade versionada;
- divisor de hora e dia por vigência;
- memória por rubrica, base, quantidade, percentual, incidências e fonte;
- INSS progressivo, IRRF com deduções/redução 2026 e FGTS informativo;
- tabelas legais somente após homologação contábil;
- fluxo com separação entre RH e aprovação financeira do master;
- pendências críticas bloqueiam aprovação e fechamento;
- ajustes manuais viram rubricas e impedem recálculo destrutivo;
- conciliação com total externo;
- PDF/XLSX com hash e registro da exportação.

## Jornada e horas extras

- escala efetiva e feriado participam da classificação;
- categorias comum, domingo, feriado, folga e noturna;
- multiplicadores por regra e vigência;
- divisor contratual no valor-hora;
- valor calculado e aprovado separados;
- justificativa obrigatória para alteração;
- destinos pagamento, banco e divisão;
- banco de horas como livro-razão imutável com estornos.

## Interface

- formulários organizados em grids responsivos;
- cards no celular e tabelas no desktop;
- memória de cálculo legível por funcionário;
- painel próprio para regras, fontes oficiais e homologação;
- mensagens de bloqueio e orientação no fluxo da competência.

## Verificações executadas

- TypeScript sem erros;
- ESLint sem erros;
- 52 testes automatizados;
- verificador de migrations;
- auditoria npm de produção sem vulnerabilidades;
- build otimizado do Next.js concluído.
