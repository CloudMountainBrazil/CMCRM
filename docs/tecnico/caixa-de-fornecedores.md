# Caixa exclusiva de fornecedores: instalação do transporte

## Fronteira

A caixa é técnica e da organização. Nenhuma caixa pessoal é lida: o CMCRM não faz IMAP nem POP; o servidor de e-mail entrega cada mensagem ao programa `infra/temporal/scripts/supplier-pipe.mjs` (vai na imagem do worker).

## Na tela

Administração > Integrações e APIs > Caixa de fornecedores: endereço exclusivo (diferente dos logins), domínios dos portais, ligar o recebimento e **Gerar chave**. A chave aparece uma vez, fica cifrada no banco (`INTEGRATIONS_TOKEN_ENCRYPTION_KEY`) e gerar outra invalida a anterior.

## No servidor de e-mail

Uma execução por mensagem, como usuário sem privilégios, com a mensagem na entrada padrão. Variáveis, em arquivo 0600 do usuário do transporte:

| Variável | Valor |
|---|---|
| `CMCRM_SUPPLIER_ORG`, `CMCRM_SUPPLIER_KEY` | copiados da tela |
| `CMCRM_INTERNAL_API_URL` | API terminando em `/api`; HTTPS, ou HTTP só em loopback |
| `CMCRM_MTA_RECIPIENT` | destinatário do envelope, por entrega |
| `CMCRM_MTA_DMARC_PASS_DOMAIN` | domínio que o servidor autenticou (DMARC); vazio se não passou. **Nunca** vem de cabeçalho do remetente |
| `CMCRM_SUPPLIER_QUARANTINE` | pasta protegida para o original do que for isolado |

Exemplo Postfix (`master.cf`): `cmcrm unix - n n - 1 pipe flags=q user=<usuário> argv=<script que exporta as variáveis> ${sender} ${recipient}`, com `cmcrm_destination_recipient_limit=1` e `message_size_limit=2097152`.

Saída `0`: confirmado. Saída `75`: a mensagem fica na fila e volta (API, antivírus ou configuração indisponível; isolada sem pasta de quarentena). Configure alerta para a fila antes do fim da retenção do servidor.

## Formato aceito

Parte de texto com uma linha `Campo: valor` por item: CNPJ, Processo, Lote, Evento (convite, prazo, documentos, suspensão, cancelamento, status), Revisão, Objeto, Prazo (ISO 8601 com fuso) e, opcionais, Edital e Órgão. Sem **Edital**, uma licitação já cadastrada vira par parecido e o evento vai à triagem. Mensagem em texto livre ou só HTML é isolada. Não há IA.

## O que acontece com o conteúdo

Ordem: assinatura (organização), caixa e domínio autenticado, antivírus dos anexos (clamd; sem veredito a entrega volta depois), campos. Ficam guardados os campos acima e a parte de texto da mensagem (até 20.000 caracteres, sem caracteres de controle), em `supplier_events.proposal.body`. A tela mostra como texto puro: não interpreta HTML nem carrega imagem. A eliminação de titular, a retenção e a exportação da organização alcançam esse texto. Cabeçalhos, HTML e anexos não são gravados.

## Limites desta versão

- O DMARC é responsabilidade do servidor de e-mail; o laboratório usou o domínio do envelope.
- O antivírus examina os anexos, não o corpo.
- Evento de suspensão ou cancelamento vira tarefa; não suspende os lembretes do edital.
- A ligação com um servidor de e-mail real e com cada portal pede homologação.
