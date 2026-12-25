/**
 * Fase 20 (copiloto flutuante) — base estática de ajuda de produto, NÃO é dado de tenant
 * (nenhuma tabela nova, nenhuma migration): conteúdo do próprio produto, igual para toda
 * organização, versionado junto com o código. Rotas confirmadas contra `apps/web/src/routes/
 * app/` (TanStack Router, prefixo `/app`) e conteúdo descrito a partir da leitura real dos
 * componentes de tela em `apps/web/src/pages/` — nunca um passo inventado.
 */
export interface ProductHelpArticle {
  slug: string;
  title: string;
  route: string;
  keywords: string[];
  content: string;
}

export const PRODUCT_HELP_ARTICLES: ProductHelpArticle[] = [
  {
    slug: "meu-dia",
    title: "Meu Dia",
    route: "/app/today",
    keywords: [
      "meu dia",
      "today",
      "prioridades",
      "kpis",
      "recomendações",
      "agora",
      "próxima reunião",
      "aguardando resposta",
      "revisões pendentes",
    ],
    content:
      'Meu Dia abre com 4 KPIs reais (vindos de GET /today/metrics) com sparkline, o bloco "Agora" mostrando a próxima reunião do dia, uma fila de "Recomendações" geradas por IA que podem ser executadas ou dispensadas direto na tela, e 4 quadrantes: "Aguardando resposta" (comunicações paradas), "Agenda de hoje", "Revisões pendentes" e "Tarefas" (com botão para concluir sem sair da página). Cada recomendação, ao ser aceita, dispara a mesma ação real de aprovação (aprovado/rejeitado) usada na fila de Aprovações.',
  },
  {
    slug: "empresas",
    title: "Empresas",
    route: "/app/companies",
    keywords: [
      "empresas",
      "companies",
      "importar empresas",
      "atribuir responsável",
      "busca de empresas",
    ],
    content:
      'A lista de Empresas tem busca real (campo de busca da FilterBar, com debounce, consultando o backend por texto — nunca filtra em memória) e os botões "Importar" e "+ Empresa" no topo, que abrem respectivamente o ImportCompaniesDialog e o CreateCompanyDialog. Selecionando linhas pela checkbox da tabela é possível atribuir um responsável em massa (dropdown de usuários da organização + confirmação), que dispara uma chamada de atualização por empresa selecionada.',
  },
  {
    slug: "empresa-360",
    title: "Empresa 360 (detalhe de empresa)",
    route: "/app/companies/:companyId",
    keywords: [
      "empresa 360",
      "detalhe empresa",
      "abas empresa",
      "inteligência de conta",
      "pessoas da empresa",
      "documentos",
      "auditoria",
    ],
    content:
      "O detalhe de uma empresa (Empresa 360) é organizado em abas: Visão geral, Pessoas, Oportunidades, Atividades, Comunicações, Documentos, Histórico (auditoria — restrita a org_admin, quem não tem a permissão vê um aviso, não erro), Inteligência (mapa de influência/SOW sintetizado por IA a partir de dados reais) e Produtos, que ainda mostra um aviso de módulo não construído porque não existe hoje um vínculo direto entre produto e empresa fora de uma proposta.",
  },
  {
    slug: "pessoas",
    title: "Pessoas",
    route: "/app/people",
    keywords: ["pessoas", "contatos", "people", "papel de decisão", "influência"],
    content:
      'A lista de Pessoas mostra nome, cargo, empresa vinculada, papel de decisão, e-mail, responsável, influência (Alta/Média/Baixa) e última interação, com busca real com debounce contra o backend (mesmo padrão de Empresas). O botão "+" abre o formulário de nova pessoa. No detalhe de uma pessoa aparecem os dados de contato e a lista de empresas vinculadas, cada uma clicável para ir direto à Empresa 360 correspondente.',
  },
  {
    slug: "leads",
    title: "Leads",
    route: "/app/leads",
    keywords: [
      "leads",
      "qualificação",
      "converter lead",
      "novo",
      "em qualificação",
      "qualificado",
      "descartado",
    ],
    content:
      'A lista de Leads mostra status (Novo/Em qualificação/Qualificado/Convertido/Descartado), origem, contato e mensagem. Ao clicar num lead já convertido, a navegação vai direto para a Oportunidade correspondente. No detalhe do lead existe o botão "Converter em oportunidade" para leads ainda não convertidos, e um botão para rodar o agente de IA "Qualidade do CRM" contra aquele lead — qualquer ação que o agente proponha vai para a fila de Aprovações, categoria "IA", nunca é aplicada direto.',
  },
  {
    slug: "oportunidades",
    title: "Oportunidades (lista e Kanban)",
    route: "/app/opportunities",
    keywords: [
      "oportunidades",
      "pipeline",
      "kanban",
      "funil de vendas",
      "tabela",
      "criar oportunidade",
    ],
    content:
      'A tela de Oportunidades alterna entre visão Kanban e Tabela por dois botões no topo, refletido na URL. O botão "+ Oportunidade" abre o formulário de criação. No Kanban, as colunas são as etapas do pipeline padrão da organização e cada card usa uma cor de borda no tom real da etapa — verde para Ganha, vermelho para Perdida, cores do design system para as etapas abertas.',
  },
  {
    slug: "mover-oportunidade-kanban",
    title: "Como mover uma oportunidade no Kanban",
    route: "/app/opportunities",
    keywords: [
      "mover kanban",
      "arrastar oportunidade",
      "avançar etapa",
      "próxima ação",
      "data de fechamento",
      "motivo de perda",
    ],
    content:
      "Ao arrastar um card de oportunidade para outra coluna do Kanban, o sistema chama o endpoint real de mudança de etapa (PATCH, sem otimismo — o card só muda de coluna depois da resposta do backend). Se a etapa de destino exigir informações que faltam (próxima ação, data de fechamento esperada ou motivo de perda/ganho), um popover de validação pede esses dados antes de confirmar o movimento; se a chamada falhar, o card volta para a coluna original e um aviso aparece no topo da tela.",
  },
  {
    slug: "oportunidade-360",
    title: "Oportunidade 360 (detalhe)",
    route: "/app/opportunities/:opportunityId",
    keywords: [
      "oportunidade detalhe",
      "abas oportunidade",
      "propostas",
      "reuniões da oportunidade",
      "presales",
    ],
    content:
      'O detalhe de uma oportunidade tem abas: Visão geral, Detalhes, Stakeholders (ainda sem módulo real), Atividades, Comunicações, Reuniões, Produtos (sem vínculo direto real, só via proposta), Propostas, Documentos, CMPCP (fora de escopo desta fase) e Histórico (auditoria). É dentro da aba "Propostas" que ficam todas as propostas da oportunidade — não existe uma rota própria de proposta.',
  },
  {
    slug: "propostas",
    title: "Propostas",
    route: "/app/opportunities/:opportunityId",
    keywords: [
      "propostas",
      "criar proposta",
      "itens da proposta",
      "desconto",
      "aprovação de desconto",
      "rascunho",
      "enviada",
      "aceita",
      "prazo de validade",
    ],
    content:
      'Dentro da aba "Propostas" da Oportunidade 360, o botão "+ Proposta" abre o formulário de nova proposta: escolha de itens do catálogo real de produtos ativos, quantidade e desconto por item, condições e validade; o valor persistido é sempre calculado pelo backend a partir do preço de referência do produto no momento da criação. Cada proposta listada mostra status (Rascunho/Aguardando aprovação/Enviada/Aceita/Recusada) e o prazo de validade real. Descontos acima do limite da organização entram na fila de Aprovações, categoria "Comerciais".',
  },
  {
    slug: "tarefas",
    title: "Tarefas",
    route: "/app/tasks",
    keywords: ["tarefas", "concluir tarefa", "prioridade", "vencimento", "filtro de tarefas"],
    content:
      'A lista de Tarefas tem busca, filtro por status e por prioridade, e um botão "Concluir" por linha que persiste de verdade e reflete no quadrante "Tarefas" de Meu Dia. O botão "+" abre o formulário de nova tarefa, com data de vencimento e vínculo opcional a empresa/oportunidade/pessoa.',
  },
  {
    slug: "reunioes",
    title: "Reuniões",
    route: "/app/meetings",
    keywords: ["reuniões", "gravação", "transcrição", "briefing", "upload de áudio", "processando"],
    content:
      'A lista de Reuniões mostra data, título, empresa, oportunidade, participantes e status; o botão "+" abre o formulário de nova reunião. No detalhe de uma reunião é possível enviar uma gravação (upload real de arquivo), o que dispara um workflow real (Temporal) de transcrição via IA e geração de briefing — enquanto o status estiver "processando", a tela faz polling automático até o resultado aparecer.',
  },
  {
    slug: "aprovacoes",
    title: "Aprovações",
    route: "/app/approvals",
    keywords: [
      "aprovações",
      "fila de aprovação",
      "comerciais",
      "dados",
      "comunicação",
      "ia",
      "aprovar",
      "rejeitar",
    ],
    content:
      'A fila de Aprovações tem abas Todas/Comerciais/Dados/Comunicação/IA. "Comerciais" traz descontos de proposta acima do limite da organização e "IA" traz sugestões de agentes de IA sobre um lead ou oportunidade real. Cada item pode ser aprovado ou rejeitado por um clique, com efeito imediato e real na entidade associada (proposta, oportunidade, lead ou tarefa).',
  },
  {
    slug: "relatorios",
    title: "Relatórios (motor manual)",
    route: "/app/reports",
    keywords: [
      "relatórios",
      "métricas",
      "funil",
      "forecast",
      "qualidade de dados",
      "atividade de vendedor",
      "salvar relatório",
      "meta de vendas",
    ],
    content:
      "Relatórios reúne métricas prontas (funil de pipeline, forecast, qualidade de dados, atividade por vendedor, performance por origem de lead) e o motor de relatórios manual: o usuário escolhe métrica, dimensão, filtro de período e tipo de gráfico (funil/pizza/barra/linha), visualiza um preview antes de salvar, e pode salvar com um nome para reabrir depois — cada reabertura reexecuta a consulta contra o dado vivo da organização. Este motor é um sistema separado da Análise de IA, por decisão de produto deliberada.",
  },
  {
    slug: "analise-ia",
    title: "Análise de IA",
    route: "/app/intelligence/ai-analysis",
    keywords: [
      "análise de ia",
      "pergunta em linguagem natural",
      "win rate",
      "ciclo de vendas",
      "inteligência",
      "ai-analysis",
    ],
    content:
      'Em Análise de IA o usuário digita um pedido livre em linguagem natural (ex.: "win rate geral e ciclo médio de vendas"), que dispara o agente `analise-ia`; a tela faz polling até a execução terminar e então renderiza os blocos que a IA decidiu gerar (gráfico de barra/linha/pizza/funil e/ou tabela), usando os mesmos componentes de gráfico do motor manual de Relatórios. Análises podem ser salvas e reabertas depois.',
  },
  {
    slug: "calendario",
    title: "Calendário",
    route: "/app/calendar",
    keywords: [
      "calendário",
      "agenda",
      "eventos",
      "google calendar",
      "microsoft calendar",
      "visão mensal",
      "semanal",
    ],
    content:
      "O Calendário tem visões Mês/Semana/Dia/Lista ligadas a eventos reais da organização — manuais mais os já sincronizados de Google/Microsoft quando existir uma conexão real. Criar, editar ou apagar um evento sempre força uma releitura completa do backend depois da operação.",
  },
  {
    slug: "usuarios-e-equipes",
    title: "Administração: Usuários e equipes",
    route: "/app/admin/users",
    keywords: [
      "usuários",
      "equipes",
      "convidar usuário",
      "nova equipe",
      "perfis de acesso",
      "gestor",
      "time",
    ],
    content:
      'A tela de Administração > Usuários e equipes tem 3 abas: Usuários, Perfis de acesso e Equipes. O botão "Convidar usuário" cria de verdade uma conta com senha temporária (o convidado troca no primeiro login); o botão "+ Nova equipe" cria uma equipe real com nome e, opcionalmente, um gestor responsável. Os perfis de acesso são um catálogo fixo do produto (org_admin, executivo-comercial, gestor-comercial, pre-vendas, visualizador) — não há edição de permissões nesta tela.',
  },
  {
    slug: "integracoes",
    title: "Administração: Integrações",
    route: "/app/admin/integrations",
    keywords: [
      "integrações",
      "google workspace",
      "microsoft 365",
      "gmail",
      "outlook",
      "conectar calendário",
      "e-mail customizado",
    ],
    content:
      "Em Administração > Integrações a organização conecta Google Workspace (Gmail + Calendar) ou Microsoft 365 (Outlook + Calendar) via OAuth real, com cartão de status (Conectado/Conectando/Erro/Desconectado) por provedor e recurso. Existe também um cartão específico para conexão de e-mail customizado e um card de calendário Google avulso fora do fluxo OAuth completo.",
  },
];

/**
 * Busca simples por palavra-chave/substring com pontuação — título pesa mais que keywords,
 * que pesa mais que content (mesma ordem de relevância pedida na fase). Sem dependência
 * externa de busca full-text (nenhuma tabela/índice — conteúdo estático em memória).
 */
export function searchProductHelp(
  query: string,
): Array<{ slug: string; title: string; route: string; content: string }> {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [];
  const terms = normalized.split(/\s+/).filter(Boolean);

  const scored = PRODUCT_HELP_ARTICLES.map((article) => {
    const title = article.title.toLowerCase();
    const keywords = article.keywords.map((k) => k.toLowerCase());
    const content = article.content.toLowerCase();
    let score = 0;
    for (const term of terms) {
      if (title.includes(term)) score += 5;
      if (keywords.some((k) => k.includes(term))) score += 3;
      if (content.includes(term)) score += 1;
    }
    return { article, score };
  });

  return scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map(({ article }) => ({
      slug: article.slug,
      title: article.title,
      route: article.route,
      content: article.content,
    }));
}
