/**
 * Dados puros da Administração (seções, grupos e abas) — separados de `AdminLayout.tsx` para o
 * menu do shell (`AppBar`/`NavDrawer`) poder perguntar "este usuário vê alguma página?" sem
 * puxar o layout inteiro (e as páginas) para o pacote principal.
 */

export type AdminSection =
  | "organizacao"
  | "saude-do-sistema"
  | "subscricao"
  | "atualizacoes"
  | "usuarios"
  | "equipes"
  | "integracoes"
  | "readai-fila"
  | "comercial"
  | "pipelines"
  | "campos-personalizados"
  | "automacoes"
  | "verticais"
  | "ia-skills"
  | "ia-conhecimento"
  | "ia-autonomia"
  | "ia-consumo"
  | "ia-execucoes"
  | "ia-acoes"
  | "privacidade"
  | "retencao"
  | "auditoria"
  | "auditoria-geral"
  | "duplicatas";

export interface AdminGroupPage {
  section: AdminSection;
  /** Rótulo da aba dentro do grupo — some em grupo de página única (sem faixa de abas). */
  tab: string;
  path: string;
}

export interface AdminGroup {
  id: string;
  label: string;
  description: string;
  pages: AdminGroupPage[];
}

/**
 * Curadoria do menu lateral (pedido do dono, 12/10/2026 — "tem muita coisa que pode ficar
 * junta, ou virar abas dentro do submenu, precisa de uma reorganizacao"): os 20 itens soltos
 * das antigas `NAV_ITEMS`/`AI_NAV_ITEMS` (Fase 10) virão 9 GRUPOS; dentro de um grupo com mais
 * de uma página, elas aparecem como ABAS no cartão de cabeçalho (`AdminGroupTabs`), nunca mais
 * no menu lateral. Nenhuma página mudou de rota: cada `path`/`section` abaixo é o MESMO
 * endereço e a MESMA marcação de ativo de antes — só a casca que os agrupa mudou.
 */
export const GRUPOS: AdminGroup[] = [
  {
    id: "visao-geral",
    label: "Visão Geral",
    description: "Saúde e identidade da instalação",
    pages: [
      { section: "saude-do-sistema", tab: "Saúde do Sistema", path: "/app/admin/system-health" },
      { section: "organizacao", tab: "Dados e branding", path: "/app/admin/organization" },
    ],
  },
  {
    id: "usuarios-acessos",
    label: "Usuários e Acessos",
    description: "Perfis, equipes e permissões",
    pages: [{ section: "usuarios", tab: "Usuários e equipes", path: "/app/admin/users" }],
  },
  {
    id: "comercial-cadastros",
    label: "Comercial e Cadastros",
    description: "Alçadas, funis e duplicatas",
    pages: [
      { section: "comercial", tab: "Regras comerciais", path: "/app/admin/commercial-rules" },
      { section: "pipelines", tab: "Pipelines e etapas", path: "/app/admin/pipelines" },
      { section: "duplicatas", tab: "Duplicatas", path: "/app/admin/duplicates" },
      {
        section: "campos-personalizados",
        tab: "Campos personalizados",
        path: "/app/admin/custom-fields",
      },
      { section: "automacoes", tab: "Automações", path: "/app/admin/automations" },
      { section: "verticais", tab: "Verticais", path: "/app/admin/verticals" },
    ],
  },
  {
    id: "agentes-ia",
    label: "Agentes de IA",
    description: "Catálogo, conhecimento e autonomia",
    pages: [
      { section: "ia-skills", tab: "Agentes e habilidades", path: "/app/admin/ai/skills" },
      { section: "ia-conhecimento", tab: "Conhecimento", path: "/app/admin/ai/knowledge" },
      { section: "ia-autonomia", tab: "Autonomia", path: "/app/admin/ai/autonomy" },
    ],
  },
  {
    id: "consumo-ia",
    label: "Consumo de IA",
    description: "Tokens, custo e ciclo",
    pages: [{ section: "ia-consumo", tab: "Consumo de IA", path: "/app/admin/ai/usage" }],
  },
  {
    id: "subscricao-licenca",
    label: "Subscrição e Licença",
    description: "Plano, chave e atualizações",
    pages: [
      { section: "subscricao", tab: "Licença", path: "/app/admin/subscription" },
      { section: "atualizacoes", tab: "Atualizações", path: "/app/admin/updates" },
    ],
  },
  {
    id: "integracoes-apis",
    label: "Integrações e APIs",
    description: "Conectores e reuniões pendentes",
    pages: [
      { section: "integracoes", tab: "Integrações", path: "/app/admin/integrations" },
      {
        section: "readai-fila",
        tab: "Reuniões pendentes (Read.ai)",
        path: "/app/admin/integrations/read-ai/unmatched",
      },
    ],
  },
  {
    id: "auditoria-diagnostico",
    label: "Auditoria e Diagnóstico",
    description: "Trilhas, execuções e ações da IA",
    pages: [
      { section: "auditoria-geral", tab: "Trilha de auditoria", path: "/app/admin/audit-trail" },
      { section: "auditoria", tab: "Auditoria de IA", path: "/app/admin/audit" },
      { section: "ia-execucoes", tab: "Execuções passo a passo", path: "/app/admin/ai/runs" },
      { section: "ia-acoes", tab: "Ações da IA", path: "/app/admin/ai/actions" },
    ],
  },
  {
    id: "privacidade-retencao",
    label: "Privacidade e Retenção",
    description: "Dados pessoais e acesso da IA",
    pages: [
      { section: "retencao", tab: "Dados e retenção", path: "/app/admin/data-retention" },
      { section: "privacidade", tab: "Privacidade da IA", path: "/app/admin/privacy" },
    ],
  },
];
