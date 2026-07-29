/**
 * Fonte única das ~48 rotas mínimas do protótipo (doc 05 §5). Usada para:
 *  - gerar a árvore de rotas do TanStack Router (Fase 4: todas em stub);
 *  - alimentar o breadcrumb do topbar;
 *  - a suíte Playwright que navega todas as rotas (Fase 4/14).
 */
export interface RouteDef {
  /** Caminho completo, ex. "/app/companies/atlas". */
  path: string;
  /** Título curto usado como H1/breadcrumb da página em stub. */
  title: string;
}

export const SETUP_ROUTES: RouteDef[] = [
  { path: "/setup/welcome", title: "Bem-vindo" },
  { path: "/setup/organization", title: "Organização" },
  { path: "/setup/pipeline", title: "Pipeline de vendas" },
  { path: "/setup/ai", title: "Inteligência artificial" },
  { path: "/setup/integrations", title: "Integrações" },
  { path: "/setup/review", title: "Revisão" },
];

/** Rotas dentro do App Shell, exceto `/app/admin/*` (ver ADMIN_ROUTES). */
export const APP_ROUTES: RouteDef[] = [
  { path: "/app/today", title: "Meu Dia" },
  { path: "/app/communications", title: "Comunicações" },
  { path: "/app/communications/email-atlas", title: "E-mail — Atlas Engenharia" },
  { path: "/app/communications/whatsapp-new-lead", title: "WhatsApp — Novo lead" },
  { path: "/app/tasks", title: "Tarefas" },
  { path: "/app/meetings", title: "Reuniões" },
  { path: "/app/meetings/atlas", title: "Reunião — Atlas Engenharia" },
  { path: "/app/meetings/atlas/process", title: "Processar reunião — Atlas Engenharia" },
  { path: "/app/approvals", title: "Aprovações" },
  { path: "/app/groups", title: "Grupos econômicos" },
  { path: "/app/groups/atlas-holding", title: "Atlas Holding" },
  { path: "/app/companies", title: "Empresas" },
  { path: "/app/companies/atlas", title: "Atlas Engenharia" },
  { path: "/app/people", title: "Pessoas" },
  { path: "/app/people/carlos-mendes", title: "Carlos Mendes" },
  { path: "/app/leads", title: "Leads" },
  { path: "/app/leads/lead-whatsapp", title: "Lead — WhatsApp" },
  { path: "/app/opportunities", title: "Oportunidades" },
  { path: "/app/opportunities/atlas-datacenter", title: "Expansão Data Center — Atlas Engenharia" },
  { path: "/app/products", title: "Produtos" },
  { path: "/app/proposals", title: "Propostas" },
  { path: "/app/reports", title: "Relatórios" },
];

export const ADMIN_ROUTES: RouteDef[] = [
  { path: "/app/admin/organization", title: "Administração — Organização" },
  { path: "/app/admin/users", title: "Administração — Usuários" },
  { path: "/app/admin/teams", title: "Administração — Equipes" },
  { path: "/app/admin/pipelines", title: "Administração — Pipelines" },
  { path: "/app/admin/integrations", title: "Administração — Integrações" },
  { path: "/app/admin/integrations/google", title: "Integração — Google" },
  { path: "/app/admin/integrations/microsoft", title: "Integração — Microsoft" },
  { path: "/app/admin/integrations/whatsapp", title: "Integração — WhatsApp" },
  { path: "/app/admin/ai", title: "Administração — Inteligência artificial" },
  { path: "/app/admin/ai/agents", title: "Agentes de IA" },
  { path: "/app/admin/ai/agents/communication", title: "Agente — Comunicação" },
  { path: "/app/admin/ai/agents/communication/test", title: "Testar agente — Comunicação" },
  { path: "/app/admin/ai/skills", title: "Skills de IA" },
  { path: "/app/admin/ai/knowledge", title: "Base de conhecimento" },
  { path: "/app/admin/ai/autonomy", title: "Autonomia da IA" },
  { path: "/app/admin/ai/credentials", title: "Credenciais de IA" },
  { path: "/app/admin/ai/runs", title: "Execuções de IA" },
  { path: "/app/admin/privacy", title: "Privacidade" },
  { path: "/app/admin/audit", title: "Auditoria" },
];

export const ALL_SHELL_ROUTES: RouteDef[] = [...APP_ROUTES, ...ADMIN_ROUTES];
