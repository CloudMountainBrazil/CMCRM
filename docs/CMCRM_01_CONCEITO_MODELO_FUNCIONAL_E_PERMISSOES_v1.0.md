# CMCRM — Conceito, Modelo Funcional, Dados, IA e Permissões v1.0  
  
**Status:** fonte de verdade funcional   
**Data:** 28 de julho de 2026   
**Produto:** CMCRM — nome provisório   
**Empresa:** CloudMountain  
  
---  
  
## 1. Resumo executivo  
  
O CMCRM será um sistema operacional comercial B2B orientado a vendas consultivas. Seu valor não estará apenas em armazenar cadastros ou apresentar o pipeline, mas em observar o trabalho comercial, transformar interações dispersas em memória confiável e conduzir o usuário aos próximos passos.  
  
### 1.1 Definição central  
  
> O CMCRM acompanha o trabalho comercial, organiza automaticamente a memória de contas e oportunidades e prepara ou executa os próximos passos dentro de limites aprovados pela empresa.  
  
### 1.2 Resultado esperado  
  
O vendedor deve dedicar menos tempo a preencher o CRM e mais tempo a:  
  
- compreender o cliente;  
- preparar reuniões;  
- responder comunicações;  
- manter compromissos;  
- construir cobertura de stakeholders;  
- avançar oportunidades.  
  
O gestor deve receber:  
  
- pipeline mais confiável;  
- contexto das oportunidades;  
- riscos explicados;  
- compromissos claros;  
- alertas acionáveis;  
- evidências de atividade;  
- melhor previsibilidade.  
  
### 1.3 Inspirações adotadas  
  
Do **Twenty**:  
  
- consistência de navegação;  
- modelo de objetos, campos e relações;  
- tabelas, Kanban, calendário e visualizações salvas;  
- painel lateral e página completa;  
- e-mail e calendário associados aos registros;  
- experiência configurável sem transformar o produto em um construtor genérico no MVP.  
  
Do **DeskcommCRM**:  
  
- agentes que operam o CRM;  
- configuração por organização;  
- memória e RAG;  
- skills situacionais;  
- roteamento de intenção;  
- versionamento e publicação de agentes;  
- transferência para humanos;  
- follow-ups duráveis;  
- rastreabilidade, orçamento e limites;  
- onboarding persistente.  
  
O CMCRM não será um fork visual ou funcional de nenhum dos projetos.  
  
---  
  
# 2. Princípios do produto  
  
## 2.1 Trabalho normal primeiro  
  
O sistema deve capturar valor a partir da rotina existente:  
  
- e-mails;  
- reuniões;  
- calendários;  
- WhatsApp comercial;  
- notas;  
- documentos;  
- tarefas;  
- alterações comerciais;  
- integrações.  
  
O usuário não deve reproduzir manualmente no CRM o que já aconteceu em outro canal.  
  
## 2.2 Contexto antes de cadastro  
  
Cada tela precisa responder perguntas de negócio:  
  
- O que aconteceu?  
- O que foi combinado?  
- Quem decide?  
- O que está em risco?  
- O que está faltando?  
- Qual é o próximo passo?  
- Qual evidência sustenta a conclusão?  
  
## 2.3 Prioridades antes de dashboards  
  
A página inicial deve orientar ação. Gráficos e indicadores são secundários ao trabalho que precisa ser feito.  
  
## 2.4 IA operacional, não decorativa  
  
A IA poderá:  
  
- interpretar;  
- estruturar;  
- recomendar;  
- preparar;  
- executar ações autorizadas;  
- solicitar aprovação;  
- transferir para uma pessoa;  
- aprender por correção e curadoria.  
  
Não existirá um “chat de IA” como único ponto de valor.  
  
## 2.5 Controle humano proporcional ao risco  
  
Ações de baixo risco poderão ser automáticas. Ações de impacto comercial, financeiro, contratual ou destrutivo exigirão aprovação.  
  
## 2.6 Explicabilidade  
  
Recomendações devem apresentar:  
  
- motivo;  
- evidência;  
- registro relacionado;  
- ação proposta;  
- nível de confiança quando relevante;  
- consequência da aprovação;  
- possibilidade de editar, adiar, rejeitar ou desfazer.  
  
## 2.7 Portabilidade  
  
O mesmo produto deverá funcionar:  
  
- como SaaS multiempresa operado pela CloudMountain;  
- como instalação dedicada para um cliente;  
- integrado ao CMSaaS para operação, atualização e diagnóstico;  
- opcionalmente integrado ao PreSales Compliance Platform.  
  
## 2.8 Simplicidade progressiva  
  
O usuário comum verá o necessário para trabalhar. Administração, regras, agentes e integrações ficarão em áreas próprias.  
  
## 2.9 Sem dependência obrigatória de IA  
  
O CRM deve continuar funcional se:  
  
- não houver provedor configurado;  
- o orçamento mensal tiver sido atingido;  
- o provedor estiver indisponível;  
- a organização desativar IA;  
- uma instalação dedicada operar em modo restrito.  
  
## 2.10 Evidência antes de afirmação  
  
A IA não pode apresentar como fato:  
  
- risco;  
- avanço de estágio;  
- compromisso;  
- concorrente;  
- orçamento;  
- decisor;  
- prazo;  
  
sem apontar a origem ou indicar claramente que se trata de uma inferência.  
  
---  
  
# 3. Público e posicionamento  
  
## 3.1 Mercado inicial  
  
Empresas B2B com:  
  
- venda consultiva;  
- ciclo médio ou longo;  
- múltiplos stakeholders;  
- valor de oportunidade relevante;  
- produtos, projetos ou serviços complexos;  
- interação frequente por e-mail, reunião e WhatsApp;  
- participação de pré-vendas;  
- dificuldade de manter o CRM atualizado;  
- necessidade de previsibilidade comercial.  
  
## 3.2 Segmentos iniciais  
  
- tecnologia;  
- fabricantes;  
- distribuidores;  
- integradores;  
- engenharia;  
- infraestrutura;  
- segurança eletrônica;  
- telecomunicações;  
- consultorias;  
- serviços corporativos;  
- empresas que vendem projetos.  
  
## 3.3 Personas  
  
### Executivo comercial  
  
Responsável por contas e oportunidades. Precisa priorizar, preparar reuniões, responder clientes e manter o processo avançando.  
  
### Gestor comercial  
  
Precisa avaliar pipeline, riscos, cobertura de contas, atividades, qualidade de dados e necessidade de intervenção.  
  
### Pré-vendas  
  
Precisa receber contexto comercial completo, trabalhar escopo técnico e devolver riscos, requisitos e recomendações.  
  
### Administrador da organização  
  
Configura usuários, equipes, pipelines, integrações, privacidade, IA, agentes e autonomia.  
  
### Operador da plataforma  
  
Administra disponibilidade, implantação e atualização sem acesso automático ao conteúdo comercial.  
  
---  
  
# 4. Canais e integrações obrigatórias  
  
## 4.1 Google Workspace  
  
Escopo funcional:  
  
- Gmail;  
- Google Calendar;  
- OAuth;  
- caixas individuais;  
- caixas compartilhadas quando suportadas pelo modelo de autenticação;  
- sincronização incremental;  
- renovação de monitoramento;  
- reconciliação periódica;  
- filtros de privacidade;  
- criação de rascunhos;  
- envio conforme autonomia;  
- associação a empresa, pessoa e oportunidade;  
- ingestão de anexos autorizados.  
  
## 4.2 Microsoft 365  
  
Escopo funcional:  
  
- Outlook Mail;  
- Calendar;  
- Microsoft Graph;  
- caixas individuais;  
- caixas compartilhadas;  
- notificações de alteração;  
- renovação de assinaturas;  
- reconciliação;  
- filtros;  
- rascunhos;  
- envio controlado;  
- associação a registros;  
- ingestão de anexos autorizados.  
  
## 4.3 WhatsApp  
  
Somente números comerciais controlados pela empresa.  
  
O produto deverá suportar:  
  
- um ou mais números;  
- vínculo com equipe;  
- vínculo com pipeline;  
- horários;  
- responsáveis;  
- fila;  
- templates;  
- atendimento humano;  
- agente de atendimento inicial supervisionado;  
- histórico e status;  
- transferência;  
- mídia;  
- consentimento e opt-out quando aplicável.  
  
Números pessoais de vendedores estão fora do escopo.  
  
## 4.4 Configuração  
  
Todas as configurações comerciais e de integração devem estar disponíveis no painel administrativo. Não haverá configuração manual por tenant em arquivo `.env`.  
  
Segredos estruturais da plataforma poderão permanecer na infraestrutura, mas credenciais específicas do cliente serão gerenciadas pela interface, cifradas e nunca retornadas em texto aberto.  
  
---  
  
# 5. Modelos de implantação e IA  
  
## 5.1 Implantação SaaS  
  
- plataforma operada pela CloudMountain;  
- isolamento lógico forte;  
- planos, limites e consumo;  
- atualização centralizada;  
- observabilidade central;  
- opção de recursos compartilhados ou dedicados por plano;  
- provisionamento automatizado;  
- controle de versão;  
- backup e recuperação conforme plano.  
  
## 5.2 Instalação dedicada  
  
- uma instância por cliente;  
- infraestrutura do cliente, da CloudMountain ou contratada;  
- mesma base de código;  
- atualização controlada;  
- diagnóstico e inventário pelo CMSaaS;  
- políticas específicas de dados;  
- possibilidade de identidade corporativa própria;  
- opção de componentes gerenciados ou locais;  
- procedimento de exportação e encerramento.  
  
## 5.3 Consumo de IA  
  
### Credencial do cliente — BYO Key  
  
A organização cadastra suas chaves para provedores autorizados.  
  
### Consumo CloudMountain  
  
A CloudMountain fornece acesso, mede consumo e cobra conforme plano ou excedente.  
  
### Modo sem IA  
  
O CRM deve permanecer funcional. Recursos inteligentes aparecem como pendentes, não como erros sistêmicos.  
  
---  
  
# 6. Terminologia oficial  
  
| Termo interno | Termo de interface | Definição |  
|---|---|---|  
| tenant | Organização | Empresa cliente do CMCRM |  
| workspace | Espaço de trabalho | Ambiente operacional da organização |  
| account | Empresa | Empresa ou entidade comercial cadastrada |  
| contact | Pessoa | Pessoa relacionada a empresas e oportunidades |  
| lead | Lead | Entrada ainda não qualificada |  
| opportunity | Oportunidade | Negócio identificado |  
| activity | Atividade | Registro universal de interação ou mudança |  
| communication thread | Conversa | Thread de e-mail ou WhatsApp |  
| AI agent | Agente | Operador de IA configurado na Administração |  
| AI run | Execução | Uma execução rastreável de agente |  
| tenant admin | Administrador | Administrador da organização |  
  
UUIDs, nomes de tabelas, códigos de evento, stack traces e identificadores técnicos nunca devem aparecer nas telas operacionais.  
  
---  
  
# 7. Modelo de domínio comercial  
  
## 7.1 Organização  
  
Representa o cliente que utiliza o CMCRM.  
  
Campos principais:  
  
- nome legal;  
- nome de exibição;  
- identificação fiscal;  
- país;  
- idioma;  
- fuso;  
- moeda;  
- domínios internos;  
- identidade visual;  
- política de retenção;  
- configurações de privacidade;  
- limites;  
- modelo de implantação;  
- situação;  
- data de ativação.  
  
Relacionamentos:  
  
- usuários;  
- equipes;  
- integrações;  
- pipelines;  
- agentes;  
- skills;  
- bases de conhecimento;  
- dados comerciais.  
  
## 7.2 Espaço de trabalho  
  
A Release 1 terá um espaço principal por organização. O modelo deve permitir evolução futura para múltiplos espaços sem expor complexidade agora.  
  
## 7.3 Equipe  
  
Campos:  
  
- nome;  
- descrição;  
- gestor;  
- membros;  
- região;  
- vertical;  
- situação;  
- pipelines permitidos;  
- números de WhatsApp;  
- caixas compartilhadas;  
- agentes habilitados;  
- regras de visibilidade;  
- moeda padrão;  
- metas futuras.  
  
Um usuário poderá participar de várias equipes, com uma equipe principal opcional.  
  
## 7.4 Grupo econômico  
  
Objeto de primeira classe.  
  
Campos:  
  
- nome;  
- empresa controladora;  
- setor;  
- regiões;  
- receita estimada;  
- potencial;  
- classificação;  
- responsável interno;  
- resumo;  
- riscos;  
- notas;  
- tags;  
- última revisão.  
  
Relacionamentos:  
  
- empresas;  
- pessoas estratégicas;  
- oportunidades;  
- atividades;  
- documentos;  
- inteligência de conta.  
  
## 7.5 Empresa  
  
Representa empresa, órgão, filial, unidade ou parceiro.  
  
Tipos iniciais:  
  
- prospect;  
- cliente;  
- parceiro;  
- distribuidor;  
- integrador;  
- fornecedor;  
- concorrente;  
- órgão público;  
- inativa.  
  
Campos:  
  
- nome;  
- razão social;  
- CNPJ ou registro equivalente;  
- domínio;  
- setor;  
- segmento;  
- porte;  
- classificação;  
- grupo econômico;  
- matriz;  
- localização;  
- responsável;  
- equipe;  
- status de relacionamento;  
- potencial;  
- produtos presentes;  
- concorrentes presentes;  
- última interação;  
- próxima ação;  
- resumo executivo;  
- origem;  
- tags;  
- campos customizados;  
- status da pesquisa externa;  
- confiança de identidade;  
- participação de carteira (share of wallet: percentual atual + potencial estimado);  
- poder de compra (classificação Alto/Médio/Baixo + orçamento anual estimado na categoria).  
  
### Matriz e filial  
  
Serão empresas relacionadas. Não haverá um objeto separado de filial.  
  
### Deduplicação  
  
Camadas:  
  
1. identificação fiscal;  
2. domínio;  
3. e-mail corporativo;  
4. nome normalizado;  
5. endereço e telefone;  
6. similaridade;  
7. revisão humana.  
  
## 7.6 Pessoa  
  
Campos:  
  
- nome;  
- cargo;  
- departamento;  
- e-mails;  
- telefones;  
- LinkedIn;  
- idioma;  
- localização;  
- influência;  
- papel de decisão;  
- força do relacionamento;  
- preferência de contato;  
- consentimentos;  
- responsável interno;  
- última interação;  
- origem;  
- tags;  
- notas;  
- status.  
  
### Vínculo profissional  
  
O relacionamento Pessoa–Empresa guarda:  
  
- empresa;  
- cargo;  
- departamento;  
- data de início;  
- data de fim;  
- vínculo atual;  
- fonte;  
- confiança;  
- tipo de vínculo.  
  
A pessoa pode ter vínculos atuais ou históricos com mais de uma empresa.  
  
## 7.7 Lead  
  
Entrada comercial temporária.  
  
Origens:  
  
- WhatsApp;  
- formulário;  
- e-mail;  
- evento;  
- indicação;  
- importação;  
- API;  
- integração;  
- manual.  
  
Estados:  
  
1. Novo;  
2. Em qualificação;  
3. Qualificado;  
4. Descartado;  
5. Convertido.  
  
Conversão:  
  
- vincula ou cria Empresa;  
- vincula ou cria Pessoa;  
- cria Oportunidade quando aplicável;  
- preserva origem, mensagens, anexos, atividades e agente envolvido.  
  
## 7.8 Pipeline  
  
A Release 1 suportará múltiplos pipelines.  
  
Campos:  
  
- nome;  
- descrição;  
- equipes;  
- situação;  
- pipeline padrão;  
- moeda;  
- regras;  
- campos obrigatórios;  
- motivos de ganho e perda;  
- agentes;  
- skills;  
- limites de automação.  
  
Exemplos:  
  
- vendas diretas;  
- canais;  
- governo;  
- grandes projetos;  
- renovação;  
- serviços;  
- POC.  
  
## 7.9 Etapa  
  
Campos:  
  
- nome;  
- ordem;  
- descrição;  
- tipo: aberta, ganha ou perdida;  
- probabilidade sugerida;  
- tempo recomendado;  
- critérios de entrada;  
- critérios de saída;  
- campos obrigatórios;  
- exigência de próxima ação;  
- ações esperadas;  
- aprovações;  
- skills.  
  
A organização poderá criar, renomear, ordenar e arquivar etapas.  

### Funil padrão de vendas diretas (fechado no Gate C)

Pipeline de referência entregue por padrão (organizações podem customizar). Cada etapa tem um critério de entrada ("o que acontece") e um critério de saída ("gatilho para a próxima fase"), conforme decisão do proprietário do produto:

| # | Etapa | O que acontece nesta etapa | Gatilho de saída |
|---|---|---|---|
| 1 | Novo Lead (Prospecção) | Triagem inicial dos contatos que acabaram de chegar do marketing ou prospecção ativa | O vendedor assume o card e faz a primeira tentativa de contato |
| 2 | Qualificação | Conversa rápida para validar fit, necessidade real, orçamento e autoridade para comprar | Confirmação de interesse e agendamento de uma reunião oficial |
| 3 | Diagnóstico (Reunião) | Mergulho na dor do cliente, levantamento de necessidades detalhadas e apresentação de como a solução resolve o problema | O cliente valida a solução e concorda em receber um orçamento detalhado |
| 4 | Proposta Enviada | Envio e apresentação formal da proposta comercial, valores e escopo | O cliente avalia o documento e inicia a discussão de termos |
| 5 | Negociação | Tratativa de objeções, alinhamento de prazos, concessão de descontos e aprovações jurídicas | O cliente dá o "de acordo" verbal ou recusa a oferta |
| 6a | Ganha | Fechamento positivo — card sai do fluxo principal | Contrato assinado; passagem para a equipe de CS (fora do escopo da Release 1) |
| 6b | Perdida | Fechamento negativo — card sai do fluxo principal | Registro obrigatório do motivo da perda |

**Nota de modelagem:** a etapa 1 ("Novo Lead (Prospecção)") representa uma Oportunidade recém-criada e ainda não qualificada — ela coexiste com o objeto Lead (§7.7), que continua sendo a entrada para contatos ainda sem Empresa/Pessoa identificada (WhatsApp, formulário, etc.). Quando um Lead é convertido, a Oportunidade resultante normalmente entra direto na etapa 1 ou 2 deste funil, dependendo de quanta qualificação já ocorreu na conversa de conversão.

## 7.10 Oportunidade  
  
Campos obrigatórios básicos:  
  
- nome;  
- empresa;  
- pipeline;  
- etapa;  
- responsável;  
- equipe;  
- origem;  
- situação.  
  
Campos comerciais:  
  
- valor;  
- moeda;  
- previsão de fechamento;  
- probabilidade;  
- tipo;  
- produtos;  
- necessidade;  
- critérios de decisão;  
- orçamento;  
- processo de compra;  
- concorrentes;  
- riscos;  
- objeções;  
- próxima ação;  
- data da próxima ação;  
- motivo de ganho ou perda;  
- resumo;  
- confiança calculada;  
- tags;  
- campos customizados.  
  
Regras:  
  
- oportunidade qualificada aberta deve ter responsável;  
- após a etapa inicial, deve ter previsão e próxima ação;  
- mudança de estágio deve gerar histórico;  
- alterações de valor devem gerar histórico;  
- fechamento exige motivo;  
- IA não pode inventar progresso sem evidência;  
- probabilidade da IA deve ser explicada e não substituir a probabilidade oficial sem aprovação;  
- histórico de estágio e valor é imutável;  
- uma oportunidade pertence a uma empresa principal, mas pode envolver outras empresas relacionadas.  
  
## 7.11 Stakeholder  
  
Relação Pessoa–Oportunidade.  
  
Papéis:  
  
- decisor econômico;  
- decisor técnico;  
- comprador;  
- usuário;  
- influenciador;  
- patrocinador;  
- detrator;  
- jurídico;  
- financeiro;  
- consultor;  
- desconhecido.  
  
Atributos:  
  
- influência;  
- interesse;  
- posicionamento;  
- relacionamento;  
- última interação;  
- estratégia;  
- risco;  
- cobertura;  
- evidência;  
- reporta a (outro stakeholder da mesma empresa, opcional — usado para montar a hierarquia/mapa de influência na Empresa 360).  
  
## 7.12 Produto ou serviço  
  
Biblioteca inicial:  
  
- código;  
- código ERP/SAP;  
- part number;  
- nome;  
- descrição;  
- categoria;  
- fabricante;  
- unidade;  
- preço de referência;  
- moeda;  
- situação;  
- tags.  
  
Não será um CPQ completo.  
  
## 7.13 Item da oportunidade  
  
- produto;  
- quantidade;  
- preço;  
- desconto;  
- valor;  
- observação;  
- versão;  
- origem;  
- visibilidade de custo e margem.  
  
## 7.14 Proposta  
  
> Revisto em 26/08/2026 (ADR 0014): a proposta pode nascer aqui ou vir pronta do PreSales, e por  
> isso passa a ter proveniência, documento próprio e histórico de versões.  
  
- oportunidade;  
- proveniência (gerada no CMCRM ou vinda do PreSales);  
- versão;  
- status;  
- valor;  
- validade;  
- itens;  
- condições;  
- documento;  
- link de origem;  
- responsável;  
- aprovadores;  
- envio;  
- resposta;  
- histórico.  
  
Status:  
  
- rascunho;  
- em aprovação;  
- aprovada;  
- enviada;  
- revisada;  
- aceita;  
- rejeitada;  
- expirada.  
  
Proposta com proveniência PreSales chega aprovada e **não reabre a alçada de desconto do CMCRM**:  
o fluxo de aprovação aconteceu do outro lado. O teto da organização continua valendo para as  
propostas que nascem aqui. Cada versão é registro novo, nunca sobrescrita — é o histórico de  
versões que permite medir tempo de negociação e evolução de desconto até o fechamento.  
  
Itens vindos do PreSales casam por código com o catálogo quando houver correspondência, e entram  
soltos quando não houver. Nenhum catálogo é sincronizado em direção nenhuma.  
  
## 7.15 Demanda de pré-vendas e projeto vinculado  
  
> Revisto em 26/08/2026 (ADR 0014): o que era um vínculo único passa a ser dois objetos. Uma  
> oportunidade gera várias demandas ao longo da vida, e uma demanda devolvida nunca chega a ter  
> projeto.  
  
**Demanda de pré-vendas** — o pedido que o vendedor envia:  
  
- oportunidade;  
- sequência dentro da oportunidade;  
- ficha confirmada (vertical, prazo de entrega, validade da proposta, modalidade, orientação de marca);  
- objetivo declarado;  
- documentos enviados;  
- quem enviou e quando;  
- estado: enviada, na fila, assumida, em análise, devolvida, cancelada, concluída;  
- quem assumiu, por nome e referência externa;  
- prazo e tempo de resposta medido;  
- motivo da devolução;  
- justificativa e aprovação do cancelamento.  
  
**Projeto vinculado de PreSales** — passa a existir no momento em que alguém assume:  
  
- ID externo;  
- status;  
- responsável;  
- resumo e escopo técnico;  
- riscos críticos;  
- proposta e suas versões;  
- POC e decisão do aceite;  
- valor em trabalho;  
- última sincronização;  
- link seguro;  
- atualizações pendentes de incorporação.  
  
---  
  
# 8. Trabalho, comunicação e memória  
  
## 8.1 Atividade  
  
Registro universal da timeline.  
  
Tipos:  
  
- e-mail;  
- WhatsApp;  
- reunião;  
- ligação;  
- nota;  
- tarefa;  
- alteração;  
- documento;  
- proposta;  
- comentário;  
- ação de IA;  
- aprovação;  
- integração;  
- sistema.  
  
Atributos:  
  
- organização;  
- autor;  
- ator humano, agente ou integração;  
- instante;  
- origem;  
- visibilidade;  
- conteúdo ou resumo;  
- registros relacionados;  
- evidências;  
- anexos;  
- versão;  
- correlação.  
  
## 8.2 Tarefa  
  
- título;  
- descrição;  
- responsável;  
- participantes;  
- prioridade;  
- prazo;  
- status;  
- registro relacionado;  
- origem;  
- criada por;  
- aprovação;  
- resultado;  
- recorrência futura;  
- lembrete.  
  
Status:  
  
- aberta;  
- em andamento;  
- aguardando;  
- concluída;  
- cancelada.  
  
## 8.3 Conversa  
  
Thread de e-mail ou WhatsApp.  
  
- canal;  
- assunto;  
- participantes;  
- responsável;  
- equipe;  
- estado;  
- registros relacionados;  
- última mensagem;  
- pendência;  
- visibilidade;  
- agente;  
- resumo;  
- SLA futuro.  
  
## 8.4 Mensagem  
  
- remetente;  
- destinatários;  
- direção;  
- canal;  
- conteúdo;  
- anexos;  
- data;  
- status;  
- ID externo;  
- associação;  
- resumo;  
- intenções;  
- compromissos;  
- riscos;  
- sentimento;  
- rascunhos;  
- evidências.  
  
## 8.5 Reunião  
  
- título;  
- início;  
- duração;  
- organizador;  
- participantes;  
- empresa;  
- oportunidade;  
- objetivo;  
- agenda;  
- local ou link;  
- briefing;  
- notas;  
- transcrição;  
- resumo;  
- decisões;  
- tarefas;  
- riscos;  
- próximos passos;  
- follow-up;  
- anexos;  
- autorização de gravação.  
  
## 8.6 Documento  
  
- nome;  
- categoria;  
- versão;  
- arquivo;  
- origem;  
- autor;  
- visibilidade;  
- vínculos;  
- resumo;  
- indexação;  
- validade;  
- histórico;  
- integridade;  
- status de processamento.  
  
## 8.7 Memórias  
  
### Memória corporativa  
  
Políticas, portfólio, linguagem, processos, regras e aprendizados gerais.  
  
### Memória da empresa  
  
Contexto da conta, estrutura, histórico, relacionamentos, produtos, riscos e estratégia.  
  
### Memória da oportunidade  
  
Decisões, objeções, critérios, compromissos, stakeholders, riscos e próximos passos.  
  
### Memória pessoal controlada  
  
Preferências do usuário, estilo de comunicação e configurações, sem criar uma fonte paralela de verdade comercial.  
  
### Regras de memória  
  
- entradas versionadas;  
- fonte e evidência;  
- data de validade quando aplicável;  
- possibilidade de corrigir e arquivar;  
- aprendizado automático somente com política;  
- conhecimento corporativo exige curadoria;  
- memória de um tenant não pode alimentar outro sem consentimento explícito e anonimização.  
  
---  
  
# 9. Ciclo operacional  
  
1. **Capturar** a interação.  
2. **Normalizar** canal, remetentes, horário e anexos.  
3. **Resolver identidade** de empresa, pessoa, lead e oportunidade.  
4. **Interpretar** intenção, compromissos, riscos e fatos.  
5. **Relacionar** aos registros.  
6. **Propor** ações.  
7. **Aprovar ou executar** conforme autonomia.  
8. **Registrar** atividade, evidência e resultado.  
9. **Aprender** com correção.  
10. **Reavaliar** prioridades e próximas ações.  
  
Itens ambíguos vão para uma fila de revisão. Ambiguidade não pode gerar atualização silenciosa de dados críticos.  
  
---  
  
# 10. Agentes de IA  
  
## 10.1 Modelo  
  
Poucos agentes com responsabilidades claras, apoiados por:  
  
- ferramentas autorizadas;  
- memória;  
- bases de conhecimento;  
- skills situacionais;  
- roteamento;  
- guardrails;  
- níveis de autonomia;  
- versionamento;  
- teste;  
- publicação;  
- auditoria;  
- orçamento.  
  
O usuário comum não escolhe robôs. O sistema aciona a capacidade adequada conforme o contexto.  
  
## 10.2 Agentes da Release 1  
  
### Assistente Comercial  
  
Responsabilidades:  
  
- Meu Dia;  
- prioridades;  
- busca;  
- preparação;  
- tarefas;  
- próximos passos;  
- consultas em linguagem natural.  
  
### Comunicação  
  
Responsabilidades:  
  
- Gmail;  
- Outlook;  
- WhatsApp;  
- resumo;  
- associação;  
- rascunho;  
- compromissos;  
- classificação de urgência.  
  
### Reuniões  
  
Responsabilidades:  
  
- briefing;  
- transcrição;  
- resumo;  
- decisões;  
- tarefas;  
- follow-up;  
- sugestões de atualização.  
  
### Inteligência de Oportunidade  
  
Responsabilidades:  
  
- saúde;  
- riscos;  
- stakeholders;  
- objeções;  
- dados ausentes;  
- plano de avanço;  
- recomendação de estágio;  
- explicação da probabilidade.  
  
### Atendimento Inicial WhatsApp  
  
Responsabilidades:  
  
- recepção;  
- qualificação;  
- criação de lead;  
- coleta de dados;  
- transferência;  
- resposta baseada em conhecimento.  
  
### Qualidade do CRM  
  
Inicialmente assistivo:  
  
- duplicidades;  
- dados incompletos;  
- registros sem ação;  
- associações;  
- inconsistências;  
- registros desatualizados.  
  
### Gestor Comercial  
  
Inicialmente assistivo:  
  
- pipeline em risco;  
- oportunidades paradas;  
- forecast;  
- concentração;  
- coaching;  
- resumo da equipe.  
  
## 10.3 Skills  
  
Exemplos:  
  
- objeção de preço;  
- preparação de reunião;  
- processamento de reunião;  
- retomada de oportunidade;  
- identificação de decisor;  
- pedido de desconto;  
- encaminhamento a pré-vendas;  
- classificação de lead;  
- follow-up;  
- concorrência;  
- questão jurídica;  
- POC;  
- resposta a edital.  
  
Skills serão versionadas, publicadas e aplicadas por regras determinísticas ou roteamento controlado.  
  
## 10.4 Ferramentas  
  
Categorias:  
  
- leitura;  
- escrita reversível;  
- escrita crítica;  
- comunicação;  
- agendamento;  
- integração;  
- handoff.  
  
Toda ferramenta terá:  
  
- nome;  
- descrição;  
- esquema;  
- permissões;  
- risco;  
- necessidade de aprovação;  
- idempotência;  
- auditoria;  
- timeout;  
- limite;  
- política de retry.  
  
## 10.5 Roteamento  
  
O roteador escolhe a capacidade adequada com base em:  
  
- canal;  
- contexto;  
- intenção;  
- pipeline;  
- etapa;  
- equipe;  
- confiança;  
- disponibilidade;  
- política.  
  
Uma única capacidade principal responde a cada evento. Não haverá concorrência de agentes enviando respostas duplicadas.  
  
## 10.6 Versionamento  
  
- versão em rascunho;  
- teste;  
- publicação atômica;  
- versão anterior preservada;  
- rollback;  
- histórico;  
- registro de quem publicou;  
- execução ligada à versão exata.  
  
---  
  
# 11. Autonomia  
  
## 11.1 Níveis conceituais  
  
- N0: IA desativada;  
- N1: informativa;  
- N2: proposta com aprovação individual;  
- N3: pacote de ações com aprovação;  
- N4: automação de baixo risco;  
- N5: agente supervisionado;  
- N6: autonomia ampla — fora do MVP.  
  
## 11.2 Baseline do MVP  
  
| Ação | Padrão |  
|---|---|  
| Resumo e briefing | Automático e informativo |  
| Associação inequívoca | Automática, reversível |  
| Atualização da última interação | Automática |  
| Tarefas extraídas | Pacote de aprovação |  
| Alteração de estágio | Pacote de aprovação |  
| Alteração de valor | Pacote de aprovação |  
| Alteração de fechamento | Pacote de aprovação |  
| Rascunho de e-mail | Aprovação antes do envio |  
| Rascunho de WhatsApp | Aprovação antes do envio |  
| Exclusão | Sempre humana |  
| Atendimento inicial WhatsApp | N5 opcional |  
| Negociação e desconto | Humano |  
| Compromisso contratual | Humano |  
| Operação autônoma geral | Fora do MVP |  
  
## 11.3 Configuração  
  
Por:  
  
- organização;  
- equipe;  
- pipeline;  
- canal;  
- agente;  
- ferramenta;  
- tipo de dado;  
- valor;  
- horário.  
  
Restrições corporativas prevalecem sobre preferências pessoais.  
  
---  
  
# 12. WhatsApp comercial  
  
## 12.1 Escopo  
  
- somente números comerciais;  
- conexão por empresa ou equipe;  
- múltiplos números;  
- fila;  
- histórico;  
- mídia;  
- templates;  
- horários;  
- status;  
- agentes.  
  
### Modelo híbrido de números (fechado no Gate C)  
  
O WhatsApp comercial terá dois tipos de número, ambos via Cloud API oficial (nenhum número usa o aplicativo pessoal do WhatsApp, conforme doc 06 §13.3):  
  
- **Número de equipe** — compartilhado, vinculado a equipe/pipeline, com fila e distribuição entre vendedores. Usado para captação de novos contatos (prospecção, marketing, leads ainda não atribuídos). O Agente de Atendimento Inicial opera apenas neste tipo de número.  
- **Número pessoal do vendedor** — vinculado a um único usuário (responsável), sem fila compartilhada, usado para contas já em carteira que preferem falar diretamente com o vendedor responsável. Mantém resumo e sugestão de rascunho da IA, mas não aciona o Agente de Atendimento Inicial (o contato já é conhecido).  
  
Cada número (de equipe ou pessoal) exige seu próprio processo de verificação/registro na Cloud API e tem custo de conversação medido separadamente pela Meta — isso deve ser considerado no dimensionamento de custo por vendedor, não apenas por organização. Não há transferência automática entre os dois tipos de número: um contato novo entra pelo número de equipe; uma conta nomeada já contata diretamente o número pessoal do responsável.  
  
## 12.2 Agente supervisionado  
  
Pode:  
  
- saudar;  
- explicar escopo;  
- coletar dados;  
- qualificar;  
- criar lead;  
- consultar base;  
- sugerir agenda;  
- transferir.  
  
Não pode sem aprovação:  
  
- negociar descontos;  
- confirmar preço especial;  
- prometer entrega;  
- aceitar cláusula;  
- enviar proposta final;  
- fechar contrato;  
- tratar questão jurídica sensível.  
  
## 12.3 Handoff  
  
Gatilhos:  
  
- pedido explícito;  
- baixa confiança;  
- assunto sensível;  
- reclamação;  
- limite de tentativas;  
- ferramenta indisponível;  
- regra do pipeline;  
- horário;  
- intenção não coberta.  
  
O handoff preserva:  
  
- resumo;  
- motivo;  
- dados coletados;  
- histórico;  
- ação recomendada;  
- urgência.  
  
---  
  
# 13. Papéis e permissões  
  
## 13.1 Super Admin da Plataforma  
  
Administra:  
  
- instâncias;  
- organizações;  
- versões;  
- planos;  
- capacidade;  
- saúde;  
- atualização;  
- suporte;  
- faturamento técnico.  
  
Não possui acesso automático ao conteúdo comercial.  
  
Acesso de suporte exige:  
  
- autorização;  
- motivo;  
- prazo;  
- privilégio mínimo;  
- auditoria;  
- indicação ao cliente.  
  
## 13.2 Administrador da Organização  
  
Pode:  
  
- usuários;  
- equipes;  
- pipelines;  
- integrações;  
- credenciais;  
- agentes;  
- skills;  
- bases;  
- autonomia;  
- privacidade;  
- campos;  
- importação;  
- auditoria;  
- todos os registros, conforme políticas internas.  
  
## 13.3 Gestor Comercial  
  
Pode:  
  
- dados de suas equipes;  
- redistribuição;  
- aprovações;  
- pipeline;  
- recomendações;  
- resultados de agentes;  
- consumo;  
- regras operacionais limitadas;  
- relatórios.  
  
## 13.4 Executivo Comercial  
  
Pode:  
  
- empresas e pessoas permitidas;  
- oportunidades;  
- tarefas;  
- reuniões;  
- comunicações;  
- Meu Dia;  
- aprovações próprias;  
- briefings;  
- rascunhos.  
  
## 13.5 Pré-vendas  
  
Pode:  
  
- oportunidades vinculadas;  
- contexto;  
- documentos;  
- escopo técnico;  
- riscos;  
- tarefas;  
- reuniões;  
- projetos de PreSales;  
- POCs;  
- skills técnicas;  
- valor e margem das oportunidades a que está vinculado.  
  
> Revisto em 26/08/2026 (ADR 0014): valor e margem deixam de exigir permissão adicional nas  
> oportunidades vinculadas. O envelope enviado ao PreSales leva a margem por decisão do dono, e  
> esconder aqui o número que viaja para o outro produto seria teatro. Nas demais oportunidades, o  
> acesso continua dependendo de permissão adicional, como os descontos em qualquer caso.  
  
## 13.6 Visualizador  
  
Leitura autorizada. Sem criação, edição, envio, aprovação ou execução mutável.  
  
## 13.7 Agente de IA  
  
Identidade própria:  
  
- tools explicitamente permitidas;  
- dados no escopo;  
- limites;  
- registro de execução;  
- solicitação de aprovação;  
- sem SQL irrestrito;  
- sem herança de admin;  
- sem acesso cruzado.  
  
## 13.8 Integração  
  
Identidade técnica própria para cada conector, com escopo, organização, validade e auditoria.  
  
---  
  
# 14. Visibilidade  
  
Escopos:  
  
- pessoal;  
- equipe;  
- organização;  
- contextual;  
- restrito.  
  
Padrões:  
  
| Objeto | Padrão |  
|---|---|  
| Empresa | organização ou equipe |  
| Oportunidade | equipe |  
| Tarefa | responsável, participantes e gestores |  
| E-mail individual | contextual |  
| Caixa compartilhada | equipe |  
| WhatsApp | equipe |  
| Reunião | participantes e contextual |  
| Nota privada | pessoal |  
| Documento sensível | restrito |  
| Proposta | equipe ou restrito |  
  
A visibilidade deve ser explícita na interface.  
  
---  
  
# 15. Privacidade de comunicações  
  
## 15.1 Configuração organizacional  
  
- domínios internos;  
- remetentes excluídos;  
- pastas e labels;  
- período inicial;  
- retenção;  
- anexos;  
- conteúdo completo ou metadados;  
- categorias sensíveis;  
- regras de reuniões privadas.  
  
## 15.2 Configuração pessoal  
  
Dentro dos limites da empresa:  
  
- caixas;  
- calendários;  
- labels;  
- remetentes;  
- eventos privados;  
- exclusões.  
  
## 15.3 Regras  
  
- mínimo privilégio OAuth;  
- nada de senhas;  
- dados privados não viram memória comercial;  
- exclusões devem ser auditáveis;  
- comunicação não associada não pode ficar invisível;  
- acesso por suporte é temporário;  
- exportação e anonimização conforme política e LGPD.  
  
---  
  
# 16. Páginas essenciais  
  
- Setup;  
- Login;  
- Meu Dia;  
- Comunicações;  
- Aprovações;  
- Grupos econômicos;  
- Empresas;  
- Empresa 360;  
- Pessoas;  
- Pessoa 360;  
- Leads;  
- Oportunidades;  
- Oportunidade 360;  
- Tarefas;  
- Reuniões;  
- Documentos;  
- Produtos;  
- Propostas;  
- Relatórios;  
- Administração;  
- Agentes;  
- Skills;  
- Conhecimento;  
- Memória;  
- Consumo;  
- Auditoria.  
  
---  
  
# 17. Release 1  
  
## 17.1 Incluído  
  
- setup;  
- autenticação;  
- organização;  
- equipes;  
- papéis;  
- grupos econômicos;  
- empresas;  
- pessoas;  
- leads;  
- múltiplos pipelines;  
- oportunidades;  
- stakeholders;  
- tarefas;  
- atividades;  
- Google Workspace;  
- Microsoft 365;  
- WhatsApp comercial;  
- reuniões;  
- documentos;  
- produtos simples;  
- itens;  
- propostas;  
- Meu Dia;  
- Comunicações;  
- páginas 360;  
- cinco agentes operacionais;  
- dois agentes assistivos;  
- skills;  
- conhecimento;  
- memória;  
- autonomia;  
- aprovações;  
- auditoria;  
- CSV;  
- SaaS;  
- dedicada.  
  
## 17.2 Fora  
  
- objetos ilimitados;  
- CPQ completo;  
- BPM genérico;  
- marketing;  
- telefonia;  
- WhatsApp pessoal;  
- aplicativo nativo;  
- autonomia geral;  
- forecast avançado;  
- pós-venda completo;  
- ERP;  
- dashboards livres.  
  
---  
  
# 18. Requisitos não funcionais iniciais  
  
## 18.1 Multi-tenancy  
  
- `organization_id` em dados de tenant;  
- isolamento testado;  
- RLS como defesa adicional;  
- jobs, arquivos, vetores e logs isolados;  
- cache com namespace;  
- sem IDs de tenant vindos de payload não confiável.  
  
## 18.2 Auditoria  
  
Registrar:  
  
- ator;  
- organização;  
- ação;  
- antes/depois quando permitido;  
- origem;  
- correlação;  
- aprovação;  
- agente e versão;  
- evidência;  
- resultado.  
  
## 18.3 Resiliência  
  
- idempotência;  
- retries;  
- reconciliação;  
- dead letter visível;  
- retomada;  
- status de processamento;  
- sem depender da sessão do navegador.  
  
## 18.4 Acessibilidade e interface  
  
- WCAG 2.2 AA como alvo;  
- teclado;  
- contraste;  
- foco;  
- textos legíveis;  
- densidade corporativa;  
- sem sobreposição;  
- responsividade;  
- estados completos.  
  
## 18.5 Performance preliminar  
  
Metas a validar:  
  
- navegação percebida abaixo de 300 ms com cache;  
- listagens comuns abaixo de 1 s p95;  
- busca comum abaixo de 1,5 s p95;  
- abertura de painel abaixo de 500 ms p95;  
- ações longas com feedback imediato e progresso;  
- inbox atualizada em poucos segundos.  
  
## 18.6 Segurança  
  
- autenticação corporativa;  
- MFA;  
- controle de sessão;  
- criptografia de segredos;  
- segregação de identidades;  
- proteção de anexos;  
- limites de upload;  
- sanitização de logs;  
- auditoria;  
- menor privilégio;  
- revisão de dependências e imagens.  
  
---  
  
# 19. Indicadores de produto  
  
- tempo até primeiro valor;  
- percentual de interações associadas automaticamente;  
- correções de associação;  
- tarefas extraídas aceitas;  
- oportunidades sem próxima ação;  
- tempo de resposta;  
- reuniões com follow-up;  
- uso de briefings;  
- ações de IA aprovadas, editadas e rejeitadas;  
- taxa de handoff;  
- custo de IA por resultado;  
- atualização do pipeline;  
- retenção de usuários;  
- confiança do gestor nos dados;  
- percentual de oportunidades com stakeholders cobertos;  
- redução de preenchimento manual.  
  
---  
  
# 20. Regras fechadas  
  
1. B2B consultivo.  
2. Google Workspace, Microsoft 365 e WhatsApp.  
3. WhatsApp somente comercial.  
4. SaaS e dedicada.  
5. BYO ou consumo CloudMountain.  
6. Multi-pipeline.  
7. Grupo econômico próprio.  
8. Pessoa com histórico de vínculos.  
9. Empresa obrigatória para oportunidade.  
10. Lead temporário.  
11. Interações alimentam a timeline.  
12. Ambiguidade vai à revisão.  
13. Agentes invisíveis na rotina.  
14. Administração expõe agentes.  
15. Autonomia por risco.  
16. Mudanças críticas aprovadas.  
17. Exclusão humana.  
18. IA auditada.  
19. Super Admin sem acesso padrão.  
20. Sem objetos ilimitados na Release 1.  
21. Sem reutilização obrigatória do protótipo anterior.  
22. Prototipação aprovada antes de código de produção.  
23. O produto funciona sem IA.  
24. Um evento de canal não pode produzir respostas duplicadas.  
25. Memórias e bases são isoladas por organização.  
  
---  
  
# 21. Decisões ainda abertas  
  
Estas decisões não bloqueiam arquitetura de informação, mas devem ser fechadas antes do PRD final:  
  
- nome definitivo;  
- planos e preços;  
- limites por plano;  
- provedor de cobrança;  
- política de retenção padrão;  
- modelo de suporte dedicado;  
- profundidade de produto e proposta na Release 1;  
- estratégia de pesquisa externa de empresas;  
- fornecedores de transcrição;  
- suporte inicial de idiomas;  
- regras finais da Meta para agentes comerciais;  
- estratégia de licenciamento de componentes;  
- SLA e RPO/RTO por plano.  
  
---  
  
# 22. Referências de contexto  
  
- CRM Inteligente — Blueprint de Produto e Arquitetura v0.3.  
- CRM Inteligente — PRD Executável v1.0.  
- CRM Inteligente — Arquitetura Tecnológica e Stack v0.2.  
- Twenty — repositório e documentação de data model, layout, IA, e-mail e calendário.  
- DeskcommCRM — visão, runtime de agentes, skills, memória, roteadores, follow-up e onboarding.  
  
---  
  
# 23. Registro de alterações  
  
| Versão | Data | Alteração |  
|---|---|---|  
| 1.0 | 28/07/2026 | Consolidação integral do novo brainstorm |  
