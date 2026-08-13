# Econodata API v4 — contrato validado ao vivo (12–13/08/2026)

Registro do que foi **verificado com credencial real**, não do que a documentação promete.
Existe porque descobrir isto consumiu cota paga de verdade, e porque a integração anterior
(doc 12 Fase 16) foi escrita contra a página de marketing e **nunca funcionou uma única vez**.

Base: `https://api.econodata.com.br/v4` · Doc oficial: `econodata-tecnologia.github.io/api-v4-docs`
(o guia em `guia.md` e o `openapi.yaml` são acessíveis direto, apesar de o site ser uma SPA).

---

## 1. Os quatro erros fatais do cliente antigo

| # | Antes | Real |
|---|---|---|
| 1 | header `x-api-token` | `Authorization: Bearer <chave>` — o antigo devolvia **401 sempre** |
| 2 | corpo `{"cnpj": "..."}` | `{"criterios": {"cnpj": "..."}}` |
| 3 | nenhuma seleção | `"incluir": [...]` **obrigatório na prática** — sem ele volta só o `cnpj` |
| 4 | `body.decisores[]` | `body.empresa.contatosAvancados.decisores.itens[]` |

E os campos do decisor: `cargos` e `emails` são **arrays** (`cargo`/`email` singulares não
existem) e **não há `telefone` no decisor** — telefone é da empresa, em
`contatosBasicos.telefones[]`.

## 2. Cobrança — o que muda o desenho

- Cobra-se **por campo/item entregue**, não por chamada. O saldo é da **conta**, não da chave.
- `X-Estimate-Only: true` em qualquer endpoint de dados devolve `{tokensEstimados}` **sem debitar
  e sem entregar dado** (`X-Tokens-Charged: 0`). Verificado.
- Toda resposta traz `X-Tokens-Charged` — o consumo **real**.
- `GET /v4/account/balance` → `{"saldoTokens": N}`. **Gratuito.**
- `limite` (default **5**) corta cada lista **antes** de cobrar. É o controle de custo mais
  direto que existe.
- **Re-acesso grátis por 24h**, mas só para o volume **já entregue**. Medido no mesmo CNPJ:
  repetir com `limite: 5` custou **0**; subir para `limite: 10` custou **2.300**. Por isso o
  orquestrador usa `ITEM_LIMIT = 5`.
- ⚠ **A estimativa não conhece o re-acesso gratuito.** Medido: `tokensEstimados: 3945` numa
  chamada que cobrou `0`. A estimativa é um teto, não a fatura.

### Preços medidos (CNPJ 47.960.950/0001-21, `limite` default)

| Bucket | Custo observado |
|---|---|
| `perfilNegocio` | **10.900** — o mais caro por larga margem |
| `cadastro` + `estrategico` + `contatosBasicos` + `contatosAvancados` | 3.820 no total |
| 5 buckets juntos | 14.845 (estimativa) |
| `GET /{cnpj}/people?tamanho=3` | 350 |

Por isso `ECONODATA_DEFAULT_BUCKETS` exclui `perfilNegocio`.

## 3. Erros (RFC 7807, `application/problem+json`)

| Status | Quando | Tratamento nosso |
|---|---|---|
| 401 | chave inválida/revogada | `EconodataNotConfiguredError` |
| **402** | saldo insuficiente — **nada é debitado nem entregue** | `EconodataInsufficientBalanceError` |
| 404 | empresa não encontrada | `EconodataNotFoundError` |
| 422 | parâmetro/bucket/path inexistente (não é ignorado em silêncio) | `EconodataUpstreamError` |
| 429 | rate limit (60 req/min por chave, 300 por conta) + `Retry-After` | `EconodataRateLimitError` |

⚠ O `detail` do 402 inclui o **identificador do cliente na conta**
(`"… cliente ALVAROSAKAEGMAILCOM"`). O corpo cru **nunca** sobe para o usuário — `throwForStatus`
traduz para mensagem própria.

## 4. Paginação do organograma

`GET /v4/companies/{cnpj}/people?papel=decisores|colaboradores&pagina=1&tamanho=1..200`

O bucket `contatosAvancados` traz apenas um **preview capado**; `total` e `temMais` dizem o que
ficou de fora. Medido: `total: 4103`, `totalPaginas: 1368` para o CNPJ de teste. Cobra por pessoa
entregue — por isso o orquestrador tem teto duro de páginas e só pagina quando pedido.

## 5. Proveniência por campo — o que a fonte entrega

A Econodata devolve `origem` **em cada dado**, e é isso que sustenta o escopo 2 da Fase 4:

| Campo | `origem` observado |
|---|---|
| `estrategico.headcountCnpj` | `"Linkedin"` |
| `estrategico.faturamentoCnpj` | `"Rankings setoriais"` |
| `contatosBasicos.emailsPublicos[].origem` | `"Cadastro do site da empresa"` |
| qualquer faixa estimada | `"Presumido"` → mapeado para confiança **baixa** |

`dataDado` (nas pessoas) é **quando a fonte observou**, não quando consultamos — a distinção é o
que permite "sinalizar dado velho" de verdade.

A nível de CNPJ a base guarda **faixa**, não valor exato: `valor` é o ponto médio quando não há
valor pontual. A tela mostra faixa como faixa.

## 6. Bucket não verificado

`perfilNegocio` (porte, dívidas, comércio exterior, NCM, recebimentos de governo) **não foi
exercitado ao vivo** — 10.900 tokens sozinho, e o saldo da conta de teste não cobria. Está
implementado contra o contrato publicado (§6 do guia) e o mapeamento é defensivo: campo ausente é
campo não gravado, nunca dado inventado.

## 7. Reprodução

```bash
# no cmcrm-dev-01, com production/.env carregado — NUNCA imprima a chave
curl -sS https://api.econodata.com.br/v4/account/balance -H "Authorization: Bearer $ECONODATA_API_KEY"

curl -sS -X POST https://api.econodata.com.br/v4/companies/search \
  -H "Authorization: Bearer $ECONODATA_API_KEY" -H "content-type: application/json" \
  -H "X-Estimate-Only: true" \
  -d '{"criterios":{"cnpj":"47960950000121"},"incluir":["cadastro"],"limite":5}'
```

⚠ A chave `ek_live_…` que estava em `production/.env` **passou pelo histórico de chat e precisa
ser rotacionada antes de produção** (§4.3 item 2 do doc 14). Desde a Fase 4 ela saiu do runtime:
a credencial válida é a da organização, cifrada em `integration_settings` (D05).
