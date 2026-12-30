# Perguntas frequentes

**Esqueci a senha. Como recupero?**
Se a organização tem servidor de envio configurado, clique em **Esqueci minha senha** na tela de entrada e informe o seu e-mail. O link vale 30 minutos e uma única vez. Sem servidor de envio, peça ao administrador uma senha provisória. Com o CMIaM, a recuperação é feita lá.

**Errei a senha e o produto diz "tente novamente em N s". O que faço?**
Depois de 5 senhas erradas na mesma conta (ou 20 erradas vindas do mesmo computador ou rede) o acesso fica pausado por até 15 minutos, mesmo que você digite a senha certa. Espere o tempo indicado e entre de novo. Nada fica bloqueado para sempre; se precisar entrar antes, peça ao administrador.

**A tela diz que a senha provisória venceu ou já foi usada. O que faço?**
Peça outra a quem administra o CMCRM na sua organização. Se você é o administrador, peça a quem cuida do servidor. A provisória vale por 24 horas e para uma única entrada.

**O produto pediu para trocar a senha. Por quê?**
É o comportamento depois do primeiro acesso ou de uma redefinição pelo administrador.

**Um menu não aparece para mim.**
O seu perfil de acesso não inclui aquela área. O administrador ajusta o perfil. Os itens de Administração só aparecem para administradores.

**Não aparece o botão "Enviar para pré-vendas".**
A instalação não está pareada com o PreSales. Confira o selo no topo da aba PreSales. O pareamento é feito no CMSaaS pelo administrador da plataforma.

**O valor da minha oportunidade mudou sozinho.**
Quando o pré-vendas propõe um valor, ele substitui o da oportunidade. A Trilha de valor, na Visão geral, mostra quem mudou, quando e o valor anterior.

**Uma oportunidade apareceu em "Sem responsável".**
A empresa não tem responsável cadastrado ou a oportunidade veio do pré-vendas. Atribua alguém na própria fila. Se veio do pré-vendas, os administradores já foram avisados no sino.

**O envio de um arquivo foi recusado.**
Arquivos passam por antivírus e por limite de tamanho (a tela de Documentos informa o limite). Documentos enviados à IA têm limite de 300 páginas.

**O produto avisou de um possível duplicado.**
Não crie um segundo cadastro. Peça ao administrador para fundir os registros.

**Por que a IA não executou a ação?**
Ações de IA que alteram dados seguem as regras de aprovação da organização. Procure o pedido em Aprovações.

**Posso editar a proposta que o pré-vendas mandou?**
Não pelo CMCRM. A proposta chega como registro ("Entregue pelo Pre-Sales"), com o arquivo em PDF. Mudanças acontecem no PreSales e chegam como nova versão.

**A tela carrega e trava na primeira chamada.** (administrador)
Confira se a origem usada no navegador está em `WEB_ORIGIN` e, atrás de um nome de domínio, em `VITE_HOSTS_ALTERNATIVOS`.

**Nenhuma retenção de dados está apagando nada.** (administrador)
É o esperado até alguém ativar a política em Privacidade e Retenção. Depois de ativada, a operação confere se o agendador de retenção existe.

**Apareceu "Sua conta foi desativada" ao entrar.**
O administrador da sua empresa desativou o seu acesso. Fale com ele; só ele reativa a conta. Se a sua organização usa o CMIaM, a conta ligada ao CMIaM é reativada lá; a conta local o administrador reativa em Administração > Usuários ("Mostrar inativos" > Reativar).

**Onde vejo o que mudou no produto?**
No [CHANGELOG](../../CHANGELOG.md).

## Por que o total das oportunidades é maior que a soma do Kanban?

O Kanban e o gráfico de funil mostram só o funil padrão. Os totais no topo de Oportunidades e de Relatórios somam todos os funis. Na visão Tabela aparecem os negócios de todos eles.

## A IA parou dizendo que chegou ao limite. O que faço?

Cada execução pode fazer até 10 chamadas de IA, contando as tentativas repetidas. O que já foi processado continua salvo. Peça um assunto por vez, ou envie o documento dividido em partes menores.
