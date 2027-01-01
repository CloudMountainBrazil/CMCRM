# Guia do administrador

Para quem administra uma organização no CMCRM. Tudo isso fica em **Administração**, na barra lateral, visível só para o administrador. O guia assume que a instalação já está de pé. Para instalar, veja [instalação e configuração](../tecnico/instalacao-e-configuracao.md).

Seções do menu de Administração: Visão Geral, Usuários e Acessos, Comercial e Cadastros, Agentes de IA, Consumo de IA, Subscrição e Licença, Integrações e APIs, Auditoria e Diagnóstico, Privacidade e Retenção.

## Primeiro acesso à instalação

1. A primeira organização é criada na instalação, com o primeiro administrador. A senha precisa ter 12 caracteres ou mais, com número e caractere especial.
2. Entre em até 24 horas e troque a senha: a da instalação é provisória e vale para uma única entrada. Se vencer, quem cuida do servidor gera outra com o script de recuperação.
3. **Crie um segundo administrador.** Se o único administrador perder a senha, ninguém dentro do produto consegue redefini-la, e a recuperação passa a depender de acesso ao servidor.

## Usuários, equipes e perfis

**Ações de cada usuário**: na linha fica "Editar acesso" (ou "Abrir o CMIaM"). O menu "⋯" ao lado tem as demais ações que valem para aquela conta: e-mail mestre, promover ou rebaixar, redefinir senha, desativar, reativar e remover. Em telas estreitas, "Editar acesso" também está no menu.

**Convidar um usuário**: em **Usuários e Acessos**, use "Convidar usuário", informe nome e e-mail e escolha o perfil e a equipe. Ao entrar pela primeira vez, a pessoa troca a senha. A senha temporária vale por 24 horas e para uma única entrada.

**Ver usuários inativos**: a lista de **Usuários e Acessos** mostra só quem está ativo. Marque "Mostrar inativos" para ver os desligados e removidos; nada deles é apagado. **Reativar**: aparece para a conta local desativada. Com a organização no CMIaM, a conta ligada a ele mostra "Reative no CMIaM" e só se reativa lá. Ao reativar a pessoa no CMIaM, a conta volta a ficar ativa aqui e a pessoa consegue entrar de novo; as sessões antigas não voltam, ela faz login outra vez. A reativação fica registrada na auditoria.

**Redefinir senha**: no menu "⋯" da linha, use "Redefinir senha". A pessoa troca a senha no próximo acesso. A senha gerada vale por 24 horas e para uma única entrada; se vencer, ou se a pessoa sair antes de trocar, gere outra.

**Com o CMIaM ligado**: a entrada é pelo botão **Entrar pelo CMIaM**. E-mail e senha só aparecem com o CMIaM fora do ar ou durante a janela de emergência, que é aberta no servidor. A conta sem vínculo com o CMIaM não entra.

**Desligamento no CMIaM antes da virada**: quem for desligado no CMIaM perde o acesso ao CMCRM mesmo que a entrada ainda seja por senha. A conta fica inativa, a sessão aberta cai e os itens seguem o destino indicado. Para a titular ou o titular do e-mail mestre, a conta continua, mas a senha só entra com a janela de emergência aberta no servidor; indique o novo titular para concluir o desligamento.

**Antes da virada para o CMIaM**: o relatório da virada, gerado no servidor, lista quem está sem acesso de emergência. Cada administrador vinculado precisa entrar uma vez no CMIaM antes; sem isso a virada não liga.

A lista de usuários mostra também o último acesso ao CMCRM, o segundo fator e a origem (CMIaM ou diretório), e tem busca por nome ou e-mail. "Não informado" quer dizer que o CMIaM ainda não enviou o dado.

A conta vinculada não se desativa nem se remove no CMCRM. A linha mostra "Abrir o CMIaM", que abre a ficha da pessoa, e o desligamento é feito lá. A conta sem vínculo continua sendo desativada e removida aqui. A aba **Política de senha** fica só para leitura.

**Desligar um usuário**: o desligamento pede o destino dos itens que ele deixa (oportunidades, contas, tarefas). O produto recusa desligar o último administrador, e você não desliga nem remove a si mesmo. Se a pessoa estiver com a tela aberta quando você a desliga, o próximo clique dela mostra "sessão encerrada", não "acesso desativado": as sessões caem no desligamento e a mensagem de desativação só aparece quando ela tenta entrar de novo.

**Promover e rebaixar administrador**: abra o usuário e use "tornar administrador" ou "tornar membro". Você não rebaixa a si mesmo, mesmo havendo outros administradores: peça a outro administrador. O produto também recusa rebaixar o último administrador e o e-mail mestre (defina outro mestre antes).

**Equipes**: crie equipes e coloque nelas os usuários. Na integração com o PreSales, o líder direto aprova os pedidos de cancelamento da pessoa; sem equipe, aprova um administrador. Quando o administrador é a única pessoa habilitada (sem gestor de equipe e sem outro administrador ativo), ele decide o próprio pedido e o registro mostra isso.

**Perfis de acesso**: cinco perfis de fábrica (Executivo Comercial, Gestor Comercial, Diretor Comercial, Pré-vendas e Visualizador). Você pode renomeá-los e editar as capacidades, mas não excluí-los. Pode criar perfis novos. As capacidades incluem, por exemplo, ver relatórios, definir metas, decidir aprovações, tratar a fila de contas sem responsável e reatribuir contas. Executivo Comercial e Visualizador enxergam e editam só os próprios registros, empresas e pessoas inclusive, qualquer que seja o escopo configurado: para o executivo ver a conta de um colega, reatribua a conta ou a oportunidade a ele. Empresa, pessoa, lead e oportunidade criados sem responsável ficam com quem os criou. Os registros antigos que estavam sem responsável foram atribuídos uma vez ao criador, quando ele ainda está ativo, ou ao administrador da organização.

**Política de senha**: o administrador a ajusta na tela da organização. O caminho exato no menu: a confirmar.

Com o CMIaM em modo gerido, o item "Usuários e Acessos (CMIaM)" abre o gerenciamento central, e o cadastro local de usuários fica bloqueado.

## Comercial e cadastros

**Verticais e subverticais** classificam o negócio. Só o administrador da organização cadastra; a lista começa vazia e, com o CMPCP ligado, vai para ele sozinha. A vertical só é exigida na hora de enviar uma oportunidade ao Pré-vendas. Item já usado não se exclui: desative-o. O cadastro fica em **Administração › Comercial e Cadastros › Verticais**: as setas mudam a ordem, **Renomear** e **Desativar** valem também para itens já usados. Em **Textos antigos sem ligação**, escolha a vertical de cada texto e clique em **Ligar**; o nome igual já vem selecionado.

- **Pipelines e etapas**: defina o funil. No fim da tela, em **Motivos de perda**, cadastre o que o vendedor escolhe ao perder um negócio (**+ Motivo**, **Renomear**, **Desativar**, **Excluir**). Sem nenhum motivo ativo, o vendedor escreve à mão. Um motivo chamado **Outro** abre um campo de explicação, gravada como "Outro: explicação" e somada em "Outro" no relatório. Renomear ou excluir não muda negócios já perdidos. Etapa que já tem histórico de negócios não muda de tipo (aberta, ganha ou perdida): crie uma etapa nova e mova os negócios.
- **Regras comerciais e alçadas**: quem aprova o quê.
- **Campos personalizados**: acrescente campos às empresas, pessoas e oportunidades.
- **Automações**: regras que disparam ações no funil. A ação "criar tarefa" entrega a tarefa ao responsável pelo registro que disparou a regra (a empresa, a pessoa, o lead ou a oportunidade). Se o registro não tem responsável, a tarefa vai a quem o criou, se ainda estiver ativo, ou ao administrador ativo mais antigo. Se nem o criador nem um administrador estiverem ativos, a tarefa fica sem responsável: ela é criada normalmente, sem erro, e aparece na lista de Tarefas com "—" na coluna Responsável, visível ao administrador; não há fila separada para esse caso. Abra a tarefa e escolha um responsável. Regras antigas com responsável fixo seguem funcionando, mas o responsável fixo deixou de valer. A regra é montada em três blocos, lidos como uma frase: **Quando** (o acontecimento), **Se** (as condições, opcionais) e **Então** (a ação). A frase completa aparece no topo. Em "+ Condição" escolha o campo na lista; o botão "e / ou" entre duas condições troca a ligação, e "+ Grupo" junta condições, como em "A e (B ou C)". Cada bloco pode ser arrastado, movido pelos botões, duplicado ou removido. Se faltar algo, o aviso em vermelho aparece quando você sai do campo ou clica em Salvar, e a regra não é gravada. "Testar com um registro" mostra o que passa e o que não passa e, na tarefa, o título preenchido e quem a receberia, sem executar a ação. Há cinco modelos prontos, entre eles "Renovação chegando" (30 dias antes; escolhe sozinho o campo com "renovação" no nome, se houver); eles se recolhem quando você começa a montar, e "Ver modelos prontos" os reabre. Etapa e situação só aparecem nos acontecimentos "mudar de etapa" e "chegar a data". No acontecimento **"chegar a data"**, escolha a data (um campo personalizado de data ou, no negócio, fechamento previsto, próxima ação e prazo final) e se a regra age alguns dias antes, no dia ou dias depois: "Quando faltarem 30 dias para a Renovação do contrato, ...". O sistema confere de hora em hora, pelo fuso da empresa, e avalia as condições nesse momento. Cada registro dispara uma vez por data; se a data mudar, dispara de novo. Uma regra ligada agora não alcança o que venceu antes de hoje; se o sistema ficar parado, até 3 dias são recuperados. São no máximo 50 registros por regra por hora, e o restante entra nas horas seguintes. Registro arquivado ou excluído não dispara; negócio ganho ou perdido dispara, a não ser que você ponha a condição "a situação for Aberta". "Testar" diz quantos registros a regra pegaria hoje, mesmo sem escolher um. Um campo de data aceita um dia do calendário ou um prazo que anda: "nos próximos N dias" (de hoje até daqui a N dias), "há mais de N dias", "hoje", "esta semana" (segunda a domingo) e "este mês". O prazo é contado no momento em que a regra dispara, no fuso da empresa. No título e na descrição da tarefa, os botões "Inserir" colocam empresa, negócio, valor, vertical ou responsável como uma peça, preenchida quando a tarefa é criada. Se quem recebe a tarefa não puder ler o registro, a peça sai como "não disponível"; campo vazio sai como "sem valor", "sem vertical" etc. O texto fica gravado na tarefa e não muda se o registro mudar depois; quem vê a tarefa vê o texto. Uma condição antiga que não cabe nos blocos aparece por extenso e continua como está até você escolher "Substituir por blocos".
- **Duplicados**: revise e funda cadastros repetidos.
- **Produtos**: catálogo usado nas oportunidades.

## Integrações

**CMPEX (gestão de execução de obras).** Em Integrações › CMPEX você liga o envio das vendas ao CMPEX. Preencha o identificador do par (o `pair_id` que o CMSaaS declara), o endereço do CMPEX (https, nome completo, sem caminho, nunca um IP). A chave do par não se digita: o CMSaaS a entrega na licença da instalação, e sem par CMPEX ativo nada é enviado. Ligada, cada ganho, perda, reabertura, mudança de etapa, de valor ou de responsável e cada proposta aceita vai ao CMPEX; se o CMPEX estiver fora do ar, os eventos esperam e o CRM segue normal. Um evento que o CMPEX rejeita trava só aquela oportunidade; um administrador o retoma e a retomada fica na auditoria. A opção "Ganha exige proposta aceita" vem desligada e só pode ser ligada com o par do PreSales ativo, porque a proposta aceita só chega por ele. Aditivos aceitos pelo cliente aparecem como oportunidade ganha ligada à venda original e contam só na receita das metas, nunca em negócios ganhos nem em ticket médio.

Em **Integrações e APIs**: conecte Google Workspace, Microsoft 365 e Read.ai e informe o servidor de envio de e-mail (SMTP). Cada provedor precisa de credenciais configuradas na instalação pela equipe de operação. Enquanto elas não existem, o provedor aparece como não configurado. Para o Read.ai, a tela entrega a URL de webhook que você cola no painel do serviço.

O servidor de e-mail precisa oferecer conexão protegida (TLS ou STARTTLS) com certificado válido. Sem isso, o CMCRM não envia nada e mostra o motivo.

A integração com o PreSales é ligada no CMSaaS. Aqui você só vê o estado.

**Servidor de envio de e-mail.** Clique em **Configurar**, informe servidor, porta, usuário e senha e salve. Depois use **Enviar teste**: a mensagem chega no seu próprio e-mail. Por ele saem avisos de marco, resumo diário, automações, convite e recuperação de senha. O CMCRM não lê caixas de e-mail nem usa conta pessoal.

**Convite.** Para quem ainda não entrou, abra o menu "⋯" da pessoa em **Usuários** e escolha **Enviar convite por e-mail**. O link vale 24 horas. A senha provisória continua disponível.

**Decisores (Econodata).** Com a Econodata configurada, a importação de pessoas vem desligada. Para ligar, leia o aviso em **Outras integrações**, confirme que o fornecedor foi validado e clique em **Ligar decisores**. Redes sociais e fotos não são importadas.

## IA

A IA funciona somente pela plataforma da CloudMountain. Se ela ficar indisponível, as funções de IA param até a volta, nada é enviado a outro destino e o resto do CRM segue normal.

- **Agentes de IA**: configure agentes, habilidades, base de conhecimento e o nível de autonomia.
- **Consumo de IA**: acompanhe o uso e o orçamento do ciclo. O custo é controlado pelo CMSaaS. Os botões Editar orçamento e Editar limite aparecem só para o Administrador da Organização; os demais perfis com acesso à tela veem os valores, sem editar.
  - **Análise automática de empresas**: ao criar uma empresa ou torná-la estratégica, a IA gera a análise de conta sozinha. Em "Editar limite", defina quantas análises automáticas cada usuário pode disparar em 24 horas. O padrão é 20 por usuário; 0 desliga a análise automática (o máximo é 1000). Quando o usuário chega ao limite, a empresa é criada do mesmo jeito e a análise sai pelo botão da própria empresa. A mudança do limite fica registrada na trilha de auditoria.
- Ações de IA que mudam dados seguem as regras de aprovação.

## Privacidade e retenção (LGPD)

Em **Privacidade e Retenção**: registre pedidos de titulares e configure os prazos de retenção. **Nenhuma política nasce ligada.** Enquanto você não definir o prazo e ativar, nada é apagado. A trilha de auditoria não tem prazo: a retenção não a apaga. O expurgo roda uma vez por dia por um agendador, que a equipe de operação precisa ter criado na instalação.

Também há prazo para **editais do Radar sem lead**, **mensagens de portais de fornecedores** (só as já decididas) e **rascunhos de revisão de documento**. Nenhum traz prazo sugerido.

Se a execução de um esquecimento parar no meio, o pedido fica **Em andamento**, diz o que falta e oferece **Retomar**. Corrija a causa (worker parado ou volume do livro de eliminações não montado) e retome: o que já foi feito não se repete.

Registro que não abre (chave de cifra que falta ou dado danificado) aparece como **registro ilegível**. Ele não trava os outros, mas o pedido não se conclui: o arquivo do titular é entregue com o aviso e o pedido segue pendente; no esquecimento, o quadro diz quantos registros faltam. Reponha a chave ou o dado, por meio do suporte, e use **Continuar a troca** (esquecimento) ou **Atender** de novo (acesso).

Se a chave não volta mais, a troca fica parada só por esses registros. Em **Dados e retenção**, **Encerrar sem conferir** fecha o esquecimento: escolha o motivo (a chave se perdeu ou o registro está danificado) e confirme com a sua senha. Se o motivo for a chave perdida, marque também a confirmação de que ela se perdeu; o mesmo é pedido se faltar no servidor uma chave usada em algum registro. Antes de confirmar, peça ao suporte para verificar se a chave certa pode ser recolocada. Antes de fechar, o CMCRM oculta de novo o dado do titular na trilha; se essa etapa falhar, nada é encerrado e você pode repetir. Os registros ilegíveis não são conferidos e podem citar o titular; o nome, o e-mail e o telefone guardados para a busca são apagados. Não há como desfazer. 

No pedido de acesso ou portabilidade, o arquivo entregue ganha a seção **O que não foi possível abrir**, com o lugar e a quantidade. Depois de registrar a entrega, **Atender** oferece **Encerrar sem abrir**: escolha o motivo e confirme com a sua senha; com o motivo de chave perdida, marque também a confirmação. Se o que não abre mudar entre a entrega e o encerramento, prepare e entregue o arquivo de novo. O pedido fica concluído, com o motivo na trilha, e não há como desfazer.

Depois de encerrar, o quadro da troca e o pedido na lista mostram a **Ressalva para enviar ao titular**: o que não foi possível abrir, em que lugar e por quê. O CMCRM não envia esse texto. Use **Copiar ressalva** e mande pelo mesmo meio da resposta.

A trilha de auditoria não tem prazo de retenção e não é apagada. No esquecimento, o dado pessoal da pessoa é ocultado nela (`[oculto]`), e o registro de quem fez o quê e quando permanece.

Quando um pedido de esquecimento termina, o nome do titular sai do próprio pedido: a lista passa a mostrar `[removido]` e guarda só o identificador. Pedidos ainda pendentes mostram o nome até serem concluídos. A eliminação também limpa o e-mail, o telefone e o nome completo do titular das anotações de atividades, tarefas, oportunidades, grupos econômicos, pessoas, empresas e do histórico de valor da oportunidade. O que for de outra pessoa no mesmo texto fica como estava. Pessoa ou lead eliminado não aparece mais nas listas nem na busca global; a linha, o histórico e o pedido de titular ficam guardados, e o texto livre dos campos personalizados é limpo.

## Quem vê a Administração

O item **Administração** e as telas `/app/admin/*` só aparecem para quem pode usá-las. O Administrador da organização vê tudo. Quem tem a permissão **Governar a IA** (por exemplo, o Gestor) vê só as páginas de IA e de auditoria de IA. Visualizador, Executivo e Diretor não veem o item; se abrirem o endereço direto, a tela diz "Sem acesso a esta área" e explica o que falta. A fila **Sem responsável** (oportunidades) é do Administrador, do Executivo Comercial e do Gestor Comercial.

## Licença e atualizações

**Avisos de licença.** Há três situações, cada uma com aviso próprio no topo da tela. **Somente leitura**: consulta liberada, escrita bloqueada; regularize em Subscrição. **Bloqueio total**: o acesso fica suspenso; regularize em Subscrição. **Verificação indisponível**: o servidor não conseguiu confirmar a licença e, por segurança, recusa as operações por instantes; use "Tentar de novo". Nada se perde, e o aviso some sozinho quando a verificação volta. Se persistir, avise o administrador.

**Saldo de IA.** Junto de cada botão que usa IA a tela mostra o custo máximo da ação. Antes de chamar, o CMCRM separa esse máximo dentro do limite do ciclo; se não couber, nada é enviado. Depois, vale o que foi de fato cobrado. Se o CMSaaS não informar o custo máximo, a ação paga fica desligada e a tela explica. Uma chamada que ficou sem resposta é conferida no CMSaaS em poucos minutos: se não foi cobrada, o saldo volta. Em "Orçamento mensal de IA" dá para definir também um limite em reais; como o câmbio do fechamento só sai depois, a conta usa a última cotação com 10% de margem. A leitura de CNPJ por foto só funciona depois de a organização ser criada.

**IA com o CMSaaS fora do ar.** Toda a IA do CMCRM passa pela plataforma da CloudMountain. Se ela não responder, ficam indisponíveis o copiloto, os agentes e as análises, a explicação da pontuação do lead, a leitura de edital e de CNPJ por imagem, o resumo de reunião, a transcrição e a busca por conteúdo de documentos. A tela avisa que a IA está indisponível, nada é enviado a outro destino e o restante do CRM segue funcionando. Instalação sem CMSaaS fica sem IA; o aviso é de que a chave da instalação não está configurada.

Antes de salvar ou ativar um prazo, a tela mostra quantos registros passariam a sair e pede confirmação. O mesmo pedido de confirmação aparece nas outras ações da Administração que mudam ou apagam dado.

Ao registrar um pedido de titular, escolha o tipo. A lista mostra o protocolo, quem registrou, quem concluiu, o que foi feito e o prazo (15 dias para acesso e portabilidade; os demais tipos não têm prazo definido). Exportar os dados da organização leva os dados pessoais de usuários, contatos e leads: a tela pede confirmação e a trilha registra. O arquivo é preparado em segundo plano: você pode sair da tela, o sino avisa quando ficar pronto e o download fica disponível por 24 horas. Só há uma exportação em preparo por vez, e dá para cancelar.

A busca do titular também traz pessoas arquivadas, marcadas como "(arquivada)": arquivar não tira o direito de pedir.

**Atualizações** mostra a versão no ar, a mesma do rodapé e da Saúde do Sistema. A versão nova só aparece quando existe uma publicada depois dela.

**Subscrição e Licença** mostra o estado da licença enviada pelo CMSaaS. Com a licença suspensa, o produto bloqueia o uso. Atualizações aparecem na mesma área. O cartão "IA somente pela plataforma da CloudMountain" diz que a chamada direta está desligada e, se houver uso antigo pendente ou recusado pelo CMSaaS, mostra cada um com o motivo. É só leitura.

**Comandos recebidos do CMSaaS.** A lista mostra cada comando que a plataforma mandou e o que a instalação fez com ele. **Recusado** quer dizer que não deu para confirmar que o comando veio do CMSaaS e nada foi executado. O CMSaaS não reenvia esse comando sozinho: peça à CloudMountain que envie de novo. A recusa também entra na auditoria como "Comando do CMSaaS recusado". A suspensão da licença não depende desses comandos.

**Aviso de assinatura.** Se o CMSaaS mandar comandos, mensagens ou notas sem a assinatura exigida, o cartão "Conexão com o CMSaaS" diz o que não entrou. A licença continua sendo verificada. Peça à CloudMountain a atualização do CMSaaS. Depois dela, peça de novo os comandos. As mensagens recebidas antes ficam sem texto.

## Proposta e projeto vindos do CMPCP

Na tabela de itens, a coluna "Impostos" traz o percentual total e o detalhe por tributo. Para o IPI aparece também o valor, quando o CMPCP o manda; o CMCRM não calcula valor de imposto. No cartão da demanda cancelada, o projeto aparece como "Demanda cancelada".

## Quando a verificação da licença falha

O sistema verifica a licença no CMSaaS sozinho, a cada intervalo configurado (30 minutos por padrão). Em Administração > Assinatura aparecem a hora da última verificação, o resultado e, quando falha, o motivo e desde quando vem falhando. Na terceira falha seguida, cada administrador recebe um aviso no sino, um só por sequência. Uma verificação bem-sucedida zera a contagem. O botão "Enviar sinal de vida agora" tenta na hora.

Se a resposta do CMSaaS não vier com uma assinatura válida, nada dela é aplicado: continua valendo a última licença conferida, até a data de validade dela. A tela Assinatura mostra o motivo.

## Auditoria e diagnóstico

Na trilha, códigos e identificadores ficam em **Detalhe técnico**, recolhido em cada linha, para informar ao suporte. Quando a Subscrição avisar que o CMSaaS está numa versão antiga, quem atualiza é a CloudMountain: avise o suporte; não é pendência de pagamento.

**Auditoria e Diagnóstico** reúne a trilha de auditoria (imutável) e a saúde do sistema. Toda ação aparece com rótulo em português (a entrada pelo CMIaM é "Entrada pelo CMIaM", com o nome de quem entrou); no histórico das fichas de Empresa e Oportunidade, cada alteração diz o campo pelo nome e o valor por inteiro; na Auditoria de IA, o alvo de cada execução aparece pelo nome ("registro removido" quando já não existe). A pessoa anonimizada deixa de aparecer nas listas e buscas e perde também o cargo e o departamento; a linha e a trilha ficam. A eliminação de titular (LGPD) aparece com a contagem de registros eliminados e anonimizados, nunca o JSON. Desde o CRM-AUDIT48b a trilha cobre todas as tabelas de dados do cliente (visitas, mensagens, demandas e propostas do Pre-Sales, sessões, avisos, agenda, execuções de IA e a integração com o CMIaM), cada uma com rótulo em português; segredos, senhas, texto de mensagem e de documento nunca aparecem na trilha, só o fato de que o campo mudou. Se algo parece parado em segundo plano, comece pela saúde e peça à operação para conferir os agendadores.

### Conferir se a trilha foi mexida

A trilha de auditoria é encadeada: cada registro novo carrega a marca do anterior, então apagar ou alterar um registro no meio fica detectável. Para conferir, abra `GET /api/audit-log/chain/verify` (Administrador): `ok: true` diz que a cadeia da organização está íntegra; `ok: false` aponta o primeiro registro quebrado e o motivo. O resultado traz também `headHash`, a marca do último registro: guarde-a fora do sistema (cofre ou e-mail do dono) para poder provar depois o que existia naquele momento. Registros apagados pela retenção ou pela eliminação do titular (LGPD) e registros anonimizados são contados à parte e não quebram a cadeia. O que veio antes da migração não entra na cadeia: ela começa num marco `audit.chain.started`, que diz quantos registros existiam.

## Recuperar o acesso

Se você perdeu a senha e há outro administrador, ele redefine pela tela. Se era o único, a equipe de operação usa o script de recuperação no servidor.

## Onde ficam as ações novas (24/12/2026)

- **Regras comerciais › Editar alçadas:** a escada de desconto inteira, salva de uma vez.
- **Organização › Operação:** dias para avisar e redistribuir oportunidade parada, contagem em dias úteis, fuso horário e tamanho máximo de arquivo.
- **Pipelines e etapas:** "Excluir" no pipeline e na etapa. Havendo oportunidade, o sistema recusa; o pipeline padrão não se exclui.
- **Privacidade da IA › + Memória:** texto que os agentes passam a conhecer.
- **Usuários › menu da linha › Liberar acesso temporário:** só com o CMIaM fora do ar. O código aparece uma vez. Para liberar um administrador, um segundo administrador abre o mesmo item e aprova.
- **Integrações › Outras integrações:** vendas que o CMPEX recusou aparecem com "Retomar envio".
- **Saúde do Sistema:** o aviso sobre o processamento em segundo plano é resolvido por quem instalou.


## Ações sem volta, pedidos de titular e envios ao CMPEX (24/12/2026)

- **Expurgo e esquecimento:** a tela mostra o que será apagado ou anonimizado e o que fica guardado. Confirme quem é: digite a senha, ou, se entra pelo CMIaM, entre de novo e faça a ação em até 10 minutos. A ação é irreversível.
- **Pedido de acesso ou portabilidade:** em **Pedidos de titular**, clique em **Atender**, prepare e baixe o arquivo, confira, entregue e registre a resposta. O prazo é de 15 dias.
- **Envio travado ao CMPEX:** em **Outras integrações**, no cartão **Vendas a enviar ao CMPEX**, clique em **Ver motivo** e escolha **Tentar de novo** ou **Desistir…**.
- **Duplicatas:** registro arquivado não entra. Antes de mesclar, a tela mostra o que fica e o que some; a mesclagem pode ser desfeita depois, em **Mesclagens recentes**.
- **Base de conhecimento:** os agentes leem as entradas não arquivadas.


## Manual de administração

Quem vê a **Administração** tem no rodapé o link **Manual de administração**.

## Responsável pelo pedido de titular

Em Administração, Dados e retenção, Pedidos de titular: escolha o responsável ao registrar o pedido, ou na coluna Responsável enquanto ele estiver pendente.

## Esquecimento: o que conferir antes e depois

A prévia e o resultado do pedido dizem onde o nome, o e-mail ou o telefone são trocados por `[removido]`, quantas vezes, e onde podem continuar aparecendo. Arquivos anexados, PDFs e cópias já enviadas (inclusive ao CMPCP) não mudam: peça a eliminação a quem recebeu. Desfazer uma ação da IA não devolve cargo nem telefone a quem foi esquecido. Se houver outra pessoa com o mesmo nome, o nome não é trocado nos textos; revise à mão. O mesmo vale ao remover um usuário, e a janela de remoção avisa antes de confirmar.

Também não é trocado o nome que pode ser de outra pessoa (por exemplo, "Maria Silva Santos" quando o pedido é de "Maria Silva"): a prévia mostra onde. Com mais de 5.000 registros que citam a pessoa, a prévia avisa e o pedido não é executado: nada muda. Nesse caso, acione o suporte da CloudMountain.

### Demandas que não chegaram ao CMPCP

Em **Administração, Integrações, CMPCP**, a lista **Envios parados** mostra tudo o que ainda não chegou ao CMPCP, inclusive expurgo e verticais: o que é, de qual oportunidade, desde quando, o motivo e a próxima tentativa. O sistema reenvia sozinho o que falhou por queda; o que o CMPCP recusou espera o botão **Enviar de novo**. Um arquivo que sumiu do disco ou não pode ser lido também para aqui depois das tentativas, e então os outros envios da demanda continuam.

Se o arquivo anexado sumiu, está sem permissão ou o disco dá erro, o CRM tenta 10 vezes, em cerca de 36 minutos, antes de parar; se o arquivo volta a abrir nesse prazo, a demanda segue sozinha. Falta momentânea de memória ou de arquivos abertos no servidor não conta para esse limite. Quando uma falha atinge só a sua organização, um aviso vermelho aparece acima da lista, com a data de início, e some quando o envio volta a funcionar. Se ele não sumir, avise o suporte.

A demanda ainda não entregue não muda, porque o reenvio precisa do mesmo conteúdo. A cópia muda na entrega; **se ela não for entregue, o nome permanece**. Se a demanda falhou, use **Descartar demanda**: a cópia passa a ser a sem o nome e ela não é mais enviada.

## Conversas das oportunidades e arquivo do titular (30/12/2026)

- **Antes de atualizar**, a instalação precisa da chave de cifra das conversas (ver a instalação). Guarde-a: sem ela o histórico cifrado não abre.
- **Mensagens da equipe** é outra categoria, também desligada. Ligada, apaga as mensagens privadas e de grupo mais antigas que o prazo. O administrador vê a quantidade, nunca o texto. O arquivo de um funcionário traz só o que ele escreveu.
- Em **Retenção**, a categoria “Conversas das oportunidades” nasce desligada. Ligada, apaga mensagens e anexos mais antigos que o prazo; a trilha fica.
- Em **Registrar pedido de titular**, escolha “Usuário da empresa” para acesso ou portabilidade de quem trabalha ou trabalhou com você. A eliminação do usuário continua na tela de Usuários.
- Quando o arquivo avisar que mensagens citam o titular, revise antes de entregar.

## Caixas de e-mail pessoais

A senha que estava gravada das caixas pessoais é apagada na atualização. Na Trilha de auditoria, “Senhas de caixa pessoal apagadas” mostra quantas foram. O servidor de envio da organização continua como está.

O arquivo de acesso traz valores, datas e códigos por extenso, e inclui as tarefas e os compromissos em que a pessoa consta (só título, data e situação). O arquivo de portabilidade mantém o formato de máquina. Quando os dados do titular já foram eliminados, o pedido de acesso não oferece **Atender**; recuse com o motivo.

## Esquecimento pedido pelo pré-vendas

Quando o pré-vendas elimina uma pessoa, você recebe um aviso no sino. Em **Dados e retenção**, **Pedidos de titular**, o pedido mostra a data, quantas mensagens ela mandou e em quais negócios. Escolha:

- **Trocar o nome:** o autor das mensagens passa a ser "Usuário removido".
- **Trocar o nome e retirar o texto:** troca o autor e retira o texto dessas mensagens.
- **Manter, com motivo:** nada muda, e o motivo fica registrado.

Nada muda antes de você decidir, e a decisão não se desfaz. O nome escrito dentro do texto de uma mensagem pode continuar.

Na mesma tela aparecem os avisos que o pré-vendas ainda não recebeu, das contas eliminadas aqui. O envio se repete sozinho.
