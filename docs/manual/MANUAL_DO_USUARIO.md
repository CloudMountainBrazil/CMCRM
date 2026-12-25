# Manual do usuário — CMCRM

> Este é o primeiro manual de usuário do CMCRM. Ele cobre o suficiente do CRM para fazer sentido
> sozinho, mas o foco é a integração com o **PreSales** — a parte que ainda não tinha documentação
> nenhuma. Escrito a partir do produto rodando (versão de 28/08/2026), não de um roteiro planejado
> antes de existir.

## Sumário

1. [O que é o CMCRM](#1-o-que-é-o-cmcrm)
2. [O básico: empresas, pessoas, oportunidades, funil](#2-o-básico-empresas-pessoas-oportunidades-funil)
3. [A integração com o Pré-Vendas](#3-a-integração-com-o-pré-vendas)
4. [Perguntas frequentes](#4-perguntas-frequentes)

---

## 1. O que é o CMCRM

O CMCRM é o CRM comercial que registra empresas, pessoas, oportunidades e a comunicação em volta
delas (e-mail, reuniões, documentos), e as leva por um funil de vendas até o fechamento. Ele faz
parte de um conjunto de produtos orquestrados por uma plataforma interna (o "CMSaaS"): quando uma
instalação do CMCRM é assinante do produto de pré-vendas ("PreSales"), o CMCRM ganha uma segunda
aba em cada oportunidade — é o assunto principal deste manual.

## 2. O básico: empresas, pessoas, oportunidades, funil

- **Empresas** — o cadastro da conta (razão social, CNPJ, setor, tipo). Ficam em *Relacionamentos
  → Empresas*.
- **Pessoas** — os contatos de cada empresa, em *Relacionamentos → Pessoas*.
- **Oportunidades** — o negócio em si: valor, moeda, probabilidade, prazo, etapa. Vivem em *Vendas
  → Oportunidades* e, ao abrir uma, o CRM mostra uma página de detalhe com várias abas: Visão
  geral, Stakeholders, Atividades, Comunicações, Reuniões, Produtos, Propostas, Documentos,
  **PreSales** e Histórico.
- **Funil (Pipeline)** — em *Vendas → Pipeline*, mostra as oportunidades abertas por etapa
  (Novo Lead, e as seguintes até o fechamento).
- **Sem dono** — em *Vendas → Sem dono*, a fila de oportunidades sem um vendedor responsável
  atribuído. Ela é onde este manual volta na seção 3, porque uma das formas de uma oportunidade
  cair ali é o pré-vendas ter criado o registro sozinho.

Nenhum desses módulos é o foco aqui — quem quiser o roteiro completo de cada um encontra os campos
na própria tela, com ajuda contextual. O resto deste manual é sobre a aba PreSales.

## 3. A integração com o Pré-Vendas

### 3.1 O que é "modo integrado", e onde ele é ligado

**O CMCRM não liga a própria integração.** Quem decide se esta instalação está pareada com uma
instalação do PreSales é o painel do CMSaaS — o CMCRM só *reflete* esse estado. Na prática:

- O pareamento é por **instalação inteira**, não por empresa ou oportunidade dentro dela: quando
  o CMSaaS entrega a chave do par, TODA organização (tenant) deste CMCRM passa a ver
  "Integrado", e nenhuma pode ficar integrada sozinha enquanto as outras não.
- Se a instalação nunca recebeu a chave, ou se o par foi desfeito do lado do CMSaaS, a aba
  PreSales de qualquer oportunidade mostra o bloco **"Integração com o PreSales"** com o selo
  **"Não integrado"** e a razão em texto — por exemplo, *"Nenhum par com o PreSales está declarado
  no CMSaaS para esta instalação."*

![Aba PreSales de uma oportunidade quando a instalação não está pareada com o PreSales — bloco "Integração com o PreSales" com o selo "Não integrado" e o motivo em texto](screenshots/01-oportunidade-aba-presales-nao-pareado.png)

Quando não integrado, o botão de envio simplesmente **não aparece** — o CMCRM não esconde atrás de
um clique um recurso que não vai funcionar; ele explica, no lugar do botão, por que ele não está
ali. O botão "Verificar agora" força uma nova checagem contra o CMSaaS, útil logo depois que
alguém configurou o par do outro lado.

Quando o par existe mas os dois ambientes são diferentes (por exemplo, este CMCRM em produção
pareado com um PreSales de teste), a tela também avisa com um selo de "Ambientes cruzados" — é o
alerta que evita que dado de teste entre por engano num CRM real.

### 3.2 O botão "Enviar para pré-vendas"

Com a instalação integrada, o botão aparece no topo da aba PreSales de qualquer oportunidade:

![A aba PreSales integrada, com o botão "Enviar para pré-vendas"](screenshots/03-oportunidade-aba-presales-pareado.png)

Ao clicar, abre um formulário com a **ficha do projeto** que o pré-vendas vai receber:

![O formulário "Enviar para pré-vendas" aberto, com a ficha preenchida e o aviso do que viaja e do que não viaja](screenshots/02-formulario-envio-presales.png)

Se a oportunidade tem documentos anexados com texto já extraído (editais, RFPs em PDF, por
exemplo), a IA do CRM lê esse texto e **pré-preenche a ficha** com os campos que consegue inferir:
título, vertical, prazo de entrega, validade da proposta, orientação de marca (se o cliente exige
uma marca específica, aceita qualquer uma, ou já tem um padrão vigente) e modalidade de compra.
Sem texto extraído, a ficha começa vazia e o vendedor preenche à mão — os dois caminhos são
legítimos; o que a D09 do projeto exige é a ficha completa, não que ela tenha nascido de IA.

**Seis campos são obrigatórios**: título, vertical, descrição, prazo de entrega, validade da
proposta e orientação de marca. Uma ficha incompleta **não é enviada** — o CRM devolve, na hora,
quais campos faltam (pelo nome, não pelo código técnico). É a garantia de que o pré-vendas nunca
abre um projeto sem o mínimo para trabalhar.

O bloco "O que viaja, e o que não viaja" no rodapé do formulário não é decoração: ele existe porque
quem aperta o botão é quem responde pelo dado que sai do CRM. Viajam a empresa por referência
(razão social, CNPJ, setor), o retrato da oportunidade (valor, probabilidade, margem quando
informada, prazo, riscos, origem, etapa), a ficha, os documentos marcados com o hash e o texto já
extraído, e o nome de quem enviou. **Não viaja nenhum contato pessoal** — nem pessoas da empresa,
nem e-mail, nem telefone.

### 3.3 O envio acontece em segundo plano

Depois de confirmado, o envio não trava a tela esperando o pré-vendas responder — ele roda em
segundo plano, e o vendedor vê o estado real da entrega em cada demanda listada na aba: **Aguardando
entrega**, **Entregando**, **Entregue** ou **Falhou**. Uma entrega que falhou pode ser reenviada
pelo botão "Reenviar", sem começar o formulário de novo.

A demanda só aparece como **Entregue** quando ela e todos os arquivos estão no CMPCP. Enquanto os
arquivos sobem, aparece **Enviando arquivos**. Se algum não chegar, aparece **Falta arquivo**, com o
motivo ao lado do nome e o botão "Reenviar arquivo", que envia só o que falta. Ao reenviar, o arquivo volta a
"aguardando"; se o reenvio não começar, ele volta a "falhou", com o motivo.

### 3.4 A aba PreSales da oportunidade

Depois de entregue, a aba PreSales passa a mostrar, por demanda:

- **A barra de fase** — os marcos da demanda em sequência (Assumida, Análise técnica iniciada,
  Precificação pronta…) e, ao final, o estado atual em destaque ("agora: Em análise").
- **O cartão da demanda** — quem enviou, quando, quem assumiu do lado do pré-vendas, a referência
  da demanda, e os botões de ação disponíveis para aquele estado (Reenviar, Atualizar estado,
  Cancelar demanda).
- **O painel do projeto** — assim que o pré-vendas conta o que está fazendo: o status
  ("Aguardando o cliente", "Análise em andamento" etc.), o responsável de lá, o resumo do escopo,
  os **riscos técnicos** (com a severidade em cor) e o estado da **POC** (prova de conceito),
  quando existir uma.
- **A timeline detalhada** — cada evento, na ordem real dos fatos (não da chegada da mensagem —
  quando os dois horários divergem, a tela mostra os dois).

![A aba PreSales com a barra de fase, o resumo da proposta, o cartão da demanda, o painel do projeto (status, riscos, POC) e a timeline](screenshots/03-oportunidade-aba-presales-pareado.png)

Tudo isso **atualiza sozinho**, sem precisar recarregar a página: a aba mantém um canal aberto com
o servidor e redesenha o cartão assim que um evento novo chega do PreSales — inclusive depois que
a entrega já terminou, que é justamente quando o trabalho técnico do outro lado começa (assumir,
analisar, precificar, propor).

### 3.5 O que volta: proposta, valor e a trilha

Quando o pré-vendas monta uma proposta, ela aparece resumida no topo da aba ("Proposta do
Pre-Sales — Versão N, valor, status, quantidade de itens"), com um link para a aba **Propostas**
da oportunidade, onde vive a proposta completa: itens, documento, aprovação e todas as versões
anteriores. A aba PreSales não duplica essa tela — ela só avisa, sem o vendedor precisar trocar de
aba, que uma proposta chegou.

**O valor que o pré-vendas está trabalhando SOBRESCREVE o valor da oportunidade** assim que ele é
calculado — não é uma sugestão ao lado. Essa mudança fica registrada na **Trilha de valor**, na aba
Visão geral: quem mudou (vendedor, IA, precificação ou proposta do pré-vendas), quando, o valor de
antes e o de depois, e em qual etapa do funil a oportunidade estava naquele momento. É assim que um
vendedor que abre a oportunidade dias depois e encontra um número diferente do que digitou entende
o porquê, sem precisar perguntar.

### 3.6 Cancelamento: sempre com justificativa, sempre com aprovação

Pedir o cancelamento de uma demanda **exige justificativa e a aprovação do líder direto** do
vendedor (o gerente da equipe dele, ou o administrador da organização quando ele não tem equipe
ou o gerente saiu). Nada é mandado ao pré-vendas antes dessa aprovação. O botão "Cancelar demanda"
só aparece depois que a demanda foi entregue e enquanto não há um pedido em aberto.

![O formulário de pedido de cancelamento aberto, com a justificativa preenchida e o aviso de que a aprovação do líder direto é obrigatória](screenshots/05-cancelamento-formulario.png)

A justificativa precisa de pelo menos 10 caracteres. Depois de enviado o pedido, ele fica visível
na oportunidade como pendente, com o nome de quem pediu e de quem precisa decidir — e só quem foi
nomeado (o líder direto ou um administrador) vê os botões para aprovar ou recusar.

![O pedido de cancelamento pendente, aguardando a decisão do líder direto, com o nome de quem precisa aprovar](screenshots/06-cancelamento-pendente-aprovacao.png)

Aprovado o pedido, o cancelamento ainda segue para o pré-vendas em segundo plano — o desfecho final
(confirmado por eles, ou aguardando quem assumiu lá encerrar) aparece na mesma linha assim que
chega.

### 3.7 Atualizar a oportunidade depois do envio

Mudar algo na oportunidade depois que ela já foi enviada **não sobrescreve** o trabalho que o
pré-vendas já começou. A mudança vira uma **atualização pendente**, contada no cartão da demanda
("N atualização(ões) enviada(s) aguardando decisão do pré-vendas") — é o outro lado quem decide
como incorporar essa mudança, e o CRM só registra que ela foi mandada, sem presumir que foi aceita.

### 3.8 Expurgo em cascata

Apagar um documento ou uma empresa no CRM também remove a cópia correspondente do lado do
PreSales — o expurgo não fica pela metade, com o dado ainda existindo do outro lado depois de
apagado aqui.

### 3.9 O caminho secundário: quando o pré-vendas começa

Nem toda oportunidade nasce no CMCRM. O pré-vendas também pode receber um edital diretamente (pela
própria ferramenta dele, fora do CMCRM) e subir o projeto sem que o vendedor tenha cadastrado nada
antes. Quando isso acontece, é o PreSales quem busca ou cria a empresa e a oportunidade aqui no
CRM — não existe, dentro do CMCRM, uma tela para o vendedor fazer essa busca ou criação por esse
caminho: é o pré-vendas quem chama.

Se a empresa que ele criou (ou encontrou) **não tem dono**, a oportunidade nasce **sem dono** e cai
na fila de *Vendas → Sem dono*, esperando alguém assumir:

![A fila de Oportunidades sem dono, com uma linha marcada com o selo "Pre-Sales" (veio do caminho secundário) e outra sem selo (cadastro do CRM sem dono atribuído)](screenshots/04-fila-oportunidades-sem-dono.png)

O selo **"Pre-Sales"** na coluna Origem é o que diferencia essa espécie de linha das outras: uma
oportunidade que veio pronta do pré-vendas de uma que simplesmente ficou sem responsável no
cadastro comum do CRM — são duas situações diferentes, e pedem conversas diferentes com quem vai
assumir. Atribuir um responsável (escolher na lista e clicar em "Atribuir") tira a linha da fila
na hora.

## 4. Perguntas frequentes

**Não aparece o botão "Enviar para pré-vendas". Por quê?**
A instalação não está em modo integrado — confira o selo no topo da aba PreSales. Se disser "Não
integrado", fale com o administrador do CMSaaS: é lá que o par com o PreSales é ligado, o CMCRM não
tem esse controle. Se o selo já diz "Integrado" mas o botão ainda não aparece, tente "Verificar
agora" — o estado é lido do banco, atualizado depois de cada verificação, não a cada carregamento
de tela.

**Enviei a ficha e recebi um erro dizendo que ela está incompleta. O que fazer?**
O erro lista os campos que faltam pelo nome (por exemplo, "falta a validade da proposta"). Volte ao
formulário, preencha o que falta e envie de novo — nenhum dado se perde entre uma tentativa e
outra.

**O valor da minha oportunidade mudou sozinho. Alguém errou?**
Não necessariamente — quando o pré-vendas precifica ou propõe um valor, ele substitui o valor da
oportunidade por decisão do produto (D21), e a mudança fica registrada na Trilha de valor, na aba
Visão geral, com quem mudou, quando e o valor anterior.

**Posso editar a proposta que o pré-vendas mandou?**
Não pela aba Propostas do CMCRM — o CRM registra a proposta que chegou (itens, valor, aprovação),
mas não a edita nem a reaprova por aqui. Mudanças acontecem do lado do pré-vendas e chegam como uma
nova versão.

**Pedi um cancelamento e nada aconteceu. Travou?**
Não — o pedido depende da aprovação do seu líder direto (ou de um administrador, se você não tem
equipe). Confira quem está listado como responsável pela aprovação no próprio card do pedido
pendente; é essa pessoa quem precisa agir.

**Uma oportunidade apareceu na fila "Sem dono" com o selo "Pre-Sales". De onde ela veio?**
O pré-vendas recebeu um edital ou projeto por fora do CMCRM e criou (ou encontrou) a empresa e a
oportunidade aqui, pela integração. Como a empresa não tinha um dono cadastrado, a oportunidade
nasceu sem responsável. Atribua alguém na própria fila para tirá-la de lá.

**Apaguei um documento da oportunidade sem querer, depois de já ter enviado ao pré-vendas. E agora?**
O expurgo é em cascata: a cópia do lado do pré-vendas também é removida. Se o documento ainda era
necessário, será preciso reenviá-lo.
