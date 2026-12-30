# Manual do usuário do CMCRM

Este manual é para quem vende e para quem lidera vendas. Ele começa pelo trabalho: uma venda inteira, passo a passo, com as telas preenchidas. Depois vem a referência, para consulta: tarefas curtas, cada tela, dúvidas comuns e vocabulário.

<!-- modo:com-cmpcp -->
Sua empresa usa a integração com o CMPCP, o sistema da equipe de pré-vendas. Por isso o menu mostra também **Propostas**, e a tela **Mensagens** tem, além da aba **Equipe**, a aba **Pré-vendas · CMPCP**.
<!-- /modo -->
<!-- modo:sem-cmpcp -->
Sua empresa não usa a integração com o CMPCP. Por isso o menu não mostra **Propostas**, e a tela **Mensagens** tem só a conversa da equipe. As propostas continuam dentro de cada negócio.
<!-- /modo -->

A configuração do sistema está no [manual de administração](MANUAL_DE_ADMINISTRACAO.md).

<!-- capitulo: Começar -->

## O que cada perfil vê e faz {#perfis}

Os perfis abaixo são os de fábrica. Quem administra o CMCRM pode mudar as permissões.

| Perfil | Vê | Pode |
| --- | --- | --- |
| Administrador | Tudo | Tudo |
| Diretor Comercial | Todos os negócios, empresas e pessoas | Alterar dados, criar metas, trocar responsável; aprovar desconto da equipe que gerencia, inclusive os maiores |
| Gestor Comercial | Os próprios negócios e os das equipes que gerencia. Todas as empresas e pessoas | Alterar dados, aprovar descontos, trocar responsável |
| Executivo Comercial | Só o que é seu | Alterar os próprios dados, atender os itens sem responsável |
| Pré-vendas | Negócios em que é responsável ou em que atua na pré-venda. Todas as empresas e pessoas | Alterar dados |
| Visualizador | Só o que é seu | Só consultar |

Neste manual, "quem altera dados" quer dizer todos os perfis menos o Visualizador.

> **Dica:** não vê um botão que o manual cita? Quase sempre é o seu perfil. Fale com quem administra o CMCRM.

## O caso que este manual acompanha {#caso}

Os processos 1 a 4 contam uma venda do começo ao fim. Os processos 5 e 6 mostram o dia do vendedor e o do gestor, com a mesma empresa. Os valores, as datas e as pessoas são inventados. Você pode repetir cada passo numa instalação de teste.

Os números dos processos vão de 1 a 7. O 2 é o caminho com pré-vendas e só aparece na edição com CMPCP; o 7, pôr a empresa para funcionar, está no Manual de administração.

- **Cliente:** Petrobras, que quer câmeras e controle de acesso nos dois prédios antes do fim do trimestre. O nome é usado como exemplo: o contato, o e-mail e os valores são inventados.
- **Contato no cliente:** Renata Siqueira, diretora administrativa.
- **Vendedor:** nos processos 1 e 5, Bruno Andrade; nos processos 2, 3, 4 e 6, Diego Matos Pereira. São duas instalações de exemplo.
- **Gestor:** Marcelo Antunes Faria (Gestor Comercial), nos processos 3, 4 e 6.
- **Valor:** começa em R$ 86.400,00 (estimativa) e termina em R$ 44.224,00 (proposta aceita).

**Antes de começar:**

- O menu muda com a largura da tela. Em tela larga, como a das imagens, ele fica no alto, e cada grupo (**Trabalho**, **Relacionamentos**, **Vendas**, **Inteligência**) abre ao clicar. Em tela menor, clique primeiro em **Abrir menu**, no alto à esquerda. Os grupos já aparecem abertos. Quando o passo diz "no grupo **Trabalho**, clique em **Tarefas**", vale para as duas formas.
- Para abrir um negócio em tela cheia: em **Oportunidades**, clique no cartão e depois em **Abrir 360**. Só o clique no cartão abre um resumo ao lado, sem os botões **Avançar**, **Ganhar** e **Perder**.

| Processo | Começa quando | Termina com |
| --- | --- | --- |
| [1. Do interessado à oportunidade](#p-interessado) | alguém pede preço | negócio qualificado, com quem decide e próximo passo |
| [2. Proposta, desconto e aprovação](#p-desconto) | é hora de dar preço | proposta enviada |
<!-- modo:com-cmpcp -->
| [2, com pré-vendas. A proposta feita no CMPCP](#p-prevendas) | o negócio precisa de projeto técnico | proposta aprovada, mandada ao cliente |
<!-- /modo -->
| [3. Negociar, ganhar ou perder](#p-fechar) | o cliente tem a proposta | negócio ganho ou perdido |
| [4. O dia do vendedor](#p-dia) | começa o expediente | nada vencido e o negócio do dia escolhido |
| [5. O gestor](#p-gestor) | toda semana | aprovações, cobranças, contas e metas em dia |

<!-- capitulo: Processos do dia a dia -->

## Processo 1: do interessado à oportunidade {#p-interessado}

**Quando acontece:** alguém demonstra interesse por formulário, telefone, e-mail, evento ou indicação.

**Quem participa:** o vendedor (no caso, Bruno). Quem só consulta (Visualizador) não faz estes passos.

**Precisa estar pronto:** sua conta no CMCRM, já com a entrada feita (veja [Como faço para entrar?](#entrar)).

**Resultado:** um negócio no funil, ligado à empresa e ao contato, com o primeiro contato registrado e uma tarefa marcada.

**O caminho:**

1. Registrar o lead (o interesse ainda não confirmado).
2. Cadastrar a empresa e o contato.
3. Converter o lead em oportunidade (o negócio).
4. Qualificar: avançar a etapa, dizer quem decide, registrar a conversa e marcar a tarefa.

### Passo 1: registrar o lead {#p1-lead}

1. No menu, no grupo **Vendas**, clique em **Leads**. Depois clique em **+ Lead**.

   **[PRINT: p1-leads.png | Tela de Leads com o botão + Lead marcado]**

2. Preencha como abaixo e clique em **Criar lead**.

   **[PRINT: p1-lead-preenchido.png | Janela Novo lead preenchida com os dados de Renata Siqueira]**

| Campo | No caso | Por quê |
| --- | --- | --- |
| Nome do contato | Renata Siqueira | é quem pediu |
| Origem | Formulário | ela escreveu pelo formulário do site. A origem entra na pontuação |
| Canal / contato | renata.siqueira@petrobras.example | obrigatório: é por onde se responde |
| Mensagem | Precisamos de câmeras e controle de acesso nos dois prédios antes do fim do trimestre. | o pedido, nas palavras dela, para não perguntar de novo |

3. Confira a linha nova na lista. O contador no alto pode mostrar mais de um lead, porque a lista guarda também os que já passaram por ela. A foto mostra só a linha nova.

   **[PRINT: p1-lead-na-lista.png | Lead de Renata Siqueira na lista, com 55 Quente]**

**A regra da pontuação.** Todo lead parte de 50 pontos e, hoje, só a origem muda o número:

| Origem | Pontos | Faixa |
| --- | --- | --- |
| Formulário, Evento, API | 55 | Quente |
| Manual, WhatsApp, Indicação, E-mail, Integração | 50 | Morno |
| Importação | 45 | Frio |

A pontuação não bloqueia nada. Ela ajuda a decidir quem atender primeiro.

**Quem fica responsável.** Lead criado por Executivo Comercial já nasce no nome dele. Se uma automação estiver ligada para lead novo, ela roda agora.

### Passo 2: cadastrar a empresa e o contato {#p1-empresa}

O lead não se converte sem empresa cadastrada.

1. No menu, no grupo **Relacionamentos**, clique em **Empresas**. Clique em **+ Empresa**, preencha e clique em **Criar empresa**.

   **[PRINT: p1-empresa-preenchida.png | Janela Nova empresa preenchida]**

| Campo | No caso | Por quê |
| --- | --- | --- |
| Nome | Petrobras | é como a equipe vai procurar |
| Razão social | Petróleo Brasileiro S.A. | nome do contrato |
| Domínio | petrobras.example | o que vem depois do @ no e-mail deles |
| Tipo | Prospecto (já vem escolhido) | ainda não comprou |
| Setor | Energia | separa a carteira nos filtros |
| Status do relacionamento | Em prospecção | ainda não é cliente |
| Responsável | Bruno Andrade | quem cuida da conta |
| CNPJ | em branco, neste exercício | numa venda real, informe: ao criar a empresa, o CMCRM busca os dados públicos na Receita |

2. Na lista de empresas, clique no nome **Petrobras**. A ficha abre.

   **[PRINT: p1-empresa-criada.png | Ficha da Petrobras recém-criada, com o Health score da conta marcado]**

O quadro **Health score da conta** (a saúde da conta) começa em 70 de 100, "Atenção": o sistema desconta 20 por não haver contato e 10 por não haver interação. Os dois descontos somem nos próximos passos, e a nota passa a considerar outros pontos.

O quadro **Dados enriquecidos** avisa que a empresa não tem CNPJ e cita o botão **Enriquecer agora**. Neste exercício é o esperado: não clique em nada. Numa venda real sem CNPJ, clique antes em **Cadastrar CNPJ**.

3. Na aba **Pessoas**, clique em **+ Pessoa**, preencha como abaixo e clique em **Criar pessoa**.

   **[PRINT: p1-contato-preenchido.png | Janela Nova pessoa com os dados de Renata]**

| Campo | No caso | Por quê |
| --- | --- | --- |
| Nome | Renata Siqueira | a mesma pessoa do lead |
| E-mail | renata.siqueira@petrobras.example | o mesmo do lead |
| Telefone | (11) 5550-0142 | para ligar |
| Cargo | Diretora administrativa | ajuda a saber quem decide |
| Departamento | Administração | separa as áreas do cliente |

4. Confira o contato na ficha.

   **[PRINT: p1-contato-na-empresa.png | Aba Pessoas com Renata Siqueira]**

> **Atenção:** crie o contato por dentro da ficha da empresa. Pelo menu **Pessoas**, ele nasce sem empresa.

### Passo 3: converter o lead em oportunidade {#p1-converter}

1. No menu, no grupo **Vendas**, clique em **Leads**. Clique no nome do lead e depois em **Converter em oportunidade**.

   A ficha do lead ainda diz **Nenhuma empresa associada ainda**, mesmo com a Petrobras já cadastrada. Está certo: você escolhe a empresa na conversão, no próximo passo.

   **[PRINT: p1-lead-ficha.png | Ficha do lead com o botão Converter em oportunidade]**

2. Preencha e clique em **Converter**. O campo **Nome da oportunidade** já vem como "Oportunidade — Renata Siqueira": troque pelo nome do negócio.

   **[PRINT: p1-converter-preenchido.png | Janela de conversão preenchida]**

| Campo | No caso | Por quê |
| --- | --- | --- |
| Empresa | Petrobras | digite parte do nome e escolha na lista |
| Valor | 86.400,00 | primeira estimativa; será corrigido |
| Responsável | Bruno Andrade | já vem do lead |
| Nome da oportunidade | Câmeras e controle de acesso nos dois prédios | diz o que se vende |

3. O negócio está criado.

   **[PRINT: p1-negocio-criado.png | Ficha da oportunidade na etapa Novo Lead]**

**O que o sistema faz sozinho:** cria o negócio na primeira etapa do funil (**Novo Lead**), marca a origem como **Convertido de lead**, muda o lead para **Convertido** e grava o valor na **Trilha de valor**. Um lead convertido não se converte de novo. Se a sua empresa tiver uma automação para negócio novo, ela roda agora. Essa automação é criada por quem administra o CMCRM; sem ela, nenhuma tarefa aparece sozinha.

### Passo 4: qualificar {#p1-qualificar}

1. Na ficha do negócio, clique em **Avançar** e depois em **Confirmar**. Ele vai para **Qualificação**.

   **[PRINT: p1-avancar.png | Confirmação de mudança para Qualificação]**

2. Na aba **Stakeholders** (quem pesa na decisão), clique em **Confirmar como stakeholder** ao lado de Renata.

   **[PRINT: p1-decisor-candidato.png | Renata na lista de candidatos]**

3. Diga o papel dela e clique em **Confirmar**.

   **[PRINT: p1-decisor-preenchido.png | Papel, influência, interesse e postura preenchidos]**

| Campo | No caso | Por quê |
| --- | --- | --- |
| Papel na decisão | Decisor econômico | é ela quem libera a verba |
| Influência nesta oportunidade | Alta | sem ela não há venda |
| Interesse neste negócio | Alto | tem data: o fim do trimestre |
| Postura nesta oportunidade | Favorável | procurou a empresa |

4. Confira.

   **[PRINT: p1-decisor-confirmado.png | Renata confirmada como decisora]**

Contato cadastrado não vira decisor sozinho: alguém precisa confirmar.

5. Na aba **Atividades**, escolha **Ligação**, escreva o resumo no campo que mostra o exemplo **Ex.: Ligação de alinhamento** e clique em **Registrar**. No caso: "Renata confirmou 2 prédios, 24 câmeras e controle nas 3 portarias. Decide com a direção em janeiro."

   **[PRINT: p1-ligacao-preenchida.png | Resumo da ligação antes de registrar]**

6. A ligação fica no histórico do negócio. Renata queria tudo antes do fim do trimestre, mas a direção decide em janeiro: registrar a conversa guarda essa mudança.

   **[PRINT: p1-ligacao-registrada.png | Ligação registrada na aba Atividades]**

7. No menu, no grupo **Trabalho**, clique em **Tarefas**. Clique em **+ Tarefa**, preencha e clique em **Criar tarefa**.

   **[PRINT: p1-tarefa-preenchida.png | Janela Nova tarefa preenchida, com o botão Criar tarefa marcado]**

| Campo | No caso |
| --- | --- |
| Título | Visita técnica nos dois prédios |
| Responsável | Bruno Andrade |
| Descrição | Levantar pontos de câmera e as 3 portarias. |
| Prioridade | Alta |
| Prazo | 08/01/2027 |
| Empresa, Oportunidade, Pessoa | as três do caso, para a tarefa aparecer nas três fichas |

8. A tarefa aparece na lista e, no dia, no **Meu Dia** de Bruno. Na foto, a busca está preenchida com o começo do título, para mostrar só essa tarefa.

   **[PRINT: p1-tarefa-na-lista.png | Tarefa nova na lista]**

9. Volte ao negócio: na lista de tarefas, na linha **Visita técnica nos dois prédios**, coluna **Relacionado a**, clique em **Câmeras e controle de acesso nos dois prédios**. A ficha do negócio abre. Clique em **Avançar** e depois em **Confirmar**. Ele vai para **Diagnóstico**.

   **[PRINT: p1-diagnostico.png | Negócio na etapa Diagnóstico]**

### Decisões neste processo {#p1-decisoes}

- **Confirmou o papel errado:** na aba **Stakeholders**, use **Editar** ou **Desconfirmar**.
- **A empresa já está cadastrada:** não crie outra. Na conversão, escolha a que existe.
- **O interesse não vai adiante:** não converta. Abra o lead e clique em **Descartar**, escreva o **Motivo do descarte** (obrigatório) e confirme. O motivo fica na ficha, para quem for atender o mesmo contato depois.
- **O interesse é real, mas ainda não é hora de converter:** clique em **Qualificar**. O motivo é opcional.
- **O lead é repetido ou foi criado por engano:** use **Arquivar**.
- **Não sabe o valor:** converta sem valor e preencha depois em **Editar**. Sem valor maior que zero, o negócio não pode ser marcado como ganho.
- **Ninguém fala com o cliente:** com o prazo que já vem configurado, o sistema alerta depois de 7 dias sem contato e passa o negócio ao gestor da equipe depois de 14. O administrador pode mudar os prazos.

<!-- modo:com-cmpcp -->
## Processo 2: a proposta feita no CMPCP, com pré-vendas {#p-prevendas}

**Quando acontece:** o negócio precisa de projeto técnico. Quem monta o preço e a proposta é o pré-vendas, no CMPCP.

**Quem participa:** no CMCRM, o vendedor (Bruno Andrade) e a líder dele (Mariana). No CMPCP, a engenheira de pré-vendas (Marina Duarte) e quem aprova (Rafael Teixeira, Gerente Comercial).

**Precisa estar pronto:**

- o negócio aberto, depois do [processo 1](#p-interessado);
- a ligação com o CMPCP ativa (o Administrador confere em **Integrações**);
- uma vertical cadastrada (no caso, **Logística**);
- pelo menos um documento do cliente para anexar.

**Resultado:** a proposta chega ao negócio aprovada, com PDF, e o vendedor a envia ao cliente.

**O caminho:**

| Ordem | Quem | Onde | O que faz |
| --- | --- | --- | --- |
| 1 | Bruno | CMCRM | anexa o pedido do cliente |
| 2 | Bruno | CMCRM | envia o negócio ao pré-vendas |
| 3 | Marina | CMPCP | assume a demanda e abre o projeto |
| 4 | Marina e quem precifica | CMPCP | analisa, faz o preço e gera a proposta |
| 5 | Rafael | CMPCP | aprova |
| 6 | Rafael libera; Marina ou Rafael envia | CMPCP | libera a versão final e envia ao CMCRM |
| 7 | Bruno | CMCRM | baixa o PDF e manda ao cliente |

Use este processo **ou** a proposta montada no próprio CMCRM ([processo 3](#p-desconto)), nunca os dois para o mesmo preço.

### Passo 1: anexar o pedido do cliente {#p2c-anexar}

1. Abra o negócio em tela cheia e a aba **Documentos**.
2. Arraste o arquivo para **Arraste documentos aqui ou clique para escolher**. Se o envio do arquivo falhar, a frase que aparece pode ser a do servidor, em termos técnicos: tente de novo e, se repetir, chame o Administrador. No caso: **Pedido-Petrobras.pdf**, com os dois prédios, as 24 câmeras e as 3 portarias.
3. Espere o selo **Processado**, com a frase **Documento pronto para o Copiloto**. Antes disso, o arquivo passa pelo antivírus e tem o texto lido. A IA lê o documento nesse momento, sem você pedir.

**[PRINT: p2c-01-documento.png | Pedido do cliente anexado]**

**Por quê:** é do documento que o pré-vendas parte, e é dele que a IA tira o rascunho da ficha, quando você pede.

Quem recebeu o arquivo antes de existir o negócio anexa no próprio lead, em **Anexos do lead**. Na conversão, os arquivos passam para o negócio sem novo envio.

**Regra:** cada documento tem até 25 MB e no máximo 300 páginas. Arquivo reprovado no antivírus não vai.

### Passo 2: enviar ao pré-vendas {#p2c-enviar}

1. No negócio, clique na aba do CMPCP. No logotipo dela se lê **PRESALES**.
2. Clique em **Enviar para o CMPCP**.
3. Espere a ficha aparecer. Abrir a janela não chama a IA. Para ela preencher, marque os arquivos em **Documentos que vão junto** e clique em **Preencher a ficha com IA**: a IA lê só os marcados. Se um arquivo marcado já foi lido no anexo, a janela reaproveita essa leitura, sem nova chamada. Se a IA não estiver disponível, a janela avisa em amarelo e você preenche a ficha à mão.
4. Confira campo por campo e complete. São obrigatórios o título, a vertical, a descrição, o prazo de entrega, a validade da proposta e a orientação de marca:

| Campo | No caso | Por quê |
| --- | --- | --- |
| **Título** | Câmeras e controle de acesso nos dois prédios | vem do negócio; o projeto nasce com ele |
| **Vertical** | Logística | obrigatória no envio; fica gravada também no negócio |
| **Subvertical** | Sem subvertical | opcional; diz o tipo de cliente |
| **Descrição** | 24 câmeras nos dois prédios, com 40 horas de instalação antes do fim do trimestre. | é o resumo que o pré-vendas lê primeiro |
| **Prazo de entrega** | 13/01/2027 | a direção se reúne em 15/01; a proposta chega antes |
| **Validade da proposta** | 29/01/2027 | duas semanas depois da reunião |
| **Orientação de marca** | Neutro entre fabricantes | o cliente não pediu marca |
| **Modalidade de compra** | Compra direta | no caso não há edital |
| **Subtipo / critério** | em branco | só quando há um critério de julgamento |
| **Idioma de saída** | Português | idioma da análise |
| **Idioma da proposta** | Português | idioma do documento do cliente |
| **O que você precisa da pré-venda** | Dimensionar as 24 câmeras e as 40 horas de instalação e devolver a proposta até 13/01. | diz o que se espera e até quando |
| **Trecho que sustenta a orientação de marca** | em branco | só quando o cliente escreveu a exigência |
| **Margem (%)** | em branco | opcional; vai para quem assumir e não é gravada no negócio |

5. Em **Documentos que vão junto**, marque o pedido do cliente. Nenhum arquivo vem marcado, e só os marcados são enviados, inclusive o texto. Se um arquivo mudar depois que a janela abriu, o envio é recusado: feche, abra de novo e confira. Sem nenhum arquivo marcado, o sistema avisa que vão só a ficha e os dados comerciais e pede que você confirme em **Confirmar: enviar só a ficha**.

Em **Dados comerciais que vão junto**, confira valor, margem informada, probabilidade, previsão, riscos, etapa e origem. "Não informado" não é zero.
6. Leia **O que viaja, e o que não viaja**: vão a empresa, os dados do negócio, a ficha, os documentos marcados com o texto deles e o seu nome. **Nenhum contato pessoal vai**: nem pessoas da empresa, nem e-mail, nem telefone.
7. Clique em **Enviar para o CMPCP**.

**[PRINT: p2c-02-ficha.png | Ficha de envio preenchida]**

**[PRINT: p2c-03-demanda.png | Demanda 1 entregue e na fila]**

**O que o sistema faz:**

- cria a **Demanda #1** neste negócio e grava quem enviou e quando;
- grava a vertical no negócio;
- leva o negócio para **Qualificação**, se ele estiver antes dela. O negócio nunca volta de etapa. No caso ele já está em **Diagnóstico** e fica lá;
- entrega em segundo plano. O selo passa por **Aguardando entrega** e **Entregando**; enquanto os arquivos sobem, mostra **Enviando arquivos**. **Entregue** só aparece quando a demanda e todos os arquivos chegaram.

A entrega e o trabalho são coisas diferentes: o cartão mostra os dois selos. **Entregue** quer dizer que chegou; **Na fila, sem responsável**, que ninguém assumiu ainda.

**Se algo der errado:** a frase de falha pode vir com um número na frente, como "422:". É o código do erro; leia o que vem depois.

| O que aparece | Causa | Como sair |
| --- | --- | --- |
| "Este CRM ainda não está integrado com o CMPCP" | a ligação não está ativa | o Administrador resolve em **Administração**, **Integrações**, **CMPCP** |
| "Faltam: ..." e o botão apagado | campo sem preencher | preencha o que a linha lista |
| "Antes de enviar é preciso ter uma vertical cadastrada." | não há vertical | o Administrador cadastra em **Verticais** |
| Aviso "A IA não conseguiu ler o edital agora (...) — preencha a ficha manualmente" | a IA falhou | não é impedimento: os documentos continuam na lista. Preencha a ficha com os valores da tabela e envie |
| Aviso "A leitura do edital por IA está indisponível (a chave da instalação no CMSaaS não está configurada) — preencha a ficha manualmente" | falta a chave da instalação | preencha à mão e envie; avise o Administrador |
| Ao lado do arquivo, "a IA não conseguiu ler este arquivo, por isso ele não vai junto; abra Documentos e tente de novo" (ou "não foi possível ler este arquivo...") e a caixa apagada | o processamento daquele arquivo falhou | abra a aba **Documentos** e tente de novo, ou anexe outro |
| "estes documentos ainda não podem ser enviados: ..." | arquivo ainda em processamento, reprovado ou com falha | espere, ou anexe outro |
| "não foi possível iniciar a entrega em segundo plano — use Reenviar" | o serviço de entrega está parado | clique em **Reenviar**. É a mesma demanda, não cria outra |
| selo **Falhou** e "Não entregue depois de várias tentativas: ... Use Reenviar." | o CMPCP não recebeu a demanda: está fora do ar, sem rede ou respondeu com erro | resolva o que a frase diz e clique em **Reenviar** |
| selo **Falhou** e "O envio parou sem a confirmação do CMPCP. Use Reenviar." | a entrega parou no meio | clique em **Reenviar** |
| selo **Falta arquivo** e, no arquivo, "O arquivo não chegou ao CMPCP: ... Use Reenviar arquivo." | a demanda chegou, o arquivo não | clique em **Reenviar arquivo**, na linha dele. Sobe só o que falta, sem criar outra demanda |
| "A chave do par com o CMPCP mudou depois da confirmação." | a ligação entre os dois sistemas foi renovada antes de a demanda sair | clique em **Reenviar** e em **Confirmar reenvio** |
| "Não enviado: ... mudou, saiu da oportunidade ou não está liberado pelo antivírus." | um arquivo deixou de ser o que você conferiu | abra um envio novo, confira os arquivos e envie |
| "houve outro envio nesta oportunidade depois que você abriu a prévia" | outra aba ou outra pessoa enviou antes | feche, confira a aba CMPCP e, se ainda for preciso, abra um envio novo |

Todo **Reenviar** e **Reenviar arquivo** mostra o que vai e só sai depois de **Confirmar reenvio**. Clicar duas vezes em **Enviar para o CMPCP**, ou enviar o mesmo conteúdo em duas abas, gera uma demanda só.

### Passo 3: o pré-vendas assume e abre o projeto {#p2c-assumir}

Este passo é no CMPCP. O detalhe está no manual dele.

1. Marina abre a **Fila de Pré-Vendas** do CMPCP, a partir do **Início**, e filtra a coluna **Cliente** por **Petrobras**.
2. Na linha **Câmeras e controle de acesso nos dois prédios**, clica em **Detalhes** e confere o pedido e o documento.
3. Clica em **Assumir e abrir projeto**. O projeto nasce com a ficha e os documentos de Bruno.

**[PRINT: p2c-04.png | Demanda na fila do pré-vendas, antes de assumir]**

**No CMCRM, sozinho:**

- o cartão mostra **Assumida** e **Quem assumiu: Marina Duarte**, com **Em análise** como etapa atual;
- Marina passa a ver este negócio no CMCRM, como **Pré-vendas**, e o cartão do funil mostra o dono do negócio e, embaixo, **Pré-vendas: Marina Duarte**;
- o negócio vai para **Diagnóstico**, se estiver antes;
- aparece o quadro **Projeto no CMPCP**, com a situação e o link **Abrir no CMPCP**.

**[PRINT: p2c-05-assumida.png | Demanda assumida no CMCRM]**

**Se o pré-vendas devolver** (falta informação): o sino avisa "O CMPCP devolveu a demanda de ..." com o motivo. Na aba CMPCP, clique em **Revisar e reenviar**, corrija a ficha e clique em **Reenviar para o CMPCP**. Nasce a **Demanda #2**; a primeira fica no histórico com o motivo.

**Se você desistir antes da proposta:**

1. Clique em **Cancelar demanda**, escreva o motivo (pelo menos 10 letras) e clique em **Pedir cancelamento**.
2. Nada vai ao CMPCP ainda. O pedido vai à **líder** do vendedor (Mariana). Sem equipe ou sem gestor, vai a um administrador. Ninguém aprova o próprio pedido.
3. Mariana abre a aba CMPCP e clica em **Aprovar cancelamento** ou em **Recusar**.
4. Aprovado, o CMPCP é avisado. Se alguém já assumiu, a demanda só fica **Cancelada** quando essa pessoa encerrar.

Erros deste caminho: "já existe um pedido de cancelamento aguardando decisão nesta demanda" (espere); "só o líder direto que o pedido nomeou, ou um administrador, pode decidir"; "não há o que cancelar" (a demanda não chegou, foi devolvida, cancelada ou concluída).

**A aba Mensagens:** com a demanda assumida, a aba **Mensagens** do negócio mostra **Nenhuma mensagem ainda**, a frase "Mensagens trocadas entre Comercial e Pré-vendas sobre esta oportunidade aparecem aqui.", o botão **Escolher arquivo** e o botão **Enviar**. A frase da tela fala em troca de mensagens, mas hoje ela não acontece.

> **Atenção:** o que você escreve na aba **Mensagens** fica só no CMCRM. A pré-venda não recebe. Para falar com ela, combine por fora do sistema.

**Mudou o negócio depois do envio?** Valor, etapa, perda e reabertura vão sozinhos para o pré-vendas como atualização. O trabalho de lá não é sobrescrito: quem assumiu decide o que aproveitar, e o cartão conta as atualizações "aguardando decisão do CMPCP".

### Passo 4: análise, preço e proposta {#p2c-proposta}

*Falta foto.*

Este trabalho é no CMPCP. Em resumo:

1. Marina roda a análise por IA e revisa requisitos, riscos e lista de materiais. Sem a análise, os botões **Gerar** ficam desligados.
2. Quem tem a permissão de precificação faz o preço (o perfil de Marina não tem). Usa os mesmos dois itens da proposta do processo 3: 24 câmeras e 40 horas de instalação, com **18% de desconto só nas câmeras**. Total do caso: **R$ 44.224,00**, com preços que já incluem os impostos.
3. Marina abre a **Área de Trabalho**, aba **Estúdio de Geração de Propostas**, e clica em **Gerar Proposta Comercial (DOCX/PDF)**. A proposta pronta aparece no **Estúdio de Propostas**.

Desconto abaixo do preço mínimo pede justificativa lá. A alçada de desconto do CMCRM **não** vale para esta proposta.

No CMCRM, Bruno acompanha pelo funil da demanda: **Enviada**, **Assumida**, **Em análise**, **Análise por IA**, **Requisitos revisados**, **Precificação**, **Proposta gerada**, **Aprovada internamente**, **Entregue pelo CMPCP**, **Decisão do cliente** e **Concluída**. A aba também mostra o prazo do CMPCP, quando configurado.

### Passo 5: a aprovação {#p2c-aprovar}

*Falta foto.*

Também no CMPCP.

1. No **Estúdio de Propostas**, Marina clica em **Enviar para Aprovação de Fluxo** e confirma em **Enviar para Aprovação**. É preciso haver um fluxo de aprovação ativo.
2. Rafael abre o **Centro de Aprovação**, que só o aprovador designado vê, clica em **Aprovar** e em **Confirmar aprovação**. Quem gerou a proposta não a aprova, salvo se o fluxo permitir ou se não houver outra pessoa.

<!-- IMAGEM: **[PRINT: p2c-07-cmpcp-aprovacao.png | Rafael aprova a proposta]** · tela: CMPCP, aprovação da proposta; pessoa: Rafael; estado: proposta de R$ 44.224,00 aguardando a etapa dele, botão de aprovar marcado -->

**Se Rafael recusar:** ele escreve o motivo e o que mudar. O CMCRM avisa "A proposta de ... foi recusada". Rafael clica em **Rejeitar**. Depois Marina clica em **Reabrir e Editar**, corrige e nasce a versão seguinte. O cliente não recebeu nada.

### Passo 6: a proposta volta {#p2c-voltar}

*Falta foto.*

1. No CMPCP, Rafael clica em **Liberar Versão Final** e confirma na janela, no botão de mesmo nome (são dois cliques). Marina gerou a proposta e por isso não pode liberá-la. Depois Marina, ou Rafael, clica em **Enviar ao CMCRM**, no **Estúdio de Propostas**.
2. No CMCRM, o sino avisa **Proposta entregue pelo CMPCP**, com a versão e o valor. O aviso vai ao dono do negócio e a quem enviou a demanda.
3. Abra o aviso, ou a aba **Propostas** do negócio.

<!-- IMAGEM: **[PRINT: p2c-08-aviso.png | Aviso de proposta entregue]** · tela: sino; pessoa: Bruno; estado: aviso "Proposta entregue pelo CMPCP" com Versão 1 e R$ 44.224,00 -->
<!-- IMAGEM: **[PRINT: p2c-09-proposta.png | Proposta do CMPCP na aba Propostas]** · tela: negócio, aba Propostas; pessoa: Bruno; estado: versão 1, selos CMPCP e Entregue pelo CMPCP, botão Baixar proposta (PDF) marcado, origem aberta -->

**O que o sistema faz:**

- grava a proposta com itens, condições, validade e PDF. Item cujo código existe no catálogo é ligado ao produto; os outros entram soltos;
- quando a proposta está aprovada, o **valor do negócio passa a ser o dela** (no caso, de R$ 86.400,00 para R$ 44.224,00) e a **Trilha de valor** registra quem aprovou. Proposta só técnica não mexe no valor;
- leva o negócio para **Proposta Enviada**, se estiver antes. Isso acontece já na aprovação, mesmo que você ainda não tenha mandado nada ao cliente.

A situação mostrada acompanha o CMPCP:

| Situação | O que quer dizer |
| --- | --- |
| Rascunho, Em revisão no CMPCP | ainda em elaboração |
| Em aprovação no CMPCP | esperando quem aprova |
| Reprovada no CMPCP | recusada internamente |
| Aprovada no CMPCP | aprovada, ainda não entregue |
| Entregue pelo CMPCP | pronta para você mandar ao cliente |

**Você não edita, não descarta e não reaprova esta proposta no CMCRM.** Se tentar, o sistema responde "esta proposta veio do CMPCP". Mudança de preço ou escopo é versão nova, feita lá.

### Passo 7: mandar ao cliente {#p2c-cliente}

1. Na proposta, clique em **Baixar proposta (PDF)**.
2. Confira cliente, itens, valor, pagamento e validade.
3. Mande o arquivo a Renata pelo seu e-mail. **Nem o CMCRM nem o CMPCP mandam a proposta ao cliente.**
4. Registre em **Atividades** que mandou, e quando.
5. Siga para a negociação ([processo 4](#p-fechar)).

### Decisões neste processo {#p2c-decisoes}

- **O cliente pede mais desconto:** peça a Marina, fora do CMCRM, a versão nova. Marina a faz no CMPCP; a versão é aprovada de novo e chega como registro novo. As versões anteriores continuam na lista.
- **O cliente aceita:** quem registra o aceite é o CMPCP, por quem aprova propostas. O CMCRM avisa "O cliente aceitou a proposta de ..."; o aviso abre a janela de ganho, e **você confirma**. Nada vira ganho sozinho.
- **O cliente recusa:** a recusa é registrada no CMPCP, com o motivo, e o CMCRM avisa. Marque o negócio como **Perdida** quando for o caso.
- **A proposta não chega no prazo:** o sino avisa que o prazo venceu. Fale com Marina fora do CMCRM.
- **A demanda parece parada:** clique em **Atualizar estado**.
<!-- /modo -->

## Processo 3: proposta, desconto e aprovação {#p-desconto}

<!-- modo:com-cmpcp -->
> **Atenção:** este processo vale para a proposta montada **dentro do CMCRM**. A proposta que vem do pré-vendas tem o seu próprio caminho: veja a [proposta feita no CMPCP](#p-prevendas).
<!-- /modo -->

**Quando acontece:** você já sabe o que o cliente precisa e vai dar o preço.

**Quem participa:** o vendedor (Diego) e, se o desconto passar do limite, o gestor dele (Marcelo).

**Precisa estar pronto:** negócio aberto, produtos no catálogo e, para o desconto, um gestor definido na equipe do vendedor.

**Resultado:** proposta com situação **Enviada**.

**Como chegar:** no menu, no grupo **Vendas**, clique em **Oportunidades**, clique no cartão do negócio e depois em **Abrir 360**. Neste manual, negócio e oportunidade são a mesma coisa. **Alçada** é até que desconto cada pessoa pode aprovar.

Nas imagens, o navegador escreve a data com o mês primeiro: 01/29/2027 é 29/01/2027. No texto, o dia vem primeiro.

**O caminho:**

1. O vendedor monta a proposta e clica em **Marcar como enviada**.
2. Desconto de até 15% em todos os itens: a proposta já fica **Enviada**.
3. Desconto maior: fica **Aguardando aprovação** e o gestor é avisado.
4. O gestor aprova (a proposta sai como enviada) ou rejeita (o desconto do item baixa para 15%; se todos os itens do pedido forem rejeitados, a proposta volta a Rascunho).

**Limites de fábrica.** Vale o desconto de **cada item**, não a média. O administrador muda as faixas em Regras comerciais.

| Desconto no item | Quem decide | Prazo |
| --- | --- | --- |
| até 15% | ninguém, sai direto | não há |
| acima de 15% até 30% | gestor direto do vendedor | 24 horas |
| acima de 30% até 50% | gestor direto, se o perfil dele tiver a alçada de exceção; o Administrador sempre pode | 48 horas |
| acima de 50% | ninguém | o envio é recusado; a proposta continua em Rascunho |

### Passo 1: montar a proposta {#p2-montar}

1. No negócio, abra a aba **Propostas** e clique em **+ Proposta**.
2. Para cada linha, escolha o **Produto**, a quantidade e o desconto. Use **+ Item** para a próxima.

   **[PRINT: p3-proposta-preenchida.png | Proposta com dois itens e 18% de desconto nas câmeras]**

| Produto | Qtd. | Desc. % | Por quê |
| --- | --- | --- | --- |
| Câmera IP (CAM-IP) | 24 | 18 | a direção pediu preço melhor nas câmeras |
| Hora técnica (HORA-TEC) | 40 | 0 | estimativa da visita |

O catálogo desta instalação tem só esses dois produtos; na sua, escolha os que o negócio leva.

Preencha também **Condições** ("Pagamento em 3 parcelas. Instalação em até 45 dias após o aceite."), **Válida até** (29/01/2027) e **Responsável** (Diego). Clique em **Criar proposta**.

3. A proposta nasce como **Rascunho**, com R$ 44.224,00. Nada foi enviado.

   **[PRINT: p3-proposta-rascunho.png | Proposta v1 em rascunho]**

**A conta:** em cada item, quantidade × preço do catálogo × (1 − desconto). As câmeras: 24 × 1.800,00 × 0,82 = 35.424,00. A hora técnica: 40 × 220,00 = 8.800,00. Soma: 44.224,00.

### Passo 2: pedir a aprovação {#p2-pedir}

1. Clique em **Marcar como enviada**. Como há item com 18%, a proposta fica **Aguardando aprovação**.

   **[PRINT: p3-aguardando-aprovacao.png | Aviso de desconto acima do limite e proposta aguardando aprovação]**

> **Atenção:** o CMCRM não manda a proposta ao cliente. **Marcar como enviada** registra o envio; o documento você entrega pelo seu e-mail.

### Passo 3: o gestor decide {#p2-decidir}

1. Marcelo recebe o aviso no sino ("Aprovação pendente: Desconto acima do limite — Proposta v1"). O aviso não diz o cliente; o pedido, em Aprovações, diz.

   **[PRINT: p3-aviso-da-gestora.png | Aviso de aprovação pendente no sino do gestor]**

2. No menu, no grupo **Trabalho**, ele clica em **Aprovações**, lê o pedido, escreve a **Justificativa da decisão** (obrigatória) e clica em **Aprovar**. O pedido da Petrobras aparece primeiro; os de outros clientes ficam abaixo, na mesma tela.

   **[PRINT: p3-gestora-decide.png | Justificativa preenchida e botão Aprovar]**

3. O pedido fica **Aprovada**.

   **[PRINT: p3-aprovado.png | Pedido aprovado]**

Cada pedido mostra o **cliente e o negócio**. Depois de decidido, mostra também quem decidiu, quando e a justificativa. O pedido que você acabou de decidir continua à vista, com a confirmação; os pendentes ficam antes dos decididos.

4. Diego é avisado.

   **[PRINT: p3-aviso-ao-vendedor.png | Aviso de aprovação no sino do vendedor]**

5. A proposta passa sozinha para **Enviada**.

   **[PRINT: p3-proposta-enviada.png | Proposta v1 enviada]**

**O que não muda sozinho:** a etapa e o valor do negócio. Mude a etapa com **Avançar** e o valor em **Editar**.

### Decisões e recusas do sistema {#p2-decisoes}

- **O gestor rejeita:** o desconto daquele item baixa para 15%. Se todos os itens do pedido forem rejeitados, a proposta volta a **Rascunho** (veja o [processo 4](#p3-contraproposta)).
- **Pedido com vários itens:** cada um é decidido à parte. Com parte aprovada e parte rejeitada, a proposta segue com os aprovados e com os rejeitados em 15%.
- **O prazo venceu:** os administradores recebem um aviso no sino, uma vez. O pedido continua pendente, e a decisão não passa sozinha para outra pessoa.
- **"a proposta tem 1 item(ns) com desconto acima da última alçada configurada":** há desconto acima de 50%. Reduza.
- **"quem solicitou esta aprovação não pode decidir o próprio desconto nesta organização":** outra pessoa precisa decidir.
- **"só o gestor direto do vendedor que criou a proposta pode decidir este item":** ser Diretor não basta; precisa ser o gestor da equipe do vendedor, ou Administrador.
- **"o vendedor que criou esta proposta não tem um gestor configurado":** o administrador define o gestor da equipe.
- **"aprovação de desconto acima do teto está desligada nesta organização":** só dá para rejeitar. O administrador liga em Regras comerciais.
- **"já existe uma aprovação pendente para esta proposta":** espere a decisão.

## Processo 4: negociar, ganhar ou perder {#p-fechar}

**Quando acontece:** o cliente está com a proposta.

**Quem participa:** o vendedor e, se houver novo desconto, o gestor.

**Precisa estar pronto:** uma proposta enviada.

**Resultado:** negócio **Ganha** ou **Perdida**.

Nas imagens, o navegador escreve a data com o mês primeiro: 01/15/2027 é 15/01/2027. No texto, o dia vem primeiro.

**O caminho:**

1. Avançar para **Negociação**, com próxima ação e data prevista.
2. Se o cliente pedir mais, fazer nova versão da proposta.
3. Registrar o aceite, corrigir o valor e marcar como ganho. Ou marcar como perdido, com o motivo.

<!-- modo:com-cmpcp -->
**Se a proposta veio do CMPCP**, três coisas mudam: a versão nova é feita lá; o aceite e a recusa do cliente são registrados lá, sem os botões **Marcar como aceita** e **Marcar como recusada**; e o valor do negócio já foi atualizado sozinho. Veja as [decisões do processo](#p2c-decisoes).
<!-- /modo -->

### Passo 1: entrar em negociação {#p3-negociacao}

1. Clique em **Avançar** e **Confirmar** para ir a **Proposta Enviada**.
2. Clique em **Avançar** de novo. **Negociação** pede **Próxima ação** e **Previsão de fechamento**.

   **[PRINT: p4-negociacao-campos.png | Próxima ação e previsão preenchidas]**

No caso: "Reunião com a direção para fechar o desconto", 15/01/2027.

3. O negócio está em Negociação.

   **[PRINT: p4-em-negociacao.png | Negócio em Negociação com a data prevista]**

### Passo 2: o cliente pede mais desconto {#p3-contraproposta}

A direção pede 22% nas câmeras. Não se edita a proposta enviada: cria-se outra versão.

1. Em **Propostas**, clique em **+ Proposta** e monte a nova versão. No caso, um item só: **Câmera IP (CAM-IP)**, quantidade 24, desconto 22. Clique em **Criar proposta**.

   **[PRINT: p4-contraproposta.png | Segunda versão com 22% nas câmeras]**

2. Clique em **Marcar como enviada**. O pedido vai a Marcelo, que preenche **Justificativa da decisão** e clica em **Rejeitar**.

   **[PRINT: p4-gestora-recusa.png | Recusa com justificativa]**

3. A versão 2 volta a **Rascunho**, agora com 15% (R$ 36.720,00). A versão 1 continua **Enviada** e valendo.

   **[PRINT: p4-v2-volta-rascunho.png | Versão 2 em rascunho e versão 1 enviada]**

A versão 2 do caso tem só as câmeras, para mostrar a recusa (22% está na faixa que o gestor pode aprovar; no caso ele rejeita). Numa contraproposta completa, repita todos os itens. A versão que não for usada pode ser descartada em **Descartar esta versão**.

### Passo 3: o cliente aceita {#p3-ganhar}

1. Na versão que o cliente aceitou, clique em **Marcar como aceita**. Só proposta **Enviada** pode ser aceita ou recusada.

   **[PRINT: p4-marcar-aceita.png | Botão Marcar como aceita na versão 1]**

2. A versão 1 fica **Aceita**.

   **[PRINT: p4-proposta-aceita.png | Proposta aceita]**

3. Corrija o valor do negócio: **Editar**, **Valor** 44.224,00, **Salvar**. Sem isso os relatórios contam a estimativa antiga.

   **[PRINT: p4-valor-final.png | Valor final preenchido]**

4. Clique em **Ganhar**, confira a **Data de fechamento** e clique em **Confirmar**.

   **[PRINT: p4-ganhar.png | Confirmação de ganho com a data]**

5. O negócio fica **Ganha**. O quadro **Situação atual** ainda pode mostrar "Proposta v2 • Rascunho", como na imagem: é a versão mais nova, que o gestor recusou e que não foi usada. A proposta que vale é a versão 1, **Aceita**, na aba **Propostas**.

   **[PRINT: p4-ganha.png | Negócio ganho por R$ 44,2 mil]**

6. A aba **Histórico** conta a venda inteira: quem fez o quê e quando. A linha "Proposta v1 enviada ao cliente" registra que a proposta passou a **Enviada** quando foi aprovada; o CMCRM não manda nada ao cliente. **BRL** quer dizer real.

   **[PRINT: p4-historico.png | Linha do tempo do negócio]**

**Para ganhar, o sistema exige:** valor maior que zero e data de fechamento. Com a integração CMPEX configurada para isso, exige também uma proposta aceita.

**O que acontece depois:** o negócio sai da carteira aberta e passa a contar nas metas e nos relatórios. O histórico não se apaga.

<!-- modo:com-cmpcp -->
O pré-vendas é avisado de cada mudança de etapa do negócio enviado a ele.
<!-- /modo -->

### Se o cliente disser não {#p3-perder}

1. Clique em **Perder**, confira a data, escreva o **Motivo da perda** e clique em **Confirmar**.

   **[PRINT: p4-perder.png | Motivo da perda preenchido]**

- O motivo é obrigatório. Se o administrador cadastrou uma lista, escolha um item dela; o motivo **Outro**, quando existe, pede a explicação. Sem lista, escreva o motivo, com pelo menos 3 letras.
- O negócio vai para **Perdida** e o motivo aparece no cartão do funil.
- A imagem mostra a janela preenchida. No caso o cliente aceitou, então não confirme. Para ver a janela ao repetir o caso, clique em **Perder** antes do passo 3 e depois em **Cancelar**.

**Voltou atrás?** Um negócio ganho ou perdido pode ser [reaberto](#reabrir). O sistema guarda o resultado e o motivo anteriores.

## Processo 5: o dia do vendedor {#p-dia}

**Quando acontece:** todo dia de trabalho.

**Quem participa:** o vendedor (no caso, Bruno).

**Precisa estar pronto:** sua conta no CMCRM, já com a entrada feita (veja [Como faço para entrar?](#entrar)), e o [processo 1](#p-interessado) feito: este usa a Petrobras, a Renata Siqueira, o negócio e a visita criados lá.

**Resultado:** a cobrança vencida resolvida, compromissos no calendário e você sabendo qual negócio atacar.

**O caminho:**

1. Criar a tarefa vencida do exercício.
2. Abrir o **Meu Dia** e ler a **Central de pendências**.
3. Resolver o que venceu.
4. Marcar o compromisso.
5. Olhar o **Foco do dia**.

### Passo 1: criar a tarefa do exercício {#p4-preparar}

No trabalho de verdade, você cria a tarefa de retorno no dia em que combina o retorno. Aqui ela nasce já vencida, para o exercício ter o que resolver.

1. No menu, no grupo **Trabalho**, clique em **Tarefas**.
2. Clique em **+ Tarefa**, preencha como abaixo e clique em **Criar tarefa**.

**[PRINT: p5-tarefa-retorno.png | Janela Nova tarefa com a cobrança de retorno preenchida]**

| Campo | No caso |
| --- | --- |
| Título | Cobrar retorno de Renata sobre os pontos de câmera |
| Responsável | Bruno Andrade |
| Descrição | em branco |
| Prioridade | Média (já vem escolhida) |
| Prazo | o dia de ontem (no caso, 25/12/2026) |
| Empresa | Petrobras |
| Oportunidade | Câmeras e controle de acesso nos dois prédios |
| Pessoa | Renata Siqueira |

### Passo 2: ler as pendências {#p4-pendencias}

1. No menu do alto, clique em **Meu Dia**.
2. Na **Central de pendências**, cada quadro conta um tipo de coisa esperando. Quadro zerado fica apagado.

No caso, o quadro **Tarefas vencidas** mostra 2: a cobrança que você acabou de criar e outra, **Ligar para Helena e marcar a visita técnica**, que já estava na conta de Bruno e não faz parte deste exercício. Se você só fez o processo 1, o seu quadro mostra 1. Os outros quadros não entram aqui. As fotos são de 26/12/2026.

**[PRINT: p5-meu-dia.png | Central de pendências do Meu Dia, com o quadro Tarefas vencidas marcado]**

3. Clique em **Tarefas vencidas**. A lista abre logo abaixo, com a data em que venceu.

**[PRINT: p5-vencidas.png | Lista de tarefas vencidas, com a cobrança de Renata marcada]**

### Passo 3: concluir o que venceu {#p4-concluir}

Faça o combinado e só então dê a tarefa por concluída.

1. No menu, no grupo **Trabalho**, clique em **Tarefas**.
2. Na linha **Cobrar retorno de Renata sobre os pontos de câmera**, clique em **Concluir**.

**[PRINT: p5-concluir.png | Lista de tarefas com o botão Concluir marcado na tarefa vencida]**

A tarefa é concluída no mesmo clique, sem janela de confirmação. Aparece o aviso **Tarefa concluída.** e os quadros do alto mudam na hora: **Atrasadas** (o mesmo que **Tarefas vencidas** no Meu Dia) perde 1 e **Concluídas** ganha 1. Na foto, **Atrasadas** vai de 2 para 1 porque a tarefa da Helena continua vencida.

Na sua rotina, decida cada vencida: **Concluir**, **Editar** (para dar novo **Prazo**) ou **Arquivar**.

**[PRINT: p5-concluida.png | A mesma tarefa já concluída e o aviso Tarefa concluída]**

### Passo 4: marcar o compromisso {#p4-agenda}

A tarefa "Visita técnica" diz o que fazer e até quando. O calendário diz a hora.

1. No menu do alto, clique em **Calendário** e depois em **Novo evento**.
2. Preencha:

| Campo | Valor do caso | Por quê |
| --- | --- | --- |
| **Título** | Visita técnica na Petrobras | quem olha o calendário entende sem abrir |
| **Início** | 08/01/2027 09:00 | o mesmo dia do prazo da tarefa |
| **Fim** | 08/01/2027 11:00 | duas horas para os dois prédios |
| **Descrição** | Levantar pontos de câmera e as 3 portarias com Renata Siqueira. | o que levar pronto |
| **Categoria** e **Cor** | Reunião e Azul (já vêm escolhidas) | não precisa mudar |
| **Tags** | nenhuma | são opcionais |

3. Em **Participantes**, cada colega aparece como um botão com o nome. Clique no nome de quem vai junto: o botão fica preenchido de cor. Clique de novo para desmarcar. No caso, Bruno vai sozinho: não marque ninguém.
4. Clique em **Criar**.

A foto mostra a parte de cima da janela, até a **Descrição** preenchida e os campos logo abaixo; a lista de participantes e o botão **Criar** ficam fora dela.

**[PRINT: p5-evento.png | Parte de cima da janela Criar evento, preenchida com a visita técnica]**

5. Clique em **Lista**, no alto à direita do calendário. O evento aparece na data.

**[PRINT: p5-evento-na-lista.png | Calendário em lista, com a visita técnica marcada]**

### Passo 5: escolher o negócio do dia {#p4-foco}

**Foco do dia** mostra até três negócios seus que merecem atenção, com o valor.

1. No **Meu Dia**, procure em **Foco do dia** o negócio **Câmeras e controle de acesso nos dois prédios** e clique em **Definir ação** nessa linha. A posição dele na lista pode mudar: vá pelo nome. Quando o negócio já tem próxima ação, o botão se chama **Ver ação**.

**[PRINT: p5-foco.png | Linha do negócio da Petrobras no Foco do dia, com o botão Definir ação marcado]**

2. A ficha do negócio abre. Com **Definir ação**, a janela **Próxima ação** já vem aberta: preencha **O que fazer** com "Visitar os dois prédios e fechar a lista de pontos de câmera", **Quando** com 08/01/2027 e clique em **Salvar**. Com **Ver ação**, o quadro **Próxima ação** mostra o passo combinado.

**[PRINT: p5-definir-acao.png | Janela Próxima ação preenchida, com o botão Salvar marcado]**

**[PRINT: p5-negocio.png | Ficha do negócio com o quadro Próxima ação preenchido]**

O quadro **Próxima ação** mostra o que fazer e o responsável. A data que você preencheu em **Quando** não aparece nele.

De volta ao **Meu Dia**, o botão desse negócio passa a ser **Ver ação**.

### Decisões neste processo {#p4-decisoes}

- **A tela mostrou um erro ao carregar?** Clique em **Tentar de novo**.
- **A tela diz "Nenhuma oportunidade sua" ou "Nenhuma empresa sua"?** O Executivo Comercial e o Visualizador veem só o que é deles. Se faltou um registro, peça ao gestor para conferir o responsável.
- **Errou o evento?** Clique nele. Quem o criou pode corrigir e clicar em **Salvar**, ou clicar em **Remover**.
- **A tarefa não faz mais sentido?** Clique em **Arquivar** na linha. Ela sai da lista e não conta como concluída.
- **O prazo mudou?** Clique em **Editar** e troque o **Prazo**.
- **Vai acompanhar um negócio parado?** Registre a conversa em **Atividades**, como no [processo 1](#p1-qualificar). Com o prazo que já vem configurado, o sistema alerta depois de 7 dias sem contato e passa o negócio ao gestor da equipe depois de 14.

## Processo 6: o gestor acompanha, distribui e cobra {#p-gestor}

**Quando acontece:** toda semana, e sempre que chega um pedido de aprovação.

**Quem participa:** o gestor (Marcelo), a diretora (Helena) e o vendedor (Diego).

**Precisa estar pronto:** as equipes montadas, com o gestor de cada uma.

**Resultado:** pedidos decididos, negócios parados com dono cobrado, contas com responsável e metas lançadas.

**O caminho:**

1. Decidir as aprovações.
2. Ler o funil.
3. Cobrar os negócios em risco.
4. Passar uma conta para outra pessoa.
5. Lançar a meta (Diretor ou Administrador).
6. Conferir o resultado.

### Passo 1: o que espera por você {#p5-meu-dia}

Para quem lidera, o **Meu Dia** diz **visão de gestor**. **Tarefas vencidas** e **Pipeline sob sua responsabilidade** contam só o que é seu (no caso, R$ 0,00: o gestor não é dono de negócio). Clique em **Aprovações** e decida como no [processo 3](#p2-decidir).

**[PRINT: p6-meu-dia.png | Meu Dia do gestor com o quadro Aprovações marcado]**

### Passo 2: ler o funil {#p5-pipeline}

1. No menu, no grupo **Vendas**, clique em **Pipeline**.
2. Na tabela **Etapas: tempo, espera e conversão**, compare:
   - **Abertas agora** e **Valor parado:** onde está o dinheiro.
   - **Permanência média:** quanto um negócio demora em cada etapa.
   - **Conversão:** quantos passam adiante.

Se a empresa tem mais de um funil, os totais trazem **(todos os funis)** no nome e as etapas mostram só um funil, que a tela nomeia. Em **Oportunidades**, o Kanban também mostra só o funil padrão e diz quantos negócios de outros funis ficaram na **Tabela**.

O quadro **Gargalo** só aparece quando alguma etapa tem pelo menos 3 saídas medidas; ele aponta essa etapa mais demorada. Na imagem nenhuma tem, e no lugar do quadro fica a frase que diz isso.

**[PRINT: p6-pipeline.png | Tabela de etapas do pipeline com permanência e conversão]**

### Passo 3: cobrar o negócio em risco {#p5-risco}

1. No menu, no grupo **Inteligência**, clique em **Relatórios** e abra a aba **Pipeline em risco**.
2. Leia a coluna **Fatores**: ela diz por que o negócio está ali.

**[PRINT: p6-risco.png | Pipeline em risco com o negócio do caso marcado]**

**Como o risco é calculado.** Cada fator soma pontos:

| Fator | Pontos |
| --- | --- |
| Data prevista de fechamento vencida | 3 |
| Sem responsável | 3 |
| Risco declarado no negócio | 2 cada |
| Sem próxima ação | 2 |
| Parado na mesma etapa há 21 dias ou mais | 2 |
| Sem contato registrado há 14 dias ou mais | 2 |
| Sem data prevista de fechamento | 1 |

De 2 a 3 pontos é **Médio**; de 4 a 6, **Alto**; 7 ou mais, **Crítico**. Com menos de 2 o negócio não aparece.

3. Clique em **Criar ação ao vendedor**.
4. A janela já traz o **Título** ("Tarefa — " e o nome do negócio). Preencha **O que o vendedor vai receber** ("Ligar para o cliente até segunda e registrar o próximo passo e a data prevista.") e o **Prazo** (4 de janeiro de 2027). Na imagem ele aparece como 01/04/2027, porque o navegador escreve o mês primeiro.
5. Clique em **Criar ação**.

**[PRINT: p6-acao.png | Janela Nova ação para o vendedor preenchida]**

Vira uma tarefa para o responsável pelo negócio. A linha passa a mostrar **Tarefa criada**.

**[PRINT: p6-acao-criada.png | Linha do negócio marcada como Tarefa criada]**

### Passo 4: passar uma conta para outra pessoa {#p5-trocar}

No caso, o Hospital Santa Clara, que estava com Marcelo, passa para Diego.

1. No menu, no grupo **Relacionamentos**, clique em **Empresas**.
2. Marque a caixa da empresa (1).
3. Escolha **Diego Matos Pereira** (2).
4. Clique em **Atribuir responsável** (3).

**[PRINT: p6-trocar-responsavel.png | Empresa marcada, novo responsável escolhido e botão Atribuir responsável]**

**[PRINT: p6-responsavel-trocado.png | A empresa com o novo responsável]**

Isto troca o responsável da **empresa**, sem aviso no sino: avise a pessoa. Para trocar o responsável de um negócio, abra a ficha dele e clique em **Trocar responsável**; nesse caso, quem passa a cuidar e quem deixa de cuidar recebem aviso.

### Passo 5: lançar a meta {#p5-meta}

Meta oficial para outra pessoa, para a equipe ou para a empresa é do Diretor e do Administrador. O Executivo Comercial cadastra só a dele. Para o gestor, **+ Meta** cria uma meta pessoal (a janela diz **Nova meta pessoal**). No caso, Helena lança a de janeiro para Diego.

Este passo é feito por quem tem perfil de **Diretor** ou Administrador e não tem imagem.

1. Abra **Relatórios**, aba **Metas e forecast**, e clique em **+ Meta**.
2. Preencha: **Alvo** Vendedor; **Vendedor** Diego Matos Pereira; **Início do período** 01/01/2027; **Fim do período** 31/01/2027; **Métrica** Receita ganha; **Valor da meta (R$)** 120.000,00.
3. Clique em **Cadastrar meta**.


A meta nova entra na lista de metas.

**Receita ganha** soma o valor dos negócios que entraram em etapa ganha dentro do período. Um negócio perdido, reaberto e depois ganho conta no período em que foi ganho. Só pode haver uma meta da mesma métrica para o mesmo alvo e período.

### Passo 6: conferir o resultado {#p5-resultado}

- **Atividade por vendedor:** reuniões, tarefas concluídas e comunicações no período.

**[PRINT: p6-atividade.png | Atividade por vendedor com a linha de Diego]**

- **Métricas de fechamento:** taxa de vitória, ganhas e perdidas, tempo até fechar, por vendedor e por origem.

**[PRINT: p6-fechamento.png | Métricas de fechamento]**

### Decisões neste processo {#p5-decisoes}

- **O vendedor saiu da empresa?** Peça ao administrador para [desativar e transferir a carteira](MANUAL_DE_ADMINISTRACAO.md#desativar).
- **O pedido de desconto é de um vendedor sem equipe?** Só o administrador decide.
- **A meta já existe?** A tela responde **Já existe uma meta para este escopo e período**. Use **Editar** na linha que já está lá.

<!-- capitulo: Entrar -->

## Referência: como fazer cada tarefa {#referencia}

Daqui em diante, respostas curtas para consultar quando precisar.

## Como faço para entrar? {#entrar}

**Para que serve:** abrir o CMCRM com a sua conta.

**Quem pode:** quem tem acesso liberado.

Há dois jeitos, conforme a tela que aparece.

Se a tela mostra o botão **Entrar pelo CMIaM**:

1. Abra o endereço do CMCRM que sua empresa informou.
2. Clique em **Entrar pelo CMIaM**.
3. Informe seu usuário e sua senha do CMIaM, o sistema de acesso da empresa.

Se a tela pede e-mail e senha:

1. Escreva o **E-mail Corporativo** e a **Senha**.
2. Confirme.

**Depois:** abre o **Meu Dia**. No primeiro acesso com senha provisória, o CMCRM pede uma senha nova antes de continuar.

**O que pode dar errado:**

- *Errei a senha várias vezes.* Depois de 5 erros, o acesso à conta pausa por até 15 minutos. Espere e tente de novo.
- *"Não foi possível entrar pelo CMIaM. Tente de novo."* Confira se abriu o endereço certo, o mesmo que a empresa informou. Se continuar, avise o administrador.
- *Esqueci a senha.* Com CMIaM, a recuperação é feita lá. Sem CMIaM, clique em **Esqueci minha senha** e informe o seu e-mail: o link vale 30 minutos e uma única vez. Se a tela não enviar e-mail, peça ao administrador uma senha provisória.
- *A senha provisória não funciona.* Ela vale por 24 horas e para uma única entrada. Peça outra.
- *A tela diz que o CMIaM está fora do ar.* Aguarde ou fale com o administrador.

<!-- IMAGEM: **[PRINT: entrada.png | Tela de entrada do CMCRM]** -->

## Como faço para trocar minha senha? {#senha}

**Para que serve:** escolher uma senha nova. Com o CMIaM, a sua senha é a do CMIaM: troque por lá.

**Quem pode:** todos.

1. Clique no botão de três pontos (**Menu do usuário**), ao lado do seu nome, no alto à direita.
2. Clique em **Trocar senha**.
3. Preencha **Senha atual**, **Senha nova** e **Repita a senha nova**.
4. Clique em **Salvar senha**.

**Depois:** as outras sessões abertas na sua conta são encerradas.

**O que pode dar errado:**

- *"As duas senhas não são iguais."* Digite de novo.
- *A senha é recusada.* A tela mostra o que falta. De fábrica, são pelo menos 12 caracteres, com número e caractere especial. Sua empresa pode ter mudado a regra.

## Como faço para sair? {#sair}

1. Clique no botão de três pontos (**Menu do usuário**), ao lado do seu nome, no alto à direita.
2. Clique em **Sair**.

> **Atenção:** em computador que outra pessoa usa, sempre saia.

## Como faço para me localizar na tela? {#menu}

O menu fica no alto: **Meu Dia**, **Calendário**, **E-mail** e os grupos **Trabalho**, **Relacionamentos**, **Vendas** e **Inteligência**. Quem administra vê também **Administração**. Em telas menores, o menu fica no botão **Abrir menu**, no alto à esquerda.

No alto, à direita, ficam: **Criar**, a lupa de busca, o Copiloto, o sino de avisos, o tema claro ou escuro, a **Ajuda** e o seu menu.

No rodapé ficam a versão do sistema e o botão **Reportar problema**.

**[PRINT: barra.png | Barra do alto com o botão Criar aberto]**

## Como faço para usar no celular? {#celular}

O CMCRM abre no navegador do celular. Não há aplicativo para instalar.

1. Entre como no computador.
2. Toque no botão **Abrir menu**, no alto à esquerda.
3. Escolha a tela.

> **Dica:** no celular, para mudar a etapa de um negócio, abra o negócio e use **Avançar**, **Ganhar** ou **Perder**. É mais fácil que arrastar.

<!-- capitulo: Meu Dia -->

## Como faço para começar o dia no Meu Dia? {#meu-dia}

**Para que serve:** ver o que espera por você.

**Quem pode:** todos.

1. Clique em **Meu Dia**.
2. Olhe a **Central de pendências**. Cada número é algo esperando.
3. Clique em um número, como **Tarefas vencidas**. A lista abre logo abaixo.
4. Clique no item para abrir e resolver.
5. Em **Foco e contas em risco**, clique em **Definir ação** para abrir o negócio e registrar o próximo passo.
6. Em **Contas em risco**, clique em **Abrir conta** para ver a empresa.
7. Se aparecer **Contas sem responsável** na central, clique no número, escolha a pessoa e clique em **Atribuir**.

**Depois:** quando você resolve o item, ele sai da contagem.

**O que pode dar errado:**

- *"Nada exige sua decisão agora."* Você está em dia.
- *Não vejo o trabalho de um colega.* Seu perfil mostra só o que é seu. Quem gerencia equipe vê o quadro **Equipe**.
- *O texto de um risco tem palavras estranhas, em inglês.* É um defeito conhecido em avisos gerados pela IA. Use a data e o valor do negócio para decidir.

**[PRINT: meu-dia.png | Meu Dia com a central de pendências e o foco do dia]**
<!-- VIDEO: **[VIDEO: meu-dia.mp4 | O seu dia no Meu Dia | capa: meu-dia.png | legenda: meu-dia.vtt]** -->

## Como faço para pedir o resumo do dia? {#briefing}

**Para que serve:** ler um resumo escrito pela IA sobre o seu dia.

**Quem pode:** todos.

1. Abra o **Meu Dia**.
2. Clique em **Gerar briefing**.
3. Espere. O botão mostra **Gerando…**.

**Depois:** o resumo aparece na própria tela. Ele só é feito quando você pede.

**O que pode dar errado:** a IA pode estar fora do ar ou sem limite de uso. O resto do CMCRM continua funcionando.

## Como faço para escolher o que aparece no Meu Dia? {#personalizar}

1. Abra o **Meu Dia** e clique em **Personalizar blocos**.
2. Marque ou desmarque os blocos. A central de pendências não pode ser desligada.
3. Se quiser o resumo por e-mail de manhã, marque **Receber digest proativo**.
4. Clique em **Fechar personalização**.

**Depois:** a escolha fica salva para a sua conta.

**O que pode dar errado:** o resumo por e-mail só liga se o administrador já configurou o e-mail da empresa.

## Como faço para criar algo rápido? {#criar}

**Para que serve:** registrar sem sair da tela.

**Quem pode:** quem altera dados.

1. Clique em **Criar**, no alto.
2. Escolha **Empresa**, **Oportunidade**, **Tarefa** ou **Nota**.
3. Preencha e confirme.

**O que pode dar errado:** o menu não aparece ou o botão não responde? Seu perfil só consulta, ou a licença está em modo de leitura.

## Como faço para achar um registro? {#achar}

**Para que serve:** ir direto a uma empresa, pessoa, negócio, lead ou tela.

**Quem pode:** todos.

1. Clique na lupa, no alto. Ou aperte **Ctrl** e **K** (no Mac, **⌘** e **K**).
2. Digite parte do nome.
3. Clique no resultado.

**Depois:** o registro abre. Pela busca você também cria uma tarefa já ligada ao resultado.

**O que pode dar errado:** *"Nenhum resultado para a busca."* Digite menos letras. Lembre que a busca mostra só o que seu perfil alcança.

<!-- capitulo: Empresas e pessoas -->

## Como faço para cadastrar uma empresa? {#empresa}

**Para que serve:** abrir a ficha de uma empresa cliente ou prospecto.

**Quem pode:** quem altera dados.

1. Clique em **Criar** e depois em **Empresa**. Ou abra **Empresas** e clique em **+ Empresa**.
2. Comece pelo **CNPJ**. Digite os números e passe para o próximo campo. Você também pode arrastar o cartão CNPJ para a área indicada.
3. Espere o CMCRM preencher os campos com os dados públicos.
4. Confira o **Nome**. É o único campo obrigatório.
5. Escolha o **Tipo** e, se quiser, **Segmento**, **Setor** e **Responsável**.
6. Se aparecer a sugestão de grupo econômico, aceite só se fizer sentido.
7. Clique em **Criar empresa**.

**Depois:** a ficha da empresa abre. Se você é Executivo e deixa o responsável em branco, a empresa fica com você.

**O que pode dar errado:**

- *CNPJ inválido.* Há um número trocado. Confira no documento.
- *Já existe uma empresa com este CNPJ.* Não crie outra. Procure na busca. Se não achar, ela é de outra pessoa: fale com o administrador.
- *Os dados não se preencheram.* A fonte pública pode estar fora. Salve e use **Enriquecer agora** na ficha, depois.

**[PRINT: nova-empresa.png | Janela Nova empresa]**

## Como faço para importar várias empresas? {#importar}

**Para que serve:** cadastrar uma lista de uma vez.

**Quem pode:** quem altera dados.

1. Prepare um arquivo CSV (planilha salva como texto separado). A primeira linha tem os títulos. **nome** é obrigatório. Podem vir também **segmento**, **cnpj**, **setor** e **dominio**.
2. Abra **Empresas** e clique em **Importar**.
3. Arraste o arquivo para a área indicada. O limite é 25 MB.
4. Confira a prévia e clique em **Confirmar importação**.

**Depois:** as empresas aparecem na lista.

**O que pode dar errado:** *o CSV precisa de uma coluna "nome".* Confira o título da primeira linha. *Arquivo vazio:* salve de novo.

## Como faço para ver e atualizar a ficha de uma empresa? {#ficha-empresa}

**Para que serve:** ter tudo sobre o cliente num lugar.

**Quem pode:** todos veem o que o perfil alcança. Altera quem altera dados.

1. Abra **Empresas** e clique no nome.
2. Para mudar os dados, clique em **Editar**, altere e clique em **Salvar alterações**.
3. Use as abas: **Visão geral**, **Pessoas**, **Oportunidades**, **Atividades**, **Comunicações**, **Documentos**, **Produtos**, **Hierarquia**, **Inteligência** e **Histórico**.

**O que há de útil**

- O **Health score** é uma nota de 0 a 100 calculada pelo sistema. Abaixo dele estão os motivos.
- **Pessoas-chave:** clique em **+ Adicionar**.
- Na janela **Editar**, a opção **Conta estratégica** faz o CMCRM buscar contatos e analisar a conta com IA.

**O que pode dar errado:** *a ficha não abre.* A empresa é de outra pessoa, ou seu perfil não a alcança.

## Como faço para pôr foto, redes e aniversário no cadastro? {#foto-cadastro}

1. Abra a pessoa, a empresa ou o grupo e clique em **Editar**.
2. Em **Enviar foto** ou **Trocar foto**, envie um JPG, PNG ou WebP de até 10 MB. A foto muda na hora.
3. Na pessoa, preencha o **Nascimento** (dia e mês bastam) e marque o lembrete se quiser o aviso no **Meu Dia**.
4. Escreva o link do **LinkedIn** e das outras redes, se quiser.
5. Clique em **Salvar alterações**.

Para cancelar o lembrete, desmarque-o e salve. O sistema não busca esses dados fora nem manda mensagem à pessoa.

*Falta foto.*

## Como faço para ler o funil por etapa? {#funil-valor}

1. No **Meu Dia**, no **Pipeline** ou nos **Relatórios**, escolha **Valor** ou **Quantidade**.
2. Se houver mais de uma moeda, escolha a moeda. O sistema não soma moedas.
3. Clique na etapa para abrir a lista daqueles negócios.

No Meu Dia entram só os seus negócios abertos.

*Falta foto.*

## Como faço para pedir a análise de uma conta à IA? {#analise-conta}

**Quem pode:** quem altera dados.

1. Abra a ficha da empresa e a aba **Inteligência**.
2. Clique em **Gerar análise**.
3. Para tirar uma dúvida sobre a conta, escreva a pergunta e clique em **Perguntar**.

**Depois:** aparecem o resumo, o poder de compra, os riscos e os próximos passos sugeridos. Confira antes de agir: a IA pode errar.

## Como faço para buscar ou corrigir os dados públicos de uma empresa? {#enriquecer}

**Para que serve:** completar a ficha com os dados da Receita Federal.

**Quem pode:** quem altera dados. A empresa precisa ter CNPJ.

1. Abra a ficha da empresa e ache o quadro **Dados enriquecidos**.
2. Se não houver CNPJ, clique em **Cadastrar CNPJ**.
3. Clique em **Enriquecer agora**. Na lista de empresas, o botão é **Enriquecer**.
4. Se um dado veio errado, clique no lápis ao lado dele.
5. Escreva o **Valor** certo e clique em **Gravar correção**.

**Depois:** o dado corrigido mostra **Editado por você**. Uma nova busca não apaga a sua correção.

**O que pode dar errado:** *"Enriquecimento bloqueado: teto de cota atingido".* A empresa usou toda a cota do mês. Fale com o administrador.

## Como faço para preencher os campos criados pela empresa? {#campos-personalizados}

**Para que serve:** preencher as informações que o administrador acrescentou aos cadastros.

**Quem pode:** quem altera dados.

1. Abra a ficha da empresa, da pessoa, do lead ou do negócio.
2. Ache o quadro **Campos personalizados**.
3. Escreva ou escolha o valor.

**Depois:** o valor é gravado sozinho, sem botão de salvar. Na janela de cadastro, os campos também aparecem.

**O que pode dar errado:** *o quadro não aparece.* A empresa não criou campo para esse cadastro, ou não marcou o campo para aparecer na ficha.

## Como faço para registrar os produtos que o cliente já tem? {#produtos-empresa}

**Para que serve:** anotar o que a empresa já comprou ou usa. Isso não vira proposta.

**Quem pode:** quem altera dados.

1. Abra a ficha da empresa e a aba **Produtos**.
2. Clique em **+ Produto**.
3. Escolha o **Produto**, a **Quantidade** e, se quiser, o **Preço estimado** e observações.
4. Salve.

Para mudar, clique em **Editar** na linha. Para tirar, clique em **Remover**.

## Como faço para montar o organograma do cliente? {#organograma}

**Para que serve:** ver quem responde a quem dentro da empresa.

**Quem pode:** quem altera dados.

1. Abra a ficha da empresa e a aba **Hierarquia**.
2. Na linha da pessoa, escolha o chefe em **Reporta a…**.
3. Se aparecer uma **Sugestão**, confira e clique em **Confirmar**.
4. Para desfazer, clique em **Desvincular**.

**O que pode dar errado:** *"Nenhum contato para organizar".* Cadastre os contatos pela aba **Pessoas** da empresa.

## Como faço para agir sobre o que a análise da conta mostrou? {#acoes-da-analise}

**Quem pode:** quem altera dados. Gere a análise antes.

1. Abra a ficha da empresa e a aba **Inteligência**.
2. Em **Próximas melhores ações**, clique em **Criar tarefa** para transformar a sugestão em tarefa.
3. Em **Objeções registradas**, clique em **Resolvida** quando a objeção do cliente foi superada.
4. Clique em **Descartar** se ela não procede.

**Depois:** a tarefa fica ligada à empresa e aparece em **Tarefas**.

## Como faço para arquivar uma empresa ou pessoa? {#arquivar}

O que é arquivado (ou de um negócio excluído) deixa de aparecer nas tarefas e nos avisos.

**Para que serve:** tirar da lista o que não se usa mais, sem apagar.

**Quem pode:** quem altera dados. Só o Administrador desarquiva.

1. Na lista, clique em **Arquivar** na linha.
2. Confirme em **Arquivar**.

**Depois:** o registro some das listas e relatórios. O histórico e a auditoria ficam. Para ver os arquivados, marque **Mostrar arquivados**.

**Outros registros:** leads, tarefas, reuniões, grupos econômicos, atividades e documentos também têm **Arquivar**, na linha ou no item. Atividades e documentos ficam nas abas da ficha.

**Desarquivar:** o Administrador marca **Mostrar arquivados** e clica em **Desarquivar**.

**O que pode dar errado:** *"empresa tem oportunidade aberta — arquive ou feche antes de arquivar".* Feche os negócios abertos dela primeiro.

## Como faço para cadastrar um contato? {#contato}

**Para que serve:** registrar uma pessoa da empresa cliente.

**Quem pode:** quem altera dados.

1. Abra a ficha da empresa.
2. Abra a aba **Pessoas** e clique em **+ Pessoa**.
3. Escreva o **Nome**. Se souber, informe e-mail, telefone, cargo e departamento.
4. Clique em **Criar pessoa**.

**Depois:** o contato fica ligado à empresa e pode ser marcado nos negócios dela.

> **Atenção:** o botão **+ Pessoa** do menu **Pessoas** cria o contato sem ligar a uma empresa. Crie sempre pela ficha da empresa.

## Como faço para editar um contato? {#editar-contato}

**Para que serve:** corrigir nome, e-mail, telefone ou cargo de uma pessoa.

**Quem pode:** quem altera dados e enxerga a pessoa.

1. Abra **Pessoas** e clique no nome.
2. Clique em **Editar**.
3. Corrija o **Nome**, o **E-mail**, o **Telefone** ou o **Cargo**.
4. Clique em **Salvar alterações**.

**Depois:** a ficha mostra os dados novos. Pessoa arquivada precisa ser desarquivada antes, e pessoa anonimizada não se edita.

**O que pode dar errado:** *"este registro foi alterado depois que você o abriu".* Outra pessoa salvou antes. Feche, recarregue a página e refaça a mudança.

## Como faço para exportar contatos ou leads? {#exportar}

1. Abra **Pessoas** ou **Leads**.
2. Clique em **Exportar CSV**.

**Depois:** o navegador baixa o arquivo. Ele tem dados pessoais: guarde e use como manda a LGPD.

## Como faço para montar um grupo econômico? {#grupo}

**Para que serve:** ver juntas as empresas de um mesmo grupo.

**Quem pode:** quem altera dados.

1. Abra **Grupos econômicos** e clique em **+ Grupo econômico**.
2. Informe **Nome**, **Setor**, **Potencial** e, se quiser, a classificação e o resumo.
3. Clique em **Criar grupo**.
4. Na ficha do grupo, escolha a empresa em **Vincular empresa…** e clique em **Vincular**.

**Depois:** a ficha soma o pipeline, os ganhos e os riscos de todas as empresas do grupo.

## Como faço para mudar ou desfazer um grupo econômico? {#grupo-editar}

**Quem pode:** quem altera dados.

1. Abra **Grupos econômicos** e clique no grupo.
2. Para mudar os dados, clique em **Editar**, altere e salve.
3. Para tirar uma empresa do grupo, clique em **Remover** ao lado dela.
4. Para marcar uma pessoa estratégica, escolha em **Adicionar pessoa…** e clique em **Adicionar**.
5. Para tirar o grupo da lista, volte à lista e clique em **Arquivar**.

**Depois:** tirar uma empresa do grupo não apaga a empresa.

<!-- capitulo: Vender -->

## Como faço para registrar um lead? {#lead}

**Para que serve:** guardar um contato que mostrou interesse e ainda não é um negócio.

**Quem pode:** quem altera dados.

1. Abra **Leads** e clique em **+ Lead**.
2. Informe o nome, a **Origem** e o **Canal / contato** (telefone ou e-mail).
3. Se quiser, escreva a **Mensagem**.
4. Clique em **Criar lead**.

**Depois:** o lead entra como **Novo**. A **Pontuação** mostra se é quente, morno ou frio. Na ficha, **Por que esta pontuação? (usa IA)** explica a nota.

**O que pode dar errado:** *o lead não serve mais.* Clique em **Arquivar** na linha.

Na ficha do lead, **Anexos do lead** guarda os arquivos que o cliente mandou; na conversão eles passam para o negócio.

Na ficha do lead, **Qualificar** marca que vale seguir (o motivo é opcional) e **Descartar** tira da fila (o motivo é obrigatório).

## Como faço para transformar um lead em oportunidade? {#converter}

**Quem pode:** quem altera dados.

1. Abra o lead.
2. Clique em **Converter em oportunidade**.
3. Escolha a **Empresa** na lista. Se não existir, cadastre a empresa antes.
4. Se souber, informe o **Valor** e o **Responsável**.
5. Confira o **Nome da oportunidade**.
6. Clique em **Converter**.

**Depois:** o negócio é criado e o lead fica como **Convertido**.

**O que pode dar errado:**

- *"Selecione uma empresa."* Clique no nome na lista.
- *"Valor inválido. Use o formato 1.234,56."* Apague letras e símbolos.
- *"Lead já convertido."* O negócio já existe. Procure na busca.

**Analisar com IA:** o botão da ficha pede uma sugestão sobre o lead. Ela vai para **Aprovações** e só vale depois que alguém decide.

## Como faço para criar uma oportunidade? {#oportunidade}

**Para que serve:** registrar um negócio em andamento.

**Quem pode:** quem altera dados.

1. Clique em **Criar** e depois em **Oportunidade**. Ou abra **Oportunidades** e clique em **+ Oportunidade**.
2. Escreva o **Nome**. Exemplo: "Câmeras para a sede".
3. Em **Empresa**, digite e clique no nome na lista.
4. Se souber, escreva o **Valor** assim: 12.500,00.
5. Escolha a **Vertical** e a **Subvertical** (o ramo do negócio) e o **Tipo de negócio**: Nova venda, Renovação ou Expansão.
6. Escolha o **Responsável** e a **Origem**.
7. Clique em **Criar oportunidade**.

**Depois:** a ficha do negócio abre na primeira etapa. A tela avisa antes em qual funil ele entra. Sem responsável escolhido, o negócio fica com você.

**O que pode dar errado:**

- *A empresa não aparece.* Cadastre a empresa primeiro.
- *Não há vertical para escolher.* Só o Administrador cadastra. Peça a ele.

**Começar por um arquivo (edital, pedido ou termo):**

1. Na janela **Nova oportunidade**, clique em **Preencher com arquivo**.
2. Escolha o arquivo. Ele passa pelo antivírus e pela leitura do texto; enquanto isso aparece **Em análise**.
3. Clique em **Revisar dados** (a IA sugeriu campos) ou em **Completar cadastro** (você preenche).
4. Confira cada campo. **Ver trechos usados pela IA** mostra de onde saiu a sugestão, e **Baixar original** abre o arquivo.
5. Clique em **Confirmar e criar oportunidade**. O arquivo fica anexado ao negócio.

Nada é criado antes da confirmação. **Salvar revisão** guarda nome, valor, descrição, datas e modalidade para depois; os demais campos são conferidos de novo. O rascunho aparece só para quem enviou o arquivo. Se a tela avisar **Leitura com baixa confiança**, confira tudo no arquivo original.

**[PRINT: nova-oportunidade.png | Janela Nova oportunidade]**
<!-- VIDEO: **[VIDEO: criar-oportunidade.mp4 | Criar uma oportunidade | capa: nova-oportunidade.png | legenda: criar-oportunidade.vtt]** -->

## Como faço para acompanhar meus negócios? {#funil}

**Para que serve:** ver em que etapa está cada negócio.

**Quem pode:** todos, dentro do que o perfil alcança.

1. Abra **Oportunidades**.
2. Escolha **Tabela** (lista) ou **Kanban** (colunas por etapa).
3. Filtre por texto, **Responsável**, **Vertical**, **Subvertical** ou campo personalizado.
4. Clique em um negócio para ver o resumo. Clique em **Abrir 360** para a ficha completa.

**Depois:** os quadros do alto mostram negócios abertos, valor aberto, negócios em risco e sem próxima ação.

**[PRINT: kanban.png | Oportunidades em Kanban]**

## Como faço para mover um negócio no funil? {#mover}

**Para que serve:** registrar que o negócio avançou.

**Quem pode:** quem altera dados.

Pela ficha:

1. Abra o negócio e clique em **Avançar**.
2. Preencha o que a janela pedir, como **Próxima ação** ou **Previsão de fechamento**.
3. Clique em **Confirmar**.

Arrastando:

1. Em **Oportunidades**, clique em **Kanban**.
2. Segure o cartão e solte na coluna da nova etapa.
3. Se a tela pedir dados, preencha e clique em **Salvar e avançar**.

Pelo teclado, no Kanban: chegue ao cartão com a tecla **Tab** e use as setas para a esquerda ou para a direita. A mudança vale na hora.

**Depois:** o **Histórico** guarda quem mudou, quando e de qual etapa. Negócio enviado ao pré-vendas avisa a equipe de lá.

**O que pode dar errado:**

- *A tela pede um campo e não move.* Preencha o campo pedido.
- *Aparece o botão **Mover para** com o nome de outro funil.* O negócio está num funil que não combina com o tipo dele. Clique se for o caso.

<!-- VIDEO: **[VIDEO: mover-e-ganhar.mp4 | Mover o negócio e marcar como ganho | capa: kanban.png | legenda: mover-e-ganhar.vtt]** -->

## Como faço para marcar um negócio como ganho? {#ganhar}

**Quem pode:** quem altera dados.

1. Abra o negócio.
2. Confira o **Valor**. Precisa ser maior que zero. Para mudar, clique em **Editar**.
3. Clique em **Ganhar**.
4. Informe a **Data de fechamento**.
5. Clique em **Confirmar**.

**Depois:** o negócio vai para a etapa de ganho e entra nos resultados e nas metas.

**O que pode dar errado:**

- *"O valor da oportunidade deve ser maior que zero para marcar como ganha."* Edite o valor.
- *"A data de fechamento é obrigatória para marcar como ganha."* Informe a data.
- *"Esta organização exige uma proposta aceita para marcar a oportunidade como ganha."* Registre o aceite na aba **Propostas** antes.

**[PRINT: ganhar.png | Janela Confirmar mudança para Ganha]**

## Como faço para marcar um negócio como perdido? {#perder}

**Quem pode:** quem altera dados.

1. Abra o negócio e clique em **Perder**.
2. Escreva o **Motivo da perda**.
3. Clique em **Confirmar**.

**Depois:** o negócio sai do pipeline aberto. O motivo entra nos relatórios.

**O que pode dar errado:**

- *"Motivo da perda deve ser um dos cadastrados."* Sua empresa usa uma lista. A mensagem mostra os motivos aceitos. Copie um deles, igual.
- *Motivo curto demais.* Escreva pelo menos 3 letras.

## Como faço para reabrir um negócio ganho ou perdido? {#reabrir}

**Quem pode:** quem altera dados.

1. Abra a ficha do negócio fechado e clique em **Reabrir**.
2. Preencha os campos pedidos, se houver, e clique em **Confirmar**. O negócio vai para a última etapa aberta do funil.

Para escolher outra etapa, use o Kanban: em **Oportunidades**, clique em **Kanban**, ache o cartão na coluna de ganho ou de perda e arraste para a etapa aberta.

**Depois:** o negócio volta ao pipeline. O **Histórico** guarda como estava.

## Como faço para corrigir ou excluir um negócio? {#editar-opp}

Para corrigir:

1. Abra o negócio e clique em **Editar**.
2. Mude **Nome**, **Valor**, **Origem** ou **Vertical**.
3. Clique em **Salvar**.

Para excluir, só o Administrador, e só negócio aberto: clique em **Excluir** e confirme. A exclusão não se desfaz.

## Como faço para registrar o ramo do negócio (vertical)? {#vertical}

**Para que serve:** separar os negócios por ramo nos filtros e relatórios.

**Quem pode:** quem altera dados escolhe. Só o Administrador cadastra.

1. Abra o negócio e clique em **Editar**.
2. Escolha a **Vertical** e depois a **Subvertical**.
3. Clique em **Salvar**.

<!-- modo:com-cmpcp -->
> **Atenção:** sem vertical não dá para enviar o negócio ao pré-vendas.
<!-- /modo -->

## Como faço para mapear quem decide a compra? {#decisores}

**Para que serve:** saber quem aprova, quem usa e quem é contra.

**Quem pode:** quem altera dados.

1. Abra o negócio e a aba **Stakeholders** (as pessoas envolvidas na decisão).
2. Em **Candidatos**, clique em **Confirmar como stakeholder** no contato.
3. Escolha o **Papel na decisão**, a influência, o interesse, a postura e, se quiser, a quem a pessoa responde.
4. Salve.

**Depois:** o contato aparece em **Stakeholders confirmados**. Para tirar, clique em **Desconfirmar**.

**O que pode dar errado:** *"Nenhum candidato".* A empresa não tem contato cadastrado. Cadastre pela ficha dela.

## Como faço para ler a ficha de um negócio? {#ficha-negocio}

**Quem pode:** todos, dentro do que o perfil alcança.

1. Abra **Oportunidades** e clique no negócio. Depois clique em **Abrir 360**.
2. Em **Visão geral**, veja a situação atual, os detalhes, a próxima ação e os riscos.
3. Em **Comunicações**, veja as conversas ligadas ao negócio.
4. Em **Histórico**, veja quem mudou, quando e o quê, e as reaberturas.

## Como faço para aceitar os dados que o sistema sugeriu para o negócio? {#sugestoes-negocio}

**Para que serve:** decidir o que foi lido de um edital pela IA ou dos dados do CNPJ.

**Quem pode:** quem pode editar o negócio.

1. Abra o negócio e a aba **Enriquecimento**.
2. Compare o valor sugerido com o **Atual**.
3. Clique em **Aceitar** ou em **Rejeitar**.
4. Se aparecer **Escolher na lista**, escolha o valor certo na janela de edição.

**Depois:** só o que você aceitar muda o negócio. Para voltar atrás, clique em **Desfazer**.

**O que pode dar errado:** *"Nenhuma sugestão de enriquecimento ainda".* Não há nada para decidir.

<!-- capitulo: Atividades e tarefas -->

## Como faço para registrar uma ligação, reunião ou nota? {#nota}

**Para que serve:** guardar o que foi conversado.

**Quem pode:** quem altera dados.

No negócio ou na empresa:

1. Abra a ficha e a aba **Atividades**.
2. Escolha o tipo: **Ligação**, **E-mail**, **Reunião** ou **Nota**.
3. Escreva o assunto.
4. Clique em **Registrar**.

De qualquer tela:

1. Clique em **Criar** e depois em **Nota**.
2. Escolha a **Empresa** e escreva o **Assunto**. O texto é opcional.
3. Clique em **Registrar nota**.

**Depois:** a atividade aparece na linha do tempo com seu nome, o dia e a hora. Registrada num negócio, ela conta como contato na hora: o aviso **Sem contato registrado** sai do Meu Dia.

**O que pode dar errado:**

- *"Selecione uma empresa."* Toda nota criada pelo botão **Criar** pede uma empresa.
- *"Escreva o assunto da nota."* Preencha o assunto.

## Como faço para criar uma tarefa? {#tela-tarefas}

**Para que serve:** lembrar algo a fazer, com responsável e prazo.

**Quem pode:** quem altera dados.

1. Abra **Trabalho** e clique em **Tarefas**. Depois clique em **+ Tarefa**. Ou use **Criar** e **Tarefa**.
2. Escreva o **Título**. É o único campo obrigatório. Exemplo: "Ligar para a Padaria Exemplo".
3. Se quiser, escolha **Responsável**, **Prioridade** (Alta, Média ou Baixa) e **Prazo**, e escreva a **Descrição**.
4. Ligue a tarefa a uma **Empresa**, **Oportunidade** ou **Pessoa**.
5. Clique em **Criar tarefa**.

**Depois:** aparece "Tarefa criada." e a tarefa entra no Meu Dia de quem é responsável.

**[PRINT: nova-tarefa.png | Janela Nova tarefa]**

## Como faço para concluir ou mudar uma tarefa? {#concluir-tarefa}

**Quem pode:** quem altera dados.

1. Abra **Tarefas**. Use **Buscar tarefa…**, **Status** ou **Prioridade** para achar.
2. Para concluir, clique em **Concluir** na linha.
3. Para mudar o título ou a descrição, clique em **Editar** e em **Salvar**.
4. Para mudar várias de uma vez, marque as caixas. Use **Concluir selecionadas**, **Reatribuir para…** ou **Mudar prioridade…** e clique em **Aplicar**.

**Depois:** aparece "Tarefa concluída.".

**O que pode dar errado:**

- *Não acho a tarefa.* Clique em **Limpar filtros**. Veja também **Mostrar arquivados**.
- *Preciso mudar o prazo.* A tela não muda o prazo. Arquive a tarefa e crie outra.

<!-- capitulo: E-mail e agenda -->

## Como faço para marcar um compromisso no calendário? {#calendario}

**Para que serve:** ver e organizar seus horários.

**Quem pode:** quem altera dados.

1. Clique em **Calendário** e em **Novo evento**.
2. Escreva o **Título** e informe **Início** e **Fim**.
3. Se quiser, escolha categoria, cor, marcadores e **Participantes**.
4. Clique em **Criar**.

Para mudar, clique no evento, altere e clique em **Salvar**. Você também pode arrastar o evento para outro dia. Para apagar, clique em **Remover** e confirme em **Remover**.

Veja por **Mês**, **Semana**, **Dia** ou **Lista**.

**O que pode dar errado:**

- *"Você é participante deste evento: só o responsável pode alterá-lo ou excluí-lo."* Peça a quem criou.
- *A janela não fecha ao criar.* Falta o início ou o fim.

## Como faço para ligar minha agenda do Google? {#agenda-google}

1. Abra o **Menu do usuário** (os três pontos ao lado do seu nome) e clique em **Minha conta**.
2. Em **Meu Google Calendar**, clique em **Conectar**.
3. Autorize na tela do Google.

**O que pode dar errado:** *"Não foi possível iniciar a conexão com o Google Calendar."* A empresa pode não ter configurado a integração. Fale com o administrador.

**Para desligar:** no mesmo quadro, clique em **Desconectar**.

## Como faço para registrar uma reunião? {#reunioes}

**Para que serve:** guardar data, participantes, gravação e resumo.

**Quem pode:** quem altera dados.

1. Abra **Trabalho** e **Reuniões**. Clique em **+ Reunião**.
2. Informe **Título**, **Tipo** (Externa ou Interna), **Data e hora** e os participantes, separados por vírgula.
3. Se quiser, ligue a uma empresa e a um negócio.
4. Clique em **Criar reunião**.
5. Para o resumo, abra a reunião e envie o arquivo em **Gravação**.

**Depois:** o CMCRM transcreve e resume, se a integração de reuniões estiver configurada. Avise os participantes antes de gravar.

**Para mudar a reunião:** abra a reunião, clique em **Editar**, altere o **Assunto**, a **Data e hora** ou os **Participantes** e clique em **Salvar alterações**. O CMCRM não manda convite desta tela: avise os participantes. Compromisso com agenda Google ou Microsoft se edita no **Calendário**.

**Nota de voz:** na aba **Reuniões** do negócio, **Gravar nota de voz** registra o que você falar.

**O que pode dar errado:** *"Não foi possível enviar a gravação."* ou *"Falha no processamento."* Tente de novo. Se continuar, avise o administrador.

## Como faço para anotar um recado em uma conversa? {#email}

**Para que serve:** registrar, na conversa guardada, um recado que o cliente não recebe.

**Quem pode:** quem altera dados.

1. Clique em **E-mail** e abra a conversa.
2. Se quiser que ela passe a ser sua, clique em **Assumir**.
3. Escreva o recado e clique em **Adicionar nota**.

A aba **Mapa de contato** mostra em que dia e hora os contatos mais respondem.

> **Limitação:** o CMCRM não lê caixas de e-mail nem escreve ao cliente por aqui. Use o seu programa de e-mail. As conversas antigas continuam guardadas.

<!-- IMAGEM: **[PRINT: email.png | Tela de E-mail]** -->

<!-- capitulo: Propostas -->

## Como faço para guardar um documento? {#documentos}

**Para que serve:** juntar editais, contratos e anexos ao cliente ou ao negócio.

**Quem pode:** quem altera dados.

1. Abra a empresa ou o negócio e a aba **Documentos**.
2. Arraste o arquivo para a área indicada ou clique para escolher.
3. Espere a verificação de vírus e a leitura do texto.

**Depois:** o documento fica **Processado** e o Copiloto passa a consultá-lo.

**Para abrir de novo:** na mesma aba, clique em **Baixar**. O botão só aparece depois que o antivírus aprova o arquivo.

Se aparecer **Leitura com baixa confiança**, o texto lido pode estar errado: confira no arquivo original antes de usar qualquer informação.

**O que pode dar errado:**

- *Arquivo recusado.* Aceita PDF, Word, Excel, PowerPoint, texto, CSV, imagem e ZIP, até 25 MB e 300 páginas.
- *"Não foi possível preparar o documento."* Envie de novo. Se repetir, fale com o suporte.

## Como faço para incluir produtos em um negócio? {#produtos-negocio}

**Para que serve:** montar um rascunho do que será vendido.

**Quem pode:** quem altera dados.

1. Abra o negócio e a aba **Produtos**.
2. Clique em **+ Produto**.
3. Escolha o **Produto**, a **Quantidade** e, se quiser, o **Preço estimado** e observações.
4. Clique em **Salvar**.
5. Quando estiver pronto, clique em **Promover a Proposta**.

**Depois:** o rascunho vira uma proposta, na aba **Propostas**. Antes disso, nada é proposta.

**Para corrigir o rascunho:** antes de promover, use **Editar** ou **Remover** na linha.

## Como faço para criar uma proposta? {#proposta}

**Para que serve:** registrar preço, desconto e condições.

**Quem pode:** quem altera dados.

1. Abra o negócio e a aba **Propostas**.
2. Clique em **+ Proposta**.
3. Escolha o **Produto**, a **Qtd.** e o **Desc. %** (desconto). Para mais linhas, clique em **+ Item**.
4. Se quiser, preencha **Condições**, **Válida até** e **Responsável**.
5. Clique em **Criar proposta**.

**Depois:** a proposta nasce como **Rascunho**. Cada nova proposta é uma nova versão.

**O que pode dar errado:**

- *"Selecione ao menos um produto do catálogo."* Escolha o produto.
- *"Desconto inválido (0 a 100)."* Corrija o número.

**[PRINT: nova-proposta.png | Janela Nova proposta]**
<!-- VIDEO: **[VIDEO: proposta-desconto.mp4 | Fazer uma proposta com desconto | capa: nova-proposta.png | legenda: proposta-desconto.vtt]** -->

## Como faço para registrar o envio e a resposta do cliente? {#envio-proposta}

**Quem pode:** quem altera dados.

1. Envie a proposta ao cliente por fora, como você costuma fazer.
2. Na aba **Propostas**, clique em **Marcar como enviada**.
3. Quando o cliente responder, clique em **Marcar como aceita** ou **Marcar como recusada**.

Para desistir de um rascunho, clique em **Descartar esta versão** e em **Confirmar descarte**.

**Depois:** se o desconto passar do limite, a proposta fica **Aguardando aprovação** e só segue depois da decisão.

> **Limitação:** o CMCRM não envia a proposta ao cliente e não gera o PDF das propostas criadas nele.

**O que pode dar errado:** *o desconto está acima da última faixa.* Ninguém pode aprovar. Reduza o desconto ou peça ao administrador para rever as regras.

## Como faço para saber se o desconto precisa de aprovação? {#alcada}

Estas são as faixas de fábrica. Sua empresa pode ter outras.

| Desconto no item | Quem decide |
| --- | --- |
| Até 15% | Aprovado na hora |
| Acima de 15% até 30% | O gestor direto de quem criou a proposta, ou o Administrador |
| Acima de 30% até 50% | O gestor direto, se tiver permissão para exceções, ou o Administrador |
| Acima de 50% | Ninguém. Reduza o desconto |

Quem pediu o desconto não aprova o próprio pedido, salvo se a empresa permitir.

## Como faço para aprovar ou rejeitar um pedido? {#aprovar}

**Para que serve:** decidir descontos e sugestões que esperam uma pessoa.

**Quem pode:** quem tem permissão de aprovar. De fábrica: Gestor, Diretor e Administrador.

1. Clique no aviso do sino, ou abra **Trabalho** e **Aprovações**.
2. Filtre por **Comerciais**, **Dados**, **Comunicação** ou **IA**.
3. Leia o pedido e os itens.
4. Escreva a **Justificativa da decisão**. É obrigatória, com pelo menos 3 letras.
5. Clique em **Aprovar** ou **Rejeitar**.

**Depois:** quem pediu é avisado. Em desconto, cada item é decidido separado. Item rejeitado volta ao limite automático. Se todos forem rejeitados, a proposta volta a **Rascunho**. Se algum for aprovado, ela segue como enviada depois que todos tiverem decisão.

**O que pode dar errado:**

- *"Quem solicitou esta aprovação não pode decidir o próprio desconto."* Outra pessoa precisa decidir.
- *"Seu perfil de acesso não decide aprovações."* Peça ao seu gestor.
- *"O vendedor que criou esta proposta não tem um gestor configurado."* O administrador precisa dar um gestor à equipe.
- *"Item já decidido."* Outra pessoa decidiu antes.

<!-- IMAGEM: **[PRINT: aprovacoes.png | Fila de Aprovações com um desconto pendente]** -->
<!-- VIDEO: **[VIDEO: aprovar.mp4 | Aprovar um desconto | capa: aprovacoes.png | legenda: aprovar.vtt]** -->

<!-- modo:com-cmpcp -->
<!-- capitulo: Pré-vendas -->

## Como faço para enviar um negócio ao pré-vendas? {#enviar-presales}

**Para que serve:** pedir à equipe de pré-vendas a análise e a proposta. O caso completo está no [processo com pré-vendas](#p-prevendas).

**Quem pode:** quem altera dados.

1. Anexe o edital ou o pedido do cliente na aba **Documentos**.
2. Abra a aba do **CMPCP** no negócio.
3. Clique em **Enviar para o CMPCP**.
4. Confira a ficha que a IA propôs. São obrigatórios: título, vertical, descrição, prazo de entrega, validade da proposta, idioma de saída, idioma da proposta, orientação de marca, modalidade de compra.
5. Marque os documentos que vão junto e clique em **Enviar para o CMPCP**. Sem nenhum marcado, confirme o envio só da ficha.

**Depois:** a demanda aparece na mesma aba, com o andamento de cada passo.

**O que pode dar errado:** veja a [tabela de erros do envio](#p2c-enviar).

## Como faço para acompanhar ou cancelar uma demanda? {#demanda}

Para acompanhar:

1. Abra o negócio e a aba do **CMPCP**.
2. Clique em **Atualizar estado**.
3. Para ver o projeto no outro sistema, clique em **Abrir no CMPCP**.

Para cancelar:

1. Clique em **Cancelar demanda**.
2. Escreva a justificativa, com pelo menos 10 letras, e clique em **Pedir cancelamento**.
3. Seu líder direto abre a mesma aba e clica em **Aprovar cancelamento** ou em **Recusar**.

**Depois:** nada é mandado ao pré-vendas antes da aprovação do líder.

**Se o envio falhou ou está pendente:** clique em **Reenviar**, confira os arquivos e clique em **Confirmar reenvio**.

**Se o pré-vendas devolver:** clique em **Revisar e reenviar**, corrija a ficha e clique em **Reenviar para o CMPCP**.

## Como faço para receber a proposta do pré-vendas? {#receber-proposta}

1. Quando o aviso **Proposta entregue pelo CMPCP** chegar no sino, abra o negócio.
2. Abra a aba **Propostas**.
3. Clique em **Baixar proposta (PDF)**.
4. Envie ao cliente pelo seu e-mail.

**Depois:** o menu **Propostas** lista todas.

> **Atenção:** essa proposta não se edita nem se aprova no CMCRM. Mudança de preço ou escopo vira uma versão nova no CMPCP. O aceite do cliente também é registrado lá.

## Como faço para ver a aba Mensagens do negócio? {#mensagens}

1. Abra o negócio e a aba **Mensagens**.

> **Atenção:** o que você escreve na aba **Mensagens** fica só no CMCRM. A pré-venda não recebe. Para falar com ela, combine por fora do sistema.

Sem mensagens, a tela mostra **Nenhuma mensagem ainda**, a frase "Mensagens trocadas entre Comercial e Pré-vendas sobre esta oportunidade aparecem aqui.", o botão **Escolher arquivo** e o botão **Enviar**.

## Como faço para confirmar um ganho quando o cliente aceita? {#aceite}

1. Abra o sino.
2. No aviso de aceite, clique em **Marcar como ganha**.
3. A ficha abre com a janela de ganho. Informe a data e clique em **Confirmar**.

**Depois:** o negócio só é ganho quando você confirma. Se fechar a janela, o aviso continua lá.

<!-- capitulo: Propostas -->

## Como faço para arquivar uma proposta? {#arquivar-proposta}

**Quem pode:** Administrador, Gestor e Diretor.

1. Abra **Vendas** e **Propostas**.
2. Clique em **Arquivar** na linha e confirme.

**O que pode dar errado:** *arquivar proposta é restrito à gestão.* Peça ao seu gestor.
<!-- /modo -->

<!-- capitulo: Liderar -->

## Como faço para dar responsável a um negócio? {#sem-responsavel}

**Para que serve:** não deixar negócio sem dono.

**Quem pode:** Administrador, Executivo, Gestor e Diretor.

1. Abra **Vendas** e **Sem responsável**.
2. Na linha, escolha a pessoa em **Escolher responsável…**.
3. Clique em **Atribuir**.

**Depois:** o negócio sai da fila e a pessoa passa a vê-lo. A fila mostra negócios abertos sem responsável. Para a liderança, mostra também os de quem foi desativado.

**O que pode dar errado:**

- *"O responsável precisa ter perfil comercial."* Escolha um Executivo, Gestor ou Diretor.
- *"Esta oportunidade já é deste responsável."* Nada a fazer.

Se o negócio já tem responsável ativo, a troca é na ficha dele, em **Trocar responsável**, ou em **Oportunidades**, marcando várias linhas na tabela.

<!-- VIDEO: **[VIDEO: sem-responsavel.mp4 | Distribuir negócios sem responsável | capa: sem-responsavel.png | legenda: sem-responsavel.vtt]** -->

## Como faço para trocar o responsável de empresas? {#dono-empresa}

**Quem pode:** quem tem permissão de trocar responsável.

1. Abra **Empresas**.
2. Marque as caixas das empresas.
3. Escolha a pessoa e clique em **Atribuir responsável**.

Para uma só empresa: abra a ficha, clique em **Editar**, mude o **Responsável** e clique em **Salvar alterações**.

**O que pode dar errado:** *"Esta empresa já tem responsável."* Seu perfil não pode trocar. Peça ao gestor.

## Como faço para criar uma meta? {#metas}

**Para que serve:** acompanhar um alvo de vendas ou de atividade.

**Quem pode**

- **Meta pessoal**, para o seu próprio acompanhamento: quem altera dados. O Gestor, o Diretor e o Administrador também veem. Só você altera ou remove.
- **Meta oficial** para a empresa, equipe ou vendedor: Administrador e Diretor. O Executivo cria meta oficial só para si.

Meta pessoal:

1. Abra o **Meu Dia** e clique em **+ Meta**.
2. Escolha **Início do período**, **Fim do período** e **Métrica** (o que será medido).
3. Informe o **Valor da meta**.
4. Clique em **Cadastrar meta**.

Meta oficial:

1. Abra **Relatórios** e a aba **Metas e forecast**.
2. Clique em **+ Meta**.
3. Escolha o **Alvo** (organização, equipe ou vendedor), o período, a métrica e o valor. Se ela fizer parte de uma meta maior, escolha a **Meta superior**.
4. Clique em **Cadastrar meta**.

**Depois:** a tabela mostra meta, realizado e quanto foi atingido.

Meses já fechados podem mostrar outro número: o negócio reaberto e o ganho da última noite passam a contar no mês em que foram ganhos.

**O que pode dar errado:**

- *A meta superior é recusada.* Ela precisa usar a mesma métrica.
- *"Já existe uma meta para este escopo e período."* Remova a antiga com **Remover** ou mude o período.
- *"Perfil sem permissão para cadastrar metas da organização."* Peça ao Diretor ou ao Administrador.

<!-- IMAGEM: **[PRINT: metas.png | Metas e forecast]** -->

## Como faço para ver os relatórios? {#relatorios}

**Quem pode:** quem tem permissão de relatórios. De fábrica, todos os perfis.

1. Abra **Inteligência** e **Relatórios**.
2. Escolha a aba:

| Aba | O que responde |
| --- | --- |
| Visão geral | Quanto há aberto, ganho, em risco e atrasado |
| Pipeline em risco | Quais negócios pedem ação |
| Qualidade dos dados | Quais cadastros estão incompletos |
| Métricas de fechamento | Taxa de vitória, tempo de venda, motivos de perda |
| Metas e forecast | Metas e previsão |
| Atividade por vendedor | Reuniões, tarefas e contatos por pessoa |
| Origem de leads | De onde vêm os leads que viram venda |
| Estimativa × realidade | Quanto o valor previsto acertou |
| Relatório manual | Um relatório montado por você |

Meses já fechados podem mostrar outro número: o negócio reaberto e o ganho da última noite passam a contar no mês em que foram ganhos. As sugestões de análise contavam pela data da última edição do negócio. Agora contam pela data em que ele foi ganho ou perdido; por isso o valor do mês anterior pode mudar bastante.

**O que pode dar errado:** a aba está vazia? Confira o período em **De** e **Até**.

## Como faço para cobrar ação de um vendedor? {#acao-vendedor}

**Quem pode:** quem altera dados e vê o negócio.

1. Abra **Pipeline em risco**, no menu **Inteligência**.
2. Na linha do negócio, clique em **Criar ação ao vendedor**.
3. Escreva o **Título**, o que o vendedor vai receber e o **Prazo**.
4. Clique em **Criar ação**.

**Depois:** vira uma tarefa para o responsável.

## Como faço para corrigir cadastros incompletos? {#qualidade}

1. Abra **Qualidade dos dados**, no menu **Inteligência**.
2. Cada quadro é um problema. Clique no nome para corrigir no cadastro.
3. Ou marque várias linhas e clique em **Criar tarefa para os selecionados**.

Administrador, Executivo e Gestor também podem atribuir responsável às linhas marcadas.

## Como faço para montar um relatório? {#relatorio-manual}

**Quem pode:** quem altera dados e vê relatórios.

1. Abra **Relatórios** e a aba **Relatório manual**.
2. Escolha **Métrica**, **Dimensão** e **Tipo de gráfico**.
3. Informe o período, se pedir.
4. Clique em **Visualizar**.
5. Para guardar, dê um nome e clique em **Salvar relatório**.

**Depois:** o relatório fica em **Relatórios salvos**, com **Abrir** e **Remover**.

## Como faço para olhar o pipeline como gestor? {#pipeline}

1. Abra **Vendas** e **Pipeline**.
2. Filtre pelo funil e pelo tipo de negócio.

A tela mostra a previsão de fechamento por mês, o tempo em cada etapa, a conversão, a comparação entre vendedores e os negócios parados há 21 dias ou mais. O botão **Analisar com IA** pede uma leitura da IA.

## Como faço para perguntar aos dados (Análise de IA)? {#analise-ia}

**Quem pode:** todos consultam. Pedir, salvar, agendar e remover é para quem altera dados.

1. Abra **Inteligência** e **Análise de IA**.
2. Escreva a pergunta, como "compare a taxa de vitória deste ano com a do ano passado". Ou escolha uma análise pronta.
3. Clique em **Analisar** e espere.
4. Para guardar, dê um nome em **Salvar esta análise como**.
5. Para repetir sozinho, escolha a **Frequência**: diária, semanal ou mensal.

**Depois:** a resposta vem com texto, gráficos ou tabelas. **Rodar de novo** atualiza.

**Para cuidar das análises guardadas:** em **Análises salvas**, clique em **remover**. Em **Agendadas**, use **desativar**, **ativar** ou **remover**. **remover** apaga na hora, sem perguntar.

**O que pode dar errado:** *"Descreva o que você quer analisar."* Escreva a pergunta. Se não houver resposta, a IA pode estar fora ou sem limite.

<!-- capitulo: IA e automações -->

## Como faço para pedir ajuda ao Copiloto? {#copiloto}

**Para que serve:** perguntar em português sobre seus negócios, tarefas, reuniões, conversas, propostas e documentos, e sobre como usar o CMCRM.

**Quem pode:** todos. Ele só responde sobre o que o seu perfil vê.

1. Clique no ícone do Copiloto, no alto.
2. Escreva a pergunta e envie.
3. Para começar outro assunto, clique em **Nova conversa**.

**Depois:** a resposta aparece no painel. O Copiloto só consulta: ele não cria, não altera e não envia nada.

**O que pode dar errado:** *"Não foi possível enviar a mensagem."* Espere um minuto e tente de novo.

## Como faço para saber o que a IA faz? {#ia}

A IA **pode**, quando a empresa a configurou:

- escrever o resumo do dia;
- analisar uma conta, um lead ou o pipeline;
- responder no Copiloto e na **Análise de IA**;
- transcrever e resumir gravações;
- sugerir ações, que aparecem em **Aprovações**.

A IA **não** decide por você. Sugestão que pede mudança espera uma pessoa em **Aprovações**. O Copiloto não altera nada. Nenhum contato entra em um negócio sem você confirmar. O que os agentes fazem sozinhos é definido pelo administrador.

A IA erra. Confira antes de usar com o cliente.

## Como faço para entender as tarefas e avisos automáticos? {#automacoes}

O administrador pode criar regras do tipo "quando acontecer isto, faça aquilo". Elas criam tarefas ou mandam avisos sozinhas, por exemplo perto de uma renovação. A tarefa criada vai para o dono do registro que disparou a regra.

Quem vende não configura essas regras. Recebeu uma tarefa que não faz sentido? Avise quem administra.

<!-- capitulo: Avisos e ajuda -->

## Como faço para ler meus avisos? {#avisos}

1. Clique no sino.
2. Clique no aviso para abrir o registro.
3. Use **Marcar como lido** ou **Marcar todos como lidos**.

Chegam avisos de aprovação pendente ou decidida, negócio sem contato há muito tempo, fechamento atrasado e, quando há, assuntos do sistema.

## Como faço para reportar um problema? {#problema}

1. Clique em **Reportar problema**, no rodapé.
2. Escreva **O que aconteceu?**: o que você fez e o que esperava.
3. Se quiser, clique em **Anexar captura de tela**. Confira se a imagem não mostra o que não deve.
4. Clique em **Enviar relato**.

**Depois:** o relato vai ao suporte, com a página em que você estava.

<!-- capitulo: Liderar -->

## Como faço para cuidar do catálogo de produtos? {#catalogo}

**Quem pode:** quem altera dados.

1. Abra **Vendas** e **Produtos**.
2. Para incluir, clique em **+ Produto**. Informe **Código**, **Nome**, **Unidade** e **Preço de referência**. Clique em **Criar produto**.
3. Para mudar, clique em **Editar**. Para parar de vender sem apagar, mude a **Situação** para **Inativo** e clique em **Salvar**.
4. Para tirar do catálogo, clique em **Editar** e em **Remover**. Se o produto já está em propostas, a tela avisa. Confirme em **Remover mesmo assim**. As propostas já criadas não mudam.

<!-- capitulo: Consulta -->

## Referência por tela {#telas}

| Tela | Onde fica | Para que serve | Como usar |
| --- | --- | --- | --- |
| Meu Dia | menu | Pendências, riscos, metas e agenda do dia | [Ver](#meu-dia) |
| Calendário | menu | Compromissos por mês, semana, dia ou lista | [Ver](#calendario) |
| E-mail | menu | Envio e conversas guardadas | [Ver](#email) |
| Tarefas | Trabalho | Lista de tarefas | [Ver](#tela-tarefas) |
| Reuniões | Trabalho | Reuniões, gravações e resumos | [Ver](#reunioes) |
| Aprovações | Trabalho | Pedidos que esperam decisão | [Ver](#aprovar) |
| Grupos econômicos | Relacionamentos | Empresas do mesmo grupo | [Ver](#grupo) |
| Empresas | Relacionamentos | Cadastro e ficha das empresas | [Ver](#ficha-empresa) |
| Pessoas | Relacionamentos | Contatos | [Ver](#contato) |
| Leads | Vendas | Interessados que ainda não são negócio | [Ver](#lead) |
| Oportunidades | Vendas | Negócios em tabela ou Kanban | [Ver](#funil) |
| Sem responsável | Vendas | Negócios sem dono | [Ver](#sem-responsavel) |
| Pipeline | Vendas | Previsão e gargalos | [Ver](#pipeline) |
| Produtos | Vendas | Catálogo usado nas propostas | [Ver](#catalogo) |
| Relatórios | Inteligência | Painéis, metas e relatórios | [Ver](#relatorios) |
| Análise de IA | Inteligência | Perguntas em texto | [Ver](#analise-ia) |
| Minha conta | Menu do usuário | Telefone, cargo e agenda | [Ver](#agenda-google) |
<!-- modo:com-cmpcp -->
| Mensagens | menu e aba do negócio | A aba Mensagens do negócio | [Ver](#mensagens) |
| Propostas | Vendas | Todas as propostas | [Ver](#receber-proposta) |
<!-- /modo -->

## Dúvidas comuns {#duvidas}

**Por que não vejo um cliente que sei que existe?** Ele é de outra pessoa e seu perfil mostra só o que é seu.

**Apaguei sem querer. E agora?** Arquivar não apaga. O Administrador desarquiva.

**A resposta do cliente não apareceu no CMCRM.** O CMCRM não lê caixas de e-mail. Veja na sua caixa.

**O botão existe mas não responde.** A licença pode estar em modo de leitura. Passe o mouse sobre o botão para ver o motivo e avise o administrador.

**Quem vê o que eu faço?** As mudanças ficam no **Histórico** e na auditoria, com nome, dia e hora.

**Posso apagar o histórico?** Não.

## Vocabulário {#vocabulario}

| Palavra | O que quer dizer |
| --- | --- |
| Lead | Alguém que mostrou interesse e ainda não é um negócio |
| Oportunidade, negócio | Uma venda em andamento |
| Funil, pipeline | As etapas por onde um negócio passa |
| Etapa | Um passo do funil |
| Kanban | Quadro com uma coluna por etapa |
| Stakeholder | Pessoa que influi na decisão da compra |
| Vertical, subvertical | O ramo do negócio |
| Alçada | Até quanto de desconto cada pessoa pode aprovar |
| Briefing | Resumo curto |
| Forecast | Previsão de vendas |
| Copiloto | Assistente de IA que responde perguntas |
| CMIaM | Sistema de acesso e senhas da empresa |
| CMPCP, pré-vendas | Sistema e equipe que preparam a proposta técnica |
