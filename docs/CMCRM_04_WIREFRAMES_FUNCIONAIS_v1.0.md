# CMCRM — Wireframes Funcionais v1.0  
  
**Status:** baixa fidelidade para validação   
**Data:** 28 de julho de 2026   
**Objetivo:** descrever a composição, hierarquia e comportamento das telas antes do design visual e do código de produção.  
  
---  
  
# 1. Regras de leitura  
  
Os diagramas deste documento são funcionais. Eles não definem a identidade visual final.  
  
Símbolos:  
  
- `[Ação]` — botão;  
- `( )` — opção;  
- `[____]` — campo;  
- `▼` — seletor;  
- `⋯` — menu;  
- `⚠` — atenção;  
- `◆` — inteligência ou recomendação;  
- `→` — navegação.  
  
---  
  
# 2. Sistema visual funcional  
  
## 2.1 Densidade  
  
- interface corporativa compacta;  
- linhas de tabela entre 36 e 40 px (ajustado no Gate C — ver `CMCRM_07_REGISTRO_DE_DECISOES_v0.1.md` §2.5, decisão do proprietário do produto por maior compactação);  
- controles entre 32 e 36 px;  
- títulos moderados;  
- sem cards gigantes;  
- espaços vazios intencionais, não desperdício de área;  
- conteúdo principal aproveita largura disponível.  
  
## 2.2 Tipografia preliminar  
  
| Uso | Tamanho | Peso |  
|---|---:|---:|  
| Título de página | 20–22 px | 600 |  
| Título de seção | 14–16 px | 600 |  
| Texto principal | 13–14 px | 400 |  
| Texto secundário | 12–13 px | 400 |  
| Label | 11–12 px | 500 |  
| KPI compacto | 20–24 px | 600 |  
| Botão | 12–13 px | 600 |  
  
## 2.3 Espaçamento  
  
Escala:  
  
- 4;  
- 8;  
- 12;  
- 16;  
- 24;  
- 32 px.  
  
## 2.4 Cores funcionais  
  
A identidade final será definida no design system. A semântica deve usar:  
  
- neutros para estrutura;  
- azul ou cor principal para ação;  
- verde discreto para sucesso;  
- âmbar para atenção;  
- vermelho apenas para risco ou erro;  
- cinza para inativo;  
- nenhuma cor neon;  
- nenhum gradiente decorativo;  
- cor nunca como único indicador.  
  
## 2.5 Componentes obrigatórios  
  
- AppShell;  
- Sidebar;  
- Topbar;  
- PageHeader;  
- Button;  
- Input;  
- Select;  
- CommandMenu;  
- DataTable;  
- Kanban;  
- SidePanel;  
- RecordHeader;  
- Tabs;  
- Timeline;  
- StatusBadge;  
- PriorityIndicator;  
- EmptyState;  
- ErrorState;  
- LoadingSkeleton;  
- RecommendationRow;  
- ApprovalDiff;  
- ConversationList;  
- MessageBubble;  
- Composer;  
- AIExplanation;  
- IntegrationStatus;  
- Stepper;  
- Toast;  
- Dialog;  
- Drawer;  
- DatePicker;  
- MoneyInput;  
- UserPicker;  
- TeamPicker.  
  
Nenhuma página deve reinventar esses componentes.  
  
---  
  
# 3. Wireframe — Login  
  
```text  
┌─────────────────────────────────────────────────────────────────────┐  
│ │  
│ [Símbolo + CMCRM] │  
│ │  
│ Entre no seu espaço de trabalho │  
│ │  
│ E-mail corporativo │  
│ [_______________________________________________] │  
│ │  
│ Senha │  
│ [_______________________________________________] │  
│ │  
│ [ Entrar ] │  
│ │  
│ [ Continuar com SSO ] │  
│ │  
│ Esqueci minha senha │  
│ │  
│ Privacidade · Termos · Suporte │  
│ │  
└─────────────────────────────────────────────────────────────────────┘  
```  
  
Regras:  
  
- sem sidebar;  
- branding legível;  
- formulário central de largura limitada;  
- erros junto ao campo;  
- SSO aparece somente quando configurado;  
- ambiente de desenvolvimento não aparece em produção;  
- MFA usa etapa separada;  
- organização é resolvida por domínio, convite ou seletor posterior.  
  
---  
  
# 4. Wireframe — Setup inicial  
  
```text  
┌─────────────────────────────────────────────────────────────────────┐  
│ [CMCRM] Etapa 3 de 8 │  
│ ─────────────────────────────────────────────────────────────────── │  
│ ● Boas-vindas ● Sistema ● Administrador ○ Organização ○ IA ...│  
│ │  
│ Crie o administrador da instalação │  
│ │  
│ Nome completo │  
│ [__________________________________________] │  
│ │  
│ E-mail │  
│ [__________________________________________] │  
│ │  
│ Senha Confirmar │  
│ [____________________] [____________________] │  
│ │  
│ [ Voltar ] [ Continuar ] │  
│ │  
│ O progresso é salvo automaticamente. │  
└─────────────────────────────────────────────────────────────────────┘  
```  
  
Regras:  
  
- página full-screen;  
- stepper claro;  
- uma decisão principal por etapa;  
- progresso persistente;  
- “Pular” apenas em etapas opcionais;  
- validação antes de continuar;  
- nenhum AppShell;  
- mensagens técnicas escondidas em detalhes para suporte autorizado.  
  
---  
  
# 5. Wireframe — App Shell desktop  
  
```text  
┌───────────────┬─────────────────────────────────────────────────────┐  
│ [Logo] Atlas ▼│ Empresas / Atlas Engenharia [⌕ Buscar] [Criar]│  
│ ├─────────────────────────────────────────────────────┤  
│ Meu Dia │ │  
│ Comunicações │ Área de conteúdo │  
│ │ │  
│ TRABALHO │ │  
│ Tarefas │ │  
│ Reuniões │ │  
│ Aprovações 3 │ │  
│ │ │  
│ RELACIONAMENTO│ │  
│ Empresas │ │  
│ Pessoas │ │  
│ Leads │ │  
│ │ │  
│ VENDAS │ │  
│ Oportunidades │ │  
│ Produtos │ │  
│ Propostas │ │  
│ │ │  
│ Relatórios │ │  
│ │ │  
│───────────────│ │  
│ Administração │ │  
│ [AS] Álvaro ⋯ │ │  
└───────────────┴─────────────────────────────────────────────────────┘  
```  
  
Regras:  
  
- sidebar entre 208 e 224 px expandida;  
- 64 px recolhida;  
- apenas um item ativo;  
- topbar de aproximadamente 56 px;  
- conteúdo com padding de 20–24 px;  
- botão Criar abre menu contextual;  
- Administração abre contexto separado;  
- busca global acessível por `/` e `Ctrl/Cmd+K`.  
  
---  
  
# 6. Wireframe — Meu Dia  
  
```text  
┌─────────────────────────────────────────────────────────────────────┐  
│ Meu Dia Terça, 28 de julho │  
│ O que precisa da sua atenção agora │  
│ [Planejar o dia] │  
├─────────────────────────────────────────────────────────────────────┤  
│ AGORA │  
│ ┌─────────────────────────────────────────────────────────────────┐ │  
│ │ 14:00 Reunião com Atlas Engenharia │ │  
│ │ O briefing está pronto · 5 participantes · Oportunidade R$ 850k│ │  
│ │ [Abrir briefing] [Ver oportunidade] │ │  
│ └─────────────────────────────────────────────────────────────────┘ │  
│ │  
│ RECOMENDAÇÕES 5 itens │  
│ ┌────┬───────────────────────┬───────────────────┬────────┬────────┐│  
│ │Pri.│ Ação │ Motivo │Registro│ Ações ││  
│ ├────┼───────────────────────┼───────────────────┼────────┼────────┤│  
│ │Alta│ Responder proposta │ Cliente aguarda │ Atlas │[Abrir]││  
│ │Alta│ Confirmar próximo passo│ Sem ação há 4 dias│ Orion │[Criar]││  
│ │Méd.│ Revisar tarefas │ Reunião processada│ Metro │[Rever]││  
│ └────┴───────────────────────┴───────────────────┴────────┴────────┘│  
│ │  
│ ┌────────────────────────────────────┬─────────────────────────────┐ │  
│ │ Aguardando resposta │ Agenda │ │  
│ │ Atlas · 2 dias [Abrir]│ 14:00 Atlas │ │  
│ │ Porto Sul · 5 dias [Abrir]│ 16:30 Reunião interna │ │  
│ ├────────────────────────────────────┼─────────────────────────────┤ │  
│ │ Revisões pendentes │ Tarefas │ │  
│ │ 2 associações · 3 ações de reunião │ 3 atrasadas · 6 para hoje │ │  
│ └────────────────────────────────────┴─────────────────────────────┘ │  
└─────────────────────────────────────────────────────────────────────┘  
```  
  
Regras:  
  
- foco em lista priorizada;  
- nenhum KPI grande sem ação;  
- recomendações mostram motivo e registro;  
- evidência abre detalhe;  
- ações possíveis: executar, editar, adiar, ignorar;  
- a lista suporta teclado;  
- itens concluídos saem da fila sem perder histórico;  
- estados vazios ocupam pouco espaço e oferecem orientação.  
  
---  
  
# 7. Wireframe — Comunicações desktop  
  
```text  
┌──────────────┬─────────────────────────┬────────────────────────────┐  
│ FILAS │ CONVERSAS │ CONVERSA │  
│ │ │ │  
│ Prioridade 4 │ [Buscar conversas____] │ Carlos Mendes · Atlas │  
│ Todas │ │ Proposta Data Center │  
│ E-mail │ ● Carlos · Atlas │ Vinculada a: Oportunidade ▼ │  
│ WhatsApp │ Revisão da proposta │─────────────────────────────│  
│ Reuniões │ há 25 min │ [Mensagem recebida] │  
│ Não assoc. 3 │ │ Carlos solicitou revisão... │  
│ Aguardando 7 │ ○ Juliana · Porto Sul │ │  
│ Handoffs 1 │ Agenda de visita │ [Resumo da IA] │  
│ │ ontem │ Pedido: revisar prazo... │  
│ │ │ Evidência: mensagem acima │  
│ │ ○ Número desconhecido │─────────────────────────────│  
│ │ Preciso de orçamento │ [Nota interna] │  
│ │ WhatsApp · 2 min │ │  
│ │ │ [Escreva uma resposta____] │  
│ │ │ [Anexo] [Nota] [Sugerir] │  
│ │ │ [Enviar] │  
└──────────────┴─────────────────────────┴────────────────────────────┘  
```  
  
Regras:  
  
- filtros persistentes;  
- thread não desaparece ao abrir contexto;  
- associação visível e corrigível;  
- notas internas visualmente distintas;  
- rascunho da IA substitui o composer somente após confirmação;  
- contexto abre em drawer adicional ou painel recolhível;  
- mobile usa páginas, não três colunas comprimidas;  
- respostas da IA não são enviadas automaticamente fora da política.  
  
---  
  
# 8. Wireframe — Associação ambígua  
  
```text  
┌─────────────────────────────────────────────────────────────┐  
│ Associar esta conversa [×] │  
├─────────────────────────────────────────────────────────────┤  
│ Encontramos mais de uma possibilidade. │  
│ │  
│ Pessoa │  
│ (●) Carlos Mendes · Atlas Engenharia │  
│ Mesmo e-mail e domínio │  
│ ( ) Carlos Mendes · Atlas Serviços │  
│ Mesmo nome, telefone diferente │  
│ [Criar nova pessoa] │  
│ │  
│ Oportunidade │  
│ (●) Expansão Data Center · R$ 850.000 │  
│ ( ) Renovação 2027 · R$ 210.000 │  
│ ( ) Sem oportunidade │  
│ │  
│ [ ] Aplicar a toda a thread │  
│ [ ] Usar esta regra em mensagens futuras equivalentes │  
│ │  
│ [Cancelar] [Associar] │  
└─────────────────────────────────────────────────────────────┘  
```  
  
Regras:  
  
- confiança explicada sem falso rigor;  
- regra futura somente quando segura;  
- criar registro sem perder o diálogo;  
- a escolha é auditada;  
- nenhuma associação crítica é automática em baixa confiança.  
  
---  
  
# 9. Wireframe — Lista de Empresas  
  
```text  
┌─────────────────────────────────────────────────────────────────────┐  
│ Empresas [Importar] [+ Empresa]│  
│ 1.248 registros │  
│ │  
│ [Todas ▼] [Responsável ▼] [Segmento ▼] [Mais filtros] [Buscar____] │  
│ │  
│ ┌─────────────────────────────────────────────────────────────────┐ │  
│ │ Empresa Segmento Resp. Oport. Pipeline Última Próx. │ │  
│ ├─────────────────────────────────────────────────────────────────┤ │  
│ │ Atlas Eng. Infra Álvaro 3 R$850k 2 dias Hoje ⋯ │ │  
│ │ Porto Sul Portos Marina 2 R$420k 5 dias 30/jul⋯ │ │  
│ │ Metrovia Metro Bruno 1 R$1,2M 1 dia Amanhã⋯ │ │  
│ └─────────────────────────────────────────────────────────────────┘ │  
│ 1–50 de 1.248 [<] 1 2 3 [>] │  
└─────────────────────────────────────────────────────────────────────┘  
```  
  
Regras:  
  
- cabeçalho fixo;  
- colunas configuráveis;  
- valor alinhado à direita;  
- hover;  
- seleção;  
- ordenação;  
- ações em menu;  
- clique na linha abre painel lateral;  
- nome abre página completa por ação explícita ou segundo clique;  
- nenhuma concatenação de campos.  
  
---  
  
# 10. Wireframe — Painel lateral de Empresa  
  
```text  
 ┌───────────────────────────────────────────┐  
 │ Atlas Engenharia [Abrir] ×│  
 │ Cliente estratégico · Infraestrutura │  
 ├───────────────────────────────────────────┤  
 │ Responsável Álvaro Sakae │  
 │ Grupo Atlas Holding │  
 │ Última interação há 2 dias │  
 │ Próxima ação Responder proposta │  
 ├───────────────────────────────────────────┤  
 │ ◆ Resumo │  
 │ Relacionamento ativo, 3 oportunidades... │  
 ├───────────────────────────────────────────┤  
 │ Oportunidades │  
 │ Expansão Data Center R$ 850.000 │  
 │ Renovação CFTV R$ 210.000 │  
 ├───────────────────────────────────────────┤  
 │ Atividade recente │  
 │ E-mail de Carlos · há 2 dias │  
 │ Reunião técnica · 18/jul │  
 ├───────────────────────────────────────────┤  
 │ [Criar tarefa] [Registrar nota] [⋯] │  
 └───────────────────────────────────────────┘  
```  
  
---  
  
# 11. Wireframe — Empresa 360  
  
```text  
┌─────────────────────────────────────────────────────────────────────┐  
│ Atlas Engenharia Cliente estratégico [Editar] [Criar ação] [⋯] │  
│ Grupo Atlas Holding · Responsável Álvaro · São Paulo │  
├─────────────────────────────────────────────────────────────────────┤  
│ Visão geral | Pessoas | Oportunidades | Atividades | Documentos ... │  
├─────────────────────────────────────────────────────────────────────┤  
│ ┌────────────────────────────────────┬─────────────────────────────┐ │  
│ │ ◆ Resumo executivo │ Situação comercial │ │  
│ │ Relacionamento ativo... │ Pipeline R$ 1,06 mi │ │  
│ │ │ Oportunidades 2 abertas │ │  
│ │ [Ver evidências] │ Última ação há 2 dias │ │  
│ ├────────────────────────────────────┼─────────────────────────────┤ │  
│ │ Pessoas-chave │ Próximos passos │ │  
│ │ Carlos · Decisor técnico │ Responder proposta · hoje │ │  
│ │ Ana · Compras │ Workshop · 03/ago │ │  
│ ├────────────────────────────────────┼─────────────────────────────┤ │  
│ │ Oportunidades │ Riscos │ │  
│ │ Expansão DC R$ 850k │ ⚠ Prazo sem confirmação │ │  
│ │ Renovação R$ 210k │ ⚠ Compras ainda não envolvida│ │  
│ └────────────────────────────────────┴─────────────────────────────┘ │  
│ │  
│ ATIVIDADE │  
│ ○ Hoje E-mail recebido de Carlos │  
│ ○ 25/jul Reunião técnica │  
│ ○ 22/jul Proposta v3 enviada │  
└─────────────────────────────────────────────────────────────────────┘  
```  
  
Regras:  
  
- resumo não ocupa a tela inteira;  
- cards limitados e informativos;  
- timeline central;  
- ações relacionadas ao contexto;  
- inteligência sempre com evidência;  
- dados estratégicos não substituem os campos formais.  
  
---  
  
# 12. Wireframe — Lista/Kanban de Oportunidades  
  
```text  
┌─────────────────────────────────────────────────────────────────────┐  
│ Oportunidades [Tabela|Kanban] [+] │  
│ [Pipeline: Venda direta ▼] [Equipe ▼] [Fechamento ▼] [Buscar____] │  
├─────────────────────────────────────────────────────────────────────┤  
│ QUALIFICAÇÃO PROPOSTA NEGOCIAÇÃO │  
│ R$ 1,2 mi · 4 R$ 2,4 mi · 3 R$ 850 mil · 1 │  
│ ┌──────────────────┐ ┌──────────────────┐ ┌──────────────────┐ │  
│ │ Porto Sul │ │ Metrovia │ │ Atlas Eng. │ │  
│ │ R$ 420 mil │ │ R$ 1,2 mi │ │ R$ 850 mil │ │  
│ │ Próx: 30/jul │ │ Próx: amanhã │ │ ⚠ sem confirmação│ │  
│ │ Marina · 12 dias │ │ Bruno · 4 dias │ │ Álvaro · 8 dias │ │  
│ └──────────────────┘ └──────────────────┘ └──────────────────┘ │  
└─────────────────────────────────────────────────────────────────────┘  
```  
  
Regras:  
  
- cabeçalho da coluna mostra valor e quantidade;  
- card compacto;  
- drag respeita regras;  
- ações acessíveis por teclado;  
- estado de mudança visível;  
- erro devolve card à origem com explicação;  
- não fazer card virar mini-dashboard.  
  
---  
  
# 13. Wireframe — Oportunidade 360  
  
```text  
┌─────────────────────────────────────────────────────────────────────┐  
│ Expansão Data Center · Atlas [Editar] [Avançar] [⋯] │  
│ Negociação · R$ 850.000 · Fechamento 30/08 · Álvaro │  
├─────────────────────────────────────────────────────────────────────┤  
│ Visão | Stakeholders | Atividades | Produtos | Propostas | PreSales │  
├─────────────────────────────────────────────────────────────────────┤  
│ ┌────────────────────────────────────┬─────────────────────────────┐ │  
│ │ ◆ Situação atual │ Próxima ação │ │  
│ │ Cliente revisa proposta v3... │ Confirmar cronograma │ │  
│ │ [Evidências] │ Hoje · Álvaro │ │  
│ ├────────────────────────────────────┼─────────────────────────────┤ │  
│ │ Riscos │ Stakeholders │ │  
│ │ ⚠ Compras não envolvida │ Carlos — técnico — favorável│ │  
│ │ ⚠ Prazo ainda informal │ Ana — compras — neutra │ │  
│ ├────────────────────────────────────┼─────────────────────────────┤ │  
│ │ Critérios de decisão │ Plano de avanço │ │  
│ │ Prazo · Integração · Suporte │ 1. Responder Carlos │ │  
│ │ │ 2. Envolver Ana │ │  
│ └────────────────────────────────────┴─────────────────────────────┘ │  
│ │  
│ TIMELINE │  
│ ○ E-mail recebido · hoje │  
│ ○ Proposta v3 enviada · 22/jul │  
└─────────────────────────────────────────────────────────────────────┘  
```  
  
---  
  
# 14. Wireframe — Preparação de reunião  
  
```text  
┌─────────────────────────────────────────────────────────────────────┐  
│ Reunião com Atlas · Hoje, 14:00 [Abrir no Meet] │  
│ 5 participantes · Expansão Data Center │  
├─────────────────────────────────────────────────────────────────────┤  
│ OBJETIVO │  
│ [Validar revisão da proposta e confirmar cronograma____________________] │  
│ │  
│ ◆ BRIEFING │  
│ Situação: proposta v3 em análise... [Evidências] │  
│ │  
│ PARTICIPANTES │  
│ Carlos Mendes · Decisor técnico · Favorável │  
│ Ana Lima · Compras · Pouco relacionamento │  
│ │  
│ PENDÊNCIAS │  
│ □ Confirmar prazo de integração │  
│ □ Entender aprovação de compras │  
│ │  
│ PERGUNTAS SUGERIDAS │  
│ 1. Qual é o cronograma interno de aprovação? │  
│ 2. Quem precisa validar a condição comercial? │  
│ │  
│ [Adicionar nota] [Compartilhar briefing] │  
└─────────────────────────────────────────────────────────────────────┘  
```  
  
---  
  
# 15. Wireframe — Pós-reunião e pacote de aprovação  
  
```text  
┌─────────────────────────────────────────────────────────────────────┐  
│ Processar reunião com Atlas [Salvar rasc.]│  
├─────────────────────────────────────────────────────────────────────┤  
│ Fonte: [Transcrição carregada ✓] [Notas ✓] │  
│ Processamento concluído · 2 min atrás │  
│ │  
│ RESUMO [Editar] │  
│ Cliente aprovou escopo técnico... │  
│ │  
│ AÇÕES PROPOSTAS Aplicar │  
│ ☑ Criar tarefa: enviar cronograma · Álvaro · 30/jul │  
│ ☑ Criar tarefa: envolver compras · Álvaro · 31/jul │  
│ ☑ Atualizar fechamento: 30/08 → 15/09 [Ver evidência] │  
│ ☐ Alterar etapa: Negociação → Aprovação [Ver evidência] │  
│ ☑ Registrar risco: aprovação de compras │  
│ │  
│ FOLLOW-UP │  
│ [Texto do rascunho______________________________________________________________________] │  
│ │  
│ [Cancelar] [Aplicar selecionadas] [Aplicar e abrir e-mail]│  
└─────────────────────────────────────────────────────────────────────┘  
```  
  
Regras:  
  
- seleção parcial;  
- campos editáveis;  
- antes/depois;  
- evidência por ação;  
- aplicar não envia e-mail;  
- estado salvo;  
- ações inválidas destacadas;  
- sem uso de badges aleatórios.  
  
---  
  
# 16. Wireframe — Aprovações  
  
```text  
┌─────────────────────────────────────────────────────────────────────┐  
│ Aprovações 8 pendentes │  
│ [Minhas] [Comerciais] [Dados] [Comunicação] [IA] │  
├─────────────────────────────────────────────────────────────────────┤  
│ Atualizar oportunidade Atlas │  
│ Proposto pelo agente Reuniões · há 10 min │  
│ │  
│ Campo Atual Proposto │  
│ Fechamento 30/08/2026 15/09/2026 │  
│ Risco — Aprovação de compras │  
│ Próxima ação Responder proposta Envolver compras │  
│ │  
│ Evidência: “Precisaremos da aprovação de compras...” │  
│ │  
│ [Rejeitar] [Editar] [Adiar] [Aprovar] │  
└─────────────────────────────────────────────────────────────────────┘  
```  
  
---  
  
# 17. Wireframe — Administração de integrações  
  
```text  
┌───────────────┬─────────────────────────────────────────────────────┐  
│ Administração │ Integrações │  
│ Organização │ │  
│ Usuários │ Google Workspace │  
│ Pipelines │ ┌─────────────────────────────────────────────────┐ │  
│ Campos │ │ Conta de Álvaro Saudável │ │  
│ Integrações ● │ │ Gmail + Calendar · Última sync há 2 min │ │  
│ IA │ │ [Configurar] [Sincronizar] [Desconectar] │ │  
│ Privacidade │ └─────────────────────────────────────────────────┘ │  
│ Auditoria │ │  
│ Instalação │ Microsoft 365 │  
│ │ ┌─────────────────────────────────────────────────┐ │  
│ │ │ Ainda não configurado │ │  
│ │ │ [Conectar] │ │  
│ │ └─────────────────────────────────────────────────┘ │  
│ │ │  
│ │ WhatsApp comercial │  
│ │ Atlas Comercial · +55 11 ****-1234 · Saudável │  
└───────────────┴─────────────────────────────────────────────────────┘  
```  
  
Regras:  
  
- status humano;  
- última sincronização;  
- impacto de erro;  
- histórico;  
- configuração por conta;  
- não mostrar tokens;  
- desconectar exige explicação das consequências.  
  
---  
  
# 18. Wireframe — Lista de agentes  
  
```text  
┌─────────────────────────────────────────────────────────────────────┐  
│ Agentes de IA [+ Agente] │  
│ Configure responsabilidades, ferramentas e autonomia │  
├─────────────────────────────────────────────────────────────────────┤  
│ Nome Função Canais Versão Status │  
│ Assistente Comercial Trabalho diário Produto v4 Ativo │  
│ Comunicação E-mail/WhatsApp 3 canais v7 Ativo │  
│ Reuniões Pré/pós-reunião Calendar v3 Ativo │  
│ Atendimento Inicial Qualificação WhatsApp v5 Pausado │  
└─────────────────────────────────────────────────────────────────────┘  
```  
  
---  
  
# 19. Wireframe — Editor de agente  
  
```text  
┌─────────────────────────────────────────────────────────────────────┐  
│ Comunicação · versão em rascunho v8 [Testar] [Publicar] [⋯] │  
├─────────────────────────────────────────────────────────────────────┤  
│ Identidade | Modelo | Ferramentas | Conhecimento | Autonomia | Versões│  
├─────────────────────────────────────────────────────────────────────┤  
│ Nome │  
│ [Comunicação_____________________________________________________________________________] │  
│ │  
│ Função │  
│ [Resume, associa e prepara respostas de e-mail e WhatsApp_______] │  
│ │  
│ Instruções │  
│ [Editor estruturado / texto versionado_______________________________________] │  
│ │  
│ Modelo Credencial │  
│ [OpenAI ▼] [modelo ▼] [CloudMountain Produção ▼] │  
│ │  
│ Canais │  
│ ☑ Gmail ☑ Outlook ☑ WhatsApp comercial │  
│ │  
│ [Salvar rascunho] │  
└─────────────────────────────────────────────────────────────────────┘  
```  
  
Aba Ferramentas:  
  
```text  
┌─────────────────────────────────────────────────────────────────────┐  
│ Ferramentas autorizadas │  
│ ☑ Ler conversa Baixo risco │  
│ ☑ Buscar empresa Baixo risco │  
│ ☑ Criar rascunho Requer revisão │  
│ ☐ Enviar e-mail Alto risco · não permitido no padrão │  
│ ☐ Alterar oportunidade Requer aprovação │  
│ │  
│ Orçamento por execução [R$ ______] Máximo de etapas [___] │  
└─────────────────────────────────────────────────────────────────────┘  
```  
  
Aba Teste:  
  
```text  
┌───────────────────────────┬─────────────────────────────────────────┐  
│ CENÁRIO │ TRACE │  
│ Canal [E-mail ▼] │ 1. Contexto carregado 120 ms │  
│ Registro [Atlas ▼] │ 2. Empresa encontrada 45 ms │  
│ Mensagem [______________] │ 3. Conhecimento consultado 310 ms │  
│ │ 4. Rascunho criado 1,2 s │  
│ [Executar teste] │ │  
│ │ Resultado │  
│ │ [Rascunho gerado...] │  
│ │ Tokens 2.140 · Custo R$ 0,08 │  
└───────────────────────────┴─────────────────────────────────────────┘  
```  
  
Regras:  
  
- teste nunca envia;  
- versão publicada não é editada;  
- publicar é ação explícita;  
- ferramentas críticas destacadas;  
- trace legível;  
- sem exposição de prompt interno para usuários sem permissão.  
  
---  
  
# 20. Wireframe — Falha de integração  
  
```text  
┌─────────────────────────────────────────────────────────────────────┐  
│ ⚠ Google Workspace precisa de atenção │  
│ │  
│ A sincronização foi interrompida há 3 horas porque a autorização │  
│ expirou. Os dados já importados continuam disponíveis. │  
│ │  
│ Última sincronização bem-sucedida: hoje, 10:42 │  
│ Impacto: novos e-mails e eventos ainda não foram importados. │  
│ │  
│ [Ver detalhes] [Reconectar] │  
└─────────────────────────────────────────────────────────────────────┘  
```  
  
---  
  
# 21. Wireframe — Estado sem IA  
  
```text  
┌─────────────────────────────────────────────────────────────────────┐  
│ Assistência de IA indisponível │  
│ │  
│ Você ainda pode responder, criar tarefas e atualizar a oportunidade │  
│ normalmente. O resumo automático será retomado quando a conexão │  
│ com o provedor for restabelecida. │  
│ │  
│ [Continuar sem IA] [Ver status] │  
└─────────────────────────────────────────────────────────────────────┘  
```  
  
---  
  
# 22. Wireframe — Mobile Meu Dia  
  
```text  
┌──────────────────────────────┐  
│ ☰ Meu Dia ð ＋ │  
├──────────────────────────────┤  
│ Hoje, 28 de julho │  
│ │  
│ AGORA │  
│ ┌──────────────────────────┐ │  
│ │ 14:00 Reunião Atlas │ │  
│ │ Briefing pronto │ │  
│ │ [Abrir briefing] │ │  
│ └──────────────────────────┘ │  
│ │  
│ RECOMENDAÇÕES │  
│ ┌──────────────────────────┐ │  
│ │ Alta │ │  
│ │ Responder proposta Atlas │ │  
│ │ Cliente aguarda há 2 dias│ │  
│ │ [Abrir] [Adiar] │ │  
│ └──────────────────────────┘ │  
│ │  
│ Aguardando 2 · Tarefas 6 │  
└──────────────────────────────┘  
```  
  
---  
  
# 23. Wireframe — Mobile conversa  
  
```text  
┌──────────────────────────────┐  
│ ‹ Carlos · Atlas ⋯ │  
│ Proposta Data Center │  
├──────────────────────────────┤  
│ Vinculada a Expansão DC ▼ │  
│ │  
│ [Mensagem recebida...] │  
│ │  
│ ◆ Pedido: revisar prazo │  
│ [Ver contexto] │  
│ │  
│ [Resposta...] │  
├──────────────────────────────┤  
│ [＋] [Digite...] [✨] [Enviar]│  
└──────────────────────────────┘  
```  
  
---  
  
# 24. Breakpoints e comportamentos  
  
## Desktop amplo — 1440 px ou mais  
  
- sidebar;  
- conteúdo;  
- painel lateral;  
- tabelas completas;  
- comunicação em três colunas.  
  
## Desktop compacto — 1280 a 1439 px  
  
- sidebar recolhível;  
- painel lateral sobreposto;  
- menos colunas;  
- comunicação com contexto recolhível.  
  
## Tablet — 768 a 1279 px  
  
- sidebar drawer;  
- listas e conteúdo em duas etapas;  
- tabelas adaptadas;  
- Kanban com scroll interno controlado.  
  
## Mobile — abaixo de 768 px  
  
- navegação por páginas;  
- ações em bottom sheet;  
- tabela em lista;  
- painel lateral vira rota;  
- prioridades do vendedor;  
- Administração avançada limitada, mas legível.  
  
---  
  
# 25. Estados por componente  
  
## DataTable  
  
- loading skeleton;  
- vazio geral;  
- vazio por filtro;  
- erro;  
- sem permissão;  
- seleção;  
- edição;  
- dados desatualizados.  
  
## SidePanel  
  
- loading;  
- registro removido;  
- acesso revogado;  
- conflito de edição;  
- mudanças não salvas.  
  
## RecommendationRow  
  
- nova;  
- vista;  
- em execução;  
- aguardando aprovação;  
- concluída;  
- adiada;  
- ignorada;  
- falha;  
- desatualizada.  
  
## IntegrationCard  
  
- não configurada;  
- conectando;  
- sincronizando;  
- saudável;  
- atenção;  
- erro;  
- pausada;  
- desconectada.  
  
## Agent  
  
- rascunho;  
- publicado;  
- pausado;  
- erro de credencial;  
- limite atingido;  
- arquivado.  
  
---  
  
# 26. Critérios de revisão visual  
  
Cada wireframe de alta fidelidade deverá ser avaliado em:  
  
- hierarquia;  
- densidade;  
- legibilidade;  
- alinhamento;  
- consistência;  
- ação principal;  
- ausência de conteúdo técnico;  
- estados;  
- responsividade;  
- teclado;  
- contraste;  
- formatação monetária;  
- formatação de datas;  
- não sobreposição;  
- não truncamento indevido;  
- qualidade dos estados vazios.  
  
---  
  
# 27. Itens proibidos  
  
- logo ilegível;  
- arquivo de logo com fundo branco usado sobre fundo escuro;  
- UUID no seletor;  
- widget de debug;  
- dois menus ativos;  
- textos concatenados;  
- cards coloridos sem função;  
- tipografia aleatória;  
- dashboard genérico;  
- tabela improvisada com `div`;  
- “Inspector” solto;  
- placeholders internos;  
- códigos como `opportunity.no_next_action`;  
- cores saturadas para informações neutras;  
- títulos gigantes;  
- dados falsos incoerentes;  
- estado vazio ocupando a tela inteira sem ação.  
  
---  
  
# 28. Entregáveis posteriores  
  
A partir destes wireframes serão produzidos:  
  
1. wireframes em Figma;  
2. fluxo clicável de baixa fidelidade;  
3. design system;  
4. protótipo navegável de alta fidelidade;  
5. relatório de validação;  
6. especificação por tela.  
  
---  
  
# 29. Registro  
  
| Versão | Data | Alteração |  
|---|---|---|  
| 1.0 | 28/07/2026 | Wireframes funcionais iniciais 
