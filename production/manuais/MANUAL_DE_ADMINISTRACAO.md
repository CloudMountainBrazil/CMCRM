# Manual de administração do CMCRM

Este manual é para quem cuida do CMCRM na empresa: pessoas, permissões e configurações. Para o uso do dia a dia, veja o [Manual do usuário](MANUAL_DO_USUARIO.md).

<!-- capitulo: Começar -->

## Antes de começar {#antes-de-comecar}

**Onde fica.** No menu, clique em **Administração**. Em telas menores, clique primeiro no botão do menu, no alto à esquerda. Dentro dela há grupos à esquerda e abas no alto.

**Quem vê.** O **Administrador da Organização** vê tudo. Quem tem a permissão **Governar a IA** no perfil vê só as telas de inteligência artificial (IA). Os demais não veem o item **Administração**.

**CMIaM.** O CMIaM é o sistema que cuida das contas e senhas de toda a empresa. Se a sua empresa usa o CMIaM para isso, várias ações de pessoas são feitas lá. Este manual avisa em cada caso.

**Ações sem volta.** **Executar expurgo agora** e **Executar (irreversível)** mostram antes o que será apagado e pedem que você confirme quem é.

## O primeiro dia {#primeiro-dia}

1. Entre no CMCRM e troque a senha provisória, se a tela pedir.
2. Confira o nome da empresa e configure o servidor de envio de e-mail.
3. Cadastre um segundo administrador. Sem ele, se você perder o acesso, ninguém consegue resolver pela tela.
4. Crie as equipes e escolha o gestor de cada uma. O desconto acima do limite é aprovado por esse gestor.
5. Convide as pessoas.
6. Confira o funil, as verticais e o limite de desconto.

<!-- capitulo: Processos -->

## Processo 7: pôr a empresa para funcionar {#p-implantar}

**Quando acontece:** depois da instalação, e a cada equipe ou pessoa nova.

**Quem participa:** o Administrador da Organização (no caso, Lívia Sampaio). O gestor (Marcelo Antunes Faria) e o vendedor novo (Caio Menezes Andrade) recebem o resultado. Os três nomes são inventados: na sua empresa, o gestor é alguém que já está cadastrado. Os outros nomes que aparecem nas imagens, como Diego e Renata, também são inventados.

**Precisa estar pronto:** o CMCRM instalado e um administrador com a entrada feita.

**Resultado:** equipe com gestor, pessoa convidada, funil e verticais conferidos, regra de desconto conferida, uma automação criada e o limite de análises de IA acertado.

**O caminho:**

1. Criar a equipe e escolher o gestor.
2. Convidar a pessoa.
3. Conferir o funil.
4. Cadastrar as verticais.
5. Conferir o limite de desconto.
6. Criar uma automação.
7. Acertar o limite de IA.

A ordem importa: a equipe vem antes do convite, e o gestor da equipe é quem aprova desconto.

**Palavras deste processo:**

- **Lead:** interessado ainda não confirmado.
- **Pipeline** ou **funil:** a sequência de etapas de um negócio. A tela usa **Pipeline**.
- **Alçada:** até que desconto cada pessoa pode aprovar. **Teto** é o limite que sai sem aprovação.
- **Automação:** regra que o CMCRM executa sozinho. **Gatilho** é o que dispara a regra, e **Entidade** é o tipo de registro (empresa, pessoa, lead ou oportunidade).
- **CMSaaS:** o sistema de assinaturas, que informa o consumo de IA.

> **CMIaM:** é o sistema da CloudMountain que cuida de contas e senhas. Se a sua empresa o usa, a tela **Usuários e Acessos** diz que usuários, equipes e perfis de acesso são geridos no CMIaM e que ali você só consulta: clique em **Abrir o CMIaM** e faça lá o convite (passo 2) e a equipe (passo 1). Se não aparece esse aviso, faça aqui, como descrito.

As imagens são de uma instalação de exemplo em que a equipe **Vendas Educação** e a regra do passo 6 já existiam. Por isso elas aparecem ao fundo de algumas telas.

### Passo 1: equipe e gestor {#pi-equipe}

1. No menu, clique em **Administração**.
2. Na coluna da esquerda, clique em **Usuários e Acessos** e depois na aba **Equipes**.
3. Clique em **+ Equipe**, escreva **Vendas Educação** e clique em **Criar equipe**.

**[PRINT: p7-equipe.png | Janela Nova equipe preenchida]**

4. A equipe aparece como um cartão, com a contagem de membros, o gestor (quando houver) e os botões **Editar**, **Desativar** e **Remover**. No cartão, clique em **Editar**.
5. Em **Gestor**, escolha a pessoa que lidera a equipe (no caso, **Marcelo Antunes Faria**) e clique em **Salvar equipe**. O cartão da equipe passa a mostrar **Gestor:** com o nome escolhido.

**[PRINT: p7-gestora.png | Gestor escolhido e botão Salvar equipe]**

Sem gestor, os pedidos de desconto da equipe só o administrador decide.

### Passo 2: convidar o vendedor {#pi-convidar}

1. Ainda em **Usuários e Acessos**, clique na aba **Usuários** e no botão **Convidar usuário**.
2. Preencha **Nome** (Caio Menezes Andrade), **E-mail** (o endereço da pessoa; no caso, o que começa com caio.andrade@), **Perfil de acesso** (Executivo Comercial) e **Equipe (opcional)** (Vendas Educação).
3. Clique em **Convidar**.

**[PRINT: p7-convidar.png | Janela Convidar usuário preenchida; o e-mail está coberto depois do @]**

4. Abre a janela "Usuário criado. Senha temporária, válida por 24 horas e para uma única entrada (repasse por um canal seguro — não há envio de e-mail nesta fase):", seguida da senha. Ela aparece **uma vez**. Copie, entregue à pessoa por um meio seguro e clique em **Concluir**. Esta janela não tem imagem, para não mostrar senha.
5. Na lista, a linha da pessoa mostra **Convite pendente** (sem imagem). No primeiro acesso, ela troca a senha temporária por uma própria.

### Passo 3: conferir o funil {#pi-funil}

1. Em **Administração**, clique em **Comercial e Cadastros** e na aba **Pipelines e etapas**.
2. No funil que tem o selo **Padrão** (no caso, **Vendas Diretas**), clique em **Editar etapas**.
3. O botão passa a **Ocultar etapas**. As etapas aparecem com **Editar**, **Desativar**, **Excluir** e setas, e no fim há o botão **+ Etapa**.

**[PRINT: p7-etapas.png | Etapas do funil com os botões Ocultar etapas e + Etapa]**

4. Leia as etapas. No caso, as sete servem: não mude nada e clique em **Ocultar etapas**. Se faltar uma, clique em **+ Etapa**, preencha a janela **Nova etapa** e clique em **Criar etapa**. Mudar o funil vale para todos.

### Passo 4: verticais {#pi-verticais}

Vertical é o ramo de atividade do cliente.

1. Em **Administração**, **Comercial e Cadastros**, clique na aba **Verticais**.
2. O quadro **Verticais** lista as que existem. Ao lado, o quadro de subverticais mostra as da vertical selecionada. Na imagem há só **Infraestrutura**, sem subverticais.

**[PRINT: p7-verticais.png | Aba Verticais com a vertical Infraestrutura e os campos Nova vertical e Nova subvertical]**

3. Para criar uma vertical (no caso, **Educação**, que não aparece na imagem), escreva o nome no campo **Nova vertical** e clique em **Adicionar**. O botão fica apagado enquanto o campo está vazio. Quando a vertical é criada, o campo esvazia.
4. Clique na vertical nova, na lista. O quadro ao lado passa a ser o das subverticais dela.
5. Escreva **Escolas particulares** no campo **Nova subvertical** e clique em **Adicionar**.

Vertical e subvertical aparecem nos campos **Vertical** e **Subvertical** da oportunidade.

<!-- modo:com-cmpcp -->
> **Atenção:** sem pelo menos uma vertical ativa, nada é enviado ao CMPCP.
<!-- /modo -->

### Passo 5: limite de desconto {#pi-desconto}

1. Em **Administração**, **Comercial e Cadastros**, clique na aba **Regras comerciais**.
2. Confira **Limite de desconto sem aprovação (%)** (1), à esquerda. De fábrica é **15**. No caso, fica 15.
3. Confira **Permitir aprovação de desconto acima do teto** (2), no meio. Deixe ligada (com o visto). Desligada, a fila de aprovação só permite rejeitar: nenhum desconto acima do limite é aprovado, nem pelo Administrador.
4. Há uma terceira opção, **Permitir que quem solicitou a aprovação decida a própria**, à direita. De fábrica vem desligada (círculo vazio): quem pede nunca aprova o próprio pedido. No caso, fica desligada.
5. Se mudou algo, clique em **Salvar**. Aparece **Salvo.**

**[PRINT: p7-desconto.png | Limite de desconto, opções de aprovação e escada de alçadas]**

A **Escada de alçadas** mostra quem decide cada faixa:

| Desconto | Quem decide | Prazo |
| --- | --- | --- |
| até 15% | ninguém, sai direto | não há |
| acima de 15% até 30% | o gestor direto do vendedor | 24 horas |
| acima de 30% até 50% | o gestor direto, se o perfil dele tiver a alçada de exceção (de fábrica, o Diretor Comercial); o Administrador sempre pode | 48 horas |
| acima de 50% | ninguém: o envio da proposta é recusado | não há |

### Passo 6: criar uma automação {#pi-automacao}

No caso: todo lead novo vira uma tarefa de primeiro contato.

1. Em **Administração**, **Comercial e Cadastros**, clique na aba **Automações** e no botão **Nova regra**.
2. No alto da janela ficam os modelos prontos.

**[PRINT: p7-automacao-modelos.png | Janela Nova regra recém-aberta, com os modelos prontos]**

3. Escolha o modelo **Lead novo: fazer o primeiro contato**. O nome da regra vem preenchido com esse título.

**[PRINT: p7-automacao-nome.png | Modelo escolhido: nome da regra e quadro Quando preenchidos]**

4. Role a janela até o fim. Confira a ação **Criar tarefa**, o título **Fazer o primeiro contato** e a prioridade **Alta**. A tarefa vai ao responsável pelo lead.
5. **Regra ativa** fica no fim da janela e já vem com o visto. Deixe assim para a regra funcionar e clique em **Salvar**.

**[PRINT: p7-automacao.png | Fim da janela Nova regra, com Regra ativa e Salvar]**

6. A lista abre filtrada em **Empresa**. Em **Entidade**, escolha **Lead**. A regra aparece com o gatilho **Registro criado**, a ação **Criar tarefa** e o **Status**. Se você seguiu o item 5, o esperado é **ligada**. Na imagem está **desligada**: se a sua aparecer assim, clique em **Editar**, marque **Regra ativa** e clique em **Salvar**.

**[PRINT: p7-automacao-salva.png | Lista de regras de Lead, com os botões Histórico, Editar e Excluir]**

**Prove que funciona.** Com a regra ligada, abra o menu **Relacionamentos**, clique em **Leads** e em **+ Lead** e cadastre um lead. Depois volte à aba **Automações**, escolha a entidade **Lead** e clique em **Histórico**. A execução deve aparecer como **concluído**. Se for **falhou**, a coluna **Erro** diz o motivo. Feita a prova, clique em **Concluir** na tarefa criada, na tela de tarefas, e em **Arquivar** no lead de teste, na coluna **Arquivamento** da lista de **Leads**.

Com a regra desligada, o Histórico fica vazio, como na imagem.

**[PRINT: p7-automacao-historico.png | Histórico sem nenhuma execução, com a regra desligada]**

### Passo 7: limite de IA {#pi-ia}

1. Em **Administração**, na coluna da esquerda, clique em **Consumo de IA**.
2. No quadro **Análise automática de empresas**, clique em **Editar limite**. O valor de fábrica é **20** análises por usuário a cada 24 horas.

**[PRINT: p7-consumo-ia.png | Tela Consumo de IA, com o botão Editar limite]**

3. Na janela **Limite de análises automáticas por usuário**, informe **5** e clique em **Salvar limite**. O máximo é 1000. O quadro passa a mostrar **5 por usuário a cada 24 horas**.

**[PRINT: p7-limite-ia.png | Janela do limite de análises automáticas preenchida]**

Passado o limite, a empresa é criada do mesmo jeito; a análise sai pelo botão da própria empresa. O número 0 desliga a análise automática. O valor máximo de gasto em dinheiro se define no botão **Editar orçamento**.

> **Limitação:** o consumo vem do CMSaaS. Quando ele não responde ou recusa a consulta, uma faixa vermelha diz o que houve, o valor faturado vira um travessão e o orçamento mostra "consumo não lido do CMSaaS". Nas imagens, o CMSaaS recusou a consulta da instalação de exemplo. Leia como "sem dado", não como "nada gasto".

### Decisões neste processo {#pi-decisoes}

- **A pessoa não entrou em 24 horas?** Na linha dela, clique em **⋯** e em **Redefinir senha**.
- **A tarefa da automação foi parar em outra pessoa?** Se o registro não tem responsável ativo, a tarefa vai a quem criou o registro e, depois, ao administrador ativo mais antigo. Abra a tarefa e troque o responsável se precisar.
- **Quer testar sem criar nada?** Na própria regra, escolha um registro em **Testar com um registro** e clique em **Testar**. O teste não executa a ação.

## Processo: atender um pedido de titular (LGPD) {#p-titular}

**Quando acontece:** uma pessoa pede para ser esquecida, ou pede os dados que a empresa tem sobre ela.

**Quem participa:** quem recebe o pedido e o Administrador da Organização (Marcos).

**Precisa estar pronto:** a identidade de quem pede conferida. O CMCRM não confere isso.

**Resultado:** pedido registrado com data e autor, dado pessoal apagado ou ocultado, e a trilha mostrando que foi feito.

**O caminho:**

1. Registrar o pedido.
2. Executar.
3. Conferir.
4. Se o pedido for de acesso, exportar e separar.

No caso, Otávio Brandão, antigo comprador do Colégio Horizonte Azul, pede para ser esquecido.

### Passo 1: registrar {#pt-registrar}

Para repetir o caso numa instalação de teste, cadastre o titular antes. Ele não vem pronto. Em **Empresas**, abra **Colégio Horizonte Azul** (do processo 1 do manual do usuário), aba **Pessoas**, clique em **+ Pessoa** e informe: **Nome** Otávio Brandão; **Telefone** (11) 5550-0177; **Cargo** Comprador.

1. Abra **Privacidade e Retenção**, aba **Dados e retenção**, e escolha **Pedidos de titular**.
2. Clique em **Registrar pedido de titular**.

**[PRINT: p8-pedidos.png | Pedidos de titular ainda sem nenhum registro]**

3. Em **Tipo de pedido**, escolha **Esquecimento (anonimizar)**.
4. Em **Buscar pessoa**, escreva "Otávio", clique em **Buscar** e confira o **Titular**.
5. Em **Observações**, escreva como o pedido chegou e como a identidade foi conferida. No caso: "Pedido recebido por e-mail; identidade conferida por documento."
6. Em **Responsável (opcional)**, escolha quem vai atender. No caso, **Marcos**. Dá para definir ou trocar depois, na coluna **Responsável** da lista; a troca fica na trilha.
7. Clique em **Registrar pedido**.

**[PRINT: p8-pedido-preenchido.png | Pedido de esquecimento preenchido]**

Registrar não apaga nada.

### Passo 2: executar {#pt-executar}

1. Confira o nome na linha e clique em **Executar (irreversível)**.
2. Leia o que será eliminado, o que será anonimizado e o que fica guardado, e por quê.
3. Confirme quem é. Quem entra com senha do CMCRM digita a senha. Quem entra pelo CMIaM precisa ter entrado há menos de 10 minutos.
4. Clique em **Eliminar e anonimizar (irreversível)**.

<!-- IMAGEM: **[PRINT: p8-previa-eliminacao.png | O que será eliminado e anonimizado]** · tela: janela aberta por Executar (irreversível); pessoa: Marcos; estado: prévia do titular Otávio, senha em branco, botão Eliminar e anonimizar marcado -->

**[PRINT: p8-pedido-pendente.png | Pedido pendente com o botão Executar]**

> **Atenção:** não há como desfazer. Leia a prévia antes de confirmar. Com muito histórico pode levar minutos; deixe a janela aberta e, se o pedido continuar pendente, execute de novo.

O pedido fica **Concluído** e o nome do titular vira **[removido]**.

**[PRINT: p8-concluido.png | Pedido concluído sem o nome do titular]**

**O que o CMCRM faz:** tira os dados pessoais da pessoa (identificação, contatos, cargo, departamento, anotações e campos criados pela empresa), apaga as comunicações dela e a tira das listas. Os negócios, valores e etapas continuam.

### Passo 3: conferir {#pt-conferir}

1. Em **Pessoas**, busque o nome. Nada aparece.

**[PRINT: p8-sumiu-da-lista.png | Busca por Otávio sem resultado]**

2. Em **Auditoria e Diagnóstico**, **Trilha de auditoria**, há a linha **Eliminação de titular (LGPD)**. A tela abre mostrando só o que foi **Feito por pessoas**; para ver o que o sistema fez sozinho, troque para **Feito pelo sistema** ou **Tudo**. Os registros antigos continuam, com o que era pessoal mostrado como **[oculto]**.

**[PRINT: p8-trilha.png | Trilha de auditoria com a eliminação e dados ocultos]**

### Se o pedido for de acesso ou portabilidade {#pt-acesso}

1. Registre o pedido com o tipo correspondente.
2. Na aba **Exportação**, clique em **Exportar dados da organização** e confirme em **Preparar arquivo**. O arquivo é preparado em segundo plano; quando o sino avisar, volte à aba e clique em **Baixar arquivo** (disponível por 24 horas). Ele leva **todos** os dados da empresa, inclusive dados pessoais, sem as senhas das integrações.

**[PRINT: p8-exportacao.png | Aba Exportação com o botão marcado]**

3. Separe só o que é da pessoa antes de entregar. Nunca mande o arquivo inteiro.

Para concluir um pedido de acesso ou portabilidade, em **Pedidos de titular** clique em **Atender**: clique em **1. Preparar o arquivo**, baixe e confira o conteúdo, entregue, preencha **Entregue por** e **Resposta dada ao titular** e clique em **Registrar entrega e concluir**. O prazo é de 15 dias.

Quando o pré-vendas elimina uma pessoa, o pedido aparece em **Pedidos de titular** com a data, a quantidade de mensagens e os negócios. Escolha **Trocar o nome**, **Trocar o nome e retirar o texto** ou **Manter, com motivo**. Nada muda antes disso, e o nome escrito dentro do texto pode continuar.

### E o prazo de guarda {#pt-retencao}

Na aba **Retenção**, cada tipo de dado tem um prazo. Nenhum vem ligado.

1. Em **Comunicações**, escreva 730 e clique em **Salvar prazo** (1). A janela diz quantos registros passariam a sair; confirme. Com a política desligada, salvar não apaga nada.
2. **Ativar** (2) mostra quantos registros passam a sair, a partir de que data, e pede confirmação. Para voltar atrás, clique em **Desligar**; o que já foi apagado não volta.

No caso o prazo não é ativado: a imagem só mostra onde fica o botão.

**[PRINT: p8-retencao.png | Prazo de comunicações com Salvar prazo e Ativar]**

Ligado, uma vez por dia o que passou do prazo é apagado em definitivo. A trilha de auditoria não é apagada. Confira o prazo com o responsável jurídico antes de ativar.

### Se o pedido não couber {#pt-recusar}

Enquanto está pendente, o pedido pode ser encerrado em **Recusar**.

## Referência: como fazer cada tarefa {#tarefas}

<!-- capitulo: Instalar e entrar -->

## Como faço para instalar o CMCRM pela primeira vez? {#instalacao}

**Para que serve:** criar a empresa e o primeiro administrador numa instalação nova.

**Quem pode:** quem está instalando. A tela só aparece enquanto não existe empresa cadastrada.

1. Abra o endereço do CMCRM. Na tela **Bem-vindo ao CMCRM**, clique em **Começar** e siga os **Próximos passos**.
2. Em **Crie o administrador da instalação**, preencha **Nome completo**, **E-mail** e **Senha**, e repita a senha em **Confirmar**.
3. Em **Dados da organização**, preencha o nome de exibição, a razão social e o CNPJ.
4. Em **Crie as equipes iniciais**, dê nome às equipes. Use **+ Equipe** para mais uma.
5. Clique em **Concluir instalação**.

**Depois:** entre com o e-mail e a senha do administrador e siga [O primeiro dia](#primeiro-dia).

<!-- capitulo: Pessoas e acesso -->

## Como faço para cadastrar um usuário? {#tela-usuarios}

**Para que serve:** dar acesso a uma pessoa nova.

**Quem pode:** o Administrador da Organização.

1. Clique em **Administração**.
2. Abra **Usuários e Acessos**. A tela se chama **Usuários e equipes**.
3. Clique em **Convidar usuário**.
4. Preencha o **Nome** e o **E-mail**. Exemplo: "Maria Exemplo" e "maria@exemplo.com.br".
5. Escolha o **Perfil de acesso**. Ele define o que a pessoa pode ver e fazer.
6. Se quiser, escolha a **Equipe**.
7. Clique em **Convidar**.
8. Copie a senha temporária e entregue à pessoa por um meio seguro.
9. Clique em **Concluir**.

**[PRINT: admin-convidar.png | Janela Convidar usuário]**
<!-- VIDEO: admin-convidar.mp4 | convidar uma pessoa, sem mostrar a senha -->

**Depois:** a pessoa entra com a senha temporária e cria a própria senha no primeiro acesso.

**Como desfazer:** desative ou remova o usuário (veja abaixo).

**O que pode dar errado:**

- A senha temporária vale 24 horas e uma única entrada. O CMCRM não a envia por e-mail. Se vencer, use **Redefinir senha**.
- A tela diz que usuários são geridos no CMIaM. O botão **Convidar usuário** não aparece. Cadastre a pessoa no CMIaM, pelo botão **Abrir o CMIaM**.

## Como faço para mudar o perfil ou a equipe de alguém? {#mudar-acesso}

**Para que serve:** mudar o que a pessoa vê e faz.

**Quem pode:** o Administrador da Organização.

1. Em **Usuários e Acessos**, ache a pessoa.
2. Clique em **Editar acesso**.
3. Escolha o **Perfil de acesso** e a **Equipe**.
4. Clique em **Salvar**.

**Depois:** a pessoa passa a ter as permissões do novo perfil.

**Como desfazer:** repita os passos com o perfil e a equipe anteriores.

**O que pode dar errado:** com o CMIaM, o botão não aparece. Mude no CMIaM.

## Como faço para tornar alguém administrador? {#promover}

**Quem pode:** o Administrador da Organização.

1. Na linha da pessoa, clique em **⋯**.
2. Clique em **Promover a Administrador**, ou em **Rebaixar a membro**.
3. Leia o aviso e confirme.

**Depois:** o administrador passa a ter acesso total, sem limite de perfil. Ao ser rebaixado, volta a valer o perfil dele.

**Como desfazer:** faça a ação contrária.

**O que pode dar errado:**

- Você não rebaixa a si mesmo. Peça a outro administrador.
- A empresa não pode ficar sem nenhum administrador ativo.
- A conta marcada como **E-mail mestre** não pode ser rebaixada antes de outra ser escolhida.

## Como faço para escolher o e-mail mestre? {#email-mestre}

**Para que serve:** marcar a conta principal da empresa. Com o CMIaM fora do ar, a tela de entrada pede o e-mail e a senha dessa conta.

**Quem pode:** o Administrador da Organização.

1. Na linha da pessoa, clique em **⋯**.
2. Clique em **Definir como e-mail mestre**. A troca é imediata.

**Como desfazer:** defina a conta anterior como mestre de novo.

**O que pode dar errado:** a conta precisa estar ativa.

## Como faço para redefinir a senha de alguém? {#redefinir-senha}

**Quem pode:** o Administrador da Organização.

1. Na linha da pessoa, clique em **⋯** e em **Redefinir senha**.
2. Clique em **Gerar senha temporária**.
3. Copie a senha e entregue por um meio seguro. Ela aparece uma única vez.
4. Clique em **Fechar**.

**Depois:** a senha antiga deixa de valer e as sessões abertas caem. A pessoa escolhe outra senha ao entrar.

**Como desfazer:** não há. Gere outra, se precisar.

**O que pode dar errado:** a senha temporária vale 24 horas e uma única entrada.

**Sem senha provisória:** com o e-mail configurado, a própria pessoa usa **Esqueci minha senha** na tela de entrada. Para quem ainda não entrou, clique em **⋯** e em **Enviar convite por e-mail**.

## Como faço para desligar uma pessoa e passar a carteira dela? {#desativar}

**Para que serve:** bloquear o acesso de quem saiu, sem perder o histórico.

**Quem pode:** o Administrador da Organização.

1. Na linha da pessoa, clique em **⋯** e em **Desativar**.
2. Em **Transferir a carteira para**, escolha quem assume. Ou deixe **Manter como está (transferir depois)**.
3. Se quiser, escreva o **Motivo (opcional)**.
4. Clique em **Desativar usuário**.

**[PRINT: admin-desativar.png | Janela para desativar um usuário e transferir a carteira]**
<!-- VIDEO: admin-desativar.mp4 | desligar uma pessoa e passar a carteira -->

**Depois:** o acesso é bloqueado na hora. A carteira vai para a pessoa escolhida. O motivo fica na trilha de auditoria.

**Como desfazer:** marque **Mostrar inativos**, ache a pessoa, clique em **⋯** e em **Reativar**. A carteira transferida não volta sozinha.

**O que pode dar errado:**

- Você não desativa a si mesmo.
- A empresa não pode ficar sem administrador ativo.
- A conta ligada ao CMIaM não se desativa aqui. Use **Abrir o CMIaM**.

## Como faço para remover um usuário de vez? {#remover}

**Para que serve:** apagar os dados pessoais de quem saiu.

**Quem pode:** o Administrador da Organização.

> **Atenção:** não tem volta. Se a pessoa pode voltar, use **Desativar**.

1. Na linha da pessoa, clique em **⋯** e em **Remover**.
2. Escolha em **Transferir a carteira para** quem assume.
3. Digite **REMOVER** para confirmar.
4. Clique em **Remover em definitivo**.

**Depois:** a conta é apagada e os dados pessoais são trocados por marcadores. O histórico de quem fez o quê continua.

**Como desfazer:** não há. Para a pessoa voltar, convide de novo.

**O que pode dar errado:** você não remove a si mesmo, nem o último administrador.

## Como faço para criar e organizar equipes? {#equipes}

**Para que serve:** agrupar vendedores e dizer quem é o gestor deles.

**Quem pode:** o Administrador da Organização.

1. Em **Usuários e Acessos**, abra a aba **Equipes**.
2. Clique em **Nova equipe**, escreva o **Nome** e clique em **Criar equipe**.
3. Na equipe, clique em **Editar**.
4. Na aba **Dados**, escolha o **Gestor** e clique em **Salvar equipe**.
5. Na aba **Membros**, escolha a pessoa e clique em **Adicionar**. Para tirar, use **Remover da equipe**.

**Depois:** o gestor decide os descontos da equipe e os pedidos de cancelamento ao pré-vendas.

**Como desfazer:** troque o gestor ou os membros. A equipe pode ser desativada e reativada. **Remover** apaga a equipe e só funciona sem membros ativos.

**O que pode dar errado:** equipe sem gestor não tem quem aprove o desconto. O administrador ainda consegue decidir. Com o CMIaM, esta aba é só consulta.

## Como faço para ajustar um perfil de acesso? {#perfis}

**Para que serve:** definir o que cada tipo de usuário pode fazer.

**Quem pode:** o Administrador da Organização.

1. Em **Usuários e Acessos**, abra a aba **Perfis de acesso**.
2. Clique no perfil, ou em **+ Novo perfil**.
3. Para mudar, clique em **Editar permissões**, marque o que o perfil pode fazer e clique em **Salvar permissões**.
4. Para criar, preencha o **Nome**, marque as permissões e clique em **Criar perfil**.

| Permissão | O que libera |
| --- | --- |
| Criar e editar dados comerciais | Cadastrar e mudar empresas, pessoas, leads e oportunidades |
| Atender a fila de contas sem responsável | Dar responsável a quem não tem |
| Trocar o responsável de uma conta | Mudar quem cuida da conta |
| Ver relatórios e analytics | Abrir os relatórios |
| Definir metas de venda | Criar e remover metas da empresa, equipes e vendedores |
| Decidir aprovações | Aprovar ou rejeitar pedidos |
| Decidir aprovações de exceção | Aprovar as faixas de desconto mais altas |
| Governar a IA | Ver e ajustar as telas de IA |

**Depois:** vale para todas as pessoas com o perfil.

**Como desfazer:** edite de novo. Um perfil criado por você pode ser excluído em **Remover perfil**. Os perfis que vêm prontos não podem ser excluídos.

**O que pode dar errado:** um perfil novo não nasce com as permissões de dar ou trocar responsável. Marque-as se precisar. **Executivo Comercial** e **Visualizador** veem só os próprios registros.

## Como faço para definir a regra de senha? {#politica-de-senha}

**Quem pode:** o Administrador da Organização.

1. Em **Usuários e Acessos**, abra a aba **Política de senha**.
2. Ajuste o **Comprimento mínimo**, o **Histórico de reuso** e a **Validade (dias)**. O número 0 desliga.
3. Em **Exigir na composição**, marque o que a senha precisa ter.
4. Clique em **Salvar política**.

**Depois:** vale para toda senha nova, inclusive a temporária.

**Como desfazer:** volte os valores e salve.

**O que pode dar errado:** com o CMIaM, a aba é só de leitura. Vale a regra de lá. As contas sem vínculo seguem os valores mostrados.

## Como faço para trabalhar com o CMIaM? {#cmiam}

**O que passa para o CMIaM:** contas, senhas, equipes e perfis. Para abrir, clique em **Usuários e Acessos (CMIaM)**, em **Abrir o CMIaM** ou em **Abrir a ficha** da pessoa.

**O que continua aqui:** todas as configurações de vendas deste manual.

**Como a pessoa entra:** pelo botão **Entrar pelo CMIaM**.

**Como acompanhar:** a lista de usuários mostra o último acesso, o segundo fator e a origem da conta. **Sem vínculo com o CMIaM** marca a conta que só existe aqui. Ela ainda pode ser promovida, desativada ou removida aqui.

**Desligamento:** desligue a pessoa no CMIaM. O acesso ao CMCRM cai e a conta fica inativa. Se ela for reativada lá, volta a ficar ativa aqui.

**CMIaM fora do ar:** a tela de entrada avisa e muda o que pede. Siga o que ela mostrar: conta mestre, código de contingência ou janela de emergência. A janela de emergência é aberta por quem cuida do servidor.

**O que pode dar errado:** aparece "Não foi possível entrar pelo CMIaM. Tente de novo." Confira se você abriu o CMCRM pelo endereço oficial da empresa e tente outra vez. Se continuar, chame o suporte.

<!-- capitulo: Empresa, funil e cadastros -->

## Como faço para mudar o nome da empresa? {#dados-e-branding}

**Quem pode:** o Administrador da Organização.

1. Abra **Visão Geral** e a aba **Dados e branding**.
2. Mude o **Nome da organização** e clique em **Salvar nome**.

**Testar a IA:** na mesma aba, o quadro **Governança de IA (CMSaaS)** mostra o uso do ciclo. O botão **Testar chamada de IA governada** faz uma chamada de verdade, que conta no consumo.

**Como desfazer:** grave o nome anterior.

Logo, plano e contrato não se mudam aqui: ficam em **Subscrição**.

## Como faço para criar e ajustar o funil de vendas? {#funil}

**Para que serve:** definir as etapas por onde a venda passa.

**Quem pode:** o Administrador da Organização.

1. Abra **Comercial e Cadastros** e a aba **Pipelines e etapas**.
2. Para um funil novo, clique em **+ Pipeline**, escreva o **Nome** e clique em **Criar pipeline**.
3. Clique em **Editar etapas**.
4. Para uma etapa nova, clique em **+ Etapa**. Preencha o **Nome**, o **Tipo** (**Aberta**, **Ganha** ou **Perdida**) e a **Probabilidade sugerida (%)**. Clique em **Criar etapa**.
5. Use **↑** e **↓** para mudar a ordem.
6. Use **Editar** para mudar uma etapa e **Desativar** para tirá-la de uso.
7. Na lista de funis, escolha o tipo de negócio que o funil recebe (**Recebe: ...**).
8. Para o funil principal, clique em **Tornar padrão**.

<!-- IMAGEM: admin-etapas.png | funil com as etapas abertas -->
<!-- VIDEO: admin-funil.mp4 | criar um funil e suas etapas -->

**Depois:** o funil marcado **Padrão** aparece no quadro de Oportunidades e recebe as oportunidades novas. A mudança vale para todos.

**Como desfazer:** renomeie, reordene ou clique em **Ativar** na etapa desativada. Marque outro funil como padrão.

**O que pode dar errado:**

- Dois funis não podem receber o mesmo tipo de negócio. Tire o tipo do outro primeiro.
- Duas etapas do mesmo funil não podem ter o mesmo nome.

## Como faço para cadastrar verticais e subverticais? {#verticais}

**Para que serve:** classificar os negócios pelo ramo.

**Quem pode:** o Administrador da Organização.

1. Abra **Comercial e Cadastros** e a aba **Verticais**.
2. Escreva o nome da vertical e clique em **Adicionar**.
3. Clique na vertical e adicione as subverticais.
4. Use **↑** e **↓** para a ordem.

**[PRINT: admin-verticais.png | Tela de verticais e subverticais]**

**Depois:** as opções aparecem nos campos **Vertical** e **Subvertical** da oportunidade.

**Como desfazer:** **Renomear**, **Desativar** e **Reativar** valem a qualquer tempo. O **×** exclui só o item nunca usado.

**O que pode dar errado:** em **Textos antigos sem ligação**, escolha a vertical de cada texto e clique em **Ligar**. O que você não ligar fica como "Sem vertical".

<!-- modo:com-cmpcp -->
> **Atenção:** sem pelo menos uma vertical ativa, nada é enviado ao pré-vendas. A lista segue para o pré-vendas sozinha.
<!-- /modo -->

## Como faço para definir o limite de desconto? {#desconto}

**Para que serve:** dizer até quanto o vendedor dá de desconto sem pedir aprovação.

**Quem pode:** o Administrador da Organização.

1. Abra **Comercial e Cadastros** e a aba **Regras comerciais**.
2. Preencha **Limite de desconto sem aprovação (%)**.
3. Marque ou não **Permitir aprovação de desconto acima do teto**. Desligado, a fila só permite rejeitar.
4. Marque ou não **Permitir que quem solicitou a aprovação decida a própria**. Desligado é o padrão.
5. Clique em **Salvar**.

<!-- IMAGEM: admin-regras.png | limite de desconto e escada de alçadas -->

**Depois:** desconto acima do limite vai para **Aprovações**. Quem decide é o gestor direto do vendedor, ou o administrador. A **Escada de alçadas** mostra as faixas e os prazos.

**Como desfazer:** volte o valor e salve.

**O que pode dar errado:**

- Para mudar as faixas, clique em **Editar alçadas**, ajuste e clique em **Salvar alçadas**. Cada faixa começa onde a anterior termina.
- Um desconto acima da última faixa é recusado no envio da proposta.
- Vendedor sem equipe ou equipe sem gestor: só o administrador decide.

## Como faço para criar um campo novo nos cadastros? {#campos}

**Para que serve:** guardar uma informação que o cadastro não tem.

**Quem pode:** o Administrador da Organização.

1. Abra **Comercial e Cadastros** e a aba **Campos personalizados**.
2. Em **Entidade**, escolha **Empresa**, **Pessoa**, **Lead** ou **Oportunidade**.
3. Clique em **Novo campo**.
4. Escolha o **Tipo**: **Texto**, **Número**, **Data**, **Sim/Não** ou **Seleção única**.
5. Escreva o **Rótulo**, que aparece na tela.
6. Escreva a **Chave**: só letras minúsculas, números e sublinhado, começando por letra. Exemplo: "data_renovacao".
7. Em **Seleção única**, escreva uma opção por linha.
8. Marque **Obrigatório**, se for o caso.
9. Em **Onde aparece**, escolha formulário, detalhe, coluna ou filtro.
10. Clique em **Salvar**.

**[PRINT: admin-campo.png | Janela de novo campo]**

**Depois:** o campo aparece para todos nos lugares marcados. Campo obrigatório precisa ser preenchido para salvar o cadastro.

**Como desfazer:** **Editar** ou **Excluir**. Ao excluir, o valor já gravado é preservado.

**O que pode dar errado:** "campo obrigatório" ao salvar um cadastro: preencha o campo ou desmarque **Obrigatório**.

## Como faço para criar uma automação? {#automacoes}

**Para que serve:** o CMCRM agir sozinho. A regra se lê assim: **Quando** algo acontece, **Se** for o caso, **Então** faça.

**Quem pode:** o Administrador da Organização.

1. Abra **Comercial e Cadastros** e a aba **Automações**.
2. Escolha a **Entidade** e clique em **Nova regra**.
3. Se quiser, escolha um modelo pronto. Ele substitui o que já estava montado.
4. Escreva o **Nome da regra**.
5. Em **Quando**, escolha o **Registro** e o **Acontecimento**: **for cadastrado**, **mudar de etapa**, **tiver um campo alterado** ou **chegar a data**.
6. Em **Se**, use **Condição** e **Grupo**. Sem condição, a regra vale sempre.
7. Em **Então**, escolha **O que fazer** (tabela abaixo).
8. Clique em **Testar** para experimentar com um registro. O teste não executa nada.
9. Confira **Regra ativa** e clique em **Salvar**.

| Ação | O que faz |
| --- | --- |
| Criar tarefa | Cria uma tarefa para o responsável pelo registro |
| Avisar no sistema | Manda um aviso ao sino dos administradores ou de uma pessoa |
| Preencher campo personalizado | Grava um valor num campo seu. Sem valor, limpa o campo |
| Enviar e-mail | Envia pela conexão de e-mail da empresa |
| Chamar webhook | Avisa outro sistema por um endereço de internet |

<!-- IMAGEM: admin-automacao.png | regra montada com Quando, Se e Então -->
<!-- VIDEO: admin-automacao.mp4 | montar a regra Renovação chegando -->

**Depois:** a regra passa a valer para toda a empresa.

**Como desfazer:** **Editar**, desmarque **Regra ativa**, ou **Excluir**. Excluir guarda o histórico. O que a regra já criou continua existindo.

**O que pode dar errado:**

- Abra **Histórico** na regra para ver o que rodou e o erro de cada vez.
- Tarefa sem responsável: o registro não tem dono e não há administrador para receber. Abra a tarefa e escolha alguém.
- **chegar a data** é conferido de hora em hora, com no máximo 50 registros por regra por hora. Uma regra nova não alcança o que venceu antes de hoje.
- **Enviar e-mail** precisa do e-mail da empresa conectado.
- **Chamar webhook** recusa endereço de rede interna.

## Como faço para juntar cadastros repetidos? {#duplicatas}

**Para que serve:** unir duas empresas ou pessoas cadastradas duas vezes.

**Quem pode:** o Administrador da Organização.

1. Abra **Comercial e Cadastros** e a aba **Duplicatas**.
2. Escolha **Empresas** ou **Pessoas**.
3. Clique em **Comparar**.
4. Escolha quem fica. Para inverter, use **Usar esta como vencedora**.
5. Leia o que vai mudar e o que vai ser transferido.
6. Clique em **Confirmar mesclagem**.

**[PRINT: admin-duplicatas.png | Comparação de duas empresas fictícias]**
<!-- VIDEO: admin-duplicatas.mp4 | juntar e desfazer -->

**Depois:** os vínculos passam para o registro que fica. O outro é apagado.

**Como desfazer:** clique em **Desfazer** no aviso que aparece na hora, ou depois, em **Mesclagens recentes**, na mesma aba.

**O que pode dar errado:** nomes parecidos podem ser empresas diferentes. Confira o CNPJ.

## Como faço para cadastrar produtos, criar metas e importar empresas? {#cadastros}

São tarefas do dia a dia. O passo a passo está no manual do usuário:

- [Cuidar do catálogo de produtos](MANUAL_DO_USUARIO.md#catalogo)
- [Criar uma meta](MANUAL_DO_USUARIO.md#metas)
- [Importar várias empresas](MANUAL_DO_USUARIO.md#importar)

## Como faço para exportar os dados? {#exportar}

**Só pessoas ou leads:** veja [Exportar contatos ou leads](MANUAL_DO_USUARIO.md#exportar). Para ter **tudo da empresa**, siga os passos abaixo.

**Quem pode:** o Administrador da Organização.

1. Abra **Privacidade e Retenção** e a aba **Dados e retenção**.
2. Abra **Exportação**.
3. Clique em **Exportar dados da organização**.

**Depois:** baixa um arquivo com os dados, a contagem por tabela e um código para conferir se o arquivo está íntegro. Senhas e acessos de e-mail e agenda ficam de fora.

> **Atenção:** o arquivo tem dados pessoais. Guarde em lugar seguro e apague quando não precisar.

<!-- capitulo: Integrações -->

## Como faço para configurar o e-mail da empresa? {#email}

**Para que serve:** o CMCRM enviar avisos, resumo diário, automações, convite e recuperação de senha.

**Quem pode:** o Administrador da Organização.

> **Limitação:** o CMCRM não lê caixas de e-mail. As conversas antigas continuam guardadas.

1. Abra **Integrações e APIs**, aba **Integrações**, e escolha **E-mail**.
2. Em **Servidor de envio de e-mail**, clique em **Configurar**.
3. Preencha o servidor, a porta, o usuário e a senha.
4. Salve e clique em **Enviar teste**. A mensagem chega no seu e-mail.

<!-- IMAGEM: admin-email.png | janela do servidor de envio, sem senha -->

**Depois:** os envios do CMCRM saem por esse servidor.

**Como desfazer:** **Remover**. Os envios param e a tela de entrada deixa de oferecer a recuperação por e-mail. **Trocar** altera os dados.

**O que pode dar errado:** o teste falha: confira servidor, porta, usuário e senha. O servidor precisa ter endereço público.

## Como faço para ligar a agenda? {#agenda}

**Quem pode:** o Administrador da Organização.

1. Em **Integrações**, abra **Calendário**.
2. Se a empresa conectou Google Workspace ou Microsoft 365, a agenda já vem junto.
3. Com conta Google comum, clique em **Conectar** em **Google Calendar** e autorize.

**Como desfazer:** **Desconectar**.

Cada pessoa liga a própria agenda em **Minha conta**.

<!-- modo:com-cmpcp -->
## Como faço para conferir a ligação com o pré-vendas (CMPCP)? {#presales}

**Para que serve:** ver se o CMCRM e o sistema de pré-vendas (CMPCP) estão ligados.

**Quem pode:** o Administrador da Organização.

1. Em **Integrações**, abra **CMPCP**.
2. Veja se está **Integrado** e a **Última verificação**.
3. Clique em **Verificar agora**.
4. Em **Outras integrações**, no cartão **CMPCP Compliance Platform**, marque **Habilitar (libera o item de menu Propostas)** e clique em **Salvar**.

<!-- IMAGEM: admin-presales.png | estado da integração -->

**Depois:** com a ligação ativa, o negócio pode ser enviado ao pré-vendas. **Habilitar** libera o menu **Propostas**.

**Como desfazer:** desmarque e salve. A ligação entre os dois sistemas é feita no CMSaaS, o painel da CloudMountain. Não se desfaz aqui.

**O que pode dar errado:** **Não integrado**: peça a ligação à CloudMountain. O aviso de ambientes cruzados mostra que um sistema de teste foi ligado a um de uso real. Em **Somente Leitura** a ligação continua. Em **Bloqueio Total** ela cai.
<!-- /modo -->

<!-- modo:sem-cmpcp -->
## Como faço para saber se o pré-vendas (CMPCP) está ligado? {#presales}

Sua instalação não está ligada ao sistema de pré-vendas. O menu não mostra envio ao pré-vendas. A ligação é contratada e feita no CMSaaS, o painel da CloudMountain. A aba **CMPCP** em **Integrações** mostra o estado.
<!-- /modo -->

## Como faço para ligar o CMPEX? {#cmpex}

**Para que serve:** avisar o CMPEX, o sistema de execução de obras, sobre as vendas. Os aditivos de contrato voltam para o CMCRM.

**Quem pode:** o Administrador da Organização. Precisa da ligação entre os dois sistemas no CMSaaS.

1. Em **Integrações**, abra **Outras integrações**.
2. No cartão **CMPEX**, preencha o **Identificador do par (CMSaaS)**, informado pela CloudMountain.
3. Preencha o **Endereço do CMPEX (par)**. Use o nome completo, começando por https. Não use número de IP.
4. Se quiser, marque **Só marcar venda como ganha com proposta aceita**.
5. Marque **Habilitar esta integração** e clique em **Salvar**.

**Depois:** ganho, perda, reabertura, mudança de etapa, valor, responsável e proposta aceita seguem para o CMPEX.

**Como desfazer:** desmarque e salve.

**Desistir de um envio:** escreva o motivo, com pelo menos 10 letras, e clique em **Desistir do envio**. O CMPEX não recebe aquele aviso, os próximos da mesma venda seguem e o motivo fica na trilha.

**O que pode dar errado:**

- Sem o par, nada é enviado.
- Com o CMPEX fora do ar, os envios esperam e o CRM segue normal.
- Se o CMPEX recusar um envio, os próximos daquele negócio esperam. No cartão **Vendas a enviar ao CMPEX**, clique em **Ver motivo** e escolha **Tentar de novo** ou **Desistir…**.
- A exigência de proposta aceita só liga com o pré-vendas ativo.

## Como faço para receber reuniões do Read.ai? {#readai}

**Quem pode:** o Administrador da Organização.

1. Em **Integrações**, abra **Outras integrações**.
2. No cartão **Read.ai**, informe o **Segredo do webhook**, o mesmo cadastrado no painel do Read.ai.
3. Marque **Habilitar esta integração** e clique em **Salvar**.
4. Copie o endereço que a tela mostrar e cole no painel do Read.ai.

**Depois:** o resumo e a transcrição das reuniões chegam e são ligados à empresa e ao negócio.

**Reuniões que ficaram sem ligação:**

1. Abra a aba **Reuniões pendentes (Read.ai)**.
2. Clique em **Associar**, busque a empresa e clique em **Confirmar associação**.
3. Para uma reunião que não interessa, clique em **Descartar**.

**Como desfazer:** desmarque a integração. A associação e o descarte não têm botão de volta.

**O que pode dar errado:** sem o segredo, o que o Read.ai envia é recusado. Empresa com mais de um negócio aberto: a escolha automática do negócio é recusada.

## Como faço para buscar decisores na Econodata? {#econodata}

**Para que serve:** completar os dados das empresas e, se você ligar, trazer os contatos de quem decide.

**Quem pode:** o Administrador da Organização.

1. Em **Outras integrações**, no cartão **Econodata**, informe a **Chave de API** e salve.
2. Para trazer pessoas, vá em **Decisores (Econodata)**.
3. Leia o aviso e marque **Li o aviso e confirmo que o fornecedor foi validado**.
4. Clique em **Ligar decisores**.

**Depois:** passam a chegar nome, cargo, área e e-mail profissional. São dados pessoais. Fotos e redes sociais não vêm. A Econodata cobra por dado entregue.

**Como desfazer:** **Desligar decisores**. O que já foi importado continua.

**O que pode dar errado:** sem chave, a busca usa só a fonte pública.

<!-- capitulo: Inteligência artificial -->

## Como faço para ligar, desligar ou ajustar a IA? {#ia}

**Quem pode:** o Administrador, ou quem tem **Governar a IA**.

A IA funciona só pela plataforma da CloudMountain. Se ela parar, as funções de IA param até voltar, e o resto do CRM segue normal.

**Ligar ou desligar tudo:**

1. Abra **Agentes de IA** e a aba **Autonomia**.
2. Use a chave **IA habilitada para esta organização**.

**Um agente só:** em **Autonomia**, clique em **Desabilitar** ou **Habilitar**. Em **Agentes e skills**, veja o que cada um faz e use **Testar**.

<!-- IMAGEM: admin-ia-autonomia.png | chave geral e agentes -->

**Quanto a IA faz sozinha:** em **Aceitação por tipo de ação**, veja quantas sugestões foram aprovadas. Um tipo só é proposto para rodar sozinho com mais de 95% de aceite, em pelo menos 30 decisões de 2 pessoas, e se puder ser desfeito. Você escolhe **Promover para automático** ou **Manter com aprovação**. Para voltar atrás, **Voltar para aprovação**.

**Depois:** vale para toda a empresa.

**Base de conhecimento:** na aba **Conhecimento** você pode **Adicionar entrada** e **Arquivar**.

**Uso da base:** os agentes leem as entradas que não estão arquivadas, das mais novas para as mais antigas, até cerca de 6 mil caracteres. Escreva textos curtos e arquive o que não vale mais.

## Como faço para acompanhar e limitar o consumo de IA? {#consumo-ia}

**Quem pode:** ver, o Administrador ou quem tem **Governar a IA**. Mudar, só o Administrador.

1. Abra **Consumo de IA**.
2. Veja o ciclo, o valor faturado e o consumo **Por usuário**, **Por agente**, **Por tarefa** e **Por gatilho**.
3. Para o teto, clique em **Editar orçamento**, informe o valor em dólares e clique em **Salvar orçamento**.
4. Para as análises automáticas, clique em **Editar limite**, informe de 0 a 1000 e clique em **Salvar limite**. O padrão é 20 por usuário a cada 24 horas. O 0 desliga.

<!-- IMAGEM: admin-consumo.png | consumo do ciclo e limites -->

**Depois:** ao chegar no limite de análises, a empresa é criada do mesmo jeito. A análise sai pelo botão da própria empresa.

**Como desfazer:** volte o valor anterior.

## Como faço para desfazer o que a IA fez? {#desfazer-ia}

**Quem pode:** o Administrador ou quem tem **Governar a IA**.

1. Abra **Auditoria e Diagnóstico** e a aba **Ações da IA**.
2. Ache a ação.
3. Clique em **Desfazer**.

<!-- IMAGEM: admin-acoes-ia.png | lista de ações com o botão Desfazer -->

**Depois:** o registro volta ao estado anterior.

**O que pode dar errado:** só desfaz se ninguém mais mexeu no registro. Algumas ações não podem ser desfeitas.

<!-- capitulo: Dados pessoais -->

## Como faço para atender um pedido sobre dados pessoais (LGPD)? {#lgpd}

**Quem pode:** o Administrador da Organização.

1. Abra **Privacidade e Retenção**, aba **Dados e retenção**, e escolha **Pedidos de titular**.
2. Clique em **Registrar pedido de titular**.
3. Escolha o **Tipo de pedido**: **Esquecimento (anonimizar)**, **Acesso aos dados** ou **Portabilidade**.
4. Busque a pessoa e escolha.
5. Escreva as **Observações**, se quiser, e clique em **Registrar pedido**.

O prazo de resposta é de 15 dias a partir do registro. A lista mostra a data e quantos dias faltam.

**Para atender um pedido de acesso ou de portabilidade:**

1. Na linha do pedido, clique em **Atender**.
2. Clique em **1. Preparar o arquivo** e depois em **2. Baixar o arquivo**. Acesso sai como página para ler; portabilidade, como arquivo de dados (JSON).
3. Confira o conteúdo na tela e marque **Conferi o conteúdo**. O arquivo leva as conversas ligadas à pessoa e as gravadas com um e-mail ou telefone que só ela tem. Se ela tem ramal, contato em branco ou contato que outro cadastro também usa, a tela diz quantas conversas ficaram de fora.
4. Escolha como entregou, escreva a resposta dada ao titular e clique em **Registrar entrega e concluir**.

O CMCRM não envia o arquivo por você. Entregue primeiro e registre depois.

**Para atender um esquecimento:**

1. Na linha do pedido, clique em **Executar (irreversível)**.
2. Leia o que será eliminado, o que será anonimizado e o que fica guardado, e por quê. Conversa sem ligação com a pessoa, achada só por contato em branco, ramal ou contato compartilhado, não é apagada: o aviso diz quantas são. O CMCRM ainda não tem tela para apagar uma conversa.
3. Confirme quem é. Quem entra com senha do CMCRM digita a senha. Quem entra pelo CMIaM precisa ter entrado há menos de 10 minutos.
4. Clique em **Eliminar e anonimizar (irreversível)**.

Com muito histórico, pode levar alguns minutos. Deixe a janela aberta. Se o pedido continuar pendente, execute de novo.

<!-- IMAGEM: admin-lgpd.png | lista de pedidos com dados fictícios -->

**Depois do esquecimento:** o dado pessoal é apagado ou anonimizado. As vendas, valores e etapas continuam, sem ligação com a pessoa. A trilha de auditoria não é apagada; nela, o dado aparece como oculto.

**Como desfazer:** o esquecimento é irreversível. Um pedido ainda pendente pode ser recusado em **Recusar**.

## Como faço para definir por quanto tempo os dados ficam? {#retencao}

Ligar uma política, ou encurtar o prazo de uma política ligada, pede confirmação: o que passar do prazo é apagado em definitivo.

**Quem pode:** o Administrador da Organização.

1. Abra **Privacidade e Retenção**, aba **Dados e retenção**, e escolha **Retenção**.
2. No tipo de dado, preencha o **Prazo (dias)** e clique em **Salvar prazo**.
3. Clique em **Ativar** e confirme.

<!-- IMAGEM: admin-retencao.png | tipos de dado e prazos -->

**Depois:** uma vez por dia, o que passou do prazo é apagado em definitivo. Nenhum prazo vem ligado. A trilha de auditoria não é apagada.

**Como desfazer:** **Desligar** para o apagamento futuro. O que já foi apagado não volta.

**Apagar sem esperar a varredura:** clique em **Executar expurgo agora**. A tela mostra quantos registros de cada tipo serão apagados. Confirme quem é e clique em **Apagar (irreversível)**.

**O que pode dar errado:** se a varredura diária não acontecer, peça a quem cuida do servidor para conferir.

## Como faço para ver o que a IA guardou? {#memoria-ia}

**Quem pode:** o Administrador ou quem tem **Governar a IA**.

1. Abra **Privacidade e Retenção** e a aba **Privacidade da IA**.
2. Leia as regras e as memórias.
3. Clique em **Arquivar** na que não deve mais valer.

<!-- capitulo: Registros, licença e saúde -->

## Como faço para saber quem fez o quê? {#registros}

| Onde | O que mostra | Quem vê |
| --- | --- | --- |
| Trilha de auditoria | Criações, mudanças, exclusões e entradas. Filtre por tabela e por ação | Administrador |
| Auditoria de IA | O que a IA analisou e propôs, com confiança e valor | Administrador e Governar a IA |
| Execuções passo a passo | Cada execução de um agente. **Nova execução** permite simular | Administrador e Governar a IA |
| Ações da IA | O que foi aplicado, com **Desfazer** | Administrador e Governar a IA |

Todas ficam em **Auditoria e Diagnóstico**. A trilha de auditoria não se edita nem se apaga.

**[PRINT: admin-trilha.png | Trilha de auditoria]**

**Cuidado em Execuções passo a passo:** escolha **Simulação (não chama a IA)** para testar. **Teste real** chama a IA e é cobrado. **Real (produção)** segue o fluxo normal.

## Como faço para ver a licença e atualizar a versão? {#licenca}

**Quem pode:** o Administrador da Organização.

1. Abra **Subscrição e Licença**, aba **Licença**.
2. Confira o **Plano**, a **Vigência do contrato**, o **Status da licença** e o **Modo de bloqueio**.
3. Se algo parecer errado, clique em **Testar conexão** e depois em **Enviar sinal de vida agora**.
4. Para trocar a chave, cole em **Nova chave** e clique em **Gravar chave**. A chave vem da CloudMountain.
5. Teste a conexão outra vez.

Na lista **Comandos recebidos do CMSaaS**, o selo **Recusado: assinatura não conferiu** indica um pedido da CloudMountain que não foi executado. Peça a ela que envie de novo.

<!-- IMAGEM: admin-licenca.png | contrato e licença, sem a chave -->

**Como desfazer:** grave a chave anterior de novo.

**Versão:** a aba **Atualizações** mostra a versão em uso e a oferecida. Atualizar exige o papel de operador da plataforma. O administrador da empresa só consulta. Para atualizar, fale com quem cuida da instalação.

## Como faço para atualizar a versão? {#atualizar}

**Quem pode:** o Administrador que também é operador da plataforma.

1. Abra **Subscrição e Licença**, aba **Atualizações**.
2. Confira a **Versão em execução**, a **Versão oferecida pelo CMSaaS** e o quadro **O que aconteceria, peça por peça**.
3. Para agora, clique em **Atualizar agora**.
4. Para depois, informe a data e a hora em **Planejar atualização para** e clique em **Planejar atualização**.
5. Para desistir do que foi planejado, clique em **Cancelar agendamento**.

**Depois:** o resultado aparece no **Histórico** da tela.

**O que pode dar errado:** *"Nada a atualizar".* Não há versão nova. Sem os botões, você não é operador da plataforma.

## Como faço quando aparece um aviso de falha? {#avisos}

| O que aparece | O que significa | O que fazer |
| --- | --- | --- |
| Assinatura em Somente Leitura | Dá para consultar, não para gravar | Abra **Subscrição** e regularize com a CloudMountain |
| Assinatura em Bloqueio Total | O acesso está suspenso | Regularize com a CloudMountain |
| Bloqueio continua sem contato com a CloudMountain | O bloqueio só sai com uma licença nova | Restabeleça o contato e aguarde o próximo sinal de vida |
| A resposta traz a licença de outra instalação | A chave da API foi trocada | Se a troca foi de propósito, grave a chave de novo em **Subscrição** |
| Não foi possível verificar a licença desta instalação agora | Falha passageira. Nada se perde | Clique em **Tentar de novo**. Se continuar, chame o suporte |
| Aviso do CMSaaS | Recado da CloudMountain | Leia e clique em **Dispensar**, se houver o botão |
| Aviso de que a IA está indisponível | A plataforma de IA não respondeu | Trabalhe sem a IA e tente mais tarde |
| Sem acesso a esta área, ou área restrita | Falta permissão | Confira o perfil |
| Erro em um cartão de integração | A conexão falhou | Confira os dados e clique em **Tentar novamente** |
| Não foi possível entrar pelo CMIaM | A entrada não se completou | Use o endereço oficial e tente de novo |
| Falha no histórico de uma automação | A regra não conseguiu agir | Abra **Histórico**, leia o erro e corrija a regra |

Para avisar o suporte, clique em **Reportar problema**, no rodapé. Escreva o que aconteceu. A descrição aceita até 5.000 caracteres e o anexo até 8 MB. O endereço da página vai sem parâmetros. A imagem vai como está: anexe a captura de tela só se ela não mostrar dado que não deva sair. Clique em **Enviar relato** e guarde o código.

## Como faço para ver a saúde do sistema? {#saude}

**Quem pode:** o Administrador da Organização.

1. Abra **Visão Geral**, aba **Saúde do Sistema**.
2. Veja **CPU**, **Memória**, **Disco** e **Serviços**.
3. Clique em um cartão para ver o histórico.

<!-- IMAGEM: admin-saude.png | cartões da saúde do sistema -->

**Os serviços mostram:** **No ar**, **Degradado**, **Fora** ou **Sem resposta**. Se um serviço ficar **Fora** ou o **Disco** estiver quase cheio, chame quem cuida do servidor.

<!-- capitulo: Consulta -->

## Referência por tela {#referencia}

| Grupo e aba | Para que serve | Veja |
| --- | --- | --- |
| Visão Geral, Saúde do Sistema | Serviços e uso do servidor | [Saúde](#saude) |
| Visão Geral, Dados e branding | Nome da empresa | [Nome da empresa](#dados-e-branding) |
| Usuários e Acessos | Pessoas, perfis, equipes e senha | [Usuários](#tela-usuarios) |
| Comercial, Regras comerciais | Limite de desconto | [Desconto](#desconto) |
| Comercial, Pipelines e etapas | Funil | [Funil](#funil) |
| Comercial, Duplicatas | Cadastros repetidos | [Duplicatas](#duplicatas) |
| Comercial, Campos personalizados | Campos novos | [Campos](#campos) |
| Comercial, Automações | Regras automáticas | [Automações](#automacoes) |
| Comercial, Verticais | Ramos de negócio | [Verticais](#verticais) |
| Agentes de IA, Agentes e skills | O que cada agente faz | [IA](#ia) |
| Agentes de IA, Conhecimento | Textos guardados | [IA](#ia) |
| Agentes de IA, Autonomia | Quanto a IA faz sozinha | [IA](#ia) |
| Consumo de IA | Uso e limites | [Consumo](#consumo-ia) |
| Subscrição, Licença | Contrato e chave | [Licença](#licenca) |
| Subscrição, Atualizações | Versão | [Atualizar](#atualizar) |
| Integrações | E-mail, agenda, CMPEX, Read.ai, Econodata, CMPCP | [E-mail](#email) |
| Reuniões pendentes (Read.ai) | Reuniões sem ligação | [Read.ai](#readai) |
| Auditoria, Trilha de auditoria | Quem fez o quê | [Registros](#registros) |
| Auditoria, Auditoria de IA | O que a IA propôs | [Registros](#registros) |
| Auditoria, Execuções passo a passo | Execuções dos agentes | [Registros](#registros) |
| Auditoria, Ações da IA | Desfazer ações | [Desfazer](#desfazer-ia) |
| Privacidade, Dados e retenção | Prazos, pedidos e exportação | [LGPD](#lgpd) |
| Privacidade, Privacidade da IA | Memória da IA | [Memória](#memoria-ia) |
