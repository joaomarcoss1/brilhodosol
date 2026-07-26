# Relatório de análise e correções v2.3

## Riscos críticos corrigidos

| Área | Situação anterior | Correção v2.3 |
|---|---|---|
| Ponto público | Leitura e inserção separadas permitiam corrida entre requisições | RPC com bloqueio transacional por funcionário e jornada |
| Ponto manual | Aceitava minutos calculados pelo navegador e auditava depois | Zod estrito, cálculo no servidor e auditoria na mesma transação |
| Escalas | Prioridade ambígua podia fazer recorrência vencer uma folga | Ordem fixa: folga/feriado, data específica, cobertura, temporária, recorrente |
| Fuso | Algumas telas usavam a data UTC | Data operacional centralizada em America/Fortaleza |
| GPS | Coordenadas finitas, mas fora do planeta, eram aceitas; edição confirmava automaticamente | Faixas geográficas, raio controlado e reconfirmação explícita |
| Funcionários | Departamento e destino de horas extras eram validados, mas omitidos do payload | Campos persistidos em criação e edição |
| Documento | Pré-checagem não protegia cadastros simultâneos | Gatilho transacional para novos documentos ou documentos alterados |

## Desempenho e experiência

- paginação real de pontos e funcionários;
- endpoints leves para seletores de funcionários;
- dashboard com mapas de consulta em vez de buscas repetidas;
- período do dashboard limitado a 93 dias;
- carregamento global, recuperação de erro e mensagens que confirmam que uma
  falha de tela não apaga dados;
- zoom do navegador liberado e ícones PWA com dimensões corretas.

## Importação e segurança

- suporte declarado somente a `.xlsx`, CSV e PDF assistido;
- rejeição clara do `.xls` legado;
- conferência de assinatura para XLSX/PDF e rejeição de CSV binário;
- limites de arquivo, linhas, colunas e abas;
- aplicação transacional do lote, com rollback integral se qualquer linha falhar;
- CSP sem `unsafe-eval`;
- entrada administrativa e coordenadas validadas com esquemas estritos.

## Limites que exigem homologação externa

O pacote passa por testes de código, tipos, lint, build e análise estática de
migrations. A validação definitiva de GPS precisa de aparelhos físicos nas
unidades. Concorrência e funções SQL devem ser homologadas em um projeto
Supabase de staging antes da aplicação no banco de produção. A folha é uma
prévia gerencial; INSS, FGTS, IRRF, DSR e demais obrigações legais continuam sob
validação da contabilidade.
