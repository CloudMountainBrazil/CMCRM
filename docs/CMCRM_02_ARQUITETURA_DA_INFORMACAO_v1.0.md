# CMCRM — Arquitetura da Informação v1.0  
  
**Status:** proposta para validação   
**Data:** 28 de julho de 2026   
**Objetivo:** definir onde cada conteúdo vive, como o usuário navega e como a complexidade é exposta progressivamente.  
  
---  
  
# 1. Princípios  
  
## 1.1 A navegação representa o trabalho, não a estrutura técnica  
  
O menu não exibirá:  
  
- serviços;  
- workers;  
- tenants;  
- eventos;  
- IDs;  
- provedores internos;  
- nomes de tabelas;  
- códigos de agente;  
- versões de API.  
  
## 1.2 Uma linguagem única  
  
Termos oficiais:  
  
- Meu Dia;  
- Comunicações;  
- Empresas;  
- Pessoas;  
- Leads;  
- Oportunidades;  
- Tarefas;  
- Reuniões;  
- Documentos;  
- Produtos;  
- Propostas;  
- Relatórios;  
- Administração.  
  
## 1.3 Informação contextual  
  
A mesma atividade aparece na timeline dos registros relacionados sem ser duplicada.  
  
## 1.4 Progressive disclosure  
  
- lista para localizar;  
- painel lateral para consulta rápida;  
- página 360 para aprofundar;  
- Administração para configurar.  
  
## 1.5 Prioridade operacional  
  
A aplicação inicia em Meu Dia. Dashboards não são a home padrão do vendedor.  
  
## 1.6 Consistência por objeto  
  
Empresas, pessoas, oportunidades e demais objetos compartilham:  
  
- cabeçalho;  
- ações;  
- busca;  
- filtros;  
- visualizações;  
- tabela;  
- painel lateral;  
- página completa;  
- timeline;  
- estados.  
  
## 1.7 Administração separada  
  
Configurações não competem visualmente com a operação diária.  
  
---  
  
# 2. Mapa global  
  
```text  
CMCRM  
├── Meu Dia  
├── Comunicações  
│ ├── Prioridade  
│ ├── E-mail  
│ ├── WhatsApp  
│ ├── Reuniões  
│ ├── Não associados  
│ └── Aguardando resposta  
├── Trabalho  
│ ├── Tarefas  
│ ├── Reuniões  
│ └── Aprovações  
├── Relacionamentos  
│ ├── Grupos econômicos  
│ ├── Empresas  
│ ├── Pessoas  
│ └── Leads  
├── Vendas  
│ ├── Oportunidades  
│ ├── Pipeline  
│ ├── Produtos  
│ └── Propostas  
├── Inteligência  
│ ├── Relatórios  
│ ├── Pipeline em risco  
│ └── Qualidade dos dados  
└── Administração  
 ├── Organização  
 ├── Usuários e equipes  
 ├── Pipelines e etapas  
 ├── Campos e listas  
 ├── Integrações  
 │ ├── Google Workspace  
 │ ├── Microsoft 365  
 │ ├── WhatsApp  
 │ ├── PreSales  
 │ └── APIs  
 ├── Inteligência Artificial  
 │ ├── Visão geral  
 │ ├── Agentes  
 │ ├── Skills  
 │ ├── Roteadores  
 │ ├── Conhecimento  
 │ ├── Memória  
 │ ├── Autonomia  
 │ ├── Credenciais  
 │ ├── Execuções  
 │ └── Consumo  
 ├── Privacidade e retenção  
 ├── Auditoria  
 └── Instalação  
```  
  
O menu será adaptado por papel. Itens sem permissão não aparecem.  
  
---  
  
# 3. App Shell  
  
## 3.1 Sidebar  
  
### Cabeçalho  
  
- símbolo da marca;  
- nome do workspace;  
- seletor de organização para usuários multi-organização;  
- estado da conexão somente quando houver problema relevante.  
  
### Itens principais  
  
- altura compacta;  
- um item ativo;  
- favoritos pessoais;  
- grupos recolhíveis;  
- Administração separada;  
- ícones consistentes;  
- tooltips no modo recolhido.  
  
### Rodapé  
  
- avatar;  
- nome;  
- papel;  
- menu pessoal;  
- ajuda;  
- sair.  
  
Nunca mostrar e-mail truncado sem tooltip, UUID ou texto de ambiente.  
  
## 3.2 Barra superior  
  
- breadcrumb;  
- título contextual;  
- busca global;  
- command menu;  
- botão “Criar”;  
- notificações;  
- ajuda contextual.  
  
A busca não ocupará toda a largura de forma desproporcional.  
  
## 3.3 Área de conteúdo  
  
- cabeçalho de página;  
- ações;  
- filtros;  
- conteúdo;  
- painel lateral opcional;  
- feedback de processamento.  
  
## 3.4 Modos de layout  
  
### Lista  
  
Para descoberta e gestão em volume.  
  
### Painel lateral  
  
Para consulta e edição rápida.  
  
### Página 360  
  
Para análise completa.  
  
### Full-screen task  
  
Para setup, processamento de reunião, importação e configuração avançada.  
  
---  
  
# 4. Busca global e command menu  
  
## 4.1 Busca  
  
Pesquisa:  
  
- empresas;  
- pessoas;  
- grupos;  
- leads;  
- oportunidades;  
- tarefas;  
- reuniões;  
- documentos;  
- mensagens autorizadas;  
- produtos;  
- propostas.  
  
Resultados agrupados por tipo, com:  
  
- ícone;  
- título;  
- contexto;  
- termo destacado;  
- ação rápida;  
- permissão respeitada.  
  
## 4.2 Comandos  
  
Exemplos:  
  
- criar empresa;  
- criar oportunidade;  
- registrar nota;  
- preparar reunião;  
- abrir Meu Dia;  
- buscar oportunidades sem ação;  
- gerar briefing;  
- convidar usuário;  
- iniciar importação.  
  
## 4.3 Linguagem natural  
  
Consultas podem acionar o Assistente Comercial:  
  
- “Mostre oportunidades acima de R$ 500 mil sem interação em 15 dias.”  
- “Prepare a reunião com a Atlas.”  
- “Quais tarefas foram assumidas na última reunião?”  
  
A interface diferencia:  
  
- resultado de busca;  
- resposta gerada;  
- ação executável;  
- ação que exige aprovação.  
  
---  
  
# 5. Padrão de páginas de objeto  
  
## 5.1 Lista  
  
Estrutura:  
  
1. breadcrumb;  
2. título e contador;  
3. ações;  
4. seletor de visualização;  
5. filtros;  
6. tabela, Kanban ou calendário;  
7. paginação ou carregamento incremental;  
8. painel lateral.  
  
## 5.2 Visualizações  
  
- tabela;  
- Kanban;  
- calendário quando aplicável;  
- salvas pessoais;  
- salvas compartilhadas;  
- favoritas;  
- padrão da organização.  
  
Cada visualização preserva:  
  
- filtros;  
- ordenação;  
- colunas;  
- agrupamento;  
- densidade;  
- tamanho;  
- visibilidade.  
  
## 5.3 Painel lateral  
  
Usado para:  
  
- consulta rápida;  
- edição simples;  
- timeline recente;  
- ações;  
- abrir página completa.  
  
Largura recomendada: 400 a 480 px em desktop.  
  
## 5.4 Página 360  
  
- resumo;  
- campos;  
- inteligência;  
- timeline;  
- relações;  
- tarefas;  
- comunicações;  
- documentos;  
- ações;  
- histórico.  
  
## 5.5 Edição  
  
- inline em campos simples;  
- formulário lateral para criação rápida;  
- página dedicada para operações complexas;  
- confirmação em alterações críticas;  
- feedback imediato;  
- prevenção de perda de alterações.  
  
---  
  
# 6. Meu Dia  
  
## 6.1 Objetivo  
  
Responder: “O que precisa da minha atenção e por quê?”  
  
## 6.2 Hierarquia  
  
### Agora  
  
- próxima reunião;  
- tarefa vencida;  
- resposta urgente;  
- handoff;  
- aprovação bloqueadora.  
  
### Recomendações  
  
Lista priorizada, não cards gigantes.  
  
Campos:  
  
- prioridade;  
- ação;  
- motivo;  
- evidência;  
- registro;  
- tempo estimado;  
- ação principal;  
- adiar;  
- ignorar.  
  
### Revisões  
  
- associação ambígua;  
- tarefa extraída;  
- atualização sugerida;  
- contato sugerido;  
- duplicidade.  
  
### Agenda  
  
- hoje;  
- preparação;  
- conflito;  
- reunião sem briefing.  
  
### Aguardando resposta  
  
- cliente;  
- assunto;  
- tempo;  
- oportunidade;  
- ação.  
  
### Plano do dia  
  
- sequência sugerida;  
- progresso;  
- itens concluídos.  

### Indicadores (faixa compacta, fechado no Gate C)

Uma faixa de até 4 indicadores no topo da página, abaixo do cabeçalho, usando os indicadores já previstos em §19 do doc 01 (não métricas novas): pipeline sob responsabilidade, tempo médio de resposta, aprovação das recomendações de IA, cobertura de stakeholders. Cada indicador mostra valor, variação (quando aplicável) e uma tendência compacta (sparkline) ou medidor de progresso. Esta faixa é contexto rápido, não um dashboard — a hierarquia "Agora" e "Recomendações" permanece com maior destaque visual na página (ver `CMCRM_07_REGISTRO_DE_DECISOES_v0.1.md` §2.6).
  
## 6.3 Filtros  
  
- meu;  
- equipe;  
- hoje;  
- urgente;  
- reuniões;  
- comunicações;  
- aprovações;  
- risco.  
  
## 6.4 Estados  
  
- primeiro acesso;  
- sem integrações;  
- sincronizando;  
- sem atividades;  
- erro parcial;  
- indisponibilidade de IA;  
- sem permissão;  
- tudo concluído.  
  
---  
  
# 7. Comunicações  
  
## 7.1 Estrutura de três áreas  
  
### Coluna 1 — filtros e filas  
  
- prioridade;  
- todas;  
- e-mail;  
- WhatsApp;  
- reuniões;  
- não associados;  
- aguardando;  
- handoffs;  
- atribuídas a mim.  
  
### Coluna 2 — conversas  
  
- canal;  
- participante;  
- empresa;  
- assunto;  
- trecho;  
- responsável;  
- tempo;  
- status;  
- prioridade.  
  
### Coluna 3 — thread  
  
- cabeçalho;  
- vínculo comercial;  
- mensagens;  
- anexos;  
- notas internas;  
- composer;  
- rascunho;  
- painel de contexto recolhível.  
  
## 7.2 Contexto lateral  
  
- empresa;  
- pessoa;  
- oportunidade;  
- resumo;  
- compromissos;  
- tarefas;  
- agente;  
- transferência.  
  
## 7.3 Associação  
  
Quando ambígua:  
  
- sugestões;  
- motivos;  
- confiança;  
- criar novo;  
- vincular;  
- ignorar;  
- regra futura.  
  
## 7.4 E-mail  
  
- thread;  
- destinatários;  
- anexos;  
- rascunho;  
- responder;  
- encaminhar;  
- abrir no provedor;  
- controlar visibilidade.  
  
## 7.5 WhatsApp  
  
- fila;  
- proprietário;  
- status;  
- mídia;  
- templates;  
- handoff;  
- notas internas;  
- rascunho de IA;  
- mensagem de sistema claramente distinta.  
  
---  
  
# 8. Grupos econômicos e Empresas  
  
## 8.1 Lista de grupos  
  
- nome;  
- controladora;  
- setor;  
- empresas;  
- oportunidades;  
- pipeline;  
- potencial;  
- responsável;  
- risco.  
  
## 8.2 Grupo 360  
  
- estrutura;  
- empresas;  
- stakeholders;  
- pipeline consolidado;  
- atividades;  
- estratégia;  
- inteligência.  
  
## 8.3 Lista de empresas  
  
Colunas padrão:  
  
- empresa;  
- segmento;  
- grupo;  
- responsável;  
- status;  
- oportunidades;  
- pipeline;  
- última interação;  
- próxima ação;  
- risco;  
- ações.  
  
## 8.4 Empresa 360  
  
### Header  
  
- nome;  
- tipo;  
- grupo;  
- responsável;  
- status;  
- ações.  
  
### Resumo executivo  
  
- situação;  
- relacionamento;  
- potencial;  
- riscos;  
- oportunidades;  
- recomendação.  
  
### Abas  
  
1. Visão geral;  
2. Pessoas;  
3. Oportunidades;  
4. Atividades;  
5. Comunicações;  
6. Documentos;  
7. Produtos;  
8. Inteligência;  
9. Histórico.  
  
### Painel de estratégia  
  
- stakeholders;  
- concorrentes;  
- cobertura;  
- whitespace;  
- plano de conta;  
- participação de carteira (share of wallet) — valor atual vs. potencial estimado;  
- poder de compra — classificação e orçamento estimado da conta;  
- hierarquia com mapa de influência — visualização de quem reporta a quem entre os stakeholders, combinada com posicionamento e nível de influência de cada um (fechado no Gate C, ver `CMCRM_07_REGISTRO_DE_DECISOES_v0.1.md` §2.9).  
  
---  
  
# 9. Pessoas  
  
## 9.1 Lista  
  
- nome;  
- empresa atual;  
- cargo;  
- papel;  
- influência;  
- relacionamento;  
- responsável;  
- última interação;  
- próxima ação.  
  
## 9.2 Pessoa 360  
  
- perfil;  
- vínculos atuais e anteriores;  
- preferências;  
- consentimento;  
- oportunidades;  
- atividades;  
- comunicações;  
- notas;  
- inteligência.  
  
---  
  
# 10. Leads  
  
## 10.1 Filas  
  
- novos;  
- em qualificação;  
- aguardando humano;  
- qualificados;  
- descartados.  
  
## 10.2 Tela  
  
- origem;  
- contato;  
- empresa sugerida;  
- necessidade;  
- conversa;  
- dados coletados;  
- agente;  
- próximo passo;  
- converter.  
  
## 10.3 Conversão  
  
Wizard compacto:  
  
1. confirmar pessoa;  
2. confirmar empresa;  
3. criar ou escolher oportunidade;  
4. atribuir responsável;  
5. revisar histórico;  
6. concluir.  
  
---  
  
# 11. Oportunidades  
  
## 11.1 Visualizações  
  
- tabela;  
- Kanban por etapa;  
- calendário de fechamento;  
- minhas;  
- equipe;  
- risco;  
- sem próxima ação;  
- fechamento no mês.  
  
## 11.2 Oportunidade 360  
  
### Resumo  
  
- valor;  
- etapa;  
- fechamento;  
- probabilidade;  
- responsável;  
- última interação;  
- próxima ação.  
  
### Inteligência  
  
- situação;  
- riscos;  
- objeções;  
- informações ausentes;  
- cobertura de stakeholders;  
- plano de avanço;  
- evidências.  
  
### Abas  
  
1. Visão geral;  
2. Stakeholders;  
3. Atividades;  
4. Comunicações;  
5. Reuniões;  
6. Produtos;  
7. Propostas;  
8. Documentos;  
9. PreSales;  
10. Histórico.  
  
### Aba PreSales (só no modo integrado)  
  
> Acrescentado em 26/08/2026 (ADR 0014). O item de menu já existia; o conteúdo não estava definido.  
  
- demanda atual e histórico de demandas da oportunidade;  
- estado, quem assumiu e desde quando;  
- tempo de resposta desta demanda e média da equipe;  
- marcos com data real e timeline detalhada do projeto;  
- riscos técnicos e escopo resumido;  
- POC e decisão do aceite;  
- propostas vinculadas, por versão, com documento e link;  
- atualizações enviadas depois do envio;  
- botão de enviar para pré-vendas, quando não houver demanda aberta.  
  
Fora do modo integrado a aba não aparece. O mesmo vale para o item Propostas; **Produtos deixa de  
depender da integração**, porque o catálogo é do CMCRM e nada o alimenta de fora.  
  
## 11.3 Pipeline Kanban  
  
- cards compactos;  
- valor;  
- empresa;  
- responsável;  
- próxima ação;  
- risco;  
- aging;  
- drag com validação;  
- confirmação quando houver regra;  
- acessibilidade por teclado.  
  
---  
  
# 12. Tarefas  
  
Visualizações:  
  
- minhas;  
- hoje;  
- atrasadas;  
- aguardando;  
- equipe;  
- Kanban;  
- calendário.  
  
A tarefa abre em painel lateral com contexto, origem e evidência.  
  
---  
  
# 13. Reuniões  
  
## 13.1 Lista  
  
- data;  
- título;  
- empresa;  
- oportunidade;  
- participantes;  
- status do briefing;  
- status do pós-processamento;  
- follow-up.  
  
## 13.2 Sala de reunião  
  
### Antes  
  
- objetivo;  
- briefing;  
- participantes;  
- histórico;  
- pendências;  
- perguntas;  
- resultado esperado.  
  
### Depois  
  
- notas;  
- transcrição;  
- resumo;  
- decisões;  
- tarefas;  
- riscos;  
- atualizações;  
- follow-up;  
- aprovação agrupada.  
  
---  
  
# 14. Aprovações  
  
Filas:  
  
- minhas;  
- comerciais;  
- dados;  
- comunicação;  
- IA;  
- expiradas.  
  
Cada item:  
  
- ação;  
- origem;  
- agente;  
- impacto;  
- mudanças;  
- evidência;  
- editar;  
- aprovar;  
- rejeitar;  
- adiar.  
  
Pacotes devem permitir seleção parcial e comparação antes/depois.  
  
---  
  
# 15. Produtos, propostas e documentos  
  
## 15.1 Produtos  
  
- tabela compacta;  
- busca por part number, código ou nome;  
- histórico;  
- status;  
- vínculo com oportunidades.  
  
## 15.2 Propostas  
  
- lista por status;  
- versões;  
- valor;  
- validade;  
- aprovação;  
- envio;  
- vínculo com oportunidade.  
  
## 15.3 Documentos  
  
- categorias;  
- processamento;  
- indexação;  
- vínculos;  
- permissões;  
- versões;  
- validade.  
  
---  
  
# 16. Relatórios e inteligência  
  
Relatórios iniciais:  
  
- pipeline;  
- aging;  
- atividades;  
- conversão;  
- oportunidades em risco;  
- qualidade de dados;  
- cobertura de stakeholders;  
- uso e custo da IA;  
- desempenho de recomendações.  
  
Filtros e definições de métricas devem ser claros. Não permitir SQL arbitrário.  
  
---  
  
# 17. Administração  
  
## 17.1 Separação  
  
A Administração usa sidebar contextual própria, mantendo o menu principal simples.  
  
## 17.2 Organização  
  
- dados;  
- branding;  
- regional;  
- domínios;  
- unidades;  
- políticas.  
  
## 17.3 Usuários e equipes  
  
- usuários;  
- convites;  
- papéis;  
- permission sets;  
- equipes;  
- acesso.  
  
## 17.4 Pipelines  
  
- lista;  
- etapas;  
- campos;  
- motivos;  
- probabilidades;  
- regras;  
- agentes.  
  
## 17.5 Integrações  
  
Cada integração possui:  
  
- status;  
- escopo;  
- contas;  
- última sincronização;  
- cursor;  
- erro;  
- reconectar;  
- desativar;  
- política;  
- histórico.  
  
## 17.6 IA — visão geral  
  
- agentes ativos;  
- pendências;  
- consumo;  
- taxa de aprovação;  
- handoff;  
- falhas;  
- cobertura de conhecimento.  
  
## 17.7 Agentes  
  
Lista:  
  
- nome;  
- função;  
- canais;  
- modelo;  
- versão;  
- status;  
- última execução.  
  
Editor:  
  
- identidade;  
- instruções;  
- modelo;  
- credencial;  
- tools;  
- memória;  
- conhecimento;  
- skills;  
- roteamento;  
- autonomia;  
- orçamento;  
- teste;  
- publicar;  
- versões.  
  
## 17.8 Execuções  
  
- status;  
- agente;  
- contexto;  
- etapas;  
- tools;  
- tokens;  
- custo;  
- latência;  
- aprovação;  
- resultado;  
- erro sanitizado.  
  
## 17.9 Privacidade  
  
- conectores;  
- regras;  
- exclusões;  
- retenção;  
- suporte;  
- consentimentos;  
- exportações.  
  
---  
  
# 18. Notificações  
  
Categorias:  
  
- ação necessária;  
- aprovação;  
- comunicação;  
- reunião;  
- risco;  
- integração;  
- sistema.  
  
Não transformar tudo em notificação.  
  
Canais:  
  
- dentro do produto;  
- e-mail opcional;  
- push futuro.  
  
---  
  
# 19. Mobile e responsividade  
  
Prioridades mobile:  
  
- Meu Dia;  
- comunicações;  
- responder;  
- tarefa;  
- briefing;  
- reunião;  
- aprovação;  
- busca;  
- empresa e oportunidade resumidas.  
  
Administração complexa poderá ser desktop-first, mas sem quebrar em telas menores.  
  
Comportamentos:  
  
- sidebar vira drawer;  
- painel lateral vira página;  
- tabelas oferecem colunas essenciais e card view;  
- ações primárias ficam acessíveis;  
- composer respeita teclado virtual;  
- nenhum scroll horizontal global.  
  
---  
  
# 20. Rotas conceituais  
  
```text  
/app/today  
/app/communications  
/app/communications/:id  
/app/tasks  
/app/meetings  
/app/meetings/:id  
/app/approvals  
/app/groups  
/app/groups/:id  
/app/companies  
/app/companies/:id  
/app/people  
/app/people/:id  
/app/leads  
/app/leads/:id  
/app/opportunities  
/app/opportunities/:id  
/app/products  
/app/proposals  
/app/documents  
/app/reports  
/app/admin/*  
/setup/*  
```  
  
Rotas públicas:  
  
```text  
/login  
/logout  
/forgot-password  
/invite/:token  
/setup  
/health-public  
```  
  
`health-public` deve revelar apenas disponibilidade mínima.  
  
---  
  
# 21. Padrões de conteúdo  
  
## 21.1 Datas  
  
- relativo na lista;  
- absoluto em tooltip;  
- fuso da organização;  
- formato regional.  
  
## 21.2 Dinheiro  
  
- moeda explícita;  
- alinhado à direita;  
- precisão configurável;  
- sem abreviação ambígua.  
  
## 21.3 Status  
  
- texto mais cor;  
- sem depender só de cor;  
- vocabulário configurável.  
  
## 21.4 Erro  
  
Mensagem humana:  
  
- o que ocorreu;  
- impacto;  
- o que fazer;  
- tentativa;  
- suporte.  
  
Nunca stack trace.  
  
## 21.5 IA  
  
- linguagem factual;  
- rótulo de sugestão;  
- evidência;  
- confiança quando útil;  
- estado de processamento;  
- aviso de limitação;  
- ação clara.  
  
---  
  
# 22. Estados globais  
  
Toda página relevante deve prever:  
  
- carregando;  
- carregamento parcial;  
- vazio;  
- vazio por filtro;  
- primeiro uso;  
- erro recuperável;  
- erro de permissão;  
- integração desconectada;  
- IA indisponível;  
- processamento longo;  
- sucesso;  
- dados desatualizados;  
- modo somente leitura.  
  
---  
  
# 23. Critérios de aceite  
  
- nenhum item de menu técnico;  
- apenas um estado ativo;  
- títulos e labels consistentes;  
- painel lateral real;  
- páginas 360 coerentes;  
- Meu Dia orientado a ação;  
- Comunicação integrada;  
- Administração separada;  
- permissões refletidas;  
- estados vazios úteis;  
- sem UUID;  
- sem código interno;  
- sem debug;  
- sem texto sobreposto;  
- busca global funcional no protótipo;  
- navegação por teclado nas jornadas principais;  
- layout validado em 1366×768, 1440×900, 1920×1080 e 390×844.  
  
---  
  
# 24. Decisões pendentes para validação visual  
  
- nome “Comunicações” versus “Caixa de Trabalho”;  
- presença de “Relatórios” no menu principal do vendedor;  
- grupos de menu abertos por padrão;  
- largura da sidebar;  
- comportamento do painel lateral em 1366 px;  
- uso de abas ou blocos na página 360;  
- nomenclatura “Empresa” versus “Conta” na interface;  
- posição de Aprovações;  
- formato da página de Grupo Econômico;  
- densidade padrão de tabelas.  
  
---  
  
# 25. Registro  
  
| Versão | Data | Alteração |  
|---|---|---|  
| 1.0 | 28/07/2026 | Primeira arquitetura da informação do novo CMCRM |  
