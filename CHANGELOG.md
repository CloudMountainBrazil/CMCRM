# Changelog

Mudanças relevantes do CMCRM, reunidas a partir do histórico do git. O repositório tem uma tag de versão, `v0.6.0` (29/08/2026). Desde então o desenvolvimento seguiu na `master` sem nova tag: as seções abaixo são por período. Os pacotes do monorepo ainda declaram `0.0.0`. A numeração das próximas versões: a confirmar.

## Ainda não publicado — proposta entregue pelo CMPCP (02/01/2027)

- A Trilha de valor e a Linha do tempo do negócio deixam de dizer que a proposta vinda do CMPCP foi "enviada ao cliente". Passam a dizer "entregue pelo CMPCP". Proposta feita no CMCRM continua "enviada ao cliente". Sem migração.

## Ainda não publicado — acertos do lote 25 (LOTE27, 02/01/2027)

- A Central de pendências procura a divergência de CBS e IBS em todas as propostas. Antes olhava só as 500 mais novas.
- Salvar a oportunidade sem mudar nada não manda atualização ao CMPCP, nem repõe o envio cujo conteúdo foi apagado depois de 90 dias.
- Quem navega pelo teclado volta a ver o contorno do botão em foco (lápis de editar, menu e outros nove lugares).
- Os links do Meu Dia, o “Reportar problema” e as caixas de marcar passam a ter alvo de pelo menos 24 px.
- Relatórios mostra que está carregando, em vez de ficar em branco, enquanto a sessão não responde.

## Ainda não publicado — acertos do lote 24 (LOTE25, 02/01/2027)

- Negócio com o responsável desativado passa a ser tratado como sem responsável: o aviso de envio ao CMPCP vai ao gestor da equipe e, sem gestor ativo, aos administradores. Envio parado de vez também avisa, uma vez. Quem não pode ver o negócio recebe o aviso sem o nome dele.
- CBS e IBS que não fecham (soma das linhas, estado mais município, dois totais diferentes) entram como vieram e aparecem na Central de pendências, em CMPCP, até chegar versão que feche.
- Se o servidor cair no meio de uma criação, a nova tentativa volta a gravar em cerca de 30 segundos. Se a falha vier depois de gravar, a nova tentativa mostra o registro já criado, sem criar outro.
- Envio ao CMPCP parado há mais de 90 dias perde o conteúdo guardado; a linha, a data e o motivo da parada ficam. Para enviar, mude algum dado da oportunidade e salve.
- Voltar a migração `0308` passa a ser recusado quando há CBS ou IBS gravado. Migração `0310`, só de acréscimo.

## Ainda não publicado — CBS e IBS, criação sem repetir (LOTE24, 02/01/2027)

- A proposta que vem do CMPCP mostra CBS e IBS no total e em cada linha, com a separação entre estado e município quando ela vier. A tela diz se os valores já estão no preço ou se são só informação. Nada é somado ao total. Se a soma das linhas não fecha com o total, a tela avisa e mostra os números como vieram.
- Proposta antiga, ou de um CMPCP que não manda o campo, fica como era.
- O servidor passa a reconhecer a criação repetida (clique duplo, nova tentativa depois de a resposta se perder): grava uma vez só. Dois registros iguais criados de propósito continuam sendo gravados. Envio de arquivo não entra nessa regra.
- Negócio sem responsável com envio parado ao CMPCP avisa no sino o gestor da equipe de quem enviou a demanda; sem gestor, os administradores. Sem e-mail.
- Migrações `0308` e `0309`, só de acréscimo.

## Ainda não publicado — segundo clique e CMPCP fora (LOTE23, 02/01/2027)

- Dois cliques, ou duas pessoas ao mesmo tempo, gravam uma vez só: ganhar, perder, reabrir, mudar de etapa ou de pipeline, enviar, aprovar, descartar e promover proposta, e outras decisões. Quem chega depois recebe a recusa ou o resultado já gravado.
- **Confirmar** fica desabilitado enquanto envia.
- Relatórios deixam de contar em dobro a passagem de etapa repetida que já estava gravada. As linhas continuam no histórico.
- Com o CMPCP fora, o responsável pelo negócio recebe um aviso no sino depois da terceira tentativa sem sucesso e outro quando o envio chega. Sem e-mail.
- **Enviada** só aparece concluída depois de entregue.
- A barra de navegação marca o grupo da página atual (Relacionamentos, Vendas etc.).
- Sem migração.

## No DEV desde 01/01/2027 — enviar de novo durante a tentativa (LOTE22, 01/01/2027)

- **Enviar de novo** clicado enquanto o envio está em andamento não se perde: se a tentativa falhar ou for recusada, o sistema tenta de novo na hora, com as contagens zeradas. Se der certo, conclui sem enviar outra vez.
- O aviso de falha dos envios some quando não há falha, mesmo com um envio em andamento, e dois workers não ficam criando e apagando o aviso.
- Falta momentânea de recurso no servidor na leitura de um arquivo não conta para o limite de 10 leituras.
- Migração `0307`: acrescenta colunas e uma função.

## No DEV desde 01/01/2027 — contagem de leituras e conferências por organização (LOTE21, 01/01/2027)

- **Enviar de novo** recomeça a contagem de leituras do arquivo. Clicar várias vezes durante a espera não aproxima o envio da parada.
- Só leituras seguidas contam: uma que dê certo zera a contagem, mesmo que o envio falhe depois.
- Qualquer erro de leitura do disco entra no limite de 10, inclusive falha de E/S e montagem de rede perdida.
- Quando a lista de verticais ou a limpeza falha em uma organização, só ela repete, com espera de 1 a 30 minutos. As outras seguem a cada 30 minutos.
- O aviso de falha na tela some também com mais de um worker.
- Migração `0306`, troca só uma função do banco.

## No DEV desde 01/01/2027 — arquivo ilegível tenta de novo antes de parar (LOTE20, 01/01/2027)

- Arquivo que o CRM não consegue ler deixa de parar na primeira tentativa: são 10 leituras, com espera crescente (cerca de 36 minutos), e só então para com o motivo na tela. Se o arquivo volta antes disso, a demanda sai sozinha. Os envios seguintes da mesma demanda esperam; as outras demandas não.
- Pasta de arquivos inacessível ou vazia é falha temporária: nenhuma demanda para.
- Falha que atinge só uma organização aparece para o administrador dela em Administração, Integrações, CMPCP, e some quando o envio volta a funcionar.
- Migração `0305`, só acrescenta.

## No DEV desde 01/01/2027 — arquivo perdido não segura a fila (LOTE19, 01/01/2027)

- Arquivo ausente ou ilegível no disco para com o motivo em português, e o resto da demanda segue.
- A falha da lista de verticais em uma organização não impede as outras.
- Na atualização parada, a fila guarda só o retrato mais novo, e apaga sozinha o concluído há mais de 90 dias. O que não foi entregue fica, e a trilha de auditoria não muda.
- A volta da migração `0303` só recusa com envio aberto.
- Migração `0304`: permissão de retenção na fila.

## No DEV desde 01/01/2027 — uma fila só para o CMPCP (LOTE18, 01/01/2027)

- Todo envio ao CMPCP entra numa fila gravada junto com o ato e sai na ordem da demanda. Queda do CMPCP, do Temporal ou do worker atrasa o envio, sem perdê-lo.
- Recusa do CMPCP para o envio com o motivo em português. A aba CMPCP da Administração lista o que não chegou; o cartão da demanda mostra o que é dela.
- "Cancelar demanda" some enquanto há cancelamento esperando o envio.
- Corrigido: mudar só o valor da oportunidade também avisa o CMPCP.
- Saíram os workflows de envio ao CMPCP e os reenvios pelo sinal de vida.
- Migração `0303`, só acrescenta.

## No DEV desde 01/01/2027 — nenhum envio ao CMPCP se perde (LOTE17, 01/01/2027)

- Com o CMPCP fora por mais tempo que as tentativas, o cancelamento e a atualização da oportunidade deixam de sumir: o cartão da demanda diz que não chegou e oferece enviar de novo o mesmo pedido.
- O sistema também reenvia sozinho, a cada sinal de vida, o cancelamento, a atualização e o pedido de expurgo que ficaram presos, inclusive cancelamentos presos antes desta versão.
- Erro temporário (sem resposta, 408, 425, 429, 5xx) não marca mais falha na primeira tentativa: só depois da última.
- Trilha de auditoria: em criação e exclusão, coluna sem nome aparece em "Detalhe técnico".
- Migração `0302` (fila `presales_update_sends` e `presales_demand_documents.purge_pending_id`).

## No DEV desde 01/01/2027 — telas em linguagem de quem usa (LOTE16, 01/01/2027)

- Trilha de auditoria: todo tipo de evento, de objeto e de aviso aparece em português. Código interno, identificador e referência da demanda ficam em "Detalhe técnico", recolhido. A trilha gravada não muda.
- Subscrição: o aviso de que o CMSaaS está desatualizado diz o que não chega e quem resolve, sem confundir com o contrato. Comandos recebidos aparecem com nome em português.
- Cancelamento já aprovado não oferece "Cancelar demanda" de novo, nem aceita outro pedido, salvo se o envio ao CMPCP falhar.
- Proposta: quando quantidade × preço unitário difere centavos do total da linha, a tabela explica o arredondamento.
- Notas de versão gravadas sem conferência de origem são apagadas e buscadas de novo.
- Com o CMPCP fora do ar, a demanda e a mensagem dizem que o envio está guardado, quando será a próxima tentativa e o que fazer se elas acabarem.
- O cancelamento passa a informar ao CMPCP quem pediu (`requested_by`); CMPCP antigo que recuse o campo recebe sem ele.
- Migração `0301`.

## Não publicado — assinaturas do CMSaaS e relógio (LOTE15, 01/01/2027)

No DEV desde 01/01/2027 (`00086425`). Demonstração e produção: não.

- **Exige o CMSaaS `e88b5b21` ou posterior.** Com um CMSaaS anterior, o sinal de vida e a licença seguem, mas não entram: comandos remotos, o aviso de versão nova, as notas da versão, o texto das mensagens e o faturamento de IA. A Subscrição diz o que faltou. Comando e mensagem recusados não são reenviados pelo CMSaaS.
- Comandos, mensagens e notas só valem com a assinatura amarrada a esta instalação.
- Chave gravada enquanto o sinal de vida saía, inclusive antes do reenvio, deixa de receber a resposta da chave antiga.
- Servidor que esteve com o relógio adiantado volta a aceitar a licença e a chave nova; a correção fica na trilha.
- Proposta recebida do CMPCP: o detalhe dos impostos de cada item aparece escrito, sem depender de passar o mouse, e o IPI traz também o valor quando o CMPCP o manda (proposta antiga segue só com o percentual). O gráfico da proposta deixa de prender o Tab em partes sem nome.
- Projeto de demanda cancelada mostra "Demanda cancelada" no lugar do status antigo.
- Migração `0300`.

## Não publicado — estados da licença (LOTE14, 01/01/2027)

- **Bloqueio antigo não volta sozinho na atualização.** Se o bloqueio gravado por uma versão anterior já estava vencido, o sistema continua liberado, registra isso na trilha e espera o CMSaaS confirmar.
- **Troca de chave destrava:** depois que o administrador grava a chave, vale a licença assinada dela, mesmo de outra instalação. O bloqueio só cai se essa licença liberar.
- Licença com data mais de um dia à frente do relógio do servidor é recusada. Quem já tinha data futura gravada grava a chave de novo.
- Sinal manual junto do agendado: a resposta que chega atrasada não conta como falha nem perde comandos.
- Faturamento de IA sem assinatura fica registrado e o cartão avisa; o faturado de um ciclo encerrado não entra no ciclo atual.
- A proposta recebida do CMPCP deixou de mostrar o identificador interno, e "Abrir no CMPCP" não usa mais endereço de rede interna.
- Migração `0299`.

## Não publicado — chave do CMSaaS durante o bloqueio e suíte estável (LOTE13, 31/12/2026)

- **Com bloqueio em vigor, o administrador troca a chave da API do CMSaaS.** É a única alteração liberada: em Bloqueio Total, na própria tela de bloqueio; em Somente Leitura, na Subscrição. Gravar não libera o sistema. O bloqueio só cai com licença assinada mais nova que o libere, e a trilha registra a troca e o bloqueio em vigor.
- **Bloqueio Total** mostra a mesma tela em todas as rotas, inclusive a Subscrição, que antes abria com erro.
- Duas pessoas gravando a primeira chave ao mesmo tempo deixam de receber erro.
- Testes: mês de São Paulo no ganho reaberto, arquivos do worker e da web em sequência, teste de pedido de titular dividido e antivírus no job de API do CI.
- Sem migração.

## Não publicado — cancelamento, sessão vencida e textos (LOTE12, 31/12/2026)

- **Demanda com cancelamento decidido** mostra o motivo, quem pediu, quem decidiu, quando, a observação e a situação no CMPCP. O histórico do negócio passa a registrar o pedido, a decisão e o encerramento.
- **Uma só pessoa habilitada:** o administrador que não tem gestor de equipe nem outro administrador ativo decide o próprio pedido, e o registro diz isso. Havendo outra pessoa habilitada, ninguém decide o próprio pedido. Gestor ou administrador inativo não conta.
- **Duas decisões ao mesmo tempo:** só a primeira vale.
- **Sessão vencida:** o login avisa (e, num envio, diz que não foi enviado) e, depois de entrar, a mesma pessoa volta ao endereço onde estava. Vale também para envio de arquivo. O que estava digitado não é guardado.
- **Telas e mensagens** sem código interno de decisão ou documento.
- Sem migração.

## Não publicado — bloqueio, licença e relato de problema (LOTE11, 31/12/2026)

- **Bloqueio recebido fica** até chegar licença assinada mais nova que o solte. Perder contato, vencer a licença, mudar o relógio ou trocar chave não soltam. Instalação sem bloqueio segue como antes, mesmo sem contato.
- **Licença só da própria instalação e nunca repetida.** Sem licença aceita, o sinal de vida conta como falha e não traz versão nem comando. Gravar a chave da API de novo, sem bloqueio, solta a amarração com a instalação anterior.
- **Comando que não executa** é devolvido ao CMSaaS como falho, com o motivo, inclusive o pedido de atualização.
- **Faturamento de IA** só entra assinado. Enquanto o CMSaaS não assinar, o cartão e o orçamento ficam no último valor gravado (instalação nova: mês civil).
- **Notas da versão** só quando são da versão oferecida e conferida; a tela avisa que o texto não é assinado.
- **Reportar problema:** limites de tamanho (descrição 5.000 caracteres, anexo 8 MB), endereços sem parâmetros e aviso de que a imagem vai como está.
- Sem migração.

## Não publicado — só o que confere é gravado (LOTE9, 31/12/2026)

- **Resposta do CMSaaS sem assinatura válida não muda nada:** licença, bloqueio, módulos, plano, datas, faturamento de IA e versão oferecida ficam como na última resposta conferida. A licença ainda vence na data dela. Antes, uma assinatura que falhava apagava o bloqueio em vigor e gravava a versão oferecida.
- **Erro visível:** a tela Assinatura mostra que a assinatura não conferiu e, depois de três seguidas, os administradores recebem aviso.
- **Mensagem não verificada:** continua no histórico, sem o texto.
- Sem migração.

## Não publicado — comando recusado aparece e relato de problema chega (JUNTA8, 31/12/2026)

- **Comando recusado aparece:** quando a assinatura não confere, o comando fica em Subscrição como "Recusado: assinatura não conferiu" e entra na trilha de auditoria. Nada é executado nem confirmado. O CMSaaS não o reenvia sozinho: peça o envio de novo por lá.
- **Reportar problema:** o relato saía com nomes de campo que o CMSaaS não aceita e era recusado. Agora segue com o título, o texto e o contexto que ele lê.
- Sem migração.

## Não publicado — assinatura dos comandos do CMSaaS (PAR4, 31/12/2026)

- **Comandos do CMSaaS voltam a conferir:** o sinal de vida recusava toda assinatura de comando porque procurava o identificador da chave num campo que o CMSaaS não manda. Um comando recusado assim não é reenviado pelo CMSaaS.
- Sem migração.

## Não publicado — oitava revisão (FECHAREV8, 31/12/2026)

- **Chave perdida pede confirmação:** com o motivo "a chave se perdeu", o encerramento só segue com a caixa de confirmação marcada, também quando o servidor não acusa chave faltando (uma chave errada recolocada com o mesmo identificador não aparece como falta). Vale para a troca de texto e para o pedido de acesso ou portabilidade.
- **Trilha da perda:** a auditoria só diz perda confirmada quando a confirmação era exigida.
- **Encerrar sem conferir oculta antes:** a trilha passa pela ocultação automática do produto antes de a troca ser encerrada, o que alcança as trocas abertas antes da `0297`. Nenhuma linha é apagada. Se a ocultação falhar, nada é encerrado.
- Sem migração.

## Não publicado — dependências e teclado (PAR1, 31/12/2026)

- **Dependências:** `sharp` 0.35.6 e `js-yaml` 4.3.3 fecham os quatro alertas altos que o trivy apontou no lockfile.
- **Teclado:** ao fechar um popup aberto pela tela, o foco volta ao botão que o abriu. Na lista de demandas não entregues, confirmar ou desistir do descarte não joga mais o foco para o topo da página.
- Sem migração. O `down()` da `0298` foi exercitado em base descartável.

## Não publicado — sétima revisão (FECHAREV7, 31/12/2026)

- **Motivo por lista:** ao encerrar sem abrir ou sem conferir, escolhe-se o motivo (chave perdida ou registro danificado). Não há mais texto livre indo para a trilha.
- **Chave que falta no servidor:** o encerramento é recusado até o administrador confirmar que ela se perdeu; chave retirada por engano se recoloca.
- **Ressalva ao titular:** o pedido encerrado mostra o texto pronto, com botão de copiar, para o administrador enviar. O produto não envia sozinho.
- **Trilha só do que aconteceu:** as ações de privacidade gravam a linha na mesma transação do ato; recusa não deixa registro. O expurgo manual só é registrado depois de rodar.
- **Resposta ao titular fora da trilha:** o texto digitado na entrega fica no pedido e não é mais copiado para a auditoria. O que já estava gravado permanece.
- **Troca de texto:** oculta a trilha também quando sobra citação depois das três voltas, e as trocas abertas antes da `0297` voltam a ocultar.
- Migração `0298`.

## Não publicado — pedido de acesso com registro ilegível (PUBDEV, 31/12/2026)

- **Encerrar sem abrir:** o pedido de acesso ou portabilidade preso só em registro que não abre pode ser concluído pelo administrador, com motivo e senha, depois de entregue o arquivo que diz ao titular o que não foi possível abrir. Fica na trilha e não volta.
- **Arquivo do titular:** quando há registro ilegível, traz a seção **O que não foi possível abrir**, com o lugar e a quantidade.
- Sem migração.

## Não publicado — sexta revisão (FECHAREV6, 31/12/2026)

- **Encerrar sem conferir:** a troca de texto presa só em registro ilegível pode ser fechada pelo administrador, com motivo e senha. Fica na trilha, e o nome, o e-mail e o telefone guardados para a busca são apagados.
- **Trilha:** cada volta da troca de texto oculta de novo o que gravou nela.
- **Pedido de acesso:** mensagem de conversa de negócio que não abre também impede a conclusão.
- **CMPCP:** reenvio de mensagem já recebida que não abre responde 503, e não mais conflito.
- **Fornecedores:** com a oportunidade fechada, o evento seguinte continua indo ao dono dela.
- **Volta de versão:** depois de publicada a cifra, o código não volta a uma versão anterior a ela (ver `docs/tecnico/operacao.md`).
- Migração `0297` (termos da ocultação, sem acesso pelo programa).

## Não publicado — quinta revisão (FECHAREV5, 31/12/2026)

- **Um lead ou uma oportunidade por licitação:** a compra registrada numa oportunidade não ganha lead pelo portal, pelo Radar nem à mão; a retenção mantém esse vínculo.
- **Mensagem de fornecedor:** o texto passa a ser guardado cifrado e sai, pela retenção, também dos eventos preservados. Texto antigo em claro é cifrado pelo mesmo roteiro das conversas.
- **Registro ilegível:** aparece marcado, é contado e não impede os demais. O pedido de titular e o esquecimento ficam abertos até ele abrir; **Continuar a troca** passa a executar a troca.
- **Arquivo do titular:** nome e e-mail casam por inteiro; com homônimo em contato, lead ou usuário, o nome sozinho não basta.
- **Empresa do lead de fornecedor** só é preenchida se estiver na carteira do responsável. Corpo cortado no meio de um caractere não trava mais o envio do servidor de e-mail.
- Migração `0296` (índice do vínculo direto).

## Não publicado — prova pela tela e quarta revisão (FECHAREV4, 31/12/2026)

- **Licitação que já tem lead:** o aviso traz **Abrir o lead** a quem o alcança; aos demais, diz com quem falar.
- **Fornecedores:** o texto da mensagem passa a ser guardado e aparece como texto puro (nada é carregado de fora). Dá para vincular direto a uma oportunidade aberta da sua carteira; o lead criado leva a empresa do CNPJ; **Criar tarefa** abre a tarefa criada; quem só visualiza vê apenas "sem acesso".
- **Buscas** de empresa, pessoa, lead, grupo econômico e oportunidade acham por parte do nome, sem depender de acento.
- **Conversão de lote separado:** o nome sugerido traz o número e o objeto do lote.
- **Telas e arquivo do titular** mostram valores, datas e códigos por extenso. A trilha gravada não muda.
- **Arquivo do titular** passa a trazer tarefas e agenda. Pedido de titular já eliminado não oferece **Atender**.
- **Lotes:** o gestor vê a queda contra o valor do lote e o aviso quando a mesma proposta já justificou outra separação.
- **Retenção de fornecedores** preserva só os eventos aprovados de suspensão, cancelamento, prazo e convite; a falha em uma organização não interrompe as demais. `changed_at` futuro já gravado deixa de segurar as atualizações seguintes.
- **Cifra das mensagens** presa à linha de cada registro. O formato ainda não tinha sido publicado. Mensagens cifradas por uma versão de desenvolvimento anterior a esta não abrem, e voltar o código depois de gravar mensagens novas também não as abre.

## Não publicado — terceira revisão (FECHAREV3, 30/12/2026)

- **Separar lote com proposta liberada** só depois de uma proposta liberada nova, de valor menor, e com o gestor confirmando que ela não inclui o lote. Antes o valor ficava na origem e contava duas vezes na meta.
- **Retenção de fornecedores** não apaga mais evento de licitação com lead ou oportunidade: suspensão e cancelamento aprovados continuam valendo.
- **Reunião com IA** sempre pede aprovação de uma pessoa, mesmo com promoção antiga para automático, e nenhuma ação sem pessoa leva o negócio a ganho ou perdido.
- **Cifra das mensagens antigas:** confere a chave, conta o que está em claro antes e depois e sai com erro se sobrar. Roteiro em `production/infra/dedicated/INSTALACAO.md`.
- **Retenção** apaga o arquivo só depois de gravar a exclusão, e termina na varredura seguinte o que ficar para trás. Migração `0295`.
- **Arquivo do titular** do usuário passa a trazer os acessos à conta e as análises de IA que pediu ou agendou.
- `changed_at` do CMPCP mais de 5 minutos no futuro vale como a hora do recebimento, com aviso no log. A `0292` ganhou `lock_timeout`.

## Não publicado — consertos da prova pela tela (TELAFIX, 30/12/2026)

- **Valor com proposta liberada não se edita mais.** Vale na tela, na API, na separação de lote e em qualquer outra origem; a ficha e o formulário dizem de onde o valor vem. Proposta nova liberada substitui. Antes de haver proposta, a estimativa digitada continua valendo.
- **Esquecimento que para no meio** (volume do livro ausente, worker fora) deixa de dar erro 500: o pedido aparece **Em andamento**, com o que falta e o botão **Retomar**, e não pode mais ser recusado. A anonimização direta só fica concluída depois da trilha e do livro.
- **Arquivo do titular** passa a trazer as reuniões. **Retenção** ganha editais do Radar sem lead, mensagens de portais de fornecedores e rascunhos de revisão, sem prazo sugerido e desligadas. Migração `0294`.
- "Já existe um lead" traz o link do lead para quem o alcança; o aviso de repetida some depois de decidir o par; a aba **CMPCP** mostra o nome em texto; "E-mail" no Meu Dia; 999.999 aparece como "R$ 1 mi"; linhas de Licitações com respiro; reabrir não preenche a previsão com data passada; rótulos que faltavam na Trilha de auditoria.
- Anexar arquivo deixou de escrever erro do React no console.

## Não publicado — consertos das revisões (REV-B, 30/12/2026)

- **Juntar licitações** nunca deixa a licitação sem lead ativo, leva os eventos de fornecedor e os lembretes ajustados à mão, e o desfazer devolve o que mudou. A decisão relê os dois lados com trava.
- **Lead criado à mão:** decisão anterior de "não é a mesma" só vale para quem alcança o lead. Para os outros, pede o gestor.
- **Custo de IA** aparece antes do clique também na leitura de arquivo para nova oportunidade e na nota de voz; sem saldo, o botão fica desligado.
- **E-mail** só sai e só é lido com conexão protegida (TLS ou STARTTLS). Servidor sem proteção dá mensagem clara e nada vai em claro.
- **CMPCP:** passa a aceitar `changed_at` (proposta e projeto) e `proposal_chain_id` (proposta), opcionais. Retrato antigo não rebaixa status nem riscos.
- Indexação grava cada lote assim que chega e registra o consumo mesmo se falhar; aviso de esquecimento recusado não fica repetindo; mensagem que não dá para preparar não trava a fila.
- Coleta do ES com limite de tamanho no download e na descompactação.
- Atualização: exige a migração `0293`. Quem usa servidor de e-mail sem STARTTLS para de enviar até o servidor oferecer conexão protegida.

## Não publicado — repetidas com número diferente (L13, 30/12/2026)

- **Lead digitado, rascunho por arquivo e e-mail de portal** passam pela mesma regra "Pode ser repetida" do Radar (órgão, objeto, valor e datas), mesmo com número diferente. Nada é juntado sozinho: quem digita ou confirma vê o aviso antes de gravar e decide; o evento do portal vai à triagem.
- A licitação do lead ganhou os campos opcionais **Objeto**, **Valor estimado** e **Prazo da proposta**, usados na comparação.
- **Arquivo do titular** passa a trazer, para o usuário, revisões, editais importados ou sob sua responsabilidade, configurações que alterou e eventos de portal; para o lead, os eventos ligados a ele. Citação nessas tabelas vira aviso de revisão restrita.
- **Remover um usuário** descarta a exportação pronta ou em preparo, como o esquecimento.
- **Trilha:** passa a registrar os domínios confiáveis e o perfil do Radar; endereço da caixa e chave do conector continuam fora.
- Atualização: exige a migração `0292`.
## Não publicado — ordem de chegada do CMPCP (REV-A, 30/12/2026)

- Proposta, prazo ou valor em formação entregues com atraso ou repetidos não rebaixam estado nem trocam valor, itens ou previsão.
- A conexão com o CMPCP ganhou tempo limite e não segue redirecionamento.

## Não publicado — licitações: repetidas, suspensão e proposta (P0F, 30/12/2026)

- Mesma compra publicada em dois sistemas, mesmo com números de processo diferentes, fica "Pode ser repetida": o segundo lead não nasce, o lead que já existe é avisado e uma pessoa compara e junta.
- Suspensão vinda do PNCP, de portal estadual ou de evento de portal aprovado cala os lembretes; só quem suspendeu reabre.
- Vincular a uma oportunidade existente: dois cliques ou duas pessoas resultam em um vínculo só.
- Proposta do CMPCP mostra líquido, CBS e IBS quando vierem (migração 0291). Custo e margem continuam fora.
- Demandas anteriores à terceira ficam recolhidas.
- Licitação mostra licença e atribuição de cada fonte; Pernambuco passa a trazer itens.

## Não publicado — download de arquivo (30/12/2026)

- **Baixar funciona.** O arquivo sai pela própria API, com o nome certo, depois de conferir permissão, carteira e antivírus. A reunião ganhou o botão **Baixar**.
- **Segurança.** As rotas que devolviam o caminho do servidor (`download-url`) foram removidas.

## Não publicado — registro e ações da reunião (30/12/2026)

- **Registro.** A ficha da reunião guarda situação, resultado e texto ou ata, e salva sem IA.
- **Arquivo.** A ata anexada passa pelo antivírus e pelo leitor local. Ela não vai para a IA ao subir nem aparece na busca da IA.
- **Ações.** **Sugerir ações com IA** mostra cada ação com o trecho que a sustenta. Responsável e prazo ficam para conferir, e só o que você escolher vira tarefa. Promessa do cliente e ação já cumprida não viram tarefa. Sem data no texto, o prazo fica vazio.
- **Contagem.** Reunião cancelada ou não realizada deixa de contar como contato.
- **Atualização.** Exige a migração `0260`.
## Não publicado — caixa de fornecedores e datas da licitação (30/12/2026)

- **Caixa de fornecedores.** O administrador cadastra um endereço exclusivo, os portais autorizados e gera a chave do servidor de e-mail. A equipe vê só os dados comerciais, o prazo, a fonte e a ação; nunca a caixa, o cabeçalho, o corpo ou o anexo.
- **Distribuição.** O evento vai ao dono da oportunidade e, na falta, ao do lead ou da conta. O ambíguo vai à triagem do gestor. A entrega repetida não duplica, e a licitação que já tem lead não ganha outro.
- **Isolados.** Remetente não autenticado, portal não autorizado, outra caixa, anexo com vírus e mensagem fora do formato não entram; o administrador vê o motivo e a data.
- **Previsão de fechamento** segue a sessão confirmada do edital. A data digitada pelo vendedor não é mais alterada.
- **Licitações** têm título próprio, número e processo em destaque e aviso do prazo que vence em até 7 dias. As datas aparecem no horário de Brasília, com a origem de cada uma.

## Não publicado — licitações dentro de Leads (30/12/2026)

- **Tela de licitações.** Em Leads, **Licitações** lista o que espera decisão, o que já tem lead, o que mudou, o que está no radar e o arquivado, com a fonte e a data do dado. A ficha mostra lotes, datas, arquivos e o que mudou no edital.
- **Um lead por licitação.** Cadastrar à mão, ou informar a licitação num lead que já existe, leva ao mesmo registro do Radar. Havendo lead igual ou parecido, a tela recusa o segundo e diz de quem é.
- **Pares parecidos.** Os dois lados, o que coincide e o que difere; juntar, manter separadas e desfazer, com trilha.
- **Lotes.** Só o gestor separa um lote, com justificativa. Na conversão o valor é informado por lote e a oportunidade vale a soma.
- **Lembretes** pelas datas do edital, com data ajustável à mão; suspensão, retificação e reabertura mudam o lembrete e avisam quem cuida hoje.
- **Origem.** O lead criado pelo Radar passa a ter origem **Licitação**, também os antigos.
- **Arquivos.** **Guardar cópia em PDF** traz o arquivo do edital para o lead.
- Migração 0270.

## Não publicado — oportunidade a partir de arquivo e proteção dos anexos (30/12/2026)

- **Segurança: busca da IA.** A busca por empresa e oportunidade só lê arquivo que quem perguntou pode abrir. Antes, o trecho de um arquivo fora da carteira podia aparecer na resposta.
- **Segurança: antivírus.** O arquivo só sai depois de aprovado. Em análise, reprovado ou com erro não se baixa nem vai ao CMPCP. A proposta recebida do CMPCP é verificada no momento do download. Documento antigo sem veredito registrado deixa de ser baixado.
- **Documento parado na instalação.** O que estava em processamento antes da atualização é retomado sozinho.
- **Foto ruim.** A tela avisa que a leitura saiu com baixa confiança e pede conferência; a busca da IA repete o aviso.
- **Nova oportunidade a partir de arquivo.** A IA preenche um rascunho; a oportunidade só é criada quando a pessoa confirma. O rascunho é visível só para quem enviou o arquivo.
- **Documentos.** Botão **Baixar** nos arquivos aprovados.
- Sem migração nova.
## Não publicado — listas compactas (30/12/2026)

- **Toque.** Nome do lead, o botão de informação da pontuação e a caixa de seleção de tarefa passam a ter área de toque de 24 px, sem mudar o desenho.
- **Empresas no celular.** Filtros e completude ficam atrás do botão **Filtros e completude**; a lista começa na primeira tela.
- **Mensagens no celular.** Cada conversa vira um cartão; status e data não são mais cortados.
- **Linhas menores.** Tabelas, listas do Meu Dia e cartões do Kanban ocupam menos altura, no computador e no celular.
- **Celular.** No cartão, o nome ocupa a linha e os campos curtos ficam lado a lado.
- **Toque.** Botão de linha tem ao menos 24 px no computador e 32 px no celular.

## Não publicado — valor da proposta do CMPCP (30/12/2026)

- **Imposto.** A trilha de valor e os itens da proposta dizem se os impostos estão incluídos, não incluídos ou não informados.
- **Moeda.** Proposta com o mesmo número em outra moeda passa a trocar a moeda da oportunidade e a deixar linha na trilha.
- **Só técnica.** Não muda o valor e o resumo da oportunidade diz **somente técnica**, em vez de R$ 0,00.
- **Só a proposta liberada muda o valor.** Aprovação interna e precificação em andamento não mexem mais nele. O que já estava gravado fica.
- **Sem preço.** Proposta sem item e com total zero preserva o valor e aparece como **sem preço**.

## Não publicado — desempenho de tarefas (30/12/2026)

- **Resposta ao cliente.** Em uma tarefa ligada a cliente, **Respondi ao cliente** registra quando ele recebeu a primeira resposta. Mudar status ou concluir a tarefa não conta.
- **Desempenho.** Em Tarefas, mostra o atraso histórico, o que segue em atraso e a mediana da primeira resposta em horas úteis (expediente e feriados da empresa), por responsável e por tarefa. Respeita a carteira de quem olha. Sem base, mostra **Sem base**, não zero.
- **Modo foco.** O Meu Dia ganha **Modo foco**, que deixa as pendências, os aniversários, o briefing e a agenda, e **Sair do foco** para voltar. Vem desligado.
- **Limites.** Conta para o responsável atual, e trocar o responsável reinicia a contagem. A confirmação não se desfaz pela tela. Tarefa atribuída antes desta versão fica fora do tempo de resposta.

## Não publicado — envio ao CMPCP sem repetição (30/12/2026)

- **Um pedido por confirmação.** Dois cliques, duas abas ou a repetição depois de uma queda devolvem a mesma demanda. Envio novo exige uma prévia aberta depois do último.
- **Reenvio confirmado.** **Reenviar** e **Reenviar arquivo** mostram o que vai e só saem depois de **Confirmar reenvio**. A trilha guarda quem confirmou.
- **Conferência na hora de sair.** O arquivo precisa ser o mesmo que foi revisado, seguir na oportunidade, não estar arquivado e estar liberado pelo antivírus. Se a chave ou o par com o CMPCP mudou, a demanda não sai sozinha.
- **Antivírus.** Documento ainda não verificado deixou de ser enviável.
- **API.** `POST .../demands` exige `clientRequestId` e `baseSequence`; `POST .../retry` exige `{"confirmed": true}`.

## Não publicado — funil por etapa, foto, redes e aniversário (30/12/2026)

- **Funil.** Meu Dia, Pipeline e Relatórios mostram cada etapa por valor ou quantidade, sem somar moedas. O clique abre a lista dos mesmos negócios. O Meu Dia mostra só os seus negócios abertos.
- **Tipo da etapa.** Etapa que já tem histórico de negócios não muda mais de tipo (aberta, ganha, perdida), para não recalcular vendas passadas.
- **Foto.** Opcional e privada em pessoa, empresa e grupo econômico. O servidor confere o arquivo, apaga os metadados e guarda duas cópias reduzidas (migração 0218). Entra no acesso e no apagamento de dados do titular.
- **Nascimento e redes.** Opcionais na pessoa: dia e mês, com ou sem ano, LinkedIn e outros links. O lembrete aparece no Meu Dia de quem é responsável e pode ser desligado (migração 0219). Nada é buscado fora nem enviado à pessoa.
- **Dependência nova.** `sharp`, na API.

## Não publicado — IA com custo máximo antes do clique (30/12/2026)

- **Teto por chamada.** O CMCRM pede ao CMSaaS o custo máximo, reserva por ele e paga o que for cobrado. Sem custo máximo, não gasta.
- **Aviso.** O valor máximo aparece junto de cada botão que usa IA.
- **Resposta perdida.** Conferida pela chave; o saldo não fica preso e a mesma chamada não é cobrada duas vezes.
- **Limite em reais.** Opcional, com 10% de margem sobre a última cotação (migração 0215).
- **Atenção.** Exige o CMSaaS com as rotas de teto. Sem elas, a IA paga fica desligada. Depois de instalar, rodar `ensure-ai-reconcile-schedule`.
## Não publicado — fecho do Radar estadual (30/12/2026)

- **Virada do ano.** PE, PB, RS e ES são lidos no ano corrente e no anterior; o endereço do ES vem da página oficial. Ano ainda sem arquivo aparece como aviso e o que já foi carregado fica.
- **Menos dúvidas à toa.** Compras diferentes publicadas pelo mesmo sistema deixam de ficar retidas. A mesma compra publicada por dois sistemas, com CNPJ diferente, passa a ficar retida.
- **Itens.** Bahia, Rio Grande do Sul e Paraíba trazem itens do próprio portal. Quando a fonte não dá, a tela recebe "Itens não informados pela fonte".
- **Origem.** O lead e o certame informam, pela API, cada fonte, a data do dado e a licença.
- **Avisos.** A primeira carga avisa 10 leads novos e resume o resto num aviso só.

## Não publicado — seis portais estaduais no Radar (30/12/2026)

- **Portais.** Pernambuco, Paraíba, Rio Grande do Sul, Bahia, Rio de Janeiro e Espírito Santo, só pela API ou pelos dados abertos oficiais. Cada organização liga os que quiser; o estado precisa estar nos estados atendidos.
- **Sem lead repetido.** A licitação que aparece no PNCP e no portal do estado fica num registro só, com um lead. Semelhança parcial fica para uma pessoa decidir.
- **Origem.** O lead criado a partir do estado informa a fonte, a data dos dados e a atribuição que a licença pede.
- **Edital.** Vem do TCE-PE e do TCE-RS. Na Paraíba há só o link. No Rio, no Espírito Santo e na Bahia vem da publicação no PNCP.
- **Banco (migração 0231).** O código de processo do Espírito Santo deixa de abrir dúvidas falsas.

## Não publicado — coleta de licitações no PNCP (30/12/2026)

- **Radar.** Com o perfil ligado pelo Administrador (estados, modalidades, termos e exclusões), o CRM lê o PNCP, completa cada edital, diz por que ele atende ou não e cria o lead quando a aderência é alta. Ainda sem tela: só as rotas do perfil.
- **Sem lead repetido.** O PNCP publica a mesma licitação mais de uma vez, com CNPJ e número diferentes. Nesses casos o segundo lead fica retido até uma pessoa decidir.
- **Mudanças.** Retificação, suspensão e reabertura atualizam o mesmo registro e avisam o responsável. Licitação suspensa continua acompanhada.
- **Falhas.** Portal fora do ar ou limitando pedidos: o CRM espera, mantém o que já tem e informa de quando são os dados.
- **Banco (migração 0230).**

## Não publicado — oportunidade a partir de arquivo e proteção dos anexos (30/12/2026)

- **Segurança: busca da IA.** A busca por empresa e oportunidade só lê arquivo que quem perguntou pode abrir. Antes, o trecho de um arquivo fora da carteira podia aparecer na resposta.
- **Segurança: antivírus.** O arquivo só sai depois de aprovado. Em análise, reprovado ou com erro não se baixa nem vai ao CMPCP. A proposta recebida do CMPCP é verificada no momento do download. Documento antigo sem veredito registrado deixa de ser baixado.
- **Documento parado na instalação.** O que estava em processamento antes da atualização é retomado sozinho.
- **Foto ruim.** A tela avisa que a leitura saiu com baixa confiança e pede conferência; a busca da IA repete o aviso.
- **Nova oportunidade a partir de arquivo.** A IA preenche um rascunho; a oportunidade só é criada quando a pessoa confirma. O rascunho é visível só para quem enviou o arquivo.
- **Documentos.** Botão **Baixar** nos arquivos aprovados.
- Sem migração nova.

## Não publicado — leitura de arquivo na própria máquina (30/12/2026)

- **Formatos.** PDF, Word (.docx e .doc), Excel (.xlsx e .xls), texto e imagem (PNG, JPEG, WebP), com reconhecimento de texto em português e inglês. Nada é enviado para fora para ler.
- **Recusa com motivo.** Senha, macro, arquivo danificado, compactação abusiva ou acima do limite: o documento fica em falha, com o motivo na tela.
- **IA desligada ou sem saldo.** O documento é lido e fica pronto; só a indexação pela IA deixa de ser feita.
- **Queda e reenvio.** A leitura continua depois de queda, e o mesmo arquivo enviado duas vezes pela mesma pessoa, no mesmo lugar, vira um documento só.
- **Esquecimento e exportação.** Passam a alcançar o texto lido dos arquivos.
- **Gravação.** O WAV enviado pelo Safari é aceito.
- **Banco (migração 0226)** e imagem do worker com o leitor.
## Não publicado — aviso de esquecimento entre CMCRM e CMPCP (30/12/2026)

- **Pedido vindo do CMPCP.** Quando o pré-vendas elimina uma pessoa, o administrador é avisado e vê, em **Dados e retenção**, **Pedidos de titular**, a origem, a data, quantas mensagens e em quais negócios. Ele decide: trocar o nome, trocar o nome e retirar o texto, ou manter com motivo. Nada muda antes da decisão. O nome escrito dentro do texto pode continuar.
- **Aviso enviado.** Eliminar um usuário aqui avisa o CMPCP, só com o identificador e o instante. Se o outro lado estiver fora do ar ou numa versão antiga, o aviso fica pendente, à vista na mesma tela, e sai sozinho depois.
- **Auditoria.** Recebimento e decisão ficam na trilha, que não é apagada.
- **Banco (migração 0290).** Só acréscimos: a tabela dos avisos e a marca de mensagem tratada por privacidade.

## Não publicado — mensagens com o CMPCP (30/12/2026)

- **Mensagem sobre a demanda.** Na aba Mensagens da oportunidade a pessoa escolhe a demanda e escreve. Cada mensagem mostra se está pendente, entregue, lida ou se falhou (com o motivo e “Tentar de novo”). Repetir o envio não duplica.
- **Só com o par.** Sem a ligação ativa com o CMPCP, sem demanda aberta ou com um CMPCP que ainda não recebe mensagens, a conversa fica só para leitura e a tela diz por quê.
- **Arquivo** segue pela demanda: a mensagem passou a ser só texto. Os anexos antigos continuam disponíveis.
- **Recebimento.** A mensagem do CMPCP passa a exigir o formato novo, com demanda e autor identificados; o formato antigo é recusado (422). O CMPCP precisa da versão que cumpre o mesmo contrato.
- **Retenção das conversas** sem prazo sugerido: o campo vem vazio e nada é apagado até o administrador definir e ativar.
- **Telas.** Em celular o campo de envio aparece sem rolar; o envio ao CMPCP deixou de usar termos técnicos.
- **Banco (migração 0250).** Demanda, estado de entrega e leitura na mensagem. **Instalação:** o `worker.env` passa a precisar de `MESSAGE_ENCRYPTION_KEYS`, igual ao do `api.env`.

## Não publicado — mensagens da equipe (30/12/2026)

- **Mensagens.** Conversa entre usuários, a dois ou em grupo, com busca. Vale com ou sem o pré-vendas; com pareamento, a tela abre na aba **Pré-vendas · CMPCP**, como antes, e a conversa interna fica na aba **Equipe**.
- **Quem lê.** Só os participantes. O administrador não abre conversa alheia. Quem entra num grupo lê dali em diante; quem sai deixa de ler. Colega desativado continua na lista de quem conversou com ele, só para leitura.
- **Privacidade.** Texto cifrado com a chave de mensagens (`MESSAGE_ENCRYPTION_KEYS`); o esquecimento alcança o que cita o titular; o arquivo do funcionário traz o que ele escreveu; a retenção “Mensagens da equipe” nasce desligada.
- **Banco (migração 0240).** Grupos da equipe.

## Não publicado — base do Radar, da licitação sem lead repetido e das mensagens da equipe (30/12/2026)

- **Banco (migrações 0186 a 0192).** Estrutura das partes novas; nenhuma tela ou rota nova ainda.
- **Licitação.** A identidade é órgão, processo, número e ano, por organização. A mesma licitação vinda de fontes diferentes fica num registro só, com um lead. Quando a semelhança é parcial, o banco não deixa criar o segundo lead até alguém decidir.
- **Conversão de lead.** A oportunidade e a mudança do lead são gravadas juntas: falha no meio não deixa oportunidade solta.
- **Esquecimento, exportação e trilha.** Alcançam as tabelas novas; as mensagens da equipe e as revisões privadas ficam fora da exportação da organização.

## Não publicado — data na tarefa e cartões de agenda (30/12/2026)

- A tarefa e o alerta “Revisar fechamento atrasado” mostram a data como dia/mês/ano.
- Os cartões Google e Microsoft, em Integrações, passam a dizer só “Agenda”.

## Não publicado — e-mail e convite (30/12/2026)

- **E-mail.** Cadastro gravado com maiúsculas entra digitando de qualquer forma; convite e instalação gravam o e-mail em minúsculas.
- **Convite.** A conta fica ativa quando a pessoa cria a própria senha, pelo link ou na primeira troca. Conta desativada no mesmo instante não é reativada.

## Não publicado — senha das caixas pessoais apagada (30/12/2026)

- A senha gravada das caixas de e-mail pessoais, sem uso desde o fim delas, é apagada na atualização (migração 0212). Mensagens, histórico, trilha e o servidor de envio da organização ficam. A trilha registra a quantidade por organização.

## Não publicado — prazo pelo dia da organização e data de conclusão (30/12/2026)

- **Fechamento previsto.** Só conta como vencido depois que o dia termina no fuso da organização. Vale para risco, Meu Dia, Relatórios, conta, saúde da conta, alerta de fechamento atrasado e IA.
- **Tarefa.** A data de conclusão vem do relógio do banco, não muda se a tarefa for concluída de novo e é apagada ao reabrir.
- **Resumo do dia.** A virada é a meia-noite do fuso da organização, na tela, na geração agendada e no envio por e-mail. O resumo que termina depois da virada não se perde.

## Não publicado — data da venda, cargo e sócio (30/12/2026)

- **Meta, painel, relatórios, Meu Dia, IA e exportação.** A venda ganha conta na data em que foi fechada, confirmada no ganho, e não no dia do lançamento. Sem data confirmada, vale o registro, como antes.
- **Mês anterior.** Pede justificativa e avisa o gestor. Data futura é recusada. A correção recalcula os dois períodos e fica na trilha (migração 0210).
- **Cargo.** A qualificação societária aparece em campo próprio, com fonte e data, e não vira cargo. A consulta automática não refaz o cargo que uma pessoa escreveu ou apagou (migração 0211).
- **Sócio.** Entra com o responsável da conta. A lista de candidatos mostra só quem pode ser confirmado.

## Não publicado — anexo no lead, e a IA lê só o que foi marcado (30/12/2026)

- Anexos: em tela estreita o nome do arquivo aparece inteiro, quebrando a linha.
- **Lead.** Anexos no próprio lead; na conversão passam à oportunidade sem novo envio, com o mesmo antivírus, permissão, carteira e trilha (migração 0195).
- **Envio ao CMPCP.** Abrir a janela não chama a IA. Ela lê só os arquivos marcados. Sem arquivo, vai só a ficha, depois de confirmação.
- **Copiloto.** Tarefas, reuniões e conversas seguem a carteira atual, com a mesma regra da API.
- **Textos de IA.** O nome fantasia da conta perdida também é reconhecido.
- **Campo apagado.** Com o CMPCP anunciando suporte, vai em `opportunity_clear`.

## Não publicado — conversas cifradas, prazo próprio e arquivo do titular (30/12/2026)

- **Conversas das oportunidades.** Texto e prévia passam a ser guardados cifrados, com chave própria da instalação (`MESSAGE_ENCRYPTION_KEYS`, obrigatória na API e no worker antes de subir esta versão). A chave pode ser trocada sem perder o histórico.
- **Prazo de guarda.** Nova categoria “Conversas das oportunidades” em Retenção, desligada até o administrador ligar.
- **Pedido de titular.** Usuário da empresa pode pedir acesso ou portabilidade: leva o cadastro, o que escreveu nos negócios e o que perguntou ao copiloto. Menções em conversas viram aviso para revisão, sem entrar no arquivo.
- **Esquecimento.** Alcança o texto cifrado e descarta a exportação da organização que estava pronta ou em preparo.
- **Trilha.** Os filtros incluem “Ocultação retomada” e “Solicitação de ocultação descartada”.

## Não publicado — envio ao CMPCP só com o que foi escolhido (30/12/2026)

- **Arquivos.** Nenhum vem marcado. Vão só os marcados, inclusive o texto. Pedido sem a lista é recusado; lista vazia não envia arquivo.
- **Conferência.** Arquivo trocado, reprovado no antivírus, sem acesso ou fora da oportunidade barra o envio, na tela e de novo antes da entrega.
- **Dados comerciais.** A janela mostra os sete campos. A margem informada no envio volta nas atualizações daquela demanda.
- **Textos de IA.** Análises salvas e conversas seguem a carteira atual: o que cita conta transferida fica oculto, e também a resposta anterior à troca que não cita conta sua.

## Não publicado — envio pela organização, recuperação de senha e fim da caixa pessoal (30/12/2026)

- **Servidor de envio.** O administrador informa, troca, testa e remove o SMTP da organização em Integrações, sem depender de IMAP nem de ajuste no banco. A senha é guardada cifrada e não volta à tela.
- **Recuperação e convite.** Sem CMIaM e com servidor de envio, a tela de entrada oferece "Esqueci minha senha". O link vale 30 minutos e uma única vez. O convite é outro link, vale 24 horas e é enviado pelo administrador no menu da pessoa. Sem servidor de envio, a tela mostra o caminho pelo administrador. Com CMIaM, nada muda: a senha é tratada lá.
- **Caixa pessoal.** Saem a conexão de e-mail em Minha conta, o "Novo e-mail", o responder e o encaminhar. A nota interna e as conversas já guardadas continuam. Sai também o editor de assinatura de e-mail em Dados e branding; o modelo gravado fica no banco.
- **Para quem opera.** Migração 0194. `WEB_ORIGIN` passa a ser o endereço usado nos links enviados. O servidor de envio precisa ter endereço público, como antes.

## Não publicado — conta transferida muda de mãos por inteiro (30/12/2026)

- **Vendedor, visualizador e gestor.** Trocado o responsável pela empresa, oportunidade ou pessoa, quem a perdeu deixa de ver e alterar tarefas, atividades, reuniões, conversas e documentos anteriores à troca; o novo responsável passa a vê-los. Antes, ficavam só com quem os criou.
- **O que não muda.** Quem ainda tem negócio na empresa mantém o que fez; o que foi delegado depois da troca continua com quem recebeu; sem troca de responsável, o recorte é o de antes.
- **Avisos.** O sino deixa de atualizar o nome de uma oportunidade para quem já não a alcança.

## Não publicado — o texto da mensagem sai do endereço (30/12/2026)

- **Mensagens.** O texto vai no corpo do pedido (multipart ou JSON), nunca em `?body=`. Antes, um envio recusado por tamanho ou com a API fora deixava o texto no registro de erros do nginx.
- **Cliente antigo.** Uma página aberta antes da atualização recebe a recusa com o pedido de atualizar; nada é gravado.
- **Para quem opera.** O `proxy` e o nginx da imagem `web` passam a registrar só erros críticos na rota de mensagens; o registro de acesso continua com estado e horário. Atualize o compose junto com as imagens. Registros antigos podem conter texto de mensagem: restrinja o acesso e siga a retenção vigente.

## Não publicado — a IA reserva o saldo antes de cada chamada (30/12/2026)

- **Para quem usa.** As telas avisam, antes do clique, quando uma ação usa IA e gera custo. Reabrir a ficha de pré-vendas com os mesmos documentos não cobra de novo. Sem saldo ou com a IA desligada, nada é enviado e o preenchimento manual continua.
- **Assistente de instalação.** A leitura de CNPJ por foto deixou de usar IA antes de a organização existir: digite o CNPJ ou envie o PDF.
- **Para quem opera.** Cada chamada separa o custo máximo da operação no limite da organização (migração 0193). Chamada sem resposta continua contando até o ciclo virar. "Testar a IA" passa a respeitar o limite e a IA desligada.

## Não publicado — contador de chamadas de IA entra na trilha (30/12/2026)

- **Para quem opera.** A migração 0185 passa a registrar na trilha de auditoria a criação e cada soma do contador de chamadas de IA por execução.
- **Trilha de auditoria.** "Ocultação retomada", "Solicitação de ocultação descartada" e "Chamadas de IA por execução" aparecem com nome em português.
- **Esquecimento.** O contador de chamadas de IA fica declarado como registro técnico, fora da troca de texto.

## Não publicado — o aviso do esquecimento e da exportação diz quantas conversas ficam (26/12/2026)

- **Exportação dos dados do titular.** Deixa de buscar conversas por telefone em branco, ramal ou contato que outro cadastro também tem: o arquivo de uma pessoa podia levar a conversa de outra. Usa a mesma regra do esquecimento, e a tela diz quantas conversas ficaram de fora.
- **Esquecimento.** O aviso conta também as conversas com contato em branco (antes dizia 0) e as de contato compartilhado, inclusive quando a troca roda em segundo plano. Item nulo na lista de contatos não derruba mais o pedido. O aviso não manda mais "decidir à mão": diz que as conversas ficam, porque não há tela para apagar uma.

## Não publicado — o mês fecha no horário da organização (26/12/2026)

- **Metas, relatórios de fechamento, atividade por vendedor, sugestões de análise e IA.** Mês, trimestre e ano começam e terminam no fuso da organização (padrão: São Paulo). Antes o corte era em UTC, e um ganho de 31/12 às 21h30 contava em janeiro.
- **Relatórios.** "Atividade por vendedor" abre no mês corrente da organização também na última noite do mês.
- **Meu Dia.** "Meta vigente" e "Minhas metas" viram o dia no fuso da organização, não mais no de São Paulo.
- Meses já fechados podem mostrar outro número: o negócio reaberto e o ganho da última noite passam a contar no mês em que foram ganhos. As sugestões de análise contavam pela data da última edição do negócio. Agora contam pela data em que ele foi ganho ou perdido; por isso o valor do mês anterior pode mudar bastante.

## Não publicado — negócio reaberto conta no mês certo (26/12/2026)

- **Metas, Meu Dia, relatórios de fechamento e análise de IA.** Um negócio perdido, reaberto e depois ganho conta no período em que foi ganho (e o ganho, reaberto e perdido, no período da perda). Vale o dia do registro. Ganho, reaberto e ganho de novo conta no novo ganho; passar de uma etapa ganha para outra não muda a data. O número de meses já fechados pode mudar.
- **Ganho e perda não mudam mais de data quando o negócio é editado.** "Receita ganha no mês" e "Negócios perdidos" das sugestões de análise, o ganho 12m do ranking do Meu Dia, os ganhos e perdas em 12 meses da inteligência e da saúde da conta e o ranking de contas da IA usavam a data da última edição; agora usam a do fechamento.
- **Ficha e painel do negócio.** O campo Encerramento mostra a data de fechamento, junto com o motivo quando houver.
- **Menu do alto.** O clique logo depois de o menu abrir com o ponteiro não o fecha mais.

## Não publicado — esquecimento de pessoa (26/12/2026)

- A conta do programa não oculta nada na trilha: a ocultação do esquecimento é feita depois, só pelo papel de retenção.
- Cadastro com contato compartilhado: o esquecimento não apaga conversas gravadas com contato em branco.
- Telefone em branco, ramal curto ou e-mail incompleto não identifica uma pessoa só: o esquecimento (pessoa, lead ou usuário) não usa esse valor para apagar conversa, trocar texto nem decidir se um homônimo é o próprio titular. A prévia e o resultado dizem quantas conversas sem vínculo ficaram, para o administrador decidir.
- O pedido de titular encontra a pessoa arquivada, marcada como "(arquivada)".
- E-mail ou telefone que outro cadastro ativo também tem (telefone geral, contato@empresa) não é mais trocado nas anotações nem apaga conversas de outra pessoa: a tela conta e avisa. No cadastro da própria pessoa ele sai.
- A tela do pedido diz que CPF e outros documentos em texto livre não são procurados.
- **Nome parecido.** Esquecer "Maria Silva" não corta mais "Maria Silva Santos". Quando há dúvida se o nome é da mesma pessoa, o texto fica como está e a prévia lista onde, para alguém decidir.
- **Demanda ainda não entregue ao CMPCP.** O conteúdo do envio não muda antes da entrega; a cópia guardada muda quando a entrega é confirmada.
- **O resultado do pedido e a trilha não guardam o trecho com o nome.** Os trechos em dúvida aparecem só na prévia.
- **Demandas não entregues.** O aviso conta só as que citam a pessoa, aparece também ao remover usuário, e a que falhou pode ser descartada.
- **Desfazer ação da IA** (cargo ou telefone) não devolve dado a pessoa anonimizada nem apaga o que foi acrescentado depois.
- **Muitos registros.** A troca dos textos roda sempre dentro do pedido, tudo ou nada. Acima de 5.000 registros que citam o titular, a prévia avisa e a execução é recusada sem mudar nada (pedido, anonimização direta, remoção de usuário e R19). Não há troca em segundo plano.

## Não publicado — limite de chamadas de IA por execução (26/12/2026)

- **Limite de 10 chamadas por execução**, contando as repetições. Ao chegar nele, a execução para, o que já foi processado fica salvo e a tela avisa como continuar. Os limites por dia, por mês e da assinatura continuam valendo.
- **Para quem opera.** Migração 0185 (`ai_execution_calls`): um contador por execução, sem conteúdo nem dado pessoal.

## Não publicado — manual do usuário: interessado, dia do vendedor e reabertura (26/12/2026)

- **Manual do usuário.** Os processos "do interessado à oportunidade" e "o dia do vendedor" foram corrigidos conforme a tela, com o passo que faltava (criar a tarefa de retorno) e fotos refeitas ou remarcadas. A seção de reabrir negócio passa a citar o botão **Reabrir** da ficha.

## Não publicado — cada pessoa vê só o que o perfil permite (25/12/2026)

- **Inteligência da conta.** Números, riscos e novidades contam só as oportunidades, tarefas, conversas, reuniões e documentos que você já vê. A análise escrita pela IA reúne a conta inteira e aparece só para quem vê todas as oportunidades dela.
- **Nomes de contatos.** Nas novidades e nos riscos da conta, o nome de um contato só aparece para quem vê a pessoa no módulo Pessoas.
- **Comparação com contas similares.** Para quem tem recorte, a mediana considera só as contas que você lê e cujas oportunidades vê por inteiro; com menos de três, a tela informa que a amostra é insuficiente. A contagem "outra(s) conta(s)" dos produtos segue o mesmo conjunto.
- **Ações da IA recentes.** A lista e o botão "Desfazer" mostram só ações sobre registros que você pode ver.
- **Análises de IA, grupos econômicos e reuniões do Read.ai.** Quem trabalha com a própria carteira deixa de ver o que é de outras pessoas. Agendar uma análise passa a pedir a mesma permissão de pedi-la na hora.
- **Meu Dia.** Foco, fechamentos vencidos, gráfico por origem e "Contas em risco" mostram só os seus negócios e empresas, e os da sua equipe quando você é gestor.
- **Sair.** Encerra também a sessão do login único, mesmo que o seu acesso já tenha vencido.
- **Abas CMPCP e Mensagens.** Voltam à oportunidade quando a ligação com o CMPCP está ativa. Sem a ligação, a oportunidade com demanda já enviada mostra as duas só para leitura.
- **Para quem opera.** A construção da imagem da API passa a reservar 3 GB de memória para o compilador (antes estourava).
- **Para quem opera.** As verificações noturnas de segurança e de carga passam a entrar pelo login único e avisam quando falham.
- **Grupos econômicos.** Quem trabalha com a própria carteira não põe mais uma empresa em grupo de outra pessoa (cadastro, edição e cadastro pela empresa-mãe) e passa a ver o grupo vazio que criou. Se a empresa-mãe é de outra carteira, o cadastro fica sem grupo e a tela avisa.
- **CNPJ de outra carteira.** A análise de CNPJ, o aviso de CNPJ repetido e a importação por planilha não mostram mais o nome de empresa de outra carteira: a tela informa que a empresa já existe e pede para falar com o gestor.
- **Ações da IA sobre contatos e objeções.** Vale o perfil que a pessoa tem hoje. Gestor e pré-vendas veem e desfazem o que é deles, da equipe que gerenciam ou o que eles mesmos aprovaram (seja quem for o responsável pelo contato). Executivo Comercial, Visualizador, perfil criado pela empresa com acesso só aos próprios registros e pessoa sem perfil só alcançam a ação sobre um contato que seja deles, mesmo que a tenham aprovado. Contato já apagado deixa de aparecer para todos esses. O contato criado pela IA nasce com quem aprovou como responsável.
- **Sugestões da análise de IA.** A variação de receita, perdas, oportunidades e reuniões da empresa inteira aparece só para quem vê a empresa inteira.

## Não publicado — tarefa "Atrasada" (25/12/2026)

- Tarefa com prazo de hoje não nasce mais "Atrasada": prazo só com data vence no fim do dia, no fuso da empresa; prazo com hora vence na hora.
- A mesma regra vale para Tarefas, Meu Dia, relatórios, saúde da conta e agente de IA.

## Não publicado — eliminação de dados a pedido do titular (25/12/2026)

- **O esquecimento alcança o resto do texto:** textos da IA, transcrição e resumo de reunião, copiloto, demanda guardada do CMPCP, título de tarefa e outros campos. A prévia e o resultado dizem onde houve troca, quantas vezes e onde o nome ainda pode ter ficado. A trilha de auditoria não é alterada.
- **Homônimos:** quando há outra pessoa com o mesmo nome, só e-mail e telefone são trocados nos textos, e a tela avisa antes de confirmar.

## Não publicado — sessão antiga com a entrada só pelo CMIaM (25/12/2026)

- Com a entrada só pelo CMIaM, a sessão aberta com a senha do produto não se renova mais: é encerrada e registrada na trilha (consertado, não conferido). A conta de emergência, a contingência, a sessão vinda do CMIaM e a empresa em modo local seguem como antes.

## Não publicado — botão "Sair" (25/12/2026)

- "Sair" leva à tela de entrada na hora, sem esperar o servidor, também em tela parada (consertado, não conferido).
- A saída apaga o que a aba guardou em memória (Meu Dia, prévias, permissão, licença e pedidos em andamento). Resposta atrasada da sessão encerrada não a regrava nem derruba a seguinte, inclusive de pedido que ainda esperava o token.
- Quem sai durante a renovação da sessão tem a sessão recém-renovada encerrada no servidor também; o fim da renovação antiga não interfere na da conta seguinte.

## Não publicado — erros de 502 a 504, reenvio de arquivo e motivo do documento (25/12/2026)

- Em 502, 503 e 504, a frase escrita pelo produto volta a aparecer na tela. O 500, os textos padrão em inglês e detalhe técnico continuam fora.
- "Reenviar arquivo" mostra o arquivo como "aguardando" na hora. Se o reenvio não começa, ele volta a "falhou", com o motivo.
- Documento que falhou, na ficha de envio ao CMPCP: a frase diz o que fazer e só cita a IA quando a falha foi dela.
- "+ Vincular empresa" com 24 px de altura mínima (consertado, não conferido).

## Não publicado — soma do Consumo de IA por tarefa (25/12/2026)

- Consumo de IA, recorte "Por tarefa": as chamadas de agente e avulsas entravam no total e sumiam das linhas; agora ficam na linha "Sem tarefa (agentes e outras chamadas)", e duas origens da mesma pessoa somam em vez de uma apagar a outra (consertado, não conferido).

## Não publicado — envio ao CMPCP que se perdia sem aviso (25/12/2026)

- Entrega que esgota as tentativas passa de "Entregando" para "Falhou", com o motivo e o botão "Reenviar".
- Arquivo que não chegou aparece como falha na demanda ("Falta arquivo"), com o motivo e o botão "Reenviar arquivo". "Entregue" só com a demanda e todos os arquivos no CMPCP.
- Demandas e arquivos já parados viram falha quando a oportunidade é aberta, sem reenvio automático. Sem migração.

## Não publicado — teste de recurso retirado (25/12/2026)

- Removido `communications-queue.spec.ts`: testava o webhook do WhatsApp Cloud API, retirado por decisão do dono em `b9049ae2` (F5, 29/08/2026).

## Não publicado — erros, perfil de leitura e testes de tela (25/12/2026)

- Falha de carga: a tela diz o que houve e oferece "Tentar de novo"; Relatórios e Funil não ficam mais em branco. No erro de sessão, o menu da Administração continua.
- Com erro, o subtítulo não mostra contagem "0"; o Consumo de IA não mostra US$ 0,00 como se tivesse lido, nem a exceção técnica.
- Executivo comercial e Visualizador: a lista vazia explica que mostra só o que é da pessoa; o Meu Dia não oferece criar a quem não escreve.
- Verticais: a recusa de nome repetido aparece junto do campo.
- Testes: "Editar" por nome exato; frase do par com o CMPCP igual à do produto.

## Não publicado — aparência e texto da Administração (25/12/2026, crm-admin3-2512)

- No celular, a trilha de auditoria vira cartões e os filtros empilham; a aba e a seção abertas ficam à vista.
- "Carregando…" escrito e anunciado ao leitor de tela.
- Campos de Conhecimento, Verticais e Execuções ganharam rótulo visível.
- Regras comerciais usa a largura da tela, com texto reescrito para quem usa.
- Textos ajustados em Saúde do Sistema, Atualizações, Autonomia, Integrações e na aba "Dados e marca" (antes "Dados e branding").

## Não publicado — telas de trabalho (25/12/2026, crm-trab3-2512)

- Meu Dia: o período das metas mostrava o ano 2001; agora mostra o ano certo.
- Kanban: as iniciais e o nome do cartão são do responsável; o pré-vendas aparece rotulado.
- Relatórios e Oportunidades: com mais de um funil, a tela diz que o gráfico de funil e o Kanban mostram só o funil padrão e que os totais somam todos.
- Imagem do web: os arquivos ficam legíveis pelo nginx (o logo do CMPCP podia sair quebrado).
- Análise de IA: perda que sobe sai em vermelho; com o mês anterior zerado, o selo diz "novo" em vez de 100%.

## Não publicado — link do copiloto e testes de tela (25/12/2026, crm-testes67-2512)

- Copiloto: o link para a oportunidade aparecia cru e sem o destino; a limpeza de identificadores do texto da IA deixou de mexer no endereço dos links (consertado, não conferido).
- Testes de tela: CNPJ, origem, etapa, confirmações e textos conforme o produto.

## Não publicado — junção para a versão que vai ao ar (25/12/2026)

- Entram Administração (crm-admin2-2512, migração 0181), ficha do CMPCP com a IA fora (crm-proposta-2512), relógio do aviso de saída ao CMIaM e testes de tela.
- Pedido de titular tem responsável: escolhido ao registrar ou na lista enquanto pendente (migrações 0182 e 0183).
- Esteira: a varredura de imagem passa a usar a etiqueta `imagem`.
- Esteira: versão nova só cancela a antiga em PR; main e build-sign não se cancelam.

## Não publicado — ficha do CMPCP com a IA fora (25/12/2026, crm-proposta-2512)

- "Enviar para o CMPCP": quando a IA não monta a ficha, a janela mostra o motivo, lista os documentos da oportunidade e deixa preencher à mão e enviar. Antes, a lista vinha vazia e o botão não acendia.

## Não publicado — defeitos achados ao escrever o manual e nas comparações (25/12/2026, crm-defeitos-2412)

- Entrada: a tela repete sozinha a consulta do modo de entrada do CMIaM; se continuar falhando, diz o que houve e oferece "Tentar de novo".
- Atividade registrada conta como contato. "Definir ação" abre direto a próxima ação; quando já há uma, o botão diz "Ver ação".
- Aprovações: pendentes antes dos decididos; o decidido fica à vista com quem decidiu e a justificativa; o cartão mostra cliente e negócio; a recusa aparece junto do cartão. Quem fez o pedido não vê botão nem o conta como pendência: lê com quem está.
- Cancelamento com o CMPCP e segunda assinatura da liberação temporária: botão só para quem o sistema aceita.
- Busca de oportunidades prioriza quem tem todas as palavras. Tarefas e avisos de registros arquivados saem das listas.
- Lead novo já nasce pontuado; abas do CMPCP somem sem a integração; encurtar um prazo de retenção pede confirmação; o selo de risco segue a gravidade do servidor.
- Erros de gravação em português, com o que fazer, e rolados para a vista. Tela que não carregou não mostra formulário para salvar por cima: oferece "Tentar de novo". "Dados e branding" deixou de falhar em instalação sem sinal de vida do CMSaaS.
- Texto escrito pela IA sai sem nome de campo, identificador ou data no formato de máquina.
- Alçadas com rótulo em todo campo; Análise de IA cabe na janela; cadastro de empresa com quatro campos por linha; indicadores e funil legíveis no celular; CMPCP nas frases.
- Manual com índice por capítulo. Semente de demonstração corrigida (lead descartado leva motivo).
- Sair com o login único: o aviso de saída ao CMIaM é gravado com o mesmo relógio que o envia; com o banco adiantado em relação à aplicação, ele só saía na volta seguinte.

## Não publicado — Administração no primeiro toque (25/12/2026, crm-admin2-2512)

- Ação que muda ou apaga dado na Administração e nas Integrações pede confirmação antes (entre elas "Desfazer" da IA, que diz o que volta e o que não volta).
- Retenção: antes de salvar ou ativar um prazo, a tela mostra quantos registros passariam a sair.
- Duplicatas: registro arquivado fora, sem "null", a mesclagem mostra o que fica e o que some, e a tela diz que está procurando.
- Pedidos de titular: protocolo, prazo (só onde há regra: acesso e portabilidade, 15 dias), quem registrou, quem concluiu, o que saiu e o que ficou; o tipo não vem escolhido.
- Exportação da organização: diz o que sai e pede confirmação. Passa a ser gerada pelo worker, em fluxo: a tela mostra que está preparando, avisa no sino, permite cancelar e oferece o arquivo por 24 horas; uma por vez por organização. Migração 0181.
- Trilha de auditoria, Auditoria de IA, Execuções e Agentes: em português, com nome de pessoa e de coisa e sem identificador; o que pessoas fizeram vem primeiro, com filtro.
- Meu Dia: cada meta diz de quem é e o período em dd/mm/aaaa; meta futura aparece como "Não iniciada"; no celular o funil vira lista. Licença e outros textos sem termo interno.
- Atualizações: sem texto técnico; a versão é a mesma do rodapé e da Saúde; só oferece release publicada depois da versão no ar.

## Não publicado — telas igualadas (24/12/2026, telas-crm-2412)

- Celular: o Meu Dia deixou de ter uma área em branco abaixo do conteúdo; o funil de Relatórios mostra todas as etapas com os nomes; os filtros ocupam a largura da tela; a Retenção vira cartões com as ações à vista; a aba e o grupo abertos da Administração ficam visíveis; valores não quebram em duas linhas.
- "Em risco" usa uma regra só em Oportunidades, Relatórios e Grupos econômicos (pelo menos um alerta). Oportunidades destaca quantas são críticas ou altas.
- O total de Empresas não conta mais as arquivadas, igual à lista.
- Textos em português simples (licença, autonomia, privacidade, retenção, consumo, integrações); o produto de pré-vendas aparece como CMPCP, com o logo, nas telas de Integrações.
- O código da instalação é copiado por um botão, sem aparecer na tela. O campo de arquivo é do produto, em português.
- Liberar acesso temporário fica desabilitado, com o motivo, enquanto o CMIaM está no ar.
- Capturas num comando: `production/manuais/capturas/telas.sh`.


## Não publicado — números, licença e barra (24/12/2026, crm-completo-2412)

- Manual: correções da prova do leitor (o caso feito do começo ao fim só com o texto): campos que só apareciam nas imagens, cadastro do titular do pedido LGPD, caminho até a ficha do negócio e os grupos do menu.
- Manual: mais quatro processos de ponta a ponta, com telas capturadas por comando: o dia do vendedor e o gestor (usuário); pôr a empresa para funcionar e pedido de titular (administração). Falta o caminho com CMPCP e os vídeos.
- Manual do usuário: reescrito pelo trabalho em três processos com um caso único e telas preenchidas (interessado à oportunidade; proposta, desconto e aprovação; negociar, ganhar ou perder). As tarefas curtas viraram referência. Capturas por `production/manuais/capturas/processos.mjs`.

Junta `perf/meu-dia-2412` e `funcional-2412` (seções abaixo) e acrescenta:

- Campos de dinheiro e quantidade: o que não pode ser gravado como foi digitado aparece recusado, com o aviso no próprio campo. Antes, alçadas, meta editada, probabilidade de etapa, campo personalizado, margem da pré-venda, prazos e a automação perdiam ou trocavam o valor sem avisar.
- Campo de dinheiro já preenchido: o valor novo substitui o antigo. Antes podia ser acrescentado a ele ("10" seguido de "0,5" virava 100,5).
- Campo personalizado na ficha: grava ao sair do campo (ou Enter). Antes gravava a cada tecla, desativava o campo no meio da digitação e perdia o resto do valor.
- Automação: condição e "preencher campo" aceitam `1.234,56`.
- Orçamento de IA e limite de desconto em branco deixaram de gravar 0.
- Licença: falha de rede no sinal de vida aparece em Assinatura com a hora, o motivo e quantas verificações falharam seguidas; na terceira, os administradores recebem um aviso no sino. Migração 0179.
- A barra conta as aprovações pendentes por uma rota própria (`GET /api/approvals/pending-count`), com o mesmo recorte da fila.
- Migração 0179: tetos de espera na própria migração e contagem de falhas em `bigint` (a API e o worker convertem para número). Migração 0180 (coluna do motivo do lead, código na `defeitos-uso-2412`): os mesmos tetos.
- Oportunidades: a análise de risco é pedida assim que a sessão responde, sem esperar o resto da barra.
## Não publicado — editar pessoa e reunião

- Ficha da pessoa: botão **Editar** (nome, e-mail, telefone e cargo). O cargo muda também no vínculo atual que mostrava o cargo antigo. Pessoa arquivada ou anonimizada não se edita.
- Ficha da reunião: botão **Editar** (assunto, data e hora, participantes). É o mesmo registro, sem duplicar; o CMCRM não manda convite de reunião.
- Se outra pessoa alterou o registro depois que você o abriu, salvar é recusado e nada é sobrescrito.

## Não publicado — manual do usuário e de administração

- Novo: manual dentro do produto, em `/manuais/`, sem precisar de internet, com índice, busca, impressão e edição com e sem a integração Pre-Sales (CMPCP). Cobre as tarefas do dia a dia e da administração ("Como faço para…?"), com referência por tela.
- 14 imagens de telas com dados fictícios, capturadas por comando repetível (`production/manuais/capturas/`).
- Rodapé: "Manual do usuário" sempre; "Manual de administração" para quem vê a Administração. Menu da pessoa: "Ajuda desta tela". A variável `VITE_MANUAL_URL` deixou de existir.
- Publicação: só a imagem do web. Endereço inexistente em `/manuais/` responde 404.
## Não publicado — motivo da perda

- O motivo da perda é escolhido numa lista, no quadro e na ficha. Antes, o campo era livre e o sistema recusava o que não estivesse cadastrado.
- O Administrador cadastra os motivos em Pipelines e etapas. O motivo "Outro", se cadastrado, pede explicação.
- A edição de um negócio perdido passa a seguir a mesma lista.


## Não publicado — funil de oportunidades

- A busca não perde mais o foco a cada letra; o espaço deixa de rolar a página. Busca sem resultado mostra "Nenhum resultado", não "Nenhuma oportunidade cadastrada".
- Mover para etapa que pede dados abre uma janela sobre o quadro. A recusa do sistema aparece dentro dela.
- Ganhar e perder sugerem a data de hoje, avisam se a data for futura e, ao perder, a data passa a ser pedida.
- O cartão arrastado acompanha o cursor, com sombra. No celular, segure o cartão para arrastar; deslizar rola o quadro.
- "Abrir 360" mostra na hora nome, empresa, valor e responsável.

## Não publicado — manual do usuário e de administração

- Novo: manual dentro do produto, em `/manuais/`, sem precisar de internet, com índice, busca, impressão e edição com e sem a integração Pre-Sales (CMPCP). Cobre as tarefas do dia a dia e da administração ("Como faço para…?"), com referência por tela.
- Cobertura medida no código: acrescentadas as tarefas que faltavam (dados públicos e campos personalizados, produtos e organograma da empresa, análise da conta, grupo econômico, ficha e sugestões do negócio, instalação e atualização de versão).
- 14 imagens de telas com dados fictícios, capturadas por comando repetível (`production/manuais/capturas/`).
- Rodapé: "Manual do usuário" sempre; "Manual de administração" para quem vê a Administração. Menu da pessoa: "Ajuda desta tela". A variável `VITE_MANUAL_URL` deixou de existir.
- Publicação: só a imagem do web. Endereço inexistente em `/manuais/` responde 404.

## Não publicado — valor com ponto de milhar

- Valor digitado como `1.234,56` era descartado sem aviso e a oportunidade gravava R$ 0,00 (criar, editar e converter lead). Os formulários de valor, quantidade, preço, desconto e meta leem agora o formato pt-BR; texto que não é número mostra "Valor inválido" nas três telas de oportunidade.

## Não publicado — esteira

- trivy-fs e licenças liam só o pnpm do pnpm-lock (Trivy 0.56.2): agora Trivy 0.77.0 e reprovam se lerem menos que o lockfile declara.

## Em andamento (a partir de 30/11/2026)

### "Meu Dia" mais rápido (24/12/2026, não publicado)
- Corrigido: a tela demorava porque a fila de aprovações era conferida item a item no banco e montada quatro vezes por abertura. Agora o recorte de cada perfil é resolvido em lote, o agregador do Meu Dia monta a fila uma vez e as seis variáveis de contexto do banco vão numa consulta só. Quem vê o quê não mudou.
- Medido no DEV, com carga na máquina: de 8,2–10,5 s para 3,1–4,6 s da senha enviada até a tela; já logado, de 6,9–10,8 s para 2,4–3,2 s. Sem migração.
- Segunda volta (só web, sobre o item acima): o código do Meu Dia é baixado durante o retorno do CMIaM e os dados são pedidos assim que o token chega; o vídeo de 2,4 MB não carrega mais no retorno; as páginas passam a ler os dados da barra em vez de refazer as 7 chamadas; pedidos iguais em andamento viram um só.
- Medido no DEV com carga de 7 a 11 em 8 núcleos, 5 medidas de cada, mediana antes → depois: senha até a tela 5,3 → 4,8 s; Meu Dia já logado 2,8 → 2,6; Oportunidades 3,7 → 3,1; uma oportunidade 2,4 → 1,9; Empresas 4,0 → 2,2; E-mail 1,6 → 1,6; Calendário 1,6 → 1,2; Aprovações 2,5 → 1,3. A meta de 2,5 s na entrada não foi atingida.

### Defeitos achados ao escrever o manual (24/12/2026, defeitos-uso-2412)
- Janela aberta numa linha de tabela (como "Editar tarefa") não fecha mais sozinha quando a tela se atualiza.
- O motivo de risco em "Foco do dia", Relatórios, Oportunidades e na ficha da empresa sai em português.
- "Minhas metas" deixa de dizer que só você vê: a liderança também vê.
- Nomes internos fora da tela: textos da IA, falhas de processamento e mensagens de erro passam a falar português de negócio.
- Trocar o responsável de um negócio pela ficha e, em massa, pela tabela de Oportunidades; quem passa a cuidar e quem deixa de cuidar recebem aviso no sino.
- Prazo de tarefa pode mudar ou sair, em Editar.
- Lead: Qualificar e Descartar, com motivo (obrigatório no descarte). Migration 0180.
- Meta pessoal: o texto diz que a liderança vê e só o dono altera.
- Nova pessoa: escolha da empresa no próprio formulário.
- Negócio fechado: botão Reabrir na ficha.
- Publicação: aplicar a migration 0180; trocar `api`, `worker` e `web`.

### Administração: ações sem volta, pedidos de titular e envios ao CMPEX (24/12/2026, defeitos-admin-2412, não publicado)
- Corrigido: **Executar expurgo agora** e o esquecimento agiam no primeiro clique. Agora mostram de quem e quanto será apagado ou anonimizado, o que fica guardado e por quê, e exigem confirmar quem é (senha, ou entrada pelo CMIaM há menos de 10 minutos). A trilha de auditoria não é apagada.
- Corrigido: pedido de acesso ou portabilidade não tinha como ser concluído. Agora há preparar o arquivo, conferir, entregar e registrar a resposta, com prazo de 15 dias.
- Corrigido: a Administração mostrava "área restrita" ou botões que sumiam enquanto carregava.
- Novo: envio travado ao CMPEX mostra o motivo, com **Tentar de novo** e **Desistir** (com motivo).
- Corrigido: nomes de campo em inglês na comparação de duplicatas; mesclagens recentes podem ser desfeitas depois de sair da tela.
- Corrigido: os agentes de IA não liam a base de conhecimento.
- Corrigido: o esquecimento terminava em erro numa trilha grande (a ocultação tinha 2 minutos; agora 30). Se um pedido ficou pendente, execute de novo.
- Corrigido: a comparação de duplicatas mostrava códigos e identificadores; a Subscrição, o código dos módulos; a Autonomia, notas de desenvolvimento; as Atualizações, o nome interno do banco.
- Corrigido: o cartão Read.ai mostrava os valores internos da fonte de análise; agora é uma lista.
- Confirmação antes de definir o e-mail mestre, reativar usuário e descartar reunião.
- Publicação: trocar `api`, `web` e `worker` juntos. Sem migração própria.

### O que não funcionava e os botões que faltavam (24/12/2026, funcional-2412, não publicado)
- Corrigido: na instalação dedicada faltava o canal entre o processamento em segundo plano e o sistema; telas não se atualizavam sozinhas e ação promovida para automático continuava pedindo aprovação. `gerar-segredo-interno.sh` cria o segredo, o compose traz o endereço, e Saúde do Sistema e Autonomia avisam quando o canal não responde.
- Corrigido: sem o aplicativo do Google ou da Microsoft cadastrado, "Conectar" fica desabilitado e a tela diz o motivo, sem nome de variável.
- Corrigido: a tela da reunião deixou de mostrar texto interno de desenvolvimento, e o catálogo de exemplos saiu da imagem de produção.
- Corrigido: vincular uma pessoa a uma empresa devolvia erro 500 (faltava permissão no banco, migração 0178).
- Novo, nas telas que já existiam: editar alçadas; prazos de oportunidade parada, dias úteis, fuso e tamanho de arquivo; excluir pipeline e etapa; incluir memória da IA; excluir conversa de análise; resolver e reabrir conversa; editar meta; vincular empresa à pessoa; retomar venda recusada pelo CMPEX; liberar e aprovar acesso temporário com o CMIaM fora do ar.
- Publicação: aplicar a migração 0178, rodar `gerar-segredo-interno.sh` e recriar `api` e `worker`; trocar `web`.

### Temporal 1.28.0 e dependências (24/12/2026, não publicado)
- Corrigido: 5 vulnerabilidades altas ou críticas do núcleo em Rust do SDK do Temporal (`quinn-proto`, `zip`), com o SDK de 1.21.1 para 1.28.0, e as médias do `pnpm audit` (`sanitize-html`, `protobufjs`, `semver`, `terser`, `minimatch`).
- Publicação: trocar API e worker juntos. Sem migração; o servidor Temporal continua 1.28.1. Agendamentos e execuções em andamento continuam.

### Menu "Criar" da barra (24/12/2026, não publicado)
- Corrigido: Empresa, Oportunidade, Tarefa e Nota do menu "Criar" não abriam nada, em nenhuma tela. Cada item abre o formulário e, depois de salvar, leva ao registro. A nota pede a empresa e entra nas atividades da ficha.
- Corrigido: a busca de empresa dos formulários podia ficar sem lista quando o foco saía e voltava ao campo.

### Saída do sistema (24/12/2026)
- Corrigido: ao sair, o rodapé ainda consultava as tarefas em andamento sem sessão; a recusa (401) mandava a tela para a entrada no meio da saída pelo CMIaM.

### Login único por outro nome e senha de papel do banco (24/12/2026)
- Corrigido: quem abria a tela de entrada por outro nome da instalação (nome do Tailscale, por exemplo) recebia "Não foi possível entrar" na volta do CMIaM. A tela agora vai sozinha ao endereço do login único.
- Corrigido: o `bootstrap-roles` mantinha a senha de um papel sem conferir a do `.env`. Agora, se ela não conecta, a instalação ou publicação para com o nome do papel.

### Automação "chegar a data" (23/12/2026, regra-quando-data-2312, não publicado)
- O "Quando" ganha "chegar a data": campo de data personalizado ou, no negócio, fechamento previsto, próxima ação e prazo final; N dias antes, no dia ou N dias depois. A frase diz isso em português.
- Varredura de hora em hora no fuso da empresa; uma ação por regra, registro e data; recupera até 3 dias; no máximo 50 por regra a cada hora; nada anterior à ativação da regra.
- As três datas do negócio entram também nas condições. "Testar" diz quantos registros a regra pegaria hoje.
- Modelo pronto "Renovação chegando". A lista de regras vira cartões no celular.
- Exige as migrações 0176 e 0177 e o agendador `ensure-automation-date-sweep-schedule`.
- Corrigido: nas telas de administração, um nome longo escolhido numa caixa de seleção quebrava em duas linhas. Agora fica em uma, com reticências, e o nome inteiro aparece ao pousar o ponteiro.

### O endereço do sistema volta sozinho depois de reiniciar o servidor (23/12/2026)
- Corrigido: após a rotação diária do log, o proxy ficava parado na partida seguinte do servidor. A rotação agora reabre o log sem mexer no contêiner. Instalação existente: copiar `logrotate-cmcrm-proxy` de novo e rodar `docker restart cmcrm-dedicated-proxy` uma vez.

### Automação: data que anda e dado do registro na tarefa (23/12/2026, sobras-2312)
- A condição de data passa a aceitar "nos próximos N dias", "há mais de N dias", "hoje", "esta semana" e "este mês", calculados quando a regra dispara, no fuso da empresa. A data fixa continua valendo.
- No título e na descrição da tarefa, um botão insere empresa, negócio, valor, vertical ou responsável. O dado só aparece se quem recebe a tarefa puder ler o registro; campo vazio sai como "sem valor", "sem vertical" etc.
- "Testar com um registro" mostra o título preenchido e quem receberia a tarefa.
- Os modelos prontos se recolhem quando você começa a montar, e um botão os reabre. O aviso em vermelho só aparece depois de sair do campo ou tentar salvar.
- Corrigido: campo personalizado de data podia ser lido com um dia a menos em servidor com fuso adiantado em relação a UTC.

### Regra de automação em blocos (23/12/2026, sobras-2312, aprovada)
- Criar e editar regra vira montagem em três blocos, QUANDO, SE e ENTÃO, com a regra escrita em português no topo. Substitui o formulário em campos descrito abaixo.
- Condições com "e / ou", grupos aninhados, lista de campos com busca, arrastar ou mover por botões, duplicar e remover. Quatro modelos prontos. Regra incompleta não é salva.
- "Testar com um registro" mostra, bloco a bloco, o que passa. Não executa nem grava nada.
- Servidor: rota de teste `POST /automation-rules/simulate` (só Administrador); condição malformada é recusada ao salvar; valor e subvertical entram nos campos da automação de oportunidade.
- Corrigido: regra disparada por mudança de campo personalizado avalia também os campos do próprio registro (antes, qualquer condição sobre eles dava falso). Editar uma regra de "preencher campo" deixou de apagar o valor gravado.
- Empresas: "prospect" passa a aparecer como "Prospecto".

### Condição de automação em campos (23/12/2026, sobras-2312, desenho para aprovação)
- A condição deixa de ser digitada em JSON: campo, operador e valor, com "todas as condições" ou "qualquer uma". Etapa, vertical, responsável e os demais campos com lista são escolhidos nela.
- Condição antiga que não cabe nos campos aparece por extenso e continua gravada como está.
- Servidor: a vertical entra nos campos que a automação de oportunidade enxerga. Etapa e situação só valem no gatilho "Mudança de etapa".

### Listas em cartões no celular (23/12/2026, sobras-2312, não publicado)
- Empresas, Pessoas, Leads, Propostas, Produtos, Grupos econômicos, oportunidades sem responsável, Tarefas e Reuniões: em telas estreitas cada linha vira um cartão, como já era em Oportunidades. Nada rola de lado.

### Caixa alta e telas de celular (23/12/2026, entrega-2312, não publicado)
- Nenhum cabeçalho de tabela, rótulo, título ou selo em caixa alta. Siglas continuam siglas.
- Oportunidades em telas estreitas: cada linha da tabela vira um cartão, sem rolagem lateral.
- Cadastro de verticais em 390 px: nome em linha própria, entre as setas e as ações.
- Configuração inicial: o envio do cartão CNPJ deixa de virar uma tira estreita em tela larga, e o primeiro clique em "Continuar" deixa de se perder.

### Entrega de 23/12: login, formulários e vertical juntos (entrega-2312, não publicado)
- "Vertical" e "Subvertical" nos popups de criar e editar oportunidade. A segunda lista só as da primeira.
- Ficha de Pré-vendas: os dois seletores vêm preenchidos pela oportunidade, e a escolha é gravada nela no envio. Sem vertical cadastrada, a tela diz o motivo e dá ao administrador o atalho para cadastrar.
- Sugestão da IA sem vertical de mesmo nome no cadastro: o botão vira "Escolher na lista".
- Auditoria: rótulos para as tabelas do catálogo de verticais.
- Ordem das verticais em `bigint` (0174, ainda não aplicada em banco persistente).

### Desligamento no CMIaM corta a senha local antes da virada (23/12/2026, login-decisoes-2312, não publicado)
- Com o produto em `preparing`, o desligamento (R06) é executado como em `managed`: conta inativa, sessões encerradas e itens repassados. O R01 passa a anunciar `offboard_preparing`.
- Conta mestre desligada continua existindo, mas a senha dela só entra com a janela de emergência aberta no servidor. Migração 0173. O administrador da instalação devolve o acesso pelo CMIaM.
- SDK do CMIaM 0.10.0. A conexão com `/oidc/token` passa a ser cortada em 2 s (5 s no total).

### Sobras dos formulários (23/12/2026, formularios-sobras-2312, não publicado)
- Usuários: cada linha mostra só "Editar acesso" (ou "Abrir o CMIaM", quando a conta é gerida lá); as outras ações ficam no menu "⋯", com as mesmas confirmações. Em telas estreitas, "Editar acesso" também vai para o menu.
- Acabamento: datas da ficha de pré-vendas sem a dica "AAAA-MM-DD" (o campo já mostra o formato do idioma); campos de "Editar entrada" (conhecimento) com espaçamento; no teste do agente, o identificador deixou de aparecer espremido.

### Formulários no padrão do CMPCP (23/12/2026, formularios-cmpcp-2312, não publicado)
- Cadastro e edição de empresa e de oportunidade: popup largo, campos em colunas e por assunto, CNPJ primeiro, Cancelar e Salvar sempre visíveis, rótulos sem caixa alta.
- Pessoa, lead, tarefa, reunião, proposta, produto, grupo econômico, meta, e-mail e agenda: os mesmos popups e a mesma barra de ações.
- Administração (convite, acesso, equipes, perfis, funis, campos, automações, limites de IA) e confirmações de arquivar: mesma peça, com largura de acordo com o conteúdo.
- Formulários dentro das páginas (regras comerciais, política de senha, integrações, minha conta, configuração inicial): mesmos controles e rótulos.
- Campos, validações, permissões e chamadas de API não mudaram.
- Popups de cadastro e edição com 1200 px (4 colunas; 2 em telas médias, 1 no celular); confirmações e popups de até 3 campos, menores.
- Editar oportunidade passou a abrir em popup.
- CNPJ e valores em reais aparecem formatados; o que é enviado não mudou.
- "Dono" passou a se chamar "Responsável" em todas as telas e mensagens.
- Textos técnicos (referências internas, "real no CMCRM") reescritos ou retirados.
- Seletores com uma única aparência.

### Vertical e subvertical da oportunidade, parte de dentro (23/12/2026, vertical-2312, não publicado)
- Cadastro em dois níveis por organização (API `/verticals`, só o administrador mantém). Começa vazio. Item já usado não se exclui, só se desativa.
- A oportunidade ganha vertical e subvertical, opcionais no cadastro, com filtro na lista e na fila sem responsável. O texto antigo fica guardado e a ação **Ligar** casa só nome igual.
- A vertical passa a ser obrigatória para enviar ao CMPCP. Sem nenhuma vertical cadastrada, o envio pede a primeira. Texto livre igual a um item continua valendo; demanda já enviada não muda.
- O CMCRM manda a lista inteira ao CMPCP (quando muda e a cada 30 minutos). CMPCP antigo segue como antes.
- A IA sugere nomes do cadastro e nunca cria item. Relatórios ganham as dimensões Vertical e Subvertical, com "Sem vertical".
- Telas: aba **Verticais** em Administração › Comercial e Cadastros (cadastro, ordem, renomear, desativar, excluir só o nunca usado, textos antigos com **Ligar**), coluna, filtro e cartão do kanban, ficha da oportunidade e cartão "Pipeline por vertical" nos Relatórios. O **Ligar** agora também aceita a escolha manual por texto.
- Migrações 0174 e 0175, só aditivas. **Ainda falta escolher a vertical nos popups de criar/editar e na ficha do Pré-vendas: não publicar antes disso.**

### Exceção do squawk na migração 0165 (23/12/2026, integracao-2212, não publicado)
- A instrução que remove a chave estrangeira do autor na trilha de auditoria ficou fora da regra `ban-drop-constraint`, por decisão do dono de 23/12/2026. A regra segue valendo para o restante.

### IA só pelo CMSaaS: a chave já guardada é preservada (23/12/2026, sem-ia-direta-2312, não publicado)
- A migração 0167 deixa de apagar a chave do provedor e o par de chaves guardados: marca a configuração como revogada. Nada os lê.
- Guia do administrador e roteiro de instalação sem a chave própria de IA, que o produto já não usava.

### Porta dos testes na esteira (23/12/2026, integracao-2212)
- As portas sorteadas por execução ficam abaixo da faixa efêmera do Linux, e a checagem de saúde do Postgres passa a testar o TCP em 127.0.0.1.

### SDK 0.8.1 do CMIaM (23/12/2026, integracao-2212, não publicado)
- Resposta da sonda do CMIaM com vida acima de 30 s, ou vencida há 60 s ou mais, passa a contar como anomalia.
- A recusa de ID token com `organization_id` e `tenant_id` juntos agora é do SDK.
- Proxy das instalações em nginx 1.30.9, com a imagem presa pelo digest.
- Roteiro de publicação de DEV e demo em `docs/operacao/ROTEIRO-PUBLICACAO.md`.

### Correções da esteira da PR #94 (23/12/2026, integracao-2212, não publicado)
- Dependências com falha conhecida: `domutils` 4.1.0 e `es-toolkit` 1.53.1. Imagem web com nginx 1.30.9.
- Migrations 0161 a 0170: teto de espera por lock e por comando; contadores do CMPEX em `bigint`; chave estrangeira de aditivo criada sem bloquear a tabela e validada na 0172; sai o índice `opportunities_origin_idx`, que nenhuma consulta usava.
- 0165: as duas funções que apagavam a trilha continuam existindo, mas só recusam a chamada.
- O gerador de SQL da esteira passa a mostrar a transação em que o Kysely roda as migrations.
- Login pelo CMIaM: ID token que traz `organization_id` e `tenant_id` juntos é recusado (`invalid_proof`).

### SDK 0.8.0 do CMIaM (23/12/2026, integracao-2212, não publicado)
- O CMCRM passa a pedir o material de emergência antes da virada (`contingency_preparing`) e aceita a situação da pessoa (`identity`) também quando a mudança foi feita por ela mesma, como aceitar o convite.
- O `cutover-report` lista quem foi desligado ou suspenso no CMIaM e ainda entra com a senha local. Administrador nessa situação não conta para a virada.
- Sem migration.

### Acesso de emergência por pessoa antes da virada (23/12/2026, integracao-2212, não publicado)
- O material de emergência de cada pessoa (R17) é aceito já em `preparing`. O login local não muda até a virada.
- Pessoa suspensa ou desligada no CMIaM durante o `preparing` perde o material na hora (feed de segurança), e uma R17 atrasada não o recria.
- `cutover-report` lista quem está sem acesso de emergência. A virada recusa administrador vinculado sem material, chave de limite ausente e feed não lido nos últimos 5 minutos.
- **Instalação:** rode `infra/dedicated/gerar-segredos-cmiam.sh` antes do primeiro `up`. Migration 0171 (só permissão de leitura).
- A consulta dos Perfis de acesso não manda mais marcar permissões; na edição, o aviso perdeu a data interna.

### Credencial em claro nos registros (23/12/2026, mascara-credenciais-2212)
- **Defeito medido em teste.** A linha de acesso da API gravava a URL inteira (`code` e `state` do login, token do webhook do Read.ai no caminho); o log de erro gravava o texto da exceção sem máscara. Com o painel de erros ligado (`GLITCHTIP_DSN`), o evento levava cabeçalhos (inclusive `x-pair-key`), cookie, `Authorization` e corpo, com senha. O nginx da instalação gravava o token do Read.ai no log de acesso, e o `error_log` repetia a linha crua do pedido. A imagem web servida por nginx recebe a mesma proteção, e os erros de renovação de agenda e e-mail e o do heartbeat também passam pela máscara.
- **Agora.** Uma regra só (`packages/integrations-security/src/redaction.ts`) para linha de acesso, pino (API e worker), `console`, painel de erros (API e web), spans do OTel, coleta de logs do heartbeat e relato de problema. No painel de erros, da requisição vão só método e URL sem query. No nginx, o token do caminho sai mascarado e as três rotas com segredo na URL registram erro só a partir de `crit` (o 502 segue no log de acesso).
- **Não muda** o que já foi gravado, nem a trilha de auditoria. Sem migration.

### Com o CMIaM, a entrada é só por ele (22/12/2026, integracao-2212, não publicado)
- Em instalação integrada a tela de login mostra só o botão **Entrar pelo CMIaM**. E-mail e senha voltam com o CMIaM fora do ar (contingência) ou com a janela de emergência aberta.
- Conta sem vínculo com o CMIaM deixa de entrar com a senha do CMCRM quando a instalação vira integrada, e as sessões locais dela caem. Vincule todas as contas antes da virada.
- **Abrir o CMIaM** vai à página certa: a ficha da pessoa, as pessoas, os perfis ou as equipes.
- A trilha de auditoria mostra o nome em português das duas tabelas do CMPEX.
- Instalação sem CMIaM não muda.

### Lista de usuários e virada para o CMIaM (22/12/2026, integracao-2212, não publicado)
- Com o CMIaM ligado, a lista de usuários mostra último acesso ao CMCRM, segundo fator e origem, e busca por nome ou e-mail. Sem o dado, "Não informado".
- Antes da virada, o comando lista quem perde o acesso, pede confirmação escrita e recusa sem contingência pronta.
- Com o CMIaM fora do ar, a tela de login ganhou **Tentar de novo**.
- Migration `0170`.

### Registros do CMIaM deixam de ser apagados (22/12/2026, pos-f7-crm, não publicado)
- Os eventos de contingência e os eventos enviados ao CMIaM não são mais apagados aos 90 dias, e o banco passa a recusar o `DELETE` (migration `0166`). As memórias de idempotência e anti-replay continuam com limpeza.

### Migrações não travam mais o banco (22/12/2026, pos-f7-crm, não publicado)
- O executor de migrações espera no máximo 5 s por uma tabela ocupada (e 5 min por comando), desfaz o lote e tenta de novo até 5 vezes. Vale para todas as migrações.

### A interface passa a ser servida por nginx (22/12/2026, pos-f7-crm, não publicado)
- A imagem web troca o `vite preview` por nginx sem root e sem `node_modules` (de 974 MB para 121 MB). Os cabeçalhos de segurança, a CSP, a checagem de Host, as rotas da aplicação e o repasse de `/api` continuam os mesmos.

### Parecer jurídico: IA direta, correio e decisores (22/12/2026, juridico-2212)
- **IA só pela plataforma.** A chamada direta ao provedor (D17/IAcache) saiu do código. Sem a plataforma da CloudMountain, a IA fica indisponível, com aviso na tela.
- **E-mail em revisão.** Nenhuma caixa é lida ou sincronizada, em instalação nova ou existente. Envio, calendário e transcrição não mudaram. Nenhum acesso guardado foi revogado.
- **Decisores (Econodata) desligados por padrão.** Só o administrador liga, depois do aviso. Redes sociais, LinkedIn e foto deixaram de ser importados.
- **Migration 0167.** Apaga a chave de provedor guardada e cria o interruptor dos decisores.
- **Aceite do aviso na trilha.** Ao ligar os decisores, a trilha de auditoria grava quem aceitou, quando e a versão do texto do aviso, na mesma transação da mudança.
- **Textos de e-mail.** Saíram a "Última sincronização" do cartão de conexão e a promessa de que a próxima sincronização traria De, Para e Cc. No diálogo, o IMAP aparece como leitura em revisão, usado só para testar a conexão.

### A trilha de auditoria deixa de expirar por prazo (22/12/2026, trilha-sem-expurgo-2212, não publicado)
- "Trilha de auditoria" saiu da tela de retenção; a varredura diária e o botão "Executar expurgo agora" não apagam mais a trilha. Os outros tipos de dado continuam como antes.
- Política de prazo já salva para a trilha é desligada pela migration `0168` e ignorada, sem erro.
- A eliminação de titular não muda neste lote.

### Senha provisória com prazo e uso único (22/12/2026, senha-provisoria-2212, não publicado)
- Senha de convite, redefinição, instalação ou do script do servidor vale por 24 horas e para uma única entrada; a troca continua obrigatória. Vencida ou usada, a tela de login diz a quem pedir outra.
- A redefinição não aceita repetir a senha atual da conta.
- **Ao atualizar:** quem ainda não trocou uma provisória gravada há mais de 24 horas precisa de outra. Se for o único administrador, use o script de recuperação no servidor.
- Migration `0169` (coluna `users.provisional_used_at`).

### Instalação sem internet (22/12/2026, migracao-offline-2212)
- **Defeito.** As migrações rodam com `pnpm` no contêiner da API como o usuário `node`, mas o `pnpm` tinha sido preparado como `root`. Sem internet, o primeiro comando falhava tentando baixá-lo.
- **Correção.** As imagens da API e do worker levam o `pnpm` num caminho próprio e não baixam nada em execução. Vale a partir das próximas imagens. Sem migration.

### CMIaM em toda instalação, primeira leva (22/12/2026, cmiam-universal-f0)
- Com a integração ligada, a política de senha é só leitura e a gravação responde 409.
- Com a integração ligada, conta vinculada ao CMIaM não se desativa nem se remove no CMCRM (409); a tela mostra "Abrir o CMIaM". Conta sem vínculo continua como antes.
- A instalação pode criar a organização sem senha do administrador (`modoIntegrado: true`).

### Correção de segurança no Vite e no parse5 (22/12/2026, fix/crm-vite-cve-140097)
- Imagens: `login` e `passwd` atualizados (CVE-2026-150246); a imagem web deixou de levar o Temporal.
- **Vite 8.3.5 para 8.3.8.** O CVE-2026-140097 (crítico) permite executar código no servidor de desenvolvimento do Vite quando ele está exposto na rede. A imagem web usa `vite preview`, que só serve o `dist/` e não carrega o módulo com a falha.
- **parse5 8.0.1 para 8.1.1** (GHSA-wp8c-jm64-5g84, alto), dependência do jsdom usada só em teste.
- **Sem migration.** `override` em `production/pnpm-workspace.yaml`.
- **Esteira.** O teste "Contas sem dono" do Meu Dia estourava o prazo no runner: as buscas por papel varriam a página inteira; agora procuram só na grade de contadores. Os scans do Trivy ganharam nome de container único por run e remoção ao fim.

### A trilha de auditoria não se apaga (22/12/2026, fix/crm-trilha-ocultar, não publicado)
- **Eliminação de titular (LGPD).** Deixa de apagar linhas do `audit_log`: oculta o dado pessoal e mantém quem, quando, qual ação e qual objeto. O autor eliminado vira pseudônimo (migration `0165`).
- **Retenção.** "Trilha de auditoria" saiu das opções em Privacidade e Retenção; políticas já salvas foram desligadas.
- **Banco.** Nenhuma role apaga, trunca ou altera a trilha direto.
- **Limpeza de organização de teste.** Desativa em vez de apagar; o timer semanal saiu do repositório.
- **Correção junto.** O nome do titular saía do pedido só depois da ocultação e voltava para a trilha.

### Limite de requisições por usuário logado (18/12/2026, feat/crm-rl-por-usuario)
- **Defeito medido.** O limite de 600 requisições por minuto valia por IP de origem. Com ~0,26 req/s por usuário (MED-17-12), 35 a 38 pessoas atrás do mesmo IP (escritório com NAT) já recebiam 429.
- **Agora.** Rota autenticada: balde por organização e usuário, 600/min (`RATE_LIMIT_USER_PER_MINUTE`). Teto por IP, alto e só contra abuso, para toda requisição: 12000/min (`RATE_LIMIT_IP_CEILING_PER_MINUTE`), o que comporta 200 usuários no perfil medido. O usuário só vira chave depois de a assinatura do token ser verificada; token inválido ou forjado cai no balde do IP.
- **Não mudou.** Login, refresh, recuperação de senha e toda rota `/api/auth/*` seguem por IP (600/min), mesmo com token, além do limite próprio de falhas de login. Rotas do CMIaM seguem em balde próprio por IP, com limite por `kid` no verificador. Rotas sem usuário (PreSales por chave de par, webhooks) seguem por IP. O 429 continua com `Retry-After` e mensagem em português.
- **Ajuste junto.** A poda de baldes expirados varre no máximo uma vez por segundo (antes, com 5000 baldes vivos, varria a cada requisição).
- **Teste.** `test/unit/global-rate-limit.guard.spec.ts`. Sem migration.

### Par CMCRM ↔ CMPEX: eventos de venda, porta de máquina e aditivos (17/12/2026, branch cmpex-f7, sem deploy)
- **Decisão.** Obra do CMPEX F7 (K1-CRM-B), decisão N-14 do dono: só na branch `cmpex-f7`, a partir da master `9ceba434`; nada na master, na demo nem no Miami até o teste único e o aviso da gerente.
- **Saída (migration `0161`).** Um gatilho de banco grava, na mesma transação do fato, o evento de venda em `cmpex_outbox`: ganho, perda, reabertura, arquivamento, mudança de etapa, de valor e de responsável, e proposta aceita. Os bytes são congelados; a revisão por oportunidade é contígua e não avança se a transação desfaz. Organização sem CMPEX ligado não grava nada. O drenador entrega com espera crescente; a rejeição trava só a oportunidade afetada, e a retomada é do administrador e fica em `audit_log`.
- **Contrato novo, `CMCRM.v2`.** Schema e texto em `docs/tecnico/cmpex/`. O v1 não foi tocado. O `dados` passa a levar o novo responsável (`owner_changed`), a etapa (`stage_changed`, `won`, `lost`, `reopened`), o documento e o país da empresa. O CMCRM nunca emite `opportunity.cancelled`.
- **Porta `external/cmpex/v1`.** Leitura por cursor dos mesmos bytes, retrato mínimo da oportunidade, vínculo 1:N da venda ganha com projetos do CMPEX (migration `0162`) e receptor de aditivo. Chave do par com o lado `cmpex`; a chave do PreSales não abre. A porta `external/presales/v1` e o aviso ao PreSales ficam byte a byte iguais.
- **Aditivos (migration `0163`).** `addendum.client_accepted` com delta positivo cria uma oportunidade ganha ligada à venda de origem; delta zero ou negativo fica só no livro. Não existe `addendum.adjusted`: a correção de um aditivo aplicado é um novo aditivo de supressão (delta negativo), que chega como outro `addendum.client_accepted`. O delta entra só na receita líquida das metas; fica fora de negócios ganhos, taxa de conversão e ticket médio.
- **"Ganha exige proposta aceita".** Opção por organização, padrão desligada; bloqueada sem par com o PreSales.
- **Configuração.** Administração › Integrações › CMPEX. O endereço do CMPEX não tem valor de fábrica.
- **Acertos finais (K1-CRM-C, migration `0164`).** (A1) a receita líquida do aditivo soma só na `receita_ganha`; aditivo também saiu das contas de ganhos por empresa (saúde da conta, ficha da conta, ranking de contas e série de conversão do copiloto). (A2) o país vai ao CMPEX em ISO 3166-1 alfa-2 pela tabela completa, só na emissão; sem correspondência o campo sai ausente. (A3) a rota é `POST {endereço do par}/api/external/cmcrm/v1/eventos` e o recibo traz `protocolo`; o endereço do par não leva caminho. (A4) a chave de saída vem do campo `pair_key_cmpex` da licença assinada (tabela `platform_cmpex_pair`); o campo `pairKey` saiu da tela de integração.
- **Testes.** `cmpex-contract` (unitário), `cmpex-receita-aditivo`, `cmpex-iso-pais-e-chave`, `cmpex-outbox`, `cmpex-entrega-e-porta`, `cmpex-aditivo`. O CMPEX nos testes é um simulador local, não homologação.

### Consumo de IA: botões de edição só para quem salva (15/12/2026, fix/crm-q3c)
- **Defeito.** Em Administração > Consumo de IA, "Editar limite" e "Editar orçamento" apareciam para quem não é Administrador da Organização; ao salvar, a API respondia 403 ("Você não tem permissão") e nada mudava. Os dois botões agora só aparecem para o Administrador, a mesma regra do servidor (`OrgAdminGuard` em `PATCH /api/ai/org-settings`: `users.role = org_admin`). Quem só lê continua vendo o limite e o orçamento.
- **Teste.** `AdminAiUsagePage.permissao.test.tsx` (com e sem permissão).

### As 3 decisões do dono sobre o piloto de auditoria (15/12/2026, fix/crm-q3)
- **Demanda amarrada ao par.** A demanda do Pré-vendas passa a guardar o par que a carregou (migration `0159`, `presales_demands.pair_id`). A elegibilidade de organização e o `demand_ref` só valem para o próprio par; demandas antigas, sem par, continuam lidas como antes. Enviar uma demanda passa a confirmar o par no CMSaaS (se ele não responde, o envio é recusado com 503 e nada é gravado).
- **Limite de análises automáticas de IA por usuário.** Em Administração > Consumo de IA, o Administrador define quantas análises automáticas (ao criar empresa ou torná-la estratégica) cada usuário dispara em 24 horas. Padrão 20, `0` desliga, máximo 1000 (migration `0160`). Passado o limite, a empresa é criada e a análise sai pelo botão da empresa. A mudança é auditada.
- **Oportunidade não nasce ganha ou perdida.** `POST /api/opportunities` com etapa de fechamento responde 400; o fechamento passa pelas regras da movimentação de etapa.
- **Testes.** `crm-q3-par-da-demanda`, `crm-q3-limite-analise-automatica`, `crm-q3-criar-oportunidade-etapa-fechada`.

### Piloto da skill de auditoria: 13 achados triados, 9 corrigidos (15/12/2026, fix/crm-cf)
- **Origem.** Relatório `PILOTO-CLOUDFLARE.md` (QUALITY, 15/12/2026). Cada achado foi conferido no código; os 2 falsos (autoaprovação de desconto, protegida em `approvals.service.ts:619-640`) ficam fora.
- **Corrigido, sem mudança visível ao usuário.** (1) Corpo `octet-stream` de 25 MB só é lido com chave de par válida (`octet-stream-pair-gate.ts`, gancho `onRequest`). (2) Reassunção de reserva de idempotência abandonada passa a ser atômica (UPDATE condicionado à idade). (3) Cache do verificador de par expulsa só a entrada mais antiga, não zera tudo. (4) Descartes simultâneos de proposta serializam pela trava da oportunidade. (5) Eliminação LGPD retoma a purga da trilha e o livro quando falham depois do commit (pedido formal e anonimização direta); a trilha não é apagada além do que a purga já fazia. (6) Moeda de proposta fora da ISO 4217 é 400, não 500 com proposta presa. (7) Consulta de execução de inteligência só aceita execução da própria empresa (404 nas demais). (8) `POST /companies/cnpj-analysis` ganha o teto de 20/min por IP do `/cnpj-enrichment/lookup`. (9) DTO de oportunidade: probabilidade inteira 0 a 100, nome até 500, próxima ação até 2000, riscos até 100 itens de 1000.
- **Devolvido ao dono (muda regra).** Elegibilidade e `demand_ref` amarrados ao par; enriquecimento automático de IA sem cota por usuário; criação de oportunidade direto em etapa ganha/perdida.
- **Testes.** `presales-inbound-octet-stream-gate`, `pair-key-verifier-cache`, `create-proposal-currency-dto`, `create-opportunity-dto-limits`, `companies-cnpj-analysis-guard`, `presales-inbound-idempotency` (h), `crm-disc-descarte-de-proposta` (a3), `privacy-erasure-retomada`, `account-intelligence-sow-purchasing-power` (run alheio). Sem migration.

### HML87: aviso de aceite e fuso da aba Propostas (14/12/2026, fix/crm-h87)
- **Aviso lido ao abrir.** Causa: `handleNotificationClick` (`shell/AppBar.tsx`) chamava `PATCH /notifications/:id/read` em todo clique, inclusive no aviso `?ganhar=1`; cancelar o diálogo com Esc já o tinha escondido. Agora o clique nesse aviso só navega; `moveStage` marca como lidos os avisos `?ganhar=1` da oportunidade quando o ganho é gravado. "Marcar como lido" segue valendo.
- **Hora em UTC na aba Propostas.** Causa: `frasesDasEtapas`/origem do Pre-Sales usavam `new Date(x).toLocaleString("pt-BR")` (fuso do navegador, UTC no navegador de teste), enquanto o Histórico usa `shared/datetime.ts` (America/Sao_Paulo, regra da casa). Trocado por `formatEventTimestamp`; mesmo defeito em `ValueTrailPanel`.
- **Teste de semente com defeito de fuso.** A esteira de 3b6b0800 caiu em `seed-demo.spec.ts` ("Diego tem reunião no dia da semente") entre 21h e 24h de São Paulo: a semente grava a reunião no dia de São Paulo e o teste contava o dia em UTC (`date_trunc('day', now())`). O teste agora usa `America/Sao_Paulo`; passou às 02:07 UTC, dentro da janela que o derrubava.
- **Testes.** `AppBar.test.tsx` (aviso fica não lido), `final2.test.ts` (22:18:19 em São Paulo), `opportunity-stage-outcome-rules.spec.ts` (lido só no ganho). Sem migration.

### Esteira da master destravada (14/12/2026, fix/ci-cb356a70)
- **Causa nova (cb356a70).** Um symlink `production/apps/web/node_modules` entrou no commit b3bcf94e; o `.gitignore` tinha `node_modules/` (só pasta), então não o barrava. O `pnpm install` do runner falhava com `ERR_PNPM_PACKAGE_MANAGER_SYMLINK_FAILED` em todos os jobs. O symlink saiu do índice e o `.gitignore` agora tem `node_modules`.
- **Falhas que já vinham de 3a938baa e adfbd10b.** `cmiam-machine-routes` R15 esperava `/admin/users`, mas o aviso sai com `/app/admin/users` desde o CRM-VIDEO2 (teste corrigido). `session-revocation-cache` montava o guard sem `revogadaPorDesativacao` (mock completado). `EventManager.participantes` estourava 5 s a frio no runner (timeout do teste em 20 s).

### R03 aceita `reactivation_origin` (14/12/2026, feat/crm-audit-chain)
- **Decisão do dono (14/12/2026).** Reativar pessoa: "um administrador basta" e "o CMCRM aceita de volta"; dar administrador num produto exige segunda pessoa no CMIaM.
- **Contrato.** O corpo do `PATCH /api/external/cmiam/users/:external_id` ganha o campo opcional `reactivation_origin`. Com `trigger = admin_action`, `changes.status = "active"` e `reactivation_origin = "installation_admin"` (valor exato), a reativação é aceita sem exigir que o `actor_human` seja administrador do CMCRM; o ator e a origem ficam no `audit_log`. Sem o campo, vale a regra antiga (`REACTIVATION_NOT_ALLOWED`). Com `directory_sync`: `TRIGGER_NOT_ALLOWED`. Outro valor, ou o campo sem `status = "active"`: `VALIDATION_FAILED`. A barreira continua sendo a classe de chave `write` e a matriz de gatilho.
- **Modo gerido.** Conferido no código: nenhuma rota local concede administrador. `POST /users/:id/role`, `PATCH /users/:id/assignment` e `POST`/`PATCH`/`DELETE /permission-profiles` respondem 409 `MANAGED_BY_CMIAM` (guarda inteira, sem exceção por capacidade); `POST /users/:id/master` só designa o e-mail mestre entre quem já é administrador. Nada a fechar; prova em `cmiam-managed-mode-routes.spec.ts`.
- **Testes.** `cmiam-machine-users.spec.ts` (16): aceita com a origem, recusa sem ela quando o ator não é administrador, `VALIDATION_FAILED` nos casos inválidos, `TRIGGER_NOT_ALLOWED` com `directory_sync`.

### Linha do tempo do negócio e trilha de auditoria encadeada (14/12/2026, feat/crm-audit-chain)
- **Decisão do dono (14/12/2026, letra A).** Quem vê a oportunidade passa a ver, na aba Histórico, a **Linha do tempo do negócio**: criação (inclusive pelo Pré-vendas), etapa, proposta enviada, aprovações, aceite ou recusa do cliente, ganho ou perda e troca de responsável, sem campo, id nem valor técnico. O Administrador continua vendo a trilha completa logo abaixo. Quem não vê a oportunidade recebe 404, como nas outras rotas dela.
- **Trilha encadeada (migration 0158).** Cada linha nova do `audit_log` guarda o hash da anterior da mesma organização (`chain_seq`, `prev_hash`, `row_hash`). Apagar, trocar ou inserir uma linha no meio vira detectável. As linhas antigas não foram tocadas: a cadeia de cada organização existente começa num marco `audit.chain.started`, que registra quantas linhas vieram antes.
- **Verificação.** `GET /api/audit-log/chain/verify` (só Administrador) diz se a cadeia está íntegra, aponta o primeiro registro quebrado e devolve o hash da cabeça, para guardar fora do banco como âncora.
- **Eliminação legítima não quebra a cadeia.** A retenção por idade e a eliminação do titular (LGPD) deixam uma lápide (sequência e hashes da linha removida); a anonimização de `changes` e a anulação do ator por usuário apagado marcam a linha como alterada. Remoção sem lápide aparece como lacuna.
- **Gravação simultânea.** A cabeça da cadeia é travada por organização até o fim da transação: gravações da mesma organização se enfileiram, organizações diferentes não. Teste com 30 gravações paralelas.
- **Exportação do tenant.** As colunas da cadeia e as duas tabelas novas ficam fora do arquivo; a importação reencadeia no destino.
- **Testes.** `crm-cadeia-auditoria.spec.ts` (11), `audit-chain-0158.spec.ts` (marco, `down` sem apagar linha), `audit-chain-verify.spec.ts`, `opportunity-timeline-cadeia.spec.ts` (5), `OpportunityDetailPage.test.tsx` (35).

### Reativar pessoa pelo CMIaM: caminho de volta provado (14/12/2026, fix/crm-reativar)
- **Decisão do dono (14/12/2026).** A reativação de pessoa é do CMIaM; o CMCRM aceita a pessoa de volta.
- **O que já existia e foi conferido.** R03 com `changes.status = "active"` (o `reactivate=true` do CMIaM) reativa a conta vinculada e grava `cmiam.user.update` no `audit_log`; só vale com `trigger = admin_action` e `actor_human` administrador do produto (`REACTIVATION_NOT_ALLOWED` e `TRIGGER_NOT_ALLOWED` nos demais). O evento `refusal_cleared` do feed de segurança carimba `cleared_at` nas recusas abertas da conta (`iam_refusal_ledger` é mantido: carimbo, nunca apagamento). `POST /api/users/:id/reactivate` segue fechado para conta vinculada (409 `MANAGED_BY_CMIAM`); o defeito 20b (conta local sem caminho de volta) já estava fechado no CRM-L14.
- **O que mudou.** Só teste: `cmiam-machine-users.spec.ts` percorre desligar (R06), recusa gravada, R03 reativa, `refusal_cleared` limpa. Nenhuma linha de código de produto, sem migration.

### Diálogo de ganho acessível (14/12/2026, lote-dialogo-a11y, HML85c)
- **Defeito.** Depois do Enter em "Marcar como ganha", o foco voltava ao sino e o "Confirmar" só chegava com 13 Tab; o painel "Confirmar mudança para Ganha?" era um bloco solto, sem `role="dialog"`.
- **Correção.** O bloco de confirmação de mudança de etapa (Ganhar, Perder e Avançar) usa o `Dialog` do projeto (Radix): `role="dialog"`, `aria-modal`, nome pelo título, foco dentro ao abrir, foco preso (Tab circula), Esc cancela sem mover a etapa e devolve o foco a quem abriu. Sem migration.
- **Teste.** `OpportunityDetailPage.test.tsx`: papel e nome do diálogo, Tab sem sair, Esc devolve o foco ao botão Ganhar (33/33).

### Teclado no "Marcar como ganha" do sino (14/12/2026, lote-teclado, HML85)
- **Defeito.** O `<button>` dentro de `DropdownMenu.Item asChild` ficava com `tabindex=-1` num `role=menu`: nem Tab nem as setas chegavam a ele.
- **Correção.** O próprio item do menu (`role=menuitem`, nome acessível "Marcar como ganha: título do aviso") recebe o foco pelas setas e aciona com Enter ou Espaço, como "Marcar como lido". Mantém: só com `business.write`, só navega e abre o diálogo (`?ganhar=1`), não ganha sozinho. Sem migration.
- **Teste.** `AppBar.test.tsx`: setas até o item, Enter leva à rota com `ganhar=1`; quem só lê não vê o item.

### Ajustes de interface do HML84 (14/12/2026, lote-ajustes-ui)
- **Aba Histórico da oportunidade.** Quem não é Administrador da Organização e não tem reaberturas a mostrar via a aba em branco; agora ela traz o aviso "Restrito ao Administrador da Organização", o mesmo do 403. Quem vê a trilha não mudou (decisão da Fase 11).
- **"Marcar como ganha" no sino.** Passou de item de texto a botão acessível (`role=button`, foco por teclado, nome acessível com o título do aviso). Continua só para quem tem `business.write`, só navega e abre o diálogo; o ganho segue dependendo do Confirmar do vendedor.

### Aceite do cliente: o aviso traz "Marcar como ganha" (14/12/2026, lote CMPCP item 3)
- **Decisão do dono (12/12/2026).** Quando o cliente aceita a proposta (`proposal_accepted`, vindo do PreSales), o aviso do sino passa a pedir o ganho: um clique em **Marcar como ganha** abre a oportunidade já com o diálogo de ganho, e o vendedor confirma. Nada vira ganho sozinho; a oportunidade continua aberta até o Confirmar.
- **Como funciona.** A rota gravada no aviso de aceite ganha `?ganhar=1` (`rotaDoAvisoDoMarco`, só para `proposal_accepted`; sem migration, a tabela `notifications` não tem coluna de ação). A tela da oportunidade abre o diálogo uma vez, só para quem tem `business.write` (quem só lê não vê o botão nem o diálogo) e só se a oportunidade ainda está aberta. Valor e data de fechamento continuam exigidos pelo servidor: faltando algum, o diálogo mostra o aviso para completar.

### Repasse do desligamento reconhece o id do CMIaM no dono do projeto do Pre-Sales (14/12/2026, lote CMPCP item 1)
- **Defeito.** O CMPCP manda como `crm_user_id` o id da conta no CMIaM (`iam_account_link.external_id`), e o CMCRM grava esse texto em `owner_crm_user_id` (retrato do projeto), `actor_crm_user_id` (evento) e `approved_by_crm_user_id` (proveniência da proposta). O repasse do desligamento (tipo `crm_owner`) só comparava com o `users.id`, então o projeto de quem tinha vínculo não aparecia nem era repassado.
- **Correção na leitura.** O tipo `crm_owner` passa a considerar a conta dona do item pelo `users.id` OU pelo `external_id` do vínculo dela; vale também para o que já estava gravado, sem migration e sem reescrever histórico. No repasse, o dono passa a ser o `users.id` do destino. Id que não resolve a ninguém não é tocado. Ator e aprovador não têm leitor na API (só a exportação do tenant e o rótulo da trilha), então ficam como o CMPCP mandou.

### Exportação CSV, id inválido e reativar conta local (11/12/2026, CRM-L14)
- **Exportar CSV (Pessoas e Leads).** Botão "Exportar CSV" nas duas telas, para quem tem a permissão de ver relatórios (`reports.view`; sem ela, 403). O arquivo traz o que a lista mostra para quem pede: quem só vê o que é seu exporta só o seu; arquivados ficam de fora (a menos que a tela os mostre) e titular anonimizado nunca sai. Teto de 500 linhas, como a lista; a mensagem livre do lead não vai no arquivo. Cada exportação é gravada na auditoria (`people.export`, `leads.export`) antes de o arquivo sair. Rotas `GET /api/people/export` e `GET /api/leads/export`. Antes, `/people/export` não existia e caía em `/:id` (500).
- **Id que não é UUID.** Qualquer rota `/:id` que receber um valor que não seja UUID responde 400 ("identificador inválido"), nunca 500: o filtro global converte o erro do banco, e Pessoas e Leads também validam na entrada.
- **Reativar conta local no modo integrado (decisão 20b).** Com a organização no modo gerido pelo CMIaM, a conta local (sem vínculo) desativada volta pelo administrador, com auditoria; a tela de Usuários mostra "Reativar" só nela. A conta vinculada ao CMIaM mostra "Reative no CMIaM" e a API recusa (409). Modo solo: nada muda. O produto não controla licença por assento, então reativar não consome limite. Sem migration.

### Lead anonimizado fora da lista e da busca (11/12/2026, CRM-R1b)
- **Lead eliminado (LGPD).** O lead anonimizado sai da lista de Leads (com ou sem arquivados) e da busca global (⌘K), como a pessoa já saía. A linha, o histórico e os pedidos de titular continuam; o detalhe por link direto e a exportação seguem disponíveis.
- **Texto livre.** Ao eliminar lead ou pessoa, o texto digitado em campos personalizados do registro também é limpo (a linha do valor fica, sem texto). Sem migration.

### Arquivar proposta e usuários inativos fora da lista (11/12/2026, CRM-RES-B)
- **Arquivar proposta (gestão).** Administrador, Gestor e Diretor Comercial arquivam proposta em qualquer estado, inclusive enviada ou entregue pelo Pre-Sales (`POST /proposals/:id/archive`). Ela sai do painel da oportunidade e da lista de Propostas e volta com "Mostrar arquivadas"; conteúdo, valor da oportunidade e trilha de valor ficam como estavam, e a auditoria registra. O Executivo não arquiva (403, também por `PATCH`). Desarquivar segue só com o Administrador. Arquivar no CRM não manda evento ao Pre-Sales. Sem migration.
- **Usuários e equipes.** A lista mostra só quem está ativo; o filtro "Mostrar inativos" traz de volta desligados e removidos (usuários de teste inclusive). Nada é apagado.

### Titular anonimizado fora das listas e demanda "espelho" cancelável (11/12/2026, CRM-RES-A)
- **Titular anonimizado (LGPD).** A pessoa eliminada deixa de aparecer como ativa: sai da lista de Pessoas, da busca global, do organograma, dos candidatos a stakeholder (e não pode ser confirmada como tal) e dos números do painel da conta. A anonimização agora também apaga o cargo e o departamento, da pessoa e do vínculo com a empresa. A linha da pessoa, o pedido do titular e a trilha de auditoria continuam. Migration 0157: permissão de alterar só cargo e departamento do vínculo. Quem já estava anonimizado some das listas na hora; o cargo antigo (ex.: "Diretor [HML68]") só sai com um passo de dados na base.
- **Demanda "espelho".** Cancelar uma demanda que o Pre-Sales criou e que nunca saiu do CMCRM deixou de dar 409: o pedido segue o mesmo rito (justificativa e aprovação do líder direto), e aprovado, a demanda fecha só no CRM (cancelada), sem chamar o Pre-Sales. Demanda já enviada segue o fluxo de antes.

### Troca de dono pela gestão, inclusive quando o dono saiu (10/12/2026, CRM-L13)
- **Corrige um defeito decidido pelo dono.** Três oportunidades abertas ficaram com dono inativo e ninguém da gestão conseguia passá-las adiante: a edição recusava a troca, a fila "Sem dono" dava "já tem dono" e o Diretor nem entrava na fila.
- **Quem troca.** Administrador, Gestor (só as oportunidades da equipe que gerencia) e Diretor Comercial trocam o responsável de qualquer oportunidade, com o dono atual ativo ou inativo. O Executivo continua só adotando da fila e mexendo na própria; na de outra pessoa, recebe recusa.
- **Para quem.** O novo responsável precisa estar ativo e ter perfil comercial (Executivo, Gestor ou Diretor Comercial). Destino inativo ou sem perfil comercial é recusado com mensagem clara.
- **Onde.** Na fila "Oportunidades sem dono", que agora também lista as abertas com dono inativo ("Responsável inativo: nome") e vale para o Diretor, e em "Atribuir responsável" nos Relatórios, que passou a usar o mesmo caminho. A empresa sem responsável acompanha o novo dono; empresa com dono não muda.

### Ficha da empresa sem responsável: só para quem acessa a fila "Sem dono" (10/12/2026, CRM-L12b)
- **Corrige o CRM-L12.** O L12 supôs que a lista de Empresas mostrava a empresa sem dono; no reteste ela não mostra (o filtro "sem responsável" é opcional). O caminho da tela até essa empresa é a fila de oportunidades sem dono, que é de quem atribui. Agora a ficha da empresa sem dono abre para o **Executivo Comercial** (e para Gestor, Diretor e Administrador, como antes). O **Visualizador**, que não acessa a fila, volta a ver só as próprias empresas.
- **Sem botão que não grava.** Na empresa sem dono, o Executivo não vê "Editar", os lápis dos cartões nem as outras ações de escrita da ficha: o servidor só deixa o dono salvar. Quem pode editar continua vendo tudo.

### Ficha da empresa sem responsável abre para Executivo e Visualizador (10/12/2026, CRM-L12)
- **Quem vê a empresa na fila "sem responsável" agora consegue abrir a ficha.** A lista já mostrava a empresa sem dono para o Executivo Comercial e o Visualizador, mas a ficha respondia "não encontrada". Agora a ficha, o enriquecimento, o histórico de consultas, as objeções e a aba Produtos seguem o mesmo critério da lista: empresa sua ou sem dono.
- **Empresa de outra pessoa continua fechada** (não encontrada), e **editar continua só para o dono**: quem abre a empresa sem dono não consegue alterá-la nem gravar campo à mão. Administrador, Diretor, Gestor e Pré-vendas não mudam.

### Automação na criação e importação em lote medidas (10/12/2026, CRM-L11c)
- **Criar uma empresa com CNPJ faz uma única consulta à fonte.** O cartão obtido antes do cadastro é reaproveitado para registrar a execução e os campos; não há segunda consulta.
- **Importar empresas por planilha não consulta a fonte.** A importação grava as linhas e não enriquece nenhuma: importar 3 ou 3.000 empresas gera zero consulta. Para enriquecer, use "Enriquecer agora" em cada empresa. Cada empresa criada pela integração do Pré-Vendas faz uma consulta, uma por chamada.
- **Regras de automação "registro criado" da empresa leem só campos já existentes na linha:** nome, tipo, segmento, setor, potencial, origem, situação do relacionamento, estratégica, responsável, domínio, CNPJ e campos personalizados. Porte, CNAE, situação cadastral e sócios não fazem parte desses campos, antes e depois do L11b.

### Enriquecimento automático passa a registrar os dados (10/12/2026, CRM-L11b)
- **O painel "Dados enriquecidos" da ficha mostra os dados logo após criar a empresa ou trocar o CNPJ.** Antes, o enriquecimento automático só preenchia as colunas da empresa; o painel lê a tabela de campos e ficava em "Nenhum dado enriquecido ainda" até alguém usar "Enriquecer agora". Agora criação (tela e integração do Pré-vendas) e troca de CNPJ usam o mesmo serviço do botão: registram a execução (origem `criacao` ou `troca_cnpj`) e gravam os campos, com fonte, data e confiança.
- **Só a fonte gratuita (Receita via data-proxy).** O automático nunca gasta cota da Econodata. Se a fonte estiver fora do ar, a empresa é salva do mesmo jeito, a execução fica como "falha" e "Enriquecer agora" continua disponível.
- **Dados pessoais:** o quadro de sócios, que já era gravado na criação, agora também vira pessoa candidata na empresa (mesma regra do botão), com a mesma purga por titular.

### Descartar a proposta local e CNPJ trocado enriquece (10/12/2026, CRM-L10)
- **A proposta criada por "Promover a Proposta" pode ser descartada.** No cartão da aba Propostas, em rascunho, aparece **Descartar esta versão**, com confirmação. Os itens voltam ao rascunho da oportunidade, o resumo da oportunidade acompanha a versão anterior e a proposta fica na lista com a etiqueta "Descartada"; nada é apagado e a auditoria registra. Mesma regra do Pre-Sales: só rascunho (enviada, aceita, recusada ou aguardando aprovação é recusada com 409); quem só lê não vê o botão e a API responde 403; proposta vinda do Pre-Sales segue descartada lá. Rota nova: `POST /proposals/:id/discard`.
- **Trocar o CNPJ de uma empresa traz os dados do CNPJ novo na hora.** Antes, a edição limpava os dados do CNPJ antigo e os novos só vinham com "Enriquecer agora". Agora a edição consulta a fonte, como o cadastro. Apagar o CNPJ não consulta; fonte fora do ar não impede salvar; o que a pessoa digitou não é sobrescrito.

### Faixa do lead em texto e ficha da empresa sem CNPJ (10/12/2026, CRM-L9)
- **O selo de pontuação do lead diz a faixa:** "Quente", "Morno" (o "neutro" do código) ou "Frio", na lista e na ficha, além da cor; o leitor de tela lê o mesmo texto. O "parcial" que aparecia nas três faixas era a nota de limitação da pontuação (só a origem tem peso medido): ficou como nota própria na ficha ("pontuação parcial: só a origem pesa") e no rótulo do botão "i" da lista.
- **Apagar ou trocar o CNPJ atualiza a ficha da empresa na hora.** Os dados da Receita, os sócios e as pessoas candidatas somem sem recarregar a página; antes só o banco ficava limpo.

### Metas do Visualizador: só a própria (10/12/2026, CRM-L3b)
- **Corrige o item 3 do CRM-L3.** O Visualizador (e o Pré-vendas e o Executivo) lê só a PRÓPRIA meta; Administrador, Gestor e Diretor seguem lendo todas. A leitura das metas da organização que o L3 deu ao Visualizador foi desfeita, na tela de Metas e no forecast.
- **Tela de Metas fala de quem a lê.** Quem não vê a organização lê "Metas atribuídas a você"; sem meta, "Você não tem meta cadastrada" (e, se não pode cadastrar, "Quando a liderança cadastrar uma meta para você, ela aparece aqui"), nunca "da organização". Só leitura, sem botões de escrita.
- **A semente da demonstração cadastra uma meta para a Visualizadora** ("Negócios do mês", cadastrada pela diretora). Sem ela a tela ficava vazia.

### Textos, marca e a sobra do L6 (09/12/2026, CRM-L7)
- **A aba Documentos fala a língua de quem vende.** Some "embedding", "trecho" e a mensagem técnica de falha. O documento mostra "Processando o documento…", depois "Documento pronto para o Copiloto · N página(s) lida(s)"; se algo falha, "Não foi possível preparar o documento". A página de conhecimento da IA deixa de falar em "busca vetorial (embeddings)".
- **Administração › Usuários e Acessos: "Abrir o CMIaM" virou botão com a logo oficial do CMIaM.** Mesmo destino, abre em nova aba, mesma permissão.
- **Lead "frio" passa a existir.** O corte do meio subiu de 35 para 50. Hoje: quente (55+) = origem formulário, evento ou API; neutro (50 a 54) = manual, WhatsApp, indicação, integração, e-mail; frio (abaixo de 50) = importação.

### Resíduos de prontidão comercial (09/12/2026, CRM-L6)
- **Lead "quente" passa a existir.** O corte caiu de 65 para 55, o máximo que o cálculo alcança hoje. Lead de origem formulário, evento ou API aparece como "quente"; os demais não mudam de classe. A nota é calculada na leitura, não há nada gravado para recalcular.
- **Conta desativada diz que foi desativada.** Quem teve a conta desativada vê "Sua conta foi desativada. Fale com o administrador da sua empresa." na tela de entrada, em vez de "sessão encerrada". A resposta da API traz só o código `ACCOUNT_DISABLED` e a frase.
- **Enviar a ficha de pré-vendas incompleta devolve 422 com a lista do que falta**, em vez de 400.

### Tarefas e propostas (09/12/2026, CRM-L5)
- **"Criar ação ao vendedor" abre um diálogo e cria uma tarefa só.** O diálogo mostra para quem a tarefa vai, pede o que o vendedor vai receber e o prazo, e só cria ao confirmar. Antes criava direto e um segundo clique criava a segunda. Agora a tela manda uma chave por abertura do diálogo (`clientRequestId`) e a API devolve a mesma tarefa quando o pedido se repete (migration 0156, índice único por organização, autor e chave). Tarefa sem chave (IA, automação, importação) segue como era.
- **A tarefa passa a ter "Editar" na lista.** Muda título e descrição, com a mesma permissão de concluir e arquivar; a auditoria da tabela de tarefas registra a alteração como antes.
- **Descartar a proposta vN devolve ao rascunho os itens que viraram vN.** O "Virou Proposta vN" some e o item volta a "Rascunho"; itens que viraram outra versão não mudam.
- **Apagar ou trocar o CNPJ leva também o sócio que virou pessoa candidata**, quando ela nunca foi usada (sem stakeholder, atividade, tarefa, comunicação, outro vínculo de empresa nem dado digitado). Quem tem algum uso fica intacto.

### Empresas e enriquecimento (09/12/2026, CRM-L4)
- **Apagar ou trocar o CNPJ tira o que veio dele.** Quadro de sócios, razão social e nome fantasia vindos da fonte, CNAE, situação, porte, endereço e a proveniência por campo saem da empresa; o que a pessoa digitou fica. Dado público com nome de pessoa sai por corte, não por borrão. Gatilhos e trilha de auditoria seguem ligados. Gravar o mesmo CNPJ só com outra formatação não limpa nada.
- **"Vínculo econômico" no modal "Nova empresa" ignora empresa arquivada.**
- **Empresa criada pela integração do Pre-Sales usa o mesmo preenchimento da tela** (inclui nome fantasia) e, se a fonte estiver fora na primeira tentativa, tenta de novo logo em seguida, fora da transação e sem sobrescrever enriquecimento já gravado.
- **A busca de oportunidades também encontra pelo nome, nome fantasia e razão social da empresa**, sempre dentro do recorte de visibilidade do usuário (lista, Copiloto e busca global).

### Três defeitos de permissão do vídeo (09/12/2026, CRM-L3)
- **Pipelines e etapas abre para o Administrador com perfil Diretor Comercial.** A tela decidia pelo próprio carregamento do shell (sete chamadas); se uma falhasse, o usuário ficava nulo e a tela se declarava "área restrita" mesmo para quem tem `business.write`. Agora usa o usuário que a guarda da Administração já resolveu. Quem não tem `business.write` (Visualizador) segue vendo a recusa.
- **O Gestor passa a ver "Atribuir responsável" em Relatórios › Qualidade dos dados.** A oportunidade sem dono não está em equipe nenhuma e ficava fora da lista do Gestor, então o grupo "Oportunidade sem responsável" nascia vazio. Quem atribui (Administrador, Executivo, Gestor) recebe também as sem dono. O botão aparece só para esses perfis; Diretor e Pré-vendas deixam de ver um botão que o servidor recusava (403). Criar tarefa em lote segue por `business.write`.
- **O Visualizador vê as metas da organização.** *(Revisto em 10/12/2026, CRM-L3b: ele lê só a própria meta.)* Ele lia só as próprias e a tela dizia "Nenhuma meta da organização". Passa a ler as metas de liderança da organização (sem alvo de equipe ou vendedor), só leitura: não cria, altera nem apaga. Executivo e Pré-vendas continuam só com as próprias.

### Auditoria em todas as tabelas de tenant (09/12/2026, CRM-AUDIT48b)
- **As 55 tabelas de tenant que não deixavam rastro passam a gravar na trilha** (decisão do dono: "Todas as 48"). Entram negócio (visitas, mensagens, demandas e propostas do Pre-Sales, campos personalizados), configuração, conversa, filas e execuções técnicas, sessões e as tabelas de integração com o CMIaM. Cada linha da trilha diz quem fez (quando há ator), quando, a operação e a tabela.
- **Segredo e conteúdo não entram na trilha.** Hash de sessão e de senha, nonce, verificadores, sal, vetores, corpo e assunto de mensagem, texto de documento, texto livre, nomes de arquivo e endereços de e-mail ficam de fora; a trilha só diz que a coluna mudou, nunca o valor.
- **Tabelas de alto volume (sessões, trechos de documento, agenda, avisos, execuções de IA) gravam só o que mudou.** Medido: de 216 B a 824 B por operação; estimativa de ~10 MB por dia para 100 usuários ativos (`docs/tecnico/auditoria.md`).
- **A purga LGPD, a retenção e o login continuam funcionando**: o registro na trilha usa uma função com o privilégio do dono da tabela de auditoria (`SECURITY DEFINER`), sem dar INSERT a mais ninguém. Migration `0154` (reversível, não mexe em senha de role).
- **A eliminação por titular apaga também as linhas novas** (CRM-AUDIT48c, migration 0155): as das tabelas `iam_*` guardam o titular dentro da cópia da linha e sobravam, só com o id trocado; agora somem, e as de outro titular ficam. A função de purga continua sendo a única forma de apagar a trilha por titular.
- **A preferência de tela do usuário (`user_ui_preferences.value`) não entra na trilha**, e um teste novo olha o tipo das colunas (`bytea`, `jsonb`): só entra se estiver numa lista de permitidas.

### Administrador técnico fora da lista de responsáveis (09/12/2026, CRM-VIDEO5b)
- **O administrador da organização só aparece como possível dono de oportunidade se também tiver perfil comercial** (executivo, gestor ou diretor comercial). Administrador técnico sem perfil comercial sai de "Atribuir a", "Nova oportunidade" e da conversão de lead. Executivo e gestor comercial seguem na lista; o diretor comercial sem papel de administrador continua fora, como estava. Decisão da gerência (09/12/2026), registrada no catálogo para o dono rever. A API de atribuição, a agenda, as tarefas e quem pode usar a fila "Sem dono" não mudaram. Sem migration.

### Responsável da fila "Sem dono" e sino com leitura (09/12/2026, CRM-VIDEO5)
- **O seletor de responsável de oportunidade lista só quem pode ser dono.** "Atribuir a" (fila Sem dono), "Nova oportunidade" e a conversão de lead passam a listar apenas usuários ativos com perfil comercial: administrador da organização, executivo comercial e gestor comercial, a mesma regra que decide quem usa a fila. Desativados, convites pendentes e contas sem perfil comercial (pré-vendas, visualizador, conta técnica sem perfil) saem da lista. A API de atribuição não mudou: continua exigindo só usuário ativo da organização. Rota: `GET /users?eligibleOwner=true`.
- **O sino ganha "Marcar como lido" e "Marcar todos como lidos", para todo perfil.** Rota nova `PATCH /notifications/read-all` (só os avisos do próprio usuário, sem reescrever a data de quem já estava lido); o aviso individual segue em `PATCH /notifications/:id/read`.
- **O aviso de oportunidade mostra o nome atual dela.** O título gravado na criação ("… de [HML63] Opp IA") era exibido mesmo depois de a oportunidade ser renomeada. A leitura de `GET /notifications` troca o nome gravado pelo atual nos avisos cujo título segue os moldes do produto; nada é reescrito no banco. Sem migration.

### A empresa acompanha o responsável da oportunidade (08/12/2026, CRM-VIDEO3)
- **Atribuir a oportunidade dá dono à empresa que está sem.** No fluxo "Criar empresa e oportunidade" do PreSales, empresa e oportunidade nascem sem responsável; ao atribuir a oportunidade à vendedora, a empresa seguia "Sem responsável". Agora a empresa sem dono recebe o mesmo responsável (com a mudança na auditoria da empresa). Empresa que já tem dono não muda, e nenhum dono é retirado. Vale ao criar, ao editar (inclusive em lote), na fila "Sem dono" e nos repasses de carteira de quem sai. Sem migration.

### Achados da gravação do vídeo, bloco 2 (08/12/2026, CRM-VIDEO2)
- **O aviso do sino leva à oportunidade.** O servidor gravava `/opportunities/<id>?tab=propostas`, rota que não existe no web (as páginas moram sob `/app`). Os avisos do PreSales, o de oportunidade sem dono e os da contingência do login passam a gravar `/app/...`, e o sino corrige na leitura os avisos que já estavam gravados sem o prefixo (sem migration). Um teste varre os módulos e reprova qualquer `route:` fora de `/app`.
- **Quem assume o projeto no CMPCP passa a ver a oportunidade.** `assigned`, `reassigned` e o retrato do projeto gravam o Pré-vendas da oportunidade quando `crm_user_id` do ator/responsável é o usuário do CRM ou a conta do CMIaM (`iam_account_link`), também depois da criação. Id que não resolve não grava nada. O CMPCP hoje manda só `name` e `presales_user_id` (id próprio dele): precisa mandar `crm_user_id`.
- **"Entregue pelo Pre-Sales" acende na aba PreSales.** O passo só acendia com `proposal_sent`; o sino e a aba Propostas já tratavam `proposal_ready` como entrega. Agora os dois eventos acendem o passo, contados por versão.

### Achados da gravação do vídeo (08/12/2026, CRM-VIDEO1)
- **O Copiloto acha a oportunidade pelo nome dela e lê o edital anexado.** A ferramenta de oportunidades só filtrava pelo nome da empresa e o Copiloto não tinha nenhuma ferramenta de documento; a pergunta sobre o edital do "Centro Integrado de Operações" voltava "não encontrei". Agora há o filtro por nome da oportunidade e a ferramenta `copilot_search_opportunity_documents`, com o MESMO recorte de visibilidade (o Executivo só lê o edital das oportunidades que são dele; documento arquivado ou infectado nunca entra).
- **Prazo de entrega da aba Enriquecimento em dd/mm/aaaa.** Saía `2027-01-19`; passou a `19/01/2027`, com o formatador das outras datas. Texto livre que não é data segue como veio.
- **Semente da demonstração sem cara de teste.** Tarefas, contatos, atividades, agenda, origem das empresas, condições das propostas, nomes dos PDFs e razão social da organização viraram texto comum de trabalho comercial. Diego e Camila ganham meta pessoal do mês (a tela "Minhas metas pessoais" lista só `source = pessoal`) e o Diego ganha uma reunião no dia em que a semente roda. Dados que já estão na demo não são reescritos.

### Apagar um campo opcional na ficha apaga de verdade (08/12/2026, CRM-CNPJ)
- **Esvaziar o CNPJ da empresa limpa o CNPJ.** A tela tirava o campo vazio do corpo do PATCH e a API respondia 200 sem mudar nada; o CNPJ ficava preso (e o 409 de CNPJ repetido barrava a empresa nova). Agora o vazio vai como `null`, a API grava `tax_id` e `cnpj_root` nulos (também para vazio ou só espaços) e a resposta já mostra o valor novo. A regra do 409 não mudou.
- **Mesma correção nos outros campos opcionais de edição:** descrição e categoria do produto, classificação, potencial, resumo e notas do grupo econômico, fonte do conhecimento da IA e papel, influência, interesse, postura e "reporta a" do stakeholder.
- **Campo obrigatório vazio é erro claro.** Nome da empresa e código, nome e unidade do produto, esvaziados, devolvem 400 com a mensagem (antes: `null` passava e virava 500).

### Conserto do typecheck do web (08/12/2026, CRM-FINAL5)
- **O tipo da oportunidade do grupo econômico passou a declarar a moeda.** A API já devolvia o campo de moeda; o tipo do web não, e o build da imagem web do CRM-FINAL4 caía. Sem mudança de comportamento.

### Gaveta e totais por moeda (08/12/2026, CRM-FINAL4)
- **A gaveta da oportunidade diz o mesmo que a aba Propostas.** Uma proposta aprovada no Pre-Sales aparece como "Aprovada no Pre-Sales", não "Rascunho". O resumo gravado na oportunidade só conhece o envelope; a lista de oportunidades traz agora `latestProposalPresalesEstado`, calculado pelo mesmo fragmento SQL que a lista de propostas (`ESTADO_DO_PRESALES_SQL`). Também usam o estado vivo a lista global de Propostas e o resumo da aba Pre-Sales (que mostra a versão do Pre-Sales).
- **Nenhum total soma moedas diferentes.** O produto não tem câmbio, então "Valor aberto" e os demais totais saem por moeda ("R$ 50 mil · US$ 1.800,00"): Oportunidades (KPI e total de cada coluna do Kanban), Pipeline, Relatórios, Meu Dia, Grupos Econômicos. Os campos numéricos antigos da API (`openValue`, `openPipelineValue`, gráficos, metas, previsão) somam só BRL; o total por moeda vem em `…ByCurrency`.

### Valor da proposta do Pre-Sales atualizado (08/12/2026, CRM-FINAL3)
- **A mesma versão aceita valor, moeda, itens e documento novos.** O Pre-Sales reenvia a versão a cada mudança de estado; enquanto a proposta não foi enviada ao cliente, o CRM atualiza cartão, resumo, BOM aprovado e documento (o anterior fica guardado em histórico). O envelope "aprovada" entra na trilha de valor. Depois de enviada, conteúdo diferente na mesma versão continua recusado (409); o mesmo envelope repetido não muda nada.
- **Moeda de verdade.** Qualquer código ISO 4217 de 3 letras; US$ para dólar nas telas de proposta, oportunidade e trilha de valor. Sem `currency` no envelope, vale a moeda já gravada. Migration 0153.

### Reteste do teste final (08/12/2026, CRM-FINAL2)
- **Proposta do Pre-Sales com a versão dele.** O cartão mostra "Proposta v2" (a versão do Pre-Sales) em vez da ordem da proposta no CRM (v4), e o rótulo segue o estado vivo: Rascunho, Em aprovação no Pre-Sales, Aprovada no Pre-Sales, Entregue pelo Pre-Sales. Vale também para o resumo da oportunidade e para "Virou Proposta vN". O valor e a moeda são os do envelope; se o envelope chega com valor zero, o cartão mostra zero, e uma versão registrada com valor diferente continua recusada (409) pelo contrato.
- **Trilha de auditoria sem "Registro sem nome".** Itens de proposta mostram a descrição, itens de aprovação o rótulo, propostas "Proposta vN", documentos o nome do arquivo e as demais tabelas o campo que as identifica; sem campo, o tipo do registro.
- **Papel de quem aprovou a etapa.** `proposal_step_approved` aceita `details.approver_role` (opcional, 1 a 120 caracteres): "Etapa N de M aprovada por <nome> (<papel>) em <data>".
- **Última etapa de aprovação.** O Pre-Sales passa a mandar `proposal_step_approved` também na última etapa, antes de `proposal_ready`; o CRM mostra uma linha por etapa, sem duplicar nem apagar com o `proposal_ready`.

### Defeitos do teste final, antes do vídeo (08/12/2026, CRM-FINAL1)
- **Aprovações: quem pediu vê o estado e quem decide.** Em vez de "Seu perfil de acesso não decide aprovações", o solicitante lê "Aguardando decisão de <aprovador>". A mensagem de perfil só aparece quando o sistema não sabe quem decide. Quem decide continua decidindo como antes.
- **Visualizador sem botão de criar nas listas.** "+ Oportunidade", "+ Empresa", "Importar", "+ Lead", "+ Pessoa" e os demais gatilhos de criação (e o menu "Criar" da barra) só aparecem para quem pode gravar. A regra mora nos próprios diálogos de criação, então vale para toda lista que os usa.
- **Aprovação de cada etapa da proposta do Pre-Sales.** O evento `proposal_step_approved` aceita o campo opcional `details.approver_name` (texto de até 120 caracteres). A aba da proposta mostra uma linha por etapa: "Etapa N de M aprovada por <nome> em <data>"; sem o campo, a etapa aparece sem nome. Nada passa a ser exigido do Pre-Sales. Contrato em `docs/04-INTEGRACOES.md`.
- **Histórico da Empresa e da Oportunidade diz qual campo mudou.** Acabou o "Outro campo" e o "(alterado)" sem valor: o campo aparece pelo nome, listas e endereços viram texto, e o valor não é mais cortado com "…" nas fichas. Valores em reais, percentuais e datas seguem o padrão da trilha de valor.
- **"Em risco" nunca passa de 100%.** O percentual e o "X de Y abertas" usam a mesma lista, a que a tela mostra com os filtros. Antes, a contagem do funil inteiro era dividida pelas abertas do filtro (475%).
- **Trilha de auditoria: a entrada pelo CMIaM tem nome.** As linhas "Evento do sistema · Usuários · Registro sem nome" eram entradas pelo CMIaM (`auth.cmiam.login`) sem rótulo, uma por sessão aberta; agora aparecem como "Entrada pelo CMIaM" e o registro é a pessoa que entrou. Nenhuma linha foi apagada e nenhum gatilho foi desligado.
- **Auditoria de IA sem 404 no console.** A lista de execuções traz o nome do alvo (oportunidade, empresa, lead) e a tela não consulta mais cada alvo por ID; alvo apagado mostra "registro removido".
- **Faixa e lista do Pre-Sales com o mesmo rótulo.** O passo "Editados após revisão: revisão pendente" passa a dizer "Revisão de requisitos reaberta", como a faixa.
- **Agenda.** O evento aberto só para leitura diz "Ver os detalhes do evento" (não promete edição) e os participantes saem em letras normais, não em caixa alta.

### Semente da demonstração: a equipe é a dos vendedores (07/12/2026, CRM-SEED6)
- **Em `--org`, a semente escolhe a equipe pelos membros, não pelo nome.** Uma rodada parcial anterior deixava criada, vazia, a equipe da semente; a reexecução a reconhecia pelo nome ("já existe") e nunca definia a Mariana como gestora da equipe onde Diego e Camila estão. Agora vale a equipe em que os personagens já estão (cada equipe serve a um papel só); sem gestor, a Mariana assume pelo serviço do produto; com outro gestor, nada muda e o relatório avisa. A equipe vazia de rodada anterior não é apagada nem alterada. Teste: `seed-demo-idp-equipe-vazia.spec.ts`.

### Semente da demonstração, até o fim (07/12/2026, CRM-SEED5)
- **A semente em `--org` roda inteira, duas vezes, sobre uma cópia fiel da organização da demo 341.** Quando o gestor da equipe é outra pessoa que não a gestora da semente (na 341, o pré-vendas), a alçada de desconto é decidida pelo Administrador, que o produto autoriza, e não pela gestora, que não enxerga a aprovação. A tarefa concluída da semente é concluída por quem a enxerga, o responsável, e não por quem cadastrou. Uma rodada interrompida com alçada pendente é retomada na rodada seguinte. Nenhuma permissão nem escopo do produto mudou; a segunda rodada não duplica nada.

### Semente da demonstração na demo 341 (07/12/2026, CRM-SEED4)
- **A semente em `--org` não para mais em "aprovação não encontrada".** Com os usuários já numa equipe própria ("Comercial", sem gestor), a semente criava uma equipe paralela e punha a Mariana de gestora dela; os executivos continuavam na outra, a Mariana não era gestora direta de quem criou a proposta e o produto, com razão, negava a ela a alçada. Agora a semente usa a equipe em que os personagens já estão e define a Mariana como gestora dela (se a equipe já tem outro gestor, avisa e não troca). Defeito da semente; permissão e escopo do produto não mudaram. Teste: `seed-demo-idp-equipe.spec.ts`.

### Defeitos de tela corrigidos antes do vídeo de demonstração (07/12/2026, K-CRM-D)
- **O rodapé e o selo da administração mostram o perfil de acesso**, não "Membro" (Gestor Comercial, Diretor Comercial, Visualizador etc.; "Sem perfil" quando não há). O texto sai do `profileSlug` que a sessão já devolve: a API e o valor gravado não mudaram.
- **Auditoria sem ID nem chave crua.** A Auditoria de IA mostra o agente por nome e o alvo como "Empresa: Acme" ("registro removido" quando já não existe); a Trilha de auditoria mostra o nome do registro e deixa o ID só na dica; o trace da execução traz agente e data, não os 8 primeiros caracteres do ID. A dica do resumo das alterações é frase, não JSON.
- **Texto em português onde havia código.** Situação da geração de análise (erro de status), modo e tipo de alvo das execuções, origem da conta sem dono, situação da pessoa, tipo de tarefa de IA e motivo de uso recusado no CMSaaS. O agente "Gestor Comercial" aparece como "Agente Gestor Comercial", para não se confundir com o perfil.
- **Condição da automação em frase.** O editor em JSON continua (avançado); abaixo dele, a regra aparece lida em português.
- **Números em pt-BR.** Tamanho de arquivo e variação percentual com vírgula decimal ("1,5 MB"); valor ausente em reais vira "—", não "R$ NaN".
- **Sem janela nativa do navegador.** Excluir campo personalizado e regra de automação, inserir link no e-mail e erro de download de anexo/proposta usam a janela e o aviso do próprio sistema.
- **Menu:** E-mail ganhou ícone próprio (envelope) e "Sem dono" deixou de repetir o de Oportunidades.
- Enriquecimento e Duplicatas não mostram mais JSON nem "true/false" cru.

### Teste intermitente do R08 (07/12/2026, CRM-FLAKE)
- **O caso R08 de `cmiam-machine-routes.spec.ts` não falha mais por acaso.** Ele adulterava o cursor trocando os dois últimos caracteres do MAC por `AA`; em cerca de 1 de cada 1000 execuções o MAC já terminava em `AA`, o cursor seguia válido e o teste quebrava. Agora o auxiliar `adulterarMac` troca o primeiro caractere por outro garantidamente diferente, e um teste próprio cobre MAC que começa ou termina em `AA`. Só teste; o código do produto não mudou. Os demais specs (`+ "x"` no cursor, `"0".repeat(64)`) não têm esse risco e ficaram como estão.

### Descarte de rascunho de proposta vindo do Pre-Sales (07/12/2026, CRM-DISC)
Decisão do dono (conversa CMPCP): "Avisar o CRM". Quando o Pre-Sales descarta um rascunho que já tinha entregue, o CRM deixa de tratá-lo como proposta vigente.
- **Evento novo, 30º do catálogo.** `proposal_discarded` em `POST /demands/{ref}/events`, `details` `{presales_proposal_id, version}` (os dois obrigatórios; `version` é a do contrato, não a do CRM). Atividade (`TRANSICAO` nula), `is_milestone` falso, sino nunca; entra em `GET /event-catalog` (agora 30 nomes).
- **Não apaga nada.** A proposta fica marcada em `proposals.presales_discarded_at` (migration 0152, coluna nula, `down` devolve) e a aba Propostas a mostra com a etiqueta "Descartado no Pre-Sales". Itens, proveniência, auditoria, eventos e trilha de valor continuam como estavam.
- **Sai do vigente.** BOM aprovado (e o desempate pela trilha), resumo da oportunidade e inteligência de conta ignoram a versão marcada; o vigente volta a ser a versão anterior entregue. Se a descartada era quem decidia o valor, a oportunidade volta ao valor da anterior que valia, por uma linha NOVA na trilha (origem `proposal`). Rascunho que nunca decidiu valor não mexe nele. Sem versão anterior, o resumo some e o valor fica como está.
- **Idempotente.** Versão inexistente ou já descartada: 202 sem efeito (`discarded: false` no corpo; o evento fica na timeline). Versão já enviada (`sent`, `accepted`, `expired`): 409 `proposal_already_sent`, com mensagem descritiva, sem gravar nada.
- Testes: `crm-disc-descarte-de-proposta.spec.ts` (a, a2, b, c), catálogo de 30 (unidade e banco), `migrations-roundtrip`, etiqueta em `ProposalsPanel.entrega.test.tsx`.

### Visualizador só lê, de verdade: servidor e telas (07/12/2026, CRM-AUD2)
Fecha as três lacunas que o CRM-AUD devolveu. Ordem do dono: "se não funciona é defeito" (a tela oferece, ou o backend aceita, o que o perfil não pode).
- **Servidor.** `POST` e `DELETE /report-definitions` passam a exigir `business.write` além de `reports.view`; antes o Visualizador gravava relatório. Visualizar (`POST /report-definitions/preview`), listar e reabrir seguem em `reports.view`. Mesma classe: `POST /ai-analysis/saved` e `DELETE /ai-analysis/saved/:id` (salvar e apagar análise de IA) também exigem `business.write`. As demais rotas de escrita do sistema já tinham guarda.
- **Telas.** Novo estado `shared/permissao.ts`: a casca busca a sessão uma vez e todas as telas leem `usePodeEscrever()` (`business.write`, com `org_admin` sempre passando) e `useCapacidadeDaSessao("reports.view")`. Sem a permissão não aparece: criar/editar/arquivar (tarefas, pessoas, leads, empresas, grupos econômicos, produtos, propostas, reuniões), mover etapa no Kanban, ganhar/perder/avançar/editar a oportunidade, nota de voz, stakeholders, produtos da oportunidade e da empresa, envio e cancelamento no Pré-vendas, mensagens ao Pré-vendas, atividades, documentos (envio e arquivar), campos personalizados (viram leitura), grupo econômico (vincular/remover), hierarquia da empresa, inteligência da conta (gerar, perguntar, objeções, tarefa sugerida), agenda (novo evento, arrastar, editar, remover), gravação da reunião, fila de WhatsApp (assumir e responder), análise de IA (pedir, salvar, agendar, remover), "Analisar com IA" do Pipeline e relatório manual (salvar e remover).
- **Leituras que exigem permissão.** Pipeline e Relatórios dizem "Seu perfil de acesso não inclui…" quando falta `reports.view`, em vez de pedir `/analytics/*` e levar 403; a faixa "em risco" de Oportunidades nem pede.
- **Meta pessoal alheia.** `GET /analytics/forecast` devolve `ownerUserId` (dono da meta pessoal; `null` na meta de liderança). Gestor e Diretor, que leem todas as metas, só veem "Remover" na própria meta pessoal; antes levavam 403 ao clicar na dos outros.
- Testes: `crm-aud2-report-definitions-escrita.spec.ts` (Visualizador 403, Executivo 201), `crm-aud2-forecast-dono-da-meta.spec.ts`, `permissao.varredura.test.tsx` (um teste por grupo de telas), caso (c) em `ReportsPage.escrita.test.tsx`.

### Campos opcionais novos na proposta entregue pelo CMPCP (07/12/2026, CRM-ENT2)
Ordem do dono: "no retorno da proposta do Cmpcp venham as informações que a oportunidade precisa para atualizar as abas. BOM, preço, etc". O contrato v1 da porta `external/presales/v1` aceitava propriedades extras e as descartava em silêncio; agora lê, grava e mostra um conjunto de campos OPCIONAIS e aditivos (não é v2; o envelope antigo segue valendo igual).
- **O que chega.** Raiz: `tax_included`, `delivery_days`, `commercial_assumptions`, `exclusions`, `bom_source` (`pricing_sheet` | `manual_table`). Por item: `part_number`, `manufacturer`, `unit`, `category` (disciplina), `specification`, `confidence` (0–1), `tax_percent` (total, 2 casas) e `taxes` (`icms`, `ipi`, `pis_cofins`, `iss` em %, e `st` booleano). Ausente é nulo, nunca zero (zero é um imposto de verdade). Margem, custo e markup nunca vêm; se vierem, são ignorados e não têm coluna.
- **Validação.** Tipo errado ou fora da faixa devolve 422 (`invalid_payload`, com `details` por campo: "items[0].confidence deve estar entre 0 e 1", "tax_included deve ser verdadeiro ou falso", "bom_source deve ser um de: pricing_sheet, manual_table"). Textos são cortados no teto (200 caracteres nos curtos, 4.000 em especificação, premissas e exclusões).
- **Migration 0151** (só colunas nulas, `down` devolve): `proposal_items` ganha `part_number`, `manufacturer`, `unit`, `category`, `specification`, `confidence`, `tax_percent`, `taxes` (jsonb); `presales_proposal_provenance` ganha `tax_included`, `delivery_days`, `commercial_assumptions`, `exclusions`, `bom_source`. Os números 0149 (CRM-AUDG) e 0150 (reservado ao CRM-ENT, não usado) ficam de fora desta migration.
- **Reentrega da mesma versão** com só esses campos diferentes ATUALIZA, como o desconto por item no CRM-ENT: a resposta traz `fields_updated` com o nome do campo da raiz que mudou e `item_details` quando algum item mudou. `mesmaProposta` continua decidindo só valor, moeda e itens (se os campos novos entrassem na comparação, a mudança viraria 409 em vez de atualização).
- **Telas.** Aba Produtos (BOM aprovado) e aba Propostas usam a mesma tabela de itens, com as colunas Part number, Fabricante, Disciplina, Un. e Impostos (% total; ao passar o mouse ou focar com o teclado, o detalhe ICMS/IPI/PIS-COFINS/ISS/ST) e a Especificação expansível sob a descrição. Coluna só aparece se algum item traz o dado, e campo nulo não aparece vazio. Com `tax_included` verdadeiro, a nota "Preços com impostos". O cartão da proposta ganha "Prazo de entrega: N dias", "Premissas" e "Exclusões". A `confidence` é devolvida pela API mas NÃO aparece na tela: é um número do motor do Pre-Sales para o time interno, e esta tabela é a que o vendedor mostra ao cliente.
- **Spec.** O trecho do YAML (ProposalItem, ProposalPush, `info.version` 1.1.0) está em `docs/tecnico/cmcrm-inbound.v1.1.0-campos-opcionais.yaml`, para o `agent-master` levar à dona do CMSaaS; a spec mora no repositório do CMSaaS.
- Testes: `crm-ent2-campos-opcionais.spec.ts` (a–e), `ProposalsPanel.ent2.test.tsx`, `migrations-roundtrip.spec.ts` (0151 sobe e desce).

### O PreSales entrega a proposta no CRM (07/12/2026, CRM-ENT)
Regra do dono: na versão integrada, o CMPCP entrega a proposta no CMCRM com um aviso e o arquivo dentro da oportunidade; nem o CMCRM nem o CMPCP envia ao cliente. O contrato de entrada não mudou (o envelope continua com `status: "sent"`).
- **Aviso ao dono da oportunidade.** O `POST .../proposals` e os eventos `proposal_ready`/`proposal_sent` gravam o aviso "Proposta entregue pelo Pre-Sales: <oportunidade>", com o corpo "Versão N · R$ 1.234,56" (Intl pt-BR, na moeda da proposta). Proposta técnica diz "Versão N · proposta técnica"; sem valor, só "Versão N" (nunca "R$ 0,00"). Quem recebe: o dono atual; quem enviou a demanda, se for outra pessoa; os administradores só quando a oportunidade está sem dono. Um aviso por destinatário, demanda, título e corpo, então o POST e o evento da mesma versão não duplicam. O clique abre a oportunidade na aba Propostas (`?tab=propostas`). Os e-mails continuam indo só a quem enviou a demanda, nunca ao cliente.
- **Situação "Entregue pelo Pre-Sales", sem valor novo de status.** `sent` continua virando `enviada` no banco (funil, relatórios, `latest_proposal_summary`, trilha de valor, automações leem esse valor); só o RÓTULO muda para a proposta de origem Pre-Sales, na aba Propostas, no resumo da oportunidade e na linha do tempo (`proposal_sent`: "Proposta entregue pelo Pre-Sales"). Não há migration (a 0150 reservada não foi usada); o resumo gravado antes ("Enviada … • Pre-Sales") é reescrito na exibição.
- **Arquivo à vista.** O cartão da proposta traz "Baixar proposta (PDF)" sem abrir "Ver origem e composição", e a aba Documentos lista o arquivo como "Documento da proposta · somente leitura". Os dois baixam por `GET /proposals/:id/document`, com o mesmo recorte de acesso (fora dele, 404); nada é copiado no storage. A lista `GET /proposals` ganhou `documentFilename`, `documentSizeBytes`, `documentReceivedAt`.
- **Todas as informações.** Tabela de itens (código, produto/descrição, quantidade, preço unitário, desconto, total da linha) com qualquer número de itens, na moeda da proposta; tipo; validade; pagamento e entrega uma vez cada; aprovação de TODAS as etapas do fluxo do PreSales (eventos `proposal_step_approved`, em `presales.approvals`) mais a aprovação final. A proposta do PreSales abre já detalhada.
- **As abas acompanham a entrega.** BOM aprovado mostra sempre os itens da proposta mais recente entregue (com o código), mesmo com valor igual; os itens do rascunho do vendedor com o mesmo produto viram "Virou Proposta vN". A reentrega da mesma versão atualiza validade, condições, tipo, link e desconto por item (resposta traz `fields_updated`; o registro fica no `audit_log` pelos gatilhos de `proposals` e `proposal_items`). Cabeçalho, Visão geral, Produtos, Propostas e Documentos se atualizam pelo canal ao vivo (SSE) quando a proposta chega. `?tab=enriquecimento` abre a aba Enriquecimento.
- **Linha do tempo.** `requirements_review_reopened` passa a "Revisão de requisitos reaberta".
- **Aviso do F3.** Oportunidade criada pelo PreSales que já nasce com responsável: "Nova oportunidade vinda do PreSales: <projeto>"; sem responsável, mantém "— atribua um responsável". Quem recebe não muda.
- Testes: `crm-ent-entrega-proposta.spec.ts`, `ProposalsPanel.entrega.test.tsx`, casos novos em `OpportunityDetailPage.test.tsx`, `OpportunityProductsPanel.test.tsx`, `proposals-document-download.spec.ts`, `proposal-summary-legacy-pattern.spec.ts`.

### A tela não pede nem oferece o que o perfil não pode (07/12/2026, CRM-AUD)
- **Ficha de empresa e de oportunidade não chamam mais `GET /audit-log` sem permissão.** A trilha é do Administrador (`OrgAdminGuard`, que não mudou); o Executivo levava 403 a cada carga, um erro de console por ficha. Agora só o Administrador pede a trilha: na empresa, a aba **Histórico** só existe para ele; na oportunidade, a aba continua com as **Reaberturas** (que o servidor entrega a quem vê a oportunidade) e a trilha só aparece ao Administrador. Pessoa, lead e proposta nunca pediram a trilha.
- **Relatórios e Meu Dia.** "Criar ação ao vendedor", a ação em lote (e as caixas de seleção) da Qualidade dos dados, "Gerar briefing" e a meta pessoal exigem `business.write`, a permissão que o servidor cobra; o Visualizador (só `reports.view`) deixa de vê-los. "Remover" da meta de liderança exige `sales_targets.write`.
- **Gestor e "Nova meta".** O diálogo de meta (`CreateSalesTargetDialog`) vira o de **meta pessoal** para quem não tem `sales_targets.write` (Gestor, Diretor) e some para quem também não tem `business.write`. A meta de liderança segue com o Administrador e o Executivo.
- Testes: `CompanyDetailPage.auditoria.test.tsx`, casos novos em `OpportunityDetailPage.test.tsx`, `ReportsPage.escrita.test.tsx`, `TodayPage.escrita.test.tsx`.

### Aviso da oportunidade vinda do PreSales, dono nos marcos e Econodata escondida (07/12/2026, CRM-F3N)
- **Oportunidade criada pelo PreSales avisa os administradores.** `POST /external/presales/v1/opportunities` (`criarOportunidade`, `presales-inbound.service.ts`) grava, na mesma transação da criação, um aviso no sino para cada administrador ativo da organização: "Nova oportunidade vinda do PreSales: <nome> — atribua um responsável". O clique leva à oportunidade, ou à fila `/opportunities/sem-dono` quando ela nasceu sem dono. Reenviar a mesma chamada (mesma chave) devolve a resposta guardada e não cria aviso novo; não-administradores e administradores de outra organização não recebem.
- **Marcos do PreSales vão ao dono da oportunidade.** Quando a demanda não tem remetente (a demanda espelho do F3), o aviso do marco vai ao dono atual da oportunidade, lido na hora do evento. Só se ela continua sem dono (ou o dono não está ativo) o aviso vai aos administradores, e agora só aos ativos.
- **Econodata só aparece quando está configurada.** A integração continua no código. Sem ela, a consulta pública completa termina "Concluído" (antes: "Parcial" com "Econodata não configurada…"; "Parcial" fica para falha real de uma fonte configurada), o catálogo de Administração › Integrações não devolve a entrada, e a ficha da empresa não a cita: o estado vazio diz que consulta os dados públicos da Receita Federal e a linha de cota diz só "Fonte: dados públicos da Receita Federal.". Rodadas antigas gravadas com a frase da Econodata são exibidas sem ela.
- Testes: `crm-f3n-aviso-oportunidade-presales.spec.ts` (a–e), `crm-f3n-econodata-escondida.spec.ts`, `CompanyEnrichmentCard.econodata.test.tsx`; `integration-catalog-technical-pair.spec.ts` deixou de exigir a Econodata no catálogo.

### Semente alinhada às decisões do dono (07/12/2026, K-CRM-SEED3)
- **A empresa usuária é a CloudMountain.** "Serra Alta" saiu de todo texto da semente (nome, razão social, slug `cloudmountain-demo`, sala de reunião). A semente continua sem renomear a organização existente: isso é pela tela (CRM-ORGNAME, outro lote).
- **A Petrobras é a cliente das cenas do negócio, e nasce ao vivo.** Saíram a APVS, a oportunidade do CIO/Terminal Multiuso, o Pregão 014/2026, as três tarefas, a nota e o evento dela, e os nomes Vila Serena e Serra Lunar dos demais clientes (fictícios, CNPJ raiz 999). Contagens: 13 empresas (eram 14), 26 pessoas (28), 27 oportunidades (28), 32 tarefas (35).
- **`--preparar-video` não exclui mais oportunidades.** Arquiva o que o produto arquiva e desativa usuários de teste; as oportunidades `[T0612]`/`[HML…]` saem listadas (id e título atual) para renomear pela tela. Empresa de teste com oportunidade aberta fica de fora porque o produto recusa arquivá-la, e isso aparece em "recusado pelo produto".

### Semente de demonstração no ambiente real da demo (07/12/2026, K-CRM-SEED2)
- **`seed:demo --org <id>`** semeia dentro de uma organização EXISTENTE com os usuários do IdP: não cria conta nem senha, resolve cada personagem pelo e-mail, lista quem falta (Helena e Mariana até o CRM-SCOPE) e semeia o resto; a 2ª rodada atribui os registros deles sem duplicar. O modo antigo (organização nova, contas locais) virou `--criar-org-local`. Elenco trocado (Marcos Teixeira Lima, Diego Matos Pereira, Camila Rocha Andrade, Patrícia Nunes Siqueira).
- **`--preparar-video`** (passo separado): arquiva os registros `[T0612]`/`[HML…]` e desativa as contas de teste pelos caminhos do produto, sem DELETE e sem tocar a trilha. Nome da organização: o produto não tem caminho para trocá-lo depois de criada (ver `docs/tecnico/semente-de-demonstracao.md`).
- Teste: `seed-demo-idp.spec.ts` (banco temporário próprio, organização existente, usuários pré-criados).

### Semente fictícia de demonstração (07/12/2026, K-CRM-SEED)
- **Comando `seed:demo` (`apps/api/scripts/seed-demo.ts`).** Cria, pelos serviços do produto, a organização fictícia "CloudMountain Demonstração" (integradora Serra Alta): 7 contas (um perfil cada), 2 funis, 14 empresas e 28 pessoas, 28 oportunidades (ganhas, perdidas com motivo, uma reaberta), 9 propostas com desconto em cada alçada, metas do mês em cascata, agenda da semana, tarefas e 60 dias de histórico. Idempotente; as senhas vão para arquivo 0600 e nunca para a saída. A APVS e a oportunidade do CIO ficam prontas para enviar ao PreSales, sem proposta nem demanda.
- Sobe os limites de SLA da organização (30/60 dias) e o prazo das alçadas pendentes, para a demo não reatribuir donos nem escalar alçada sozinha. Detalhes, isolamento das contas de teste e requisitos do pareamento em `docs/tecnico/semente-de-demonstracao.md`.
- Teste: `seed-demo.spec.ts` (banco temporário próprio, duas execuções, zero nome real).

### Troca de senha obrigatória chega ao front (07/12/2026, CRM-F3)
- **Quem precisa trocar a senha volta a ser levado à tela de troca.** O `AllExceptionsFilter` descartava o `code` `PASSWORD_CHANGE_REQUIRED` do 403 do `JwtAuthGuard`, e o cliente (`client.ts`) só redireciona para `/senha` por ele: a pessoa via "erro ao carregar". O filtro agora devolve esse `code` (valor exato, além dos `LICENSE_*`); `statusCode`, `message` e o corpo da porta do PreSales não mudam.

### Correções do CRM-F achadas no navegador (07/12/2026, CRM-F2)
- **Administração não fica mais no esqueleto.** Para o Administrador, toda rota `/app/admin/*` remontava sem parar (186 chamadas a `/session` em 6 s). A causa era o `PageViewport` (`AppShellLayout.tsx`) trocar a forma da árvore quando a página publica `fills: true`, o que remontava o `<Outlet/>` e a guarda. A árvore agora é sempre a mesma; só o `className` muda. Teste novo conta as chamadas a `/session` (uma só).
- **Aviso de licença 503 aparece de verdade.** O `AllExceptionsFilter` descartava o `code` do corpo, e o front só mostra a faixa e o "Tentar de novo" por ele. Os códigos `LICENSE_*` agora vão no corpo (`{statusCode, message, code}`); os `code` dos outros erros seguem descartados. Isso também liga o aviso de somente leitura e de bloqueio total, que liam o mesmo campo.

### Acertos antes do master (07/12/2026, CRM-FIX)
- **Guarda do `withScheduler()`.** `infra/temporal/src/automations/discard-backlog.ts` (descarte do acúmulo de automações, CRM-J) entrou na allowlist com a justificativa no próprio teste: lê só `organizations.id`, policy que já existia, escrita dentro de `withTenant()`. Nenhum outro arquivo foi liberado. A suíte inteira da API voltou a fechar.
- **Metas, escrita de quem lê todas.** Testes fixam que o Diretor recebe 403 em meta pessoal alheia (PATCH e DELETE) e que o que o perfil dele permite segue valendo; o Gestor lê todas e recebe 403 ao escrever (perfil sem `sales_targets.write`).
- **Documentação.** `docs/05-DECISOES.md` diz que a migration 0147 não preenche participantes: eventos anteriores ficam com `{}` e o dono os vê por `owner_user_id`.

### Telas de administração por permissão (07/12/2026, CRM-F)
- **Menu e rotas (G-01/G-02).** "Administração" e as telas `/app/admin/*` só existem para quem tem a capacidade da seção (Administrador: tudo; `ai.governance`: só IA). Rota direta sem permissão mostra "Sem acesso a esta área" e a página nem monta, sem erro de console por 403. A fila "Sem dono" some para quem o servidor recusa (Diretor, Visualizador). `/api/session` devolve `user.profileSlug`.
- **Subscrição (G-03).** Leitura que falha mostra só o aviso de erro; não diz mais "Nenhum heartbeat" nem "chave não configurada".
- **Trilha de auditoria (G-04).** Rótulo em português para `privacy.subject_purge`, `auth.cmiam.*`, `cmiam.*` e `contingency.*`; resumo legível da eliminação de titular; filtro de ação com as ações explícitas; "Evento do sistema" para ação desconhecida. O teste varre o código atrás de ação sem rótulo.
- **Licença (acréscimo do CRM-C).** O 503 "não foi possível verificar a licença" tem aviso próprio ("Tentar de novo"), distinto de somente leitura e bloqueio total, e some quando a verificação volta.
- Testes: `acesso.test.ts`, `GuardaAdmin.test.tsx`, `UnassignedOpportunitiesPage.guarda.test.tsx`, `AdminSubscriptionPage.test.tsx`, `ShellNotices.test.tsx`; ampliados `AppBar.test.tsx`, `AdminAuditTrailPage.test.tsx`, `licenca.test.ts`.

### Tarefa de automação vai ao dono do registro (07/12/2026, CRM-AU)
A ação "criar tarefa" das automações atribui sempre ao dono do registro que disparou (empresa, pessoa, lead ou oportunidade). Sem dono, vai ao criador, se ativo; senão ao administrador ativo mais antigo. O responsável fixo das regras antigas passa a ser ignorado; as regras continuam funcionando, sem migration. O editor avisa na própria ação. Sem dono, sem criador ativo e sem administrador ativo, a tarefa fica sem responsável, sem erro, e aparece na lista de Tarefas para o administrador (decisão mantida, documentada em `docs/05-DECISOES.md`).

### Reabertura guarda o desfecho anterior (07/12/2026, CRM-G3b)
Ressalva do CRM-G3: ao reabrir, o motivo da perda sumia. Decisão do dono (06/12/2026): voltar a aberta limpa o desfecho **e registra no histórico**.
- Migration `0148_opportunity_reopen_outcome`: duas colunas nulas em `opportunity_stage_history` (`reopened_from_status`, `reopened_from_outcome_reason`), gravadas na reabertura junto de quem reabriu e quando. Sem backfill.
- `GET /api/opportunities/:id/reopenings` lista as reaberturas; a aba **Histórico** da oportunidade mostra o bloco "Reaberturas" (desfecho anterior, motivo da perda, quem e quando), também para quem não vê a trilha de auditoria.
- Testes: `opportunity-reopen-g3.spec.ts` (3 casos novos), `OpportunityDetailPage.test.tsx` e a ida e volta da migration em `migrations-roundtrip.spec.ts`.

### Funis, metas e agenda por papel (07/12/2026, CRM-V)
Decisão do dono (07/12/2026, "Cada um no seu papel").
- **Metas.** Gestor, Diretor e Administrador veem TODAS as metas da organização (liderança e pessoais, de qualquer alvo); o Executivo, o Visualizador e o Pré-vendas só a própria. Meta pessoal alheia não é alterada nem por quem a lê (403). Meta de liderança alheia em PATCH/DELETE responde 404, e cadastrar meta de liderança para outro alvo responde 403 a quem só vê o próprio. Corrige de passagem o PATCH de meta sem período no corpo, que recusava com 400 metas de janeiro a dezembro.
- **Agenda.** Só o dono do evento e os participantes veem, inclusive o Administrador. Migration `0147_calendar_event_attendees` (coluna `attendee_user_ids`); o dono convida por `attendeeUserIds` no POST/PATCH. Só o dono altera ou apaga (participante recebe 403, quem não vê recebe 404).
- **Funis.** Sem mudança: todos leem, só o Administrador altera (já era assim; agora com matriz de teste).
- **Item extra.** `ai-knowledge`, `ai-memory` e automações: análise registrada em `docs/05-DECISOES.md`, sem recorte por dono.
- Testes: `apps/api/test/integration/crm-v-visibilidade.spec.ts`; ajustados `crm-e-passo0-row-scope.spec.ts` e `calendar-events-idor.spec.ts`.

### Infra e documentação (07/12/2026, CRM-J)
- **Agendador de automações (A-C-03).** `ensure-automation-sweep-schedule` entra no `package.json` do `infra/temporal` e, com `ensure-ai-run-expiration-schedule`, no roteiro de INSTALACAO.md §7 (agora 15 agendadores; os documentos de publicação da demo e de VM nova corrigidos). Novo `discard-automation-backlog` (decisão do dono, 06/12/2026): descarta, sem executar, o acúmulo antigo de `automation_runs` antes de ligar o agendador.
- **Dumps manuais, 7 dias (EXT-CRM-03).** `sweep-manual-dumps.sh` + passo em PUBLICACAO-DEMO.md; nunca apaga o rollback vigente.
- **Trava de e-mail por domínio (S-INV-02).** Helper `sendMail` em `integrations-security`, usado nos cinco pontos de envio; `CMCRM_MAIL_ALLOWED_RECIPIENT_DOMAINS` vazia = comportamento de sempre. Documentado que relay interno por IP privado segue barrado por `resolvePublicHost`.
- **Chave do livro das eliminações (EXT-CRM-01).** Documentação e compose passam a `root:root` 0444 em diretório 0700; `check-release-env.sh` reprova dono não-root ou modo mais aberto; novo comando `verify-erasure-ledger`.
- **Auditoria (EXT-CRM-08).** Residual (`custom_field_values` sem trigger) aceito pelo dono e documentado. EXT-CRM-09 já estava corrigido (f5a7884b).
- **Restart (C-CRM-OPS-02).** Teste que confere a política de restart de todo serviço dos compose do repositório.
- Testes novos: `infra/temporal/test/{schedule-ensure-drift,automation-backlog-discard,erasure-ledger-cli,compose-restart-policy}.spec.ts`, `packages/integrations-security/test/mail-guard.spec.ts`, `infra/dedicated/test-sweep-manual-dumps.sh`, `test-check-release-env.sh`.

### Webhook e CNPJ (07/12/2026, CRM-G2)
- **CNPJ duplicado no PATCH (A-C-01).** `PATCH /companies/:id` com o CNPJ de outra empresa da mesma organização responde 409; gravar de volta o próprio CNPJ segue 200. A checagem é a mesma do `POST`, extraída para um método único. Sem índice único no banco (decisão do dono, 06/12/2026): a validação da API resolve, e as duplicatas que já existem continuam, visíveis na tela Duplicatas.
- **409 com `existingCompanyId`.** O filtro global de exceções descartava o campo; agora o devolve (só em 409 e só esse campo). O corpo dos demais erros não muda.
- **Webhook com IPv6 literal (A-C-04).** O guarda de SSRF passa a tirar os colchetes de `[::1]` e a tratar IPv4 mapeado em IPv6 também na forma hexadecimal (`::ffff:7f00:1`, a que o `URL` produz), além de NAT64 e do compatível obsoleto. Recusados no cadastro e na execução: loopback, não especificado, link-local, ULA, site-local e privados em IPv4, IPv6 e mapeados. Um IPv6 público literal agora é aceito (antes falhava por DNS).
- Testes novos: `apps/api/test/integration/companies-taxid-conflict.spec.ts`, bloco "literais IPv6 entre colchetes e mapeados em hex (A-C-04)" em `packages/integrations-security/test/host-guard.spec.ts` e bloco "campos extras do objeto lançado" em `apps/api/test/unit/all-exceptions-presales-license.spec.ts`.

### Funil, pontuação do lead e documento infectado (07/12/2026, CRM-G3)
- **Reabrir oportunidade (S-CRM-07).** Ganha ou perdida pode voltar a uma etapa aberta: o desfecho é limpo e o histórico de etapas registra a volta. Mover para a mesma etapa passa a responder 400 (antes gravava histórico, disparava automação e avisava o PreSales à toa).
- **Documento infectado (A-C-07).** `GET /documents/:id/download-url` responde 403 para documento infectado ou com falha de scan. Documento em processamento continua baixando.
- **Pontuação do lead (S-CRM-06).** Sem mudança de código: "quente" segue inalcançável por desenho (só a origem pesa; máximo 55), e o comportamento está documentado.
- Testes novos: `apps/api/test/integration/opportunity-reopen-g3.spec.ts` e `documents-download-scan-g3.spec.ts`.

### Registros antigos sem dono ganham dono (07/12/2026, CRM-B3)
Decisão do dono (07/12/2026): "Atribuir ao criador". Com o recorte do CRM-B, registro sem dono não aparecia para nenhum executivo.
- **Migration única `0146_owner_backfill_sem_dono`.** Empresas, pessoas, leads, oportunidades, grupos econômicos, propostas, tarefas e comunicações com a coluna de dono vazia vão ao **criador**, se ele é conhecido e está `ativo` na organização; senão, ao **administrador** (o `org_admin` ativo mais antigo). Sem criador e sem administrador ativo, o registro continua vazio e é contado como `sem_destino`.
- **Só preenche vazio, não apaga nada, não mexe em `updated_at`.** Rodar de novo não muda nada. Reunião, documento e atividade não têm coluna de dono (o recorte usa a autoria, que é fato histórico): não são alterados, só contados.
- **Relatório e desfazer.** A tabela `owner_backfill_log` guarda um registro por linha alterada (ids e destino, sem dado pessoal); cada organização ganha uma linha `owner_backfill` na trilha de auditoria. `migrate:down` devolve a vazio só o que ainda tem o dono gravado.
- **Efeito visível.** A fila "Contas sem dono" do Meu Dia esvazia uma vez; o que nascer sem dono depois (importação CSV, por exemplo) segue indo para a fila.
- Teste novo: `apps/api/test/migrations/owner-backfill-0146.spec.ts`. Roteiro de backup e rollback em `docs/tecnico/operacao.md`.

### Usuários e perfis (07/12/2026, CRM-E)
- **Administrador não rebaixa a si mesmo (A-NEW-02).** `POST /users/:id/role` com `member` sobre o próprio usuário responde 400, mesmo com outros administradores na organização; antes respondia 201 e o administrador perdia o acesso. Rebaixar outro administrador segue permitido; o último administrador e o e-mail mestre continuam protegidos. Chamadas internas sem ator (testes, CMIaM) não mudam.
- **Cinco perfis de sistema (S-CRM-12).** Comentários que ainda diziam "4 perfis" foram corrigidos para 5 (executivo, gestor, diretor, pré-vendas, visualizador). Os comentários de migration 0003/0036 ficam como estão: descrevem o catálogo daquela data. Teste novo fixa os cinco slugs do seed.
- **Documentado, sem mudança de código.** Faixa de exceção (30% a 50%): só administrador ou gestor direto com a capacidade (N-CRM-B02). Desativar usuário com token vivo responde "sessão encerrada" (A-NEW-04). Detalhe em `05-DECISOES.md`.

### Recorte de linhas: rotas por id que ficaram de fora (07/12/2026, CRM-E, passo 0)
- **Enriquecimento da empresa (furo da QUALITY, HML35).** `GET /companies/:id/enrichment`, `GET .../enrichment/runs`, `POST .../enrichment/run` e `PATCH .../enrichment/field` devolviam 200 ao Executivo A para a empresa de B (a rota de execução ainda gastava cota). Agora a empresa de outro dono responde 404, igual ao inexistente. Administrador, gestor, diretor e pré-vendas não mudam.
- **Varredura da mesma classe (SEGINFO).** Mais rotas liam por id de oportunidade sem o recorte e foram fechadas: trilha de valor (`GET /value-trail/opportunities/:id`) e PreSales (ficha `sheet-draft`, lista e criação de demandas, canal SSE, reenviar, cancelar e reconciliar demanda). A regra de visibilidade da oportunidade saiu de `OpportunitiesService` para `permissions/opportunity-scope.ts`, fonte única usada pelos dois lados (os módulos de PreSales e de oportunidades se importam, então a regra não podia ficar no serviço).
- **Agenda, metas e funis: sem mudança.** O recorte dessas três leituras é decisão do dono, ainda pendente; o comportamento de hoje está documentado em teste e em `05-DECISOES.md`.
- Teste novo: `apps/api/test/integration/crm-e-passo0-row-scope.spec.ts`.

### Autenticação: limite de falhas de login e refresh no banco (07/12/2026, CRM-D)
- **Senha errada (S-CRM-05, EXT-CRM-17).** 5 falhas por conta e 20 por IP em 15 min: a tentativa seguinte recebe 429 com `Retry-After`, inclusive com a senha certa, até a janela passar. Sem bloqueio permanente. Conta inexistente recebe a mesma resposta. Senha certa zera a conta. O `audit_log` recebe no máximo 5 `auth.local.login_failed` por conta na janela.
- **Contadores compartilhados (S-DLT-01).** Login e refresh deixam de contar na memória do processo: a tabela `rate_limit_counters` (migration 0145) é atômica e vale entre réplicas. No refresh, o teto por IP sobe de 30 para 120 por minuto (NAT); por token segue 5.
- **Atenção a quem testa.** Specs que erram senha de propósito zeram o contador (`limparContadoresDeLimite`).

### Resíduos do escopo de linhas fechados (07/12/2026, CRM-B2)
- **Apagar análise salva ou relatório de outro usuário.** Executivo e Visualizador recebem 404 (igual ao inexistente) e o registro fica intacto. Antes o Executivo apagava qualquer um. Administrador segue apagando; gestor e diretor seguem recusados com 403 quando não são o autor.
- **Vínculo com registro de outro dono.** Tarefa, reunião, atividade, comunicação, documento, leitura de reunião (Read.ai), grupo econômico (pessoa-chave) e alvo de agente de IA só aceitam empresa ou pessoa do próprio escopo do Executivo e do Visualizador; a recusa é a mesma do registro inexistente (400, "empresa inválida"/"pessoa inválida"). Também no próprio escopo: stakeholder da oportunidade (pessoa), evento de agenda (oportunidade) e objeções da conta (lista e resolver: 404 em conta alheia). Gestor, diretor, pré-vendas e administrador não mudam.
- **Continua como estava (decisão do dono pendente):** conta sem dono não abre antes de ser adotada.

### Escopo de linhas: executivo e visualizador só veem e editam o próprio (07/12/2026, CRM-B)
Decisão do dono (06/12/2026): o **Executivo Comercial** e o **Visualizador** veem e editam só os **próprios** registros, inclusive empresas e pessoas.
- **Recorte no servidor, em toda rota de leitura e escrita (S-CRM-02, A-NEW-03).** Oportunidades, leads, tarefas, reuniões, propostas, documentos, comunicações, atividades, empresas e pessoas: lista, detalhe, PATCH, anexos, busca global, deduplicação, produtos da empresa e grupo econômico. Registro de outro dono responde 404, igual ao inexistente. A escrita usa o mesmo predicado da leitura, então executivo não altera mais oportunidade nem tarefa de colega.
- **Empresas e pessoas ganham dono no predicado.** `companies.owner_user_id` e `people.owner_user_id` passam a filtrar para esses dois perfis (`permissions/row-scope.ts`, fonte única dos slugs). Quem cria empresa, pessoa, lead ou importa CSV sem informar responsável vira o dono, para o registro não sumir da própria lista. A fila "contas sem responsável" e a adoção de oportunidade sem dono continuam permitidas ao executivo.
- **Oportunidade sem responsável nasce com o criador como dono (A-NEW-01).** O responsável informado vence. Oportunidades antigas sem dono continuam na fila (sem migration).
- **Gestor direto enxerga a aprovação da equipe mesmo com oportunidade sem dono (N-CRM-B03).** A visibilidade da aprovação de proposta também segue o solicitante: o gestor direto de quem pediu ou criou a proposta a vê.
- **Efeitos para esses dois perfis:** Meu Dia, Kanban, relatórios, contagens de carteira e o copiloto passam a mostrar só a própria carteira; a série diária da organização (saúde do pipeline) fica indisponível para eles, como já era para o gestor. Não mudam: org_admin, diretor, gestor (equipe), pré-vendas.
- **Defeito achado no caminho:** a busca por texto de `GET /companies?q=` e `GET /people?q=` juntava o filtro com `OR` sem parênteses, e o `OR` anulava todo filtro anterior (arquivadas e, agora, dono). Os dois predicados ganharam parênteses.
- Testes ajustados à regra nova: `companies-owner-b2`, `opportunity-messaging`, `opportunity-enrichment-suggestions`, `archive-d-arquivar` e `archive-d-arquivar-ressalvas` (o membro padrão é executivo e agora só enxerga o que é dele).
- Teste novo: `apps/api/test/integration/executive-row-scope.spec.ts`.

### Aprovação e proposta: alçada no serviço, rascunho e prazo (07/12/2026, CRM-A)
- **PATCH da proposta tem máquina de estados (S-CRM-01).** O serviço só aceita `enviada → aceita|recusada` por edição; qualquer outra mudança de status responde 409 com a mensagem do porquê (`aguardando_aprovacao → aceita|recusada|rascunho` deixava a aprovação pendente órfã). A regra vale para qualquer caminho que chame o serviço, não só a rota.
- **Decidir item com a proposta fora de `aguardando_aprovacao` responde 409 sem gravar nada (N-CRM-B01).** Antes a decisão commitava e o envio falhava com 400 depois.
- **Rejeitar item exige ser o gestor direto do vendedor ou administrador (S-CRM-03).** Mesma identidade de quem aprova; a faixa não entra, porque rejeitar só capa o desconto.
- **Todos os itens rejeitados: a proposta volta a rascunho (S-CRM-03).** Não vai mais ao cliente com o desconto capado. Decisão parcial (algum item aprovado) segue para `enviada`, como antes.
- **Prazo da aprovação escala ao administrador (S-CRM-04).** Nova varredura do worker, a cada 15 min (`pnpm run ensure-approval-deadline-sweep` cria o agendador): aprovação pendente ou parcial com `deadline_at` vencido grava `escalated_at` e avisa os administradores no sino (`aprovacao_escalada`). Não expira sozinha e não repete o aviso. No máximo 50 por organização por ciclo.
- **Avisos (N-CRM-B04).** A aprovação pendente avisa também o gestor direto do vendedor; ao decidir o último item, o solicitante recebe `aprovacao_decidida` uma única vez, só quando nenhum item está pendente (decisão parcial não avisa; não recebe quando decidiu a própria). Decidir item respeita a ordem escopo (404), alçada (403) e estado (409).
- Testes novos: `proposals-status-transition.spec.ts`, `approvals-crm-a.spec.ts` (api) e `approval-deadline-sweep.spec.ts` (temporal).

### Integração com o PreSales: cancelamento, proposta e origem nova (07/12/2026, CRM-I)
- **Cancelar demanda encerrada responde 409 (ACH-E-05).** Demanda `returned`, `cancelled` ou `completed` no PreSales devolve 409 `demand_closed` (era 400); demanda que não chegou ao PreSales devolve 409 `demand_not_delivered`. Nenhum pedido é gravado.
- **Aviso da proposta, um por demanda e versão (ACH-E-06).** A chegada de uma versão passa a avisar "Chegou a versão N da proposta de X", uma vez. O "A proposta de X está pronta" e o e-mail de marco forte saem só do evento `proposal_ready`. Antes eram 2 a 3 avisos por proposta.
- **`requirements_review_reopened` aceita `origin: unmarked` (ACH-E-01).** Publicar o CMCRM antes de o CMPCP emitir essa origem; a timeline mostra "Revisão desmarcada".
- **Ficha incompleta (ACH-E-02): sem mudança.** Segue 400 do validador; a tela já bloqueia o envio e mostra o que falta (`calcularPendencias`).
- Teste novo: `apps/api/test/integration/crm-i-integracao.spec.ts`.

### Regras isoladas: campo personalizado, meta duplicada e telefone na eliminação (07/12/2026, CRM-G1)
- **Campo personalizado volta a salvar (A-C-05).** `PUT /custom-field-values/...` devolvia 400 "property value should not exist": o `value` do DTO não tinha decorator e o `ValidationPipe` o tratava como propriedade inexistente. Entrou `@Allow()`; o tipo continua sendo decidido pelo serviço ('abc' em campo numérico segue 400, `null` limpa).
- **Meta duplicada devolve 409 (A-C-06).** `POST /sales-targets` e o `PATCH` que move o período para cima de outra meta batiam no índice único e saíam 500. Agora o 23505 vira 409 "já existe uma meta para este escopo e período".
- **Eliminação não deixa "(" órfão (N-CRM-F01).** "fone (11) 98765-4321" virava "fone ([removido]". O padrão do telefone aceita o "(" antes do DDD e, quando o "(" abre antes e o ")" fecha depois do número, consome os dois. O conjunto mascarado não encolhe. Textos já eliminados antes continuam com o "(".
- Testes novos: `custom-field-values-put.spec.ts`, `sales-targets-conflito.spec.ts` e um caso em `aud14-free-text.spec.ts`.

### Licença: API viva com o banco fora (07/12/2026, CRM-Cb)
- **A API não morre mais quando o Postgres para.** O `pg.Pool` re-emite o erro de conexão ociosa e, sem listener, o Node derrubava o processo em segundos; a janela de 5 min do último modo bom só valia com o processo vivo. `createPool` (`packages/db`, o único lugar que cria Pool: API, worker e Temporal passam por ele) agora registra o erro, só o código, no máximo uma linha a cada 10 s, e o pool reconecta no próximo uso. Erro de consulta continua chegando ao chamador.
- **Só falha de infraestrutura usa o último modo bom.** Erro de consulta que não seja de conexão (SQL recusado, bug) nega na hora com 503. O modo bom fica só na memória da instância: processo que sobe com o banco fora começa negando.
- Testes novos: `pool-error.spec.ts` (db) e três casos em `license-enforcement.spec.ts`.

### Licença e porta do CMPCP (07/12/2026, CRM-C)
- **Guard de licença fail-closed (S-CRM-08).** Erro ao ler o bloqueio deixou de significar "livre": o erro não entra no cache, o último modo bom vale por até 5 min e, sem ele, a API responde 503 `LICENSE_CHECK_UNAVAILABLE` fora do `ALWAYS_ALLOWED`.
- **Somente leitura sem configuração da IA.** Ficam negados `PATCH /api/ai/org-settings`, `PATCH /api/ai/agents/:agentKey/settings` e `POST /api/ai/autonomy/promotions/*`; a execução da IA e o par com o PreSales seguem.
- **Porta do PreSales cai no bloqueio total (S-INT-02).** `/api/external/presales/v1` responde 503 com `Retry-After` e corpo `{error, message}` (o CMPCP repete 5xx e descarta 4xx). Em somente leitura continua aberta.
- **Sino (S-INT-05).** `proposal_sent` e `proposal_rejected` acendem o sino do dono da oportunidade sem depender de `is_milestone`.
- Testes novos em `license-enforcement.spec.ts`, `all-exceptions-presales-license.spec.ts` e nos dois `presales-inbound-catalogo-eventos.spec.ts`.

### Build sem chave de licença padrão (06/12/2026, F3-1b6)
- **Defeito escondido.** `Dockerfile.worker` e `build.sh` tinham um padrão (o literal de `cmsaas-client.ts`): uma imagem construída sem informar a chave saía com a pública de OUTRO ambiente, `healthy` e com `license_verified=false`.
- **Conserto.** O ARG `CMSAAS_LICENSE_PUBLIC_KEY` não tem mais padrão e o `Dockerfile.worker` aborta o build (antes do `pnpm install`) se ele faltar ou não for uma SPKI Ed25519. `build.sh` sai 6 sem a variável; só `CMCRM_BUILD_DEV=1` (host `cmcrm-dev-01`, nunca na demo) usa a pública de dev. `build-sign-worker.yml` e `trivy-image.yml` passam `vars.CMSAAS_LICENSE_PUBLIC_KEY`; o build-sign confere por sha256 a chave embutida.
- Teste novo `production/infra/dedicated/test-build-key.sh`. Demo: sempre `CMSAAS_LICENSE_PUBLIC_KEY=<pública da demo>` (`PUBLICACAO-DEMO.md`).

### Log quando a verificação de licença falha (06/12/2026)
- **Defeito escondido.** Ao falhar a assinatura da licença, o heartbeat gravava `license_verified=false` sem nenhuma linha de log; o motivo ficava invisível (na demo 341 durou 3 dias).
- **Conserto.** Nova `verificarLicencaComLog` (`infra/temporal/src/platform/cmsaas-client.ts`), usada em `activities.ts`: falha gera um `warn` com `motivo` (`sem_assinatura`, `payload_invalido`, `keyset_invalido`, `kid_ausente`, `kid_nao_listado`, `kid_fora_de_vigencia`, `assinatura_nao_confere`), `kid_esperado` e `kid_assinatura`. Só ids, nunca chave, assinatura nem payload. Sucesso não loga. O valor gravado em `license_verified` não mudou.
- Teste novo `infra/temporal/test/license-verify-log.spec.ts`.

### Migração nunca troca senha de role (06/12/2026)
- **Causa raiz do 28P01 no dev.** O único ponto que redefinia senha era `packages/db/scripts/bootstrap-roles.ts` (`ALTER ROLE … PASSWORD` incondicional), chamado depois do `migrate up` na sequência de instalação e de upgrade. Rodar com um `.env` de senha diferente derrubava `cmcrm_app` para a API e o worker. As migrations e o `migrate.ts` não tocam em senha.
- **Conserto.** O bootstrap só cria role ausente (`cmcrm_app`), define a senha inicial de role que a migration criou sem senha (`cmcrm_bootstrap`, `cmcrm_retention`, `cmcrm_iam_admin`) e reaplica GRANTs idempotentes. Role que já tem senha é mantida. A instalação de ambiente novo segue igual.
- **Troca de senha só por comando explícito:** `pnpm --filter db run roles:set-passwords` (`bootstrap-roles.ts --set-passwords`).
- Teste novo `packages/db/test/bootstrap-roles-senha.spec.ts`: role com senha X e `.env` com senha Y, rodado duas vezes, segue autenticando com X.

### CI test-db verde (06/12/2026)
- **Specs do db em série.** `packages/db/vitest.config.ts` ganha `fileParallelism: false`: `migrations-roundtrip` faz down-all/up no mesmo banco e derrubava as colunas 0143/0144 sob `license-keyset` e `iacache`.
- **Job test-db builda `integrations-security`** antes dos testes (o `iacache.spec` importa o dist).

### IAcache: LOW da SEGINFO (05/12/2026)
- **Devolução de teto confere a versão.** `liberarTetoOffline` recebe a `config_version` sob a qual a reserva foi feita e só devolve se ela ainda for a vigente; config antiga não mexe no teto de config nova. Teste em `packages/db/test/iacache.spec.ts`.
- **Risco aceito registrado.** Suspensão legítima com keyset inválido não revoga a configuração offline (corta pelas 72 h); nota em `docs/tecnico/arquitetura.md`, seção IAcache.

### Defeitos da revisão da SEGINFO no IAcache e no keyset (05/12/2026)
- **Envelope offline só com keyset aplicado.** Antes do primeiro keyset o envelope era aceito com a chave de licença legada, que está replicada no treino e nos backups. Agora, sem keyset aplicado (nenhum ou inválido), nenhum `kid` abre o envelope e a instalação segue sem modo offline. Licença e comandos continuam pela chave legada na transição.
- **Provedor customizado com IP fixado.** O host do `base_url` é resolvido uma vez, IP interno ou reservado é recusado e a conexão vai só ao IP verificado, com `servername` igual ao nome do host. Redirect nunca é seguido (a chave do provedor iria a outro host). Sem resolvedor injetado, o provedor customizado é recusado.
- **Teto com reserva atômica.** O gateway reserva o custo máximo estimado numa única instrução SQL antes de chamar o provedor e troca a reserva pelo custo real na mesma transação do outbox; falha do provedor ou do outbox devolve a reserva. Chamadas concorrentes não passam mais juntas pelo mesmo saldo.
- **Keyset sem rebaixamento.** `substituirInvalido` compara com `license_keyset_version` e nunca grava versão menor que a guardada. Keyset NULL com versão maior que zero é inválido, e não "nunca houve".
- **403 do heartbeat.** Só o 403 que traz a licença `suspended` assinada pelo CMSaaS apaga a configuração offline. 403 de proxy ou WAF só gera aviso.
- A migration `0144` sobe e desce limpa, e a `api_key` do provedor não chega ao resultado, ao uso do outbox nem às mensagens de erro (teste).

### Conformidade com as fixtures oficiais do CMSaaS Fase 2 (05/12/2026)
- Teste `infra/temporal/test/conformidade-cmsaas-f2.spec.ts` contra as fixtures oficiais (forge/main 544736e), copiadas em `infra/temporal/test/fixtures/cmsaas-f2/`: vetores do `canonicalJsonDeep`, keyset com raiz de teste, licença e comandos por `kid`, envelope offline (válido, revogado, versão antiga, vencido, adulterado) e `X-Usage-Signature` do lote. Passou sem mudar o produto.

### Chave de licença em keyset e IAcache alinhado ao CMSaaS (D18, obra CMSaaS Fase 2, 05/12/2026)
- O heartbeat passa a trazer o `license_keyset` (as chaves públicas de licença, cada uma com `kid`, status `active`/`accepted`/`revoked` e prazo) e a assinatura dele. A instalação só aceita keyset assinado pela raiz ou pela raiz de reserva, ambas literais do build (argumentos `CMSAAS_KEYSET_ROOT_PUBLIC_KEY` e `CMSAAS_KEYSET_RESERVE_PUBLIC_KEY` do `Dockerfile.worker`, trocadas por `sed`, sem variável de ambiente). As públicas reais só existem depois da cerimônia da Fase 3: até lá os literais ficam vazios e nenhum keyset é aceito, e a licença segue pela chave atual.
- Licença, comandos, mensagens e envelope offline verificam pela chave que o `kid` de dentro do payload indica. Sem downgrade de versão, `revoked` vale na hora, `accepted` vale até `accept_until`, relógio com tolerância de 5 minutos. Com keyset aplicado, payload sem `kid` é recusado. Keyset guardado que deixa de verificar contra as raízes do build bloqueia a licença em vez de voltar à chave antiga.
- A canonicalização da licença passa a ser a profunda (a mesma do CMSaaS), com vetores de ouro em `infra/temporal/test/fixtures/canonical-json-golden.json` (chave fora de ordem, unicode, par substituto).
- Migration `0143` (reversível): colunas `license_keyset*` em `platform_installation_status`. O heartbeat informa `applied_keyset_version`.
- Envelope offline aceito só no formato fixado: `epk` em SPKI DER base64, `recipient_fpr` em hex minúsculo (antes aceitava também a chave crua e o base64).
- As chamadas síncronas da API (explicação de pontuação do lead, ficha do PreSales, CNPJ por imagem) passam a usar o fallback do IAcache, com as mesmas regras do worker; a linha em `ai_runs` nasce com `origin = offline` quando isso acontece.
- Subscrição e Licença ganha o cartão "IA direta no provedor": impressão SHA-256 da chave pública X25519 da instalação (para o administrador do CMSaaS conferir antes de ligar o IAcache) e os usos que o CMSaaS recusou, com o motivo. Só leitura.

### IAcache: IA direta no provedor quando o CMSaaS não responde (D17, obra CMSaaS Fase 2, 05/12/2026)
- Decisão do dono, 05/12/2026: com o ai-proxy fora do ar (rede ou HTTP 5xx, nunca 4xx), o CMCRM chama o provedor com a chave própria da instalação. A D17 substitui a D16 ("nenhum cai na chave própria") só nesse fallback; o resto da D16 vale como antes.
- A chave chega cifrada no envelope `offline_config` (válido 72 h, assinado pelo CMSaaS). A instalação gera um par X25519; a pública vai no heartbeat (`iacache_public_key`) e a privada fica cifrada no banco, nunca no `.env`. A assinatura é verificada antes de decifrar; versão antiga, relógio voltado, envelope vencido e revogado são recusados.
- Fora da validade, sem saldo do teto mensal ou sem equivalente offline (embeddings, transcrição, tarefa com arquivo), a chamada falha fechada com `offline_capability_unsupported` ou `offline_budget_exhausted`. A resposta do provedor não vai ao CMSaaS e a chave não entra em log.
- Cada chamada direta grava uma linha no outbox (`off:`+uuid) e um Schedule novo (`cmcrm-iacache-usage-batch`) a envia em lote ao CMSaaS (`usage-batch`, com `X-Usage-Signature`) depois de um heartbeat bem-sucedido. Aceito e duplicado saem do outbox; recusado fica morto com o motivo, sem reenvio em laço.
- Migration `0144` (reversível): `platform_iacache`, `ai_offline_outbox` e `ai_runs.origin`. Na tela de consumo, o gasto offline ainda não enviado soma ao total; o já aceito já está no faturado e não conta duas vezes. A conciliação do heartbeat passa a somar o pendente ao faturado.
- Schedule novo: `pnpm run ensure-usage-batch-schedule` (passo 7 da instalação).

### Eliminação do titular: texto livre restante, pedido sem o nome e chave fora do banco (AUD14, 03/12/2026)
- A eliminação varre também `activities.notes`, `tasks.description`, `opportunities.description`, `economic_groups.notes`, `economic_group_key_people.note`, `people.notes`, `companies.last_interaction_summary` e `opportunity_value_trail.note`: só e-mail, telefone e nome completo DO titular viram `[removido]`; o resto do texto fica.
- Migration `0142` (reversível): a auditoria passa a gravar `[omitido]` no valor dessas colunas (função `audit_log_capture_omit`), inclusive no histórico já gravado, e em `data_subject_requests.subject_label`/`notes`. Fila `erasure_value_trail_scrub` e `UPDATE (note)` só para `cmcrm_retention` em `opportunity_value_trail` (só-inserção para a aplicação); o worker aplica a fila na activity de purga.
- O pedido concluído deixa de guardar o nome do titular: `subject_label` vira `[removido]` (os já concluídos foram limpos na migration).
- A chave do HMAC do livro passa a vir de arquivo montado só no worker (`ERASURE_LEDGER_HMAC_KEY_FILE`, 0400), fora do `worker.env` e de qualquer backup do registro.
### Segurança: dompurify 3.4.17 → 3.5.0 (AUD13b, 03/12/2026)
- Corrige o aviso HIGH GHSA-hrxw-jjj6-2g2j (gate `npm-audit`). Só o pacote muda no `pnpm-lock.yaml`; `sanitizeHtml`, a assinatura de e-mail e o editor de comunicações seguem com a mesma API e os testes do app web passam.
### Auditoria: integridade do ledger depois da purga (AUD13, 03/12/2026)
- Cada purga do titular grava uma linha `privacy.subject_purge` no `audit_log`: id da purga e contagem de linhas apagadas e anonimizadas por tabela, sem o id do titular.
- Migration `0141` (reversível): trigger `audit_log_guard_update` (BEFORE UPDATE). Só `cmcrm_retention` altera linha do `audit_log`, e só a coluna `changes`; qualquer outra role ou coluna falha, mesmo superusuário. O `ON DELETE SET NULL` do ator, ao apagar usuário, continua passando.
- `RETENTION_DATABASE_URL` fica só no `worker.env` (a API não a usa). Na demo ela estava só no `api.env` e o worker não a tinha; corrigido.
### Eliminação do titular: varredura do texto livre e registro fora do banco (AUD12, 03/12/2026)
- A eliminação de pessoa, lead e usuário troca por `[removido]` o e-mail, o telefone e o nome COMPLETO do titular (só os dele) no texto livre da organização: `company_products.notes`, `opportunity_products.notes`, `account_objections.text` e `calendar_events.description`. O que não é varrido está listado em `docs/tecnico/auditoria.md`.
- Cada eliminação grava uma linha, só com ids, num livro-razão fora do Postgres (volume `cmcrm_dedicated_erasure_ledger`, só do worker): append-only, hash encadeado com HMAC, rotação por tamanho, retenção de 5 anos e backup próprio (`backup-erasure-ledger.sh`).
- Comando novo `scripts/reapply-erasures.ts --desde <data-do-dump>`: depois de um restore, reaplica as eliminações posteriores ao dump; idempotente, registra o que reaplicou. Sem migration.
### Auditoria: purga do titular anonimiza o negócio em vez de apagar (AUD11, 03/12/2026)
- Regressão do AUD9: `purgeSubjectAuditTrail` apagava toda linha do `audit_log` com `user_id`/`person_id` do titular, em qualquer tabela. Quando o usuário era dono, responsável ou criador de um registro de negócio (oportunidade, tarefa, atividade, meta), a eliminação apagava a trilha desse negócio.
- Agora a purga APAGA só nas tabelas em que a linha é dado do titular (`AUDIT_TABLES_SUBJECT_OWNED`: conexões de agenda e e-mail, preferência do digest, conversas do copiloto, vínculos de pessoa, stakeholders e comunicações). Nas demais, a linha fica e o id do titular, em qualquer chave de `old`/`new` (`owner_user_id`, `assignee_user_id`, `user_id`...), vira um uuid de eliminação novo por purga, sem tabela de correspondência. O retorno ganha `auditEntriesAnonymized`.
- Migration `0140` (reversível): `cmcrm_retention` ganha `UPDATE (changes)` em `audit_log` e uma policy de UPDATE por organização. Nenhuma outra coluna do ledger é alterável.
- `build.sh` da imagem: o clone temporário sai do `/tmp` (isolado por sessão ssh desde 03/12/2026) para `$HOME/.cache/cmcrm-build`.
### Auditoria: dado pessoal fora do ledger e purga do titular completa (AUD9, 03/12/2026)
- Migration `0139` (reversível): os triggers de `company_products` e `opportunity_products` (`notes`) e de `integration_calendar_connections` (`account_email`) e `integration_custom_email_connections` (`username`) gravam `"[omitido]"` no lugar do valor, em `old` e `new`. Quem, quando, operação e id continuam. A migration também troca o valor já gravado nas linhas antigas do `audit_log`, sem apagar linha (na reversão o valor não volta).
- `purgeSubjectAuditTrail` passa a achar também por `user_id` e `person_id` dentro de `changes.old`/`changes.new` (além de `entity_id`, `local_user_id` e `external_id`). Teste novo `aud9-audit-personal-data.spec.ts` com o titular fictício do AUD8: depois da purga, 0 ocorrência do e-mail no `audit_log`.
### Imagem do web: sem o cache do corepack (CRC1, 03/12/2026)
- `Dockerfile.web` passa a ter dois estágios: o de build instala, compila e apaga `/workspace/.corepack-cache`; a imagem final copia só o workspace e sobe o `vite preview` pelo binário (`./node_modules/.bin/vite`), sem `pnpm`. O comportamento do app não muda. Motivo: o scan do Trivy no `build-sign-web` caiu por tempo (5 min) varrendo o cache. Imagem: 3,37 GB para 1,99 GB.
### Auditoria: teste da purga do titular (AUD7, 03/12/2026)
- `subject-audit-purge.spec.ts` (SEC-2 achado 5) contava a auditoria de INSERT da própria organização de teste, que o trigger da `0138` passou a gravar. A purga do titular (LGPD) não muda: a linha de `organizations` leva `entity_id` = id da organização e campos dela, nenhum dado do titular, e fica. O teste agora exclui `entity_table = organizations` da conferência.

### Auditoria: correções da revisão de segurança (AUD6, 03/12/2026)
- Log HTTP do proxy: formato sem query (`cmcrm_sem_query`) em todo o server, não só no retorno do login. O `?code=` e o `state` do callback OAuth de integrações deixam de ir para o `access.log` (90 dias).
- `/var/log/cmcrm` passa a nascer `750 root:adm` (arquivos `640`); `INSTALACAO.md` e `PUBLICACAO-DEMO.md` trazem o comando.
- `platform-operations`: o evento de auditoria é gravado antes da ação e é obrigatório; sem registro, a ação não acontece.
- `POST /auth/refresh` ganha teto (`RefreshRateLimitGuard`), como o login já tinha: o reuso repetido de token antigo não enche o `audit_log` do tenant.

### Auditoria: configuração, credenciais, exportação, login local e log HTTP (AUD5, 03/12/2026)
- Migration `0138` (reversível): trigger de auditoria em `organizations` (INSERT e UPDATE; contadores de uso de IA ficam de fora), `password_policies`, `pipelines`, `stages`, `custom_field_definitions`, `custom_field_options`, `automation_rules`, `integration_custom_email_connections`, `integration_calendar_connections`, `company_products`, `opportunity_products` e `opportunity_stakeholders`. Senha de e-mail, tokens de agenda e o segredo do webhook de automação não vão para o registro.
- Registro explícito (`AuditEventService`) de `GET /privacy/export` (gravado antes do arquivo sair; sem registro, não exporta), da troca de chave do CMSaaS, do teste de conexão, do heartbeat forçado e das rotas de atualização (`platform.*`), e do login local: entrada, entrada recusada, renovação, reuso de renovação, saída e troca de senha (`auth.local.*`). Nunca senha, token, chave nem corpo.
- A tela de Auditoria ganha rótulo para as novas tabelas e ações.
- Log HTTP do proxy: também em `${CMCRM_LOG_DIR:-/var/log/cmcrm}` no host, fora do contêiner, girado por `logrotate-cmcrm-proxy` com 90 dias de retenção. Mapa, volume e a tabela de tabelas cobertas e excluídas em `docs/tecnico/auditoria.md`.

### Esteira de homologação: ataque ativo do ZAP fora das rotas de configuração; foto da configuração antes e depois
- O `homolog-zap` não ataca mais as rotas de escrita de configuração da demo (lista em `.esteira/homolog.json`, `zap.excluir_ascan`); o spider e o scan passivo continuam. O `homolog-zap` e o `homolog-k6` tiram uma foto só de leitura das tabelas de configuração antes e depois (IA da organização e agentes, perfis de permissão, usuários e papéis) e falham se algo mudou; o interruptor da IA, desligado na janela, tem de voltar ao estado original.

Último commit de código na data desta edição: `dccc65af` (30/11/2026).

### Corrigido
- API: recusa subir com `ORGANIZATIONS_BOOTSTRAP_ALLOW_MULTIPLE=true` e `NODE_ENV=production`. A flag desliga o single-shot de `POST /organizations/bootstrap`, a única rota sem sessão, e a proteção era só convenção (`check-release-env.sh`, doc 11). A checagem roda na validação do `ConfigModule` (`src/config/assert-bootstrap-flag.ts`); em desenvolvimento e teste a flag segue valendo.
- Imagens (api, web, worker): o gate trivy-image da esteira bloqueava 17 achados altos com correção. A base `node:24-slim` fica fixada pelo digest `sha256:f3690d9d…b48f` (Debian 12.15, Node 24.23.0), a camada inicial roda `apt-get upgrade` (libpam, libzstd1, zlib1g) e remove o npm/npx, que o runtime não usa. O pnpm sobe de 11.17.0 para 12.25.1 (Dockerfiles, `packageManager`, CI): o tar e o undici embutidos no pnpm 11 eram os achados restantes. Sem mudança de código; o lock só ganha a seção que fixa o próprio pnpm.
- Dependências: cross-spawn sobe de 7.0.6 para 7.1.2 por override no lock (CVE-2026-137199, crítica). Só ferramental de lint, build e teste; não entra no runtime nem nas imagens. A versão tem menos de 7 dias, então entra por exceção de idade só para esse pacote, por ordem do dono (02/12/2026); remover a exceção após 06/12/2026.
- API: `GET /session` não esgota mais o pool de conexões. A leitura do modo de integração (`cmiamAdminUrl`) abria uma segunda conexão com a primeira transação ainda aberta; com 10 sessões simultâneas o pool travava e a API inteira pendurava (demo, 02/12/2026, 10 conexões `idle in transaction` por 2h03). Agora roda depois que a transação fecha. O pool também ganhou teto: quem espera conexão desiste em 15 s com erro, e o Postgres derruba conexão `idle in transaction` há mais de 120 s.
- Instalação: o proxy nginx do compose de instalação resolve `api` e `web` a cada 10 segundos (DNS do Docker). Antes, recriar um contêiner deixava o proxy no IP antigo e os pedidos `/api/*` ficavam pendentes.
- IA: o CMCRM deixa de escolher o modelo e envia só o tipo de tarefa. Quem escolhe é o CMSaaS.

## 20 a 29/11/2026

### Corrigido
- Atribuição: dono ou gestor inativo não recebe oportunidade, que vai para a fila. O dono novo precisa ser usuário ativo. O lote de atribuição exige o perfil da fila. O `PATCH` genérico recusa `ownerUserId` com 400.
- Entrada do PreSales: a reserva de idempotência não tem mais corrida, e `company_not_found` libera a chave de idempotência.
- Sessão: o cache de revogação tem limite de memória.
- Segurança: o webhook do Google Pub/Sub tolera corpo malformado e a licença do CMSaaS recusa reenvio de mensagem já usada.
- Setup: a tela não afirma mais uma verificação de ambiente que não existe.
- Instalação: `VITE_HOSTS_ALTERNATIVOS` entra no compose de instalação e os guias passam a explicar a senha do administrador.
- Login único: `/start` só dispara no clique e a repetição no mesmo navegador reaproveita o vínculo.

### Adicionado
- Aviso "Limite de 300 páginas por documento" nos envios que vão para a IA.
- Contingência do login em passo único: depois de 6 falhas iguais, a tela de login mostra o campo de código.
- Rótulo "Usuários e Acessos (CMIaM)" e item de Administração que abre o CMIaM, só para administrador em modo gerido.
- Rota de máquina R20 (carga por conta) e SDK do CMIaM atualizado (0.6.0).
- Índices de responsável nos itens de repasse (migração `0137`).

## 19 a 20/11/2026: integração com o CMIaM

### Adicionado
- Login único com o CMIaM (OIDC), saída global, porta de máquina `/api/external/cmiam` e contingência pelo formulário local com sondagem de disponibilidade. Modo `local` por padrão: nada muda até alguém ligar o modo gerido.
- Desligamento de usuário com repasse de itens, catálogo de perfis e equipes pela porta de máquina, eliminação de conta e liberação temporária de acesso.
- Migrações `0124` a `0136`.
- Lista fechada de proxies confiáveis (`TRUSTED_PROXIES`) para obter o IP real do cliente.

## 11 a 18/11/2026

### Adicionado
- Dono da conta: capacidades `companies.owner.queue` e `companies.owner.reassign`, painel "Contas sem dono" no Meu Dia, filtro de contas sem dono (migração `0120`).
- Integração com o PreSales: catálogo de 29 eventos com campo `details` (migração `0121`), endpoint `event-catalog` e lista de etapas na aba PreSales.
- Escopo de dados por perfil (`data_scope`).
- Novo login padronizado, nos dois temas.
- Orçamento de IA pelo ciclo de cobrança do CMSaaS e chave de idempotência por chamada de IA.

### Corrigido
- Resumo de proposta do PreSales, suspensão de licença tratada em um só lugar, contagem dupla de uso de IA e `created_by.crm_user_id` inválido na criação de oportunidade, que dava erro 500.

## Outubro de 2026

### Adicionado
- Pontuação determinística de leads.
- Rodapé de jobs permanente, ícones e títulos nas telas de relatórios e de retenção.
- Enriquecimento de CNPJ passa pelo proxy de dados do CMSaaS, não mais direto a fornecedor externo.

### Alterado
- Keycloak removido (decisão de 09/09/2026). A autenticação é própria do produto.
- Árvore descartável de validação do Gate E removida do repositório (08/10/2026).

## Setembro de 2026

### Adicionado
- Instalação por imagem (`docker-compose.install.yml`, `build.sh` com imagens rastreáveis por commit, `backup.sh`, `check-release-env.sh`).
- Despacho ao PreSales move a oportunidade para Qualificação.
- Proxy único na frente do web e da API.

## `v0.6.0` (29/08/2026)

Marco anterior à instalação por imagem. O que ele contém além do que está nos períodos acima: a confirmar pelo histórico de agosto, que reúne 519 commits.
