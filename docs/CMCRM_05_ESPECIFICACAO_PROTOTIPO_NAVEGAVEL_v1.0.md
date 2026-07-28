# CMCRM — Especificação do Protótipo Navegável v1.0  
  
**Status:** escopo obrigatório antes de desenvolvimento de produção   
**Data:** 28 de julho de 2026   
**Objetivo:** definir o artefato navegável que validará o produto, a arquitetura da informação e a qualidade da interface.  
  
---  
  
# 1. Regra principal  
  
Nenhum novo desenvolvimento de produção do CMCRM deve começar antes da aprovação deste protótipo.  
  
O protótipo terá duas camadas:  
  
1. **Figma de baixa e média fidelidade** para validar estrutura, fluxo e densidade;  
2. **protótipo web de alta fidelidade**, isolado do repositório de produção, para validar comportamento, responsividade e componentes.  
  
O protótipo não implementará backend, autenticação real, banco, OAuth ou agentes reais.  
  
---  
  
# 2. Objetivos de validação  
  
O protótipo deve responder:  
  
- a navegação está clara?  
- Meu Dia orienta ação?  
- o usuário entende por que a IA recomenda algo?  
- a Central de Comunicação funciona sem imitar de forma pobre o Gmail?  
- a lista, o painel lateral e a página 360 formam uma jornada coerente?  
- a densidade é adequada a um CRM corporativo?  
- as ações principais são encontradas rapidamente?  
- as permissões ficam compreensíveis?  
- a Administração dos agentes é utilizável?  
- o sistema continua compreensível sem IA?  
- os estados de erro orientam recuperação?  
- a experiência mobile cobre o essencial?  
  
---  
  
# 3. Artefatos obrigatórios  
  
## 3.1 Figma  
  
- mapa de páginas;  
- fluxos;  
- wireframes;  
- biblioteca de componentes;  
- tokens;  
- layouts desktop e mobile;  
- protótipo clicável;  
- anotações de comportamento.  
  
## 3.2 Protótipo web  
  
Aplicação separada contendo:  
  
- rotas;  
- componentes;  
- dados mockados;  
- estados;  
- interações;  
- responsividade;  
- acessibilidade básica;  
- nenhuma dependência do backend de produção.  
  
## 3.3 Relatório de validação  
  
- cenários executados;  
- observações;  
- problemas;  
- decisões;  
- screenshots;  
- resoluções;  
- itens aprovados;  
- itens pendentes.  
  
---  
  
# 4. Stack sugerida para o protótipo  
  
A decisão de produção permanece condicionada ao documento de stack. Para o protótipo:  
  
- React;  
- Vite;  
- TypeScript;  
- dados locais;  
- MSW ou camada equivalente para simular API;  
- Storybook para componentes;  
- Playwright para jornadas e screenshots;  
- sem banco;  
- sem Keycloak;  
- sem Temporal;  
- sem APIs externas;  
- sem código do protótipo anterior.  
  
Motivo: permitir mudança rápida sem transformar o protótipo em sistema incompleto.  
  
---  
  
# 5. Rotas mínimas do protótipo  
  
```text  
/login  
/setup/welcome  
/setup/organization  
/setup/pipeline  
/setup/ai  
/setup/integrations  
/setup/review  
  
/app/today  
/app/communications  
/app/communications/email-atlas  
/app/communications/whatsapp-new-lead  
/app/tasks  
/app/meetings  
/app/meetings/atlas  
/app/meetings/atlas/process  
/app/approvals  
/app/groups  
/app/groups/atlas-holding  
/app/companies  
/app/companies/atlas  
/app/people  
/app/people/carlos-mendes  
/app/leads  
/app/leads/lead-whatsapp  
/app/opportunities  
/app/opportunities/atlas-datacenter  
/app/products  
/app/proposals  
/app/reports  
  
/app/admin/organization  
/app/admin/users  
/app/admin/teams  
/app/admin/pipelines  
/app/admin/integrations  
/app/admin/integrations/google  
/app/admin/integrations/microsoft  
/app/admin/integrations/whatsapp  
/app/admin/ai  
/app/admin/ai/agents  
/app/admin/ai/agents/communication  
/app/admin/ai/agents/communication/test  
/app/admin/ai/skills  
/app/admin/ai/knowledge  
/app/admin/ai/autonomy  
/app/admin/ai/credentials  
/app/admin/ai/runs  
/app/admin/privacy  
/app/admin/audit  
```  
  
---  
  
# 6. Dados de demonstração  
  
Os dados precisam contar uma história coerente de venda B2B.  
  
## 6.1 Organização vendedora  
  
**CloudMountain Solutions Brasil**  
  
Equipes:  
  
- Enterprise;  
- Governo e Infraestrutura;  
- Pré-vendas.  
  
Usuários:  
  
- Álvaro Sakae — Executivo;  
- Marina Costa — Executiva;  
- Bruno Lima — Executivo;  
- Renata Souza — Gestora;  
- Camila Alves — Pré-vendas;  
- Fernanda Rocha — Administradora.  
  
## 6.2 Grupo econômico  
  
**Atlas Holding**  
  
Empresas:  
  
- Atlas Engenharia;  
- Atlas Serviços;  
- Atlas Data Centers.  
  
## 6.3 Empresa principal  
  
**Atlas Engenharia**  
  
- segmento: infraestrutura;  
- responsável: Álvaro;  
- pipeline aberto: R$ 1.060.000;  
- última interação: há 2 dias;  
- risco: compras ainda não envolvida.  
  
## 6.4 Pessoas  
  
- Carlos Mendes — Diretor de Tecnologia — decisor técnico;  
- Ana Lima — Gerente de Compras — compradora;  
- Roberto Nunes — Diretor Financeiro — decisor econômico;  
- Juliana Silva — Engenheira de Projetos — usuária.  
  
## 6.5 Oportunidades  
  
### Expansão Data Center  
  
- R$ 850.000;  
- etapa Negociação;  
- fechamento atual 30/08/2026;  
- proposta v3 enviada;  
- próxima ação: responder revisão;  
- riscos: prazo e aprovação de compras.  
  
### Renovação CFTV  
  
- R$ 210.000;  
- etapa Qualificação;  
- próxima ação: confirmar inventário.  
  
## 6.6 Outras empresas  
  
- Porto Sul Terminais;  
- Metrovia Mobilidade;  
- Orion Telecom;  
- Horizonte Engenharia;  
- Nova Rota Concessões;  
- Vale Norte Mineração — adicionada no Gate C para exemplificar a coluna "Perdida" do funil (R$ 390.000, perdida em 10/07/2026 para concorrente por preço; ver `CMCRM_07_REGISTRO_DE_DECISOES_v0.1.md` §2.11).  
  
## 6.7 Comunicações  
  
- e-mail de Carlos pedindo revisão;  
- e-mail de Juliana confirmando reunião;  
- WhatsApp de número desconhecido solicitando orçamento;  
- WhatsApp de lead qualificado;  
- thread aguardando resposta há cinco dias.  
  
## 6.8 Reuniões  
  
- Atlas — revisão de proposta;  
- Porto Sul — visita técnica;  
- reunião interna de forecast.  
  
## 6.9 Agentes  
  
- Assistente Comercial v4;  
- Comunicação v7;  
- Reuniões v3;  
- Inteligência de Oportunidade v2;  
- Atendimento Inicial v5;  
- Qualidade do CRM v1, assistivo;  
- Gestor Comercial v1, assistivo.  
  
---  
  
# 7. Cenários de dados  
  
O protótipo deve permitir alternar entre cenários:  
  
1. organização recém-criada;  
2. sincronização inicial;  
3. operação saudável;  
4. integração desconectada;  
5. IA indisponível;  
6. orçamento de IA atingido;  
7. usuário executivo;  
8. usuário gestor;  
9. usuário visualizador;  
10. tela sem registros;  
11. muitos registros;  
12. dados ambíguos;  
13. aprovação parcial;  
14. conflito de edição;  
15. mobile.  
  
A troca de cenário pode ser feita por um painel de desenvolvimento **fora da interface demonstrada** ou por rota. O painel não pode aparecer nos screenshots finais.  
  
---  
  
# 8. Componentes a prototipar  
  
## 8.1 Fundação  
  
- tokens;  
- tipografia;  
- ícones;  
- cores;  
- grids;  
- elevação;  
- bordas;  
- estados de foco.  
  
## 8.2 Navegação  
  
- sidebar;  
- sidebar recolhida;  
- topbar;  
- breadcrumb;  
- busca;  
- command menu;  
- user menu;  
- administração contextual.  
  
## 8.3 Dados  
  
- tabela;  
- filtros;  
- ordenação;  
- seleção;  
- paginação;  
- Kanban;  
- calendário;  
- painel lateral;  
- campos;  
- edição inline;  
- timeline.  
  
## 8.4 Comunicação  
  
- lista;  
- thread;  
- bolhas;  
- e-mail;  
- WhatsApp;  
- anexos;  
- nota interna;  
- composer;  
- rascunho;  
- handoff;  
- associação.  
  
## 8.5 IA  
  
- recomendação;  
- evidência;  
- confiança;  
- aprovação;  
- diff;  
- execução;  
- trace;  
- consumo;  
- estado indisponível.  
  
## 8.6 Feedback  
  
- skeleton;  
- vazio;  
- erro;  
- alerta;  
- toast;  
- dialog;  
- confirmação;  
- progresso;  
- atualização em background.  
  
---  
  
# 9. Interações obrigatórias  
  
## 9.1 App Shell  
  
- expandir/recolher sidebar;  
- abrir busca;  
- executar comando;  
- navegar;  
- trocar organização simulada;  
- abrir menu do usuário.  
  
## 9.2 Meu Dia  
  
- abrir recomendação;  
- ver evidência;  
- executar ação;  
- editar;  
- adiar;  
- ignorar;  
- concluir tarefa;  
- abrir reunião.  
  
## 9.3 Comunicações  
  
- filtrar canal;  
- selecionar conversa;  
- abrir contexto;  
- corrigir associação;  
- solicitar rascunho;  
- editar;  
- enviar simulado;  
- adicionar nota;  
- realizar handoff.  
  
## 9.4 Empresas  
  
- buscar;  
- filtrar;  
- ordenar;  
- abrir painel;  
- abrir 360;  
- criar tarefa;  
- navegar para oportunidade.  
  
## 9.5 Oportunidades  
  
- alternar tabela/Kanban;  
- mover card;  
- validar etapa;  
- abrir painel;  
- abrir 360;  
- editar próxima ação;  
- ver risco;  
- abrir proposta.  
  
## 9.6 Reuniões  
  
- abrir briefing;  
- editar objetivo;  
- processar reunião;  
- selecionar ações;  
- aprovar parcialmente;  
- abrir rascunho.  
  
## 9.7 Administração  
  
- conectar integração simulada;  
- mostrar falha e reconectar;  
- editar pipeline;  
- criar etapa;  
- abrir agente;  
- alterar tool;  
- executar dry-run;  
- publicar;  
- ver versão;  
- alterar autonomia.  
  
---  
  
# 10. Jornadas de teste do protótipo  
  
## Roteiro A — Executivo inicia o dia  
  
1. entrar;  
2. abrir Meu Dia;  
3. identificar urgência;  
4. responder Atlas;  
5. preparar reunião;  
6. concluir tarefa.  
  
Meta: até 3 minutos sem orientação externa.  
  
## Roteiro B — Processar reunião  
  
1. abrir reunião;  
2. revisar briefing;  
3. abrir pós-reunião;  
4. selecionar ações;  
5. editar fechamento;  
6. aplicar;  
7. abrir follow-up.  
  
Meta: compreender claramente o que será aplicado.  
  
## Roteiro C — Novo lead WhatsApp  
  
1. abrir fila;  
2. ver agente atendendo;  
3. observar handoff;  
4. assumir;  
5. converter lead;  
6. abrir oportunidade.  
  
Meta: nenhum compromisso indevido e histórico preservado.  
  
## Roteiro D — Gestor  
  
1. abrir pipeline em risco;  
2. filtrar equipe;  
3. abrir Atlas;  
4. entender risco;  
5. criar ação ao vendedor.  
  
Meta: chegar à ação sem procurar dados em várias áreas.  
  
## Roteiro E — Administrador de IA  
  
1. abrir agente;  
2. entender configuração;  
3. desabilitar tool crítica;  
4. executar teste;  
5. revisar trace;  
6. publicar;  
7. ver histórico.  
  
Meta: compreender impacto e segurança sem conhecimento de código.  
  
## Roteiro F — Falha  
  
1. abrir integração com erro;  
2. entender impacto;  
3. reconectar;  
4. observar retomada.  
  
Meta: nenhuma mensagem técnica.  
  
---  
  
# 11. Responsividade obrigatória  
  
Validações:  
  
- 1920×1080;  
- 1440×900;  
- 1366×768;  
- 1280×800;  
- 1024×768;  
- 768×1024;  
- 390×844.  
  
O protótipo deverá gerar screenshots nas quatro resoluções prioritárias:  
  
- 1920×1080;  
- 1440×900;  
- 1366×768;  
- 390×844.  
  
---  
  
# 12. Acessibilidade mínima  
  
- navegação por teclado;  
- foco visível;  
- ordem lógica;  
- labels;  
- aria para ícones;  
- dialogs com foco;  
- contraste;  
- estados não dependem só de cor;  
- zoom 200%;  
- redução de movimento;  
- títulos hierárquicos;  
- tabelas com cabeçalhos.  
  
---  
  
# 13. Estados obrigatórios por tela  
  
## Meu Dia  
  
- carregando;  
- normal;  
- tudo concluído;  
- sem integrações;  
- IA indisponível.  
  
## Comunicações  
  
- normal;  
- vazio;  
- não associado;  
- erro de envio;  
- conexão perdida;  
- handoff.  
  
## Empresas  
  
- normal;  
- vazio;  
- filtro vazio;  
- importando;  
- erro.  
  
## Oportunidades  
  
- tabela;  
- Kanban;  
- mudança válida;  
- validação;  
- conflito;  
- fechado.  
  
## Reuniões  
  
- briefing pendente;  
- pronto;  
- processamento;  
- erro;  
- pacote pronto;  
- aprovado parcialmente.  
  
## Administração  
  
- integração saudável;  
- atenção;  
- erro;  
- agente rascunho;  
- publicado;  
- teste;  
- limite.  
  
---  
  
# 14. Critérios de qualidade visual  
  
## 14.1 Marca  
  
- logo recortada;  
- fundo transparente;  
- símbolo legível;  
- versão clara e escura;  
- sem duplicação.  
  
## 14.2 Tipografia  
  
- uma família principal;  
- escala fixa;  
- sem texto abaixo do limite legível;  
- sem títulos desproporcionais;  
- sem truncamento sem alternativa.  
  
## 14.3 Layout  
  
- grid;  
- alinhamento;  
- espaçamento;  
- sem sobreposição;  
- sem scroll horizontal global;  
- densidade consistente;  
- painéis previsíveis.  
  
## 14.4 Tabelas  
  
- componente real;  
- cabeçalho;  
- formatação;  
- hover;  
- seleção;  
- ações;  
- responsividade;  
- acessibilidade.  
  
## 14.5 IA  
  
- não usar brilho, gradiente ou cor excessiva como sinônimo de IA;  
- informação de IA integrada;  
- explicação e evidência;  
- ação principal clara;  
- estado de processamento.  
  
---  
  
# 15. Critérios objetivos de aprovação  
  
O protótipo será aprovado somente se:  
  
1. todas as rotas mínimas existirem;  
2. as jornadas obrigatórias forem executáveis;  
3. nenhum texto estiver sobreposto;  
4. não houver UUID, código interno ou debug;  
5. apenas um item da navegação estiver ativo;  
6. a logo estiver correta;  
7. tabelas estiverem alinhadas;  
8. mobile não tiver scroll horizontal global;  
9. Meu Dia estiver orientado a ações;  
10. o painel lateral funcionar;  
11. páginas 360 forem coerentes;  
12. IA tiver evidência;  
13. permissões tiverem estados;  
14. integração em erro tiver recuperação;  
15. o modo sem IA estiver demonstrado;  
16. as resoluções prioritárias tiverem screenshots aprovados;  
17. a navegação por teclado funcionar nos fluxos A, B e C;  
18. o proprietário do produto aprovar visualmente.  
  
Build verde, lint e testes não substituem os itens acima.  
  
---  
  
# 16. Processo de revisão  
  
## Ciclo 1 — Estrutura  
  
Avaliar:  
  
- navegação;  
- conteúdo;  
- hierarquia;  
- fluxo;  
- nomenclatura.  
  
Sem foco em acabamento.  
  
## Ciclo 2 — Sistema visual  
  
Avaliar:  
  
- tipografia;  
- densidade;  
- componentes;  
- cores;  
- marca;  
- responsividade.  
  
## Ciclo 3 — Jornada e qualidade  
  
Avaliar:  
  
- tarefas;  
- erros;  
- permissões;  
- IA;  
- acessibilidade;  
- consistência;  
- detalhes.  
  
Nenhum ciclo avança com problemas críticos do anterior.  
  
---  
  
# 17. Evidências da revisão  
  
Para cada ciclo:  
  
- URL ou arquivo do protótipo;  
- versão;  
- lista de páginas;  
- screenshots;  
- resoluções;  
- roteiros executados;  
- bugs;  
- decisões;  
- itens aprovados;  
- itens bloqueadores.  
  
---  
  
# 18. Itens proibidos no protótipo  
  
- conectar APIs reais sem necessidade;  
- construir banco;  
- implementar autenticação de produção;  
- reaproveitar interface anterior;  
- criar infraestrutura;  
- abrir PR de produto;  
- transformar o protótipo em MVP;  
- usar dados genéricos como “Empresa 1”;  
- deixar páginas vazias;  
- entregar apenas screenshots;  
- aceitar “funciona no meu monitor”;  
- usar componentes sem estados;  
- implementar dezenas de configurações não validadas.  
  
---  
  
# 19. Saída do protótipo  
  
Após aprovação, produzir:  
  
1. design system v1;  
2. inventário final de telas;  
3. especificações por componente;  
4. contratos de interação;  
5. matriz de permissões por tela;  
6. matriz de dados por tela;  
7. ADRs tecnológicos concluídos;  
8. PRD executável;  
9. plano de releases verticais;  
10. primeiro pacote de desenvolvimento.  
  
---  
  
# 20. Registro  
  
| Versão | Data | Alteração |  
|---|---|---|  
| 1.0 | 28/07/2026 | Especificação inicial do protótipo navegável |  
