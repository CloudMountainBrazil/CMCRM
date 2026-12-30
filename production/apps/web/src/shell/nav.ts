import type { ComponentType, SVGProps } from "react";
import {
  AdminIcon,
  AiAnalysisIcon,
  ApprovalsIcon,
  CalendarIcon,
  CommunicationsIcon,
  CompaniesIcon,
  DataQualityIcon,
  EmailIcon,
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
  countKey?: "communications" | "approvals" | "leads" | "messages";
  /**
   * Fase 3 do doc 14 (escopo 4, decisão D21): item só aparece com a integração Pre-Sales
   * habilitada em Administração > Integrações — mesmo mecanismo de gate condicional de
   * `requiresManageTeam`, alimentado por `unlocked.proposals`/`unlocked.messages` do catálogo
   * de integrações (os dois espelham o mesmo gate desde a remoção do WhatsApp Cloud API, ver
   * `integration-catalog.service.ts`). Usado por "Propostas" e, desde a mensageria PreSales
   * (Comercial↔Oportunidade), também por "Mensagens" — que antes usava `requiresWhatsapp`.
   */
  requiresPresales?: boolean;
  /**
   * CRM-F (G-02) — item só para quem o servidor deixa atribuir a fila sem dono (administrador,
   * Executivo Comercial, Gestor Comercial — `podeAtribuirSemDono`). Para os demais, a rota
   * devolve 403; esconder o item evita o clique e o erro no console.
   */
  requiresAtribuirSemDono?: boolean;
  /**
   * Aba de destino dentro da página (doc 14 Fase 5, escopo 5). "Pipeline em risco" e
   * "Qualidade dos dados" são itens de menu que apontam para a MESMA página de Relatórios em
   * abas diferentes — sem isto, os dois abriam a primeira aba e o usuário concluía, com razão,
   * que "não tem nada".
   */
  tab?: string;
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
  {
    label: "E-mail",
    path: "/app/communications",
    icon: EmailIcon,
    countKey: "communications",
  },
  // Fase 11.4 Parte C (docs/CMCRM_12_PLANO_FIDELIDADE_INTERFACE_v1.0.md), correção pós-fechamento
  // 09/08/2026 (pedido explícito do proprietário do produto ao validar a fase): "Comunicações"
  // renomeado para "E-Mail" e filtrado a channel==="email" (CommunicationsPage.tsx) — decisão
  // consciente de UX rápida, NÃO a tela Outlook completa da Fase 12 ampliada (ainda bloqueada:
  // sem assunto persistido/threading real/CC-BCC/anexo no envio/busca). A visualização
  // continua em formato de bolha de chat por enquanto (reaproveita CommunicationsQueueView) —
  // gap explícito registrado na seção 6, não resolve sozinho a expectativa de "parecer um
  // cliente de e-mail". "Mensagens" (abaixo) deixou de reaproveitar este mesmo componente: a
  // integração WhatsApp Cloud API foi descontinuada e "Mensagens" virou a inbox agregada da
  // mensageria PreSales (Comercial↔Oportunidade, `MessagesPage.tsx`). Desde L11 a tela também tem a
  // conversa da equipe, que não depende do pré-vendas: o item aparece sempre.
  {
    label: "Mensagens",
    path: "/app/messages",
    icon: CommunicationsIcon,
    countKey: "messages",
  },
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
    ],
  },
  {
    title: "Vendas",
    items: [
      { label: "Leads", path: "/app/leads", icon: LeadsIcon, countKey: "leads" },
      { label: "Oportunidades", path: "/app/opportunities", icon: OpportunitiesIcon },
      // F6 do doc 16 (D13, ADR 0014 §2.10): a fila de oportunidades sem dono. Fica no menu, e não
      // como aba de Oportunidades, porque quem a trabalha não é quem trabalha o funil — é quem
      // ATRIBUI, e a API recusa os outros perfis. Sem `requiresPresales`: toda oportunidade aberta
      // sem responsável entra nela, tenha vindo do Pre-Sales ou não.
      {
        label: "Sem responsável",
        path: "/app/opportunities/sem-dono",
        icon: PeopleIcon,
        requiresAtribuirSemDono: true,
      },
      // Doc 14 Fase 5 escopo 1 (D18): Pipeline deixou de ser um segundo item para a MESMA tela.
      // Agora é a visão gerencial (previsão, conversão, gargalo, comparação); arrastar card
      // continua sendo assunto de Oportunidades.
      { label: "Pipeline", path: "/app/pipeline", icon: PipelineIcon },
      // F4 do doc 16 (D37): Produtos NÃO depende mais da integração. O catálogo é do CRM e não é
      // sincronizado com o Pre-Sales (D23) — esconder atrás de uma integração que não o alimenta
      // era prometer um recurso que ninguém ia entregar.
      { label: "Produtos", path: "/app/products", icon: ProductsIcon },
      // Propostas fica: é do Pre-Sales que a proposta pronta chega (D22).
      { label: "Propostas", path: "/app/proposals", icon: ProposalsIcon, requiresPresales: true },
    ],
  },
  {
    title: "Inteligência",
    items: [
      { label: "Relatórios", path: "/app/reports", icon: ReportsIcon },
      // Doc 14 Fase 5 escopo 5 (D23): o conteúdo sempre existiu nestas abas; faltava o link
      // dizer QUAL aba abrir.
      {
        label: "Pipeline em risco",
        path: "/app/reports",
        icon: PipelineRiskIcon,
        tab: "pipeline-risco",
      },
      {
        label: "Qualidade dos dados",
        path: "/app/reports",
        icon: DataQualityIcon,
        tab: "qualidade-dados",
      },
      // Fase 19 (doc 12 §3, Parte B) — "Inteligência - Análise de IA": prompt livre, sistema
      // separado do motor de relatórios manual (decisão real da Fase 14, Tema 6).
      { label: "Análise de IA", path: "/app/intelligence/ai-analysis", icon: AiAnalysisIcon },
    ],
  },
];

export const NAV_ADMIN: NavItem = {
  label: "Administração",
  path: "/app/admin/system-health",
  icon: AdminIcon,
  // Visível só a quem abre ao menos uma página de Administração (CRM-F, G-01): ver `acesso.ts`
  // (`primeiraRotaDeAdministracao`) — o destino do item também sai de lá, por perfil.
};

/** Todos os itens de navegação (para verificação de "um item ativo por vez"). */
export const ALL_NAV_ITEMS: NavItem[] = [
  ...NAV_TOP,
  ...NAV_GROUPS.flatMap((group) => group.items),
  NAV_ADMIN,
];
