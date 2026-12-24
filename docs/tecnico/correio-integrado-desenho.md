# Correio integrado: desenho para refazer

Situação em 22/12/2026: **desligado** (`CORREIO_INTEGRADO_EM_REVISAO`, pacote `integrations-security`).
Base: parecer jurídico, segunda remessa de 22/12/2026, questão 22; decisão do dono no mesmo dia.
Este documento é desenho. Nada dele está implementado.

## Princípio
O CMCRM não lê a caixa inteira. A pessoa indica de onde ler, o provedor filtra antes, e o corpo de uma
mensagem só é baixado quando ela já se mostrou ligada a um contato ou a uma oportunidade.

## Fluxo
1. **Escolha.** Cada pessoa escolhe uma pasta (Outlook, IMAP), um marcador (Gmail) ou uma caixa
   comercial separada. Sem escolha, nada é lido. A caixa de entrada não vem marcada.
2. **Filtro no provedor.** A listagem é restrita ao que foi escolhido: `labelIds` em `users.messages.list`
   e em `users.watch` (Gmail); `/me/mailFolders/{id}/messages` (Graph); `SELECT` só da pasta (IMAP).
3. **Cabeçalho primeiro.** Só remetente, destinatários, data, assunto e identificadores
   (`format=METADATA` no Gmail; `$select` no Graph; `ENVELOPE` no IMAP).
4. **Vínculo.** Segue apenas a mensagem cujo endereço é de contato já cadastrado ou cuja conversa já
   está ligada a uma oportunidade. O resto é descartado sem guardar nada, nem o cabeçalho.
5. **Corpo.** Baixado só para o que passou no passo 4.
6. **Nunca:** remetente desconhecido, criação automática de contato, anexo, envio do conteúdo à IA sem
   pedido da pessoa para aquela mensagem.
7. **Sem recuperação do passado.** Ao religar, a leitura começa no instante da nova escolha, e não em
   `last_synced_at`.

## Permissões mínimas
| Provedor | Ler | Enviar | Observação |
|---|---|---|---|
| Google | `gmail.readonly` (corpo) | `gmail.send` | Ver abaixo |
| Microsoft | `Mail.Read` (corpo) | `Mail.Send` | `Mail.ReadBasic` não entrega corpo nem anexo |
| IMAP | a senha dá a caixa toda | mesma senha (SMTP) | Recomendar caixa comercial separada |

`gmail.modify` e `Mail.ReadWrite` não voltam: o CMCRM não precisa marcar nem mover mensagens.

**O Google permite autorizar a leitura de um só marcador? Não há escopo para isso** na lista oficial de
escopos da Gmail API (<https://developers.google.com/workspace/gmail/api/auth/scopes>, lida em
22/12/2026). `labelIds` restringe o que o programa busca
(<https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/list>), não o que o
token alcança. `gmail.metadata` não lê corpo e não aceita a busca `q`. `gmail.readonly` é escopo
restrito: quem guarda esses dados em servidor passa por avaliação de segurança do Google.

**Microsoft:** não encontramos permissão delegada limitada a uma pasta em
<https://learn.microsoft.com/en-us/graph/permissions-reference>. A listagem por pasta está em
<https://learn.microsoft.com/en-us/graph/api/user-list-messages>.

Consequência para o texto ao cliente: a limitação a pasta ou marcador é uma regra do CMCRM, verificável
por teste, e não uma restrição imposta pelo provedor. Só a caixa comercial separada limita de fato.

## Testes (só com mensagens fictícias)
- Sem pasta escolhida, nenhuma chamada de listagem.
- Toda listagem leva o filtro da pasta ou do marcador.
- Remetente desconhecido: nenhuma busca de corpo e nenhuma linha gravada.
- Mensagem ligada: corpo gravado, anexo não baixado, nenhuma chamada de IA.
- Escopos pedidos no consentimento iguais aos da tabela.
- Religar não traz mensagem anterior à escolha.

## Antes de religar
Validação jurídica do desenho; decisão sobre a avaliação de segurança do Google; texto da tela de escolha.
