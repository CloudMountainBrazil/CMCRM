import type { ComponentType, SVGProps } from "react";
import {
  AdminIcon,
  ApprovalsIcon,
  CalendarIcon,
  CommunicationsIcon,
  CompaniesIcon,
  DataQualityIcon,
  GroupsIcon,
  LeadsIcon,
  MeetingsIcon,
  OpportunitiesIcon,
  PeopleIcon,
  PipelineIcon,
  PipelineRiskIcon,
  ProductsIcon,
  ProposalsIcon,
  ReportsIcon,
  TasksIcon,
  TodayIcon,
} from "./icons";

export interface NavItem {
  label: string;
  path: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  countKey?: "communications" | "approvals" | "leads";
  /** Item requer `session.permissions.canManageTeam` (decisão 17 do doc 08). */
  requiresManageTeam?: boolean;
}

export interface NavGroup {
  title?: string;
  items: NavItem[];
}

/**
 * Estrutura da sidebar, portada de `design/app-shell-meu-dia-v1.html`.
 *
 * "Pipeline", "Pipeline em risco" e "Qualidade dos dados" aparecem no
 * wireframe mas não têm rota própria nas rotas mínimas do doc 05 §5 — por
 * decisão 17 (doc 08), apontam para a página existente mais próxima
 * (Oportunidades e Relatórios) até que uma fase futura lhes dê rota e
 * conteúdo dedicados.
 */
export const NAV_TOP: NavItem[] = [
  { label: "Meu Dia", path: "/app/today", icon: TodayIcon },
  { label: "Calendário", path: "/app/calendar", icon: CalendarIcon },
  { label: "Comunicações", path: "/app/communications", icon: CommunicationsIcon, countKey: "communications" },
];

export const NAV_GROUPS: NavGroup[] = [
  {
    title: "Trabalho",
    items: [
      { label: "Tarefas", path: "/app/tasks", icon: TasksIcon },
      { label: "Reuniões", path: "/app/meetings", icon: MeetingsIcon },
      { label: "Aprovações", path: "/app/approvals", icon: ApprovalsIcon, countKey: "approvals" },
    ],
  },
  {
    title: "Relacionamentos",
    items: [
      { label: "Grupos econômicos", path: "/app/groups", icon: GroupsIcon },
      { label: "Empresas", path: "/app/companies", icon: CompaniesIcon },
      { label: "Pessoas", path: "/app/people", icon: PeopleIcon },
      { label: "Leads", path: "/app/leads", icon: LeadsIcon, countKey: "leads" },
    ],
  },
  {
    title: "Vendas",
    items: [
      { label: "Oportunidades", path: "/app/opportunities", icon: OpportunitiesIcon },
      { label: "Pipeline", path: "/app/opportunities", icon: PipelineIcon },
      { label: "Produtos", path: "/app/products", icon: ProductsIcon },
      { label: "Propostas", path: "/app/proposals", icon: ProposalsIcon },
    ],
  },
  {
    title: "Inteligência",
    items: [
      { label: "Relatórios", path: "/app/reports", icon: ReportsIcon },
      { label: "Pipeline em risco", path: "/app/reports", icon: PipelineRiskIcon },
      { label: "Qualidade dos dados", path: "/app/reports", icon: DataQualityIcon },
    ],
  },
];

export const NAV_ADMIN: NavItem = {
  label: "Administração",
  path: "/app/admin/organization",
  icon: AdminIcon,
  requiresManageTeam: true,
};

/** Todos os itens de navegação (para verificação de "um item ativo por vez"). */
export const ALL_NAV_ITEMS: NavItem[] = [
  ...NAV_TOP,
  ...NAV_GROUPS.flatMap((group) => group.items),
  NAV_ADMIN,
];
