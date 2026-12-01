# Atualização v2.4.4 — localização bloqueada e computador sem GPS

Diagnóstico de 01/12/2026 (Filial 1° de Maio):

- Celular Android com a localização **bloqueada** para o site: dezenas de tentativas com "permissão negada".
  Depois de bloqueada, o navegador não pergunta de novo.
- **Computador Windows** usado como relógio de ponto: computador não tem GPS; o navegador informa uma posição
  por IP com margem de 50 km (sempre ~1,3 km da loja) e o ponto era bloqueado como "fora do raio".

## Correções

1. Localização imprecisa cuja margem de erro alcança o raio da filial passa a ser **aceita em revisão do RH**
   (marcação `localizacao_aproximada` + `gps_impreciso`), conforme a configuração "GPS impreciso → revisão".
   A margem considerada é limitada a 3 km, para não aceitar posições de outra cidade.
2. Guia passo a passo para liberar a localização (Samsung Internet, Chrome Android, iPhone, computador), exibido
   ao abrir a página quando o navegador já bloqueou a localização, e após qualquer recusa.
3. Aviso quando o ponto é feito de um computador, e confirmação indicando "localização aproximada".
4. "Testar GPS da filial" segue a mesma regra do registro.
5. Cache do app renovado (`brilho-ponto-v244`).
