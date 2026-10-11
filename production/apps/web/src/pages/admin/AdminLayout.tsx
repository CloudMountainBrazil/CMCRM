import type { ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { usePageChrome } from "../../shell/PageChromeContext.js";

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

interface AdminNavItem {
  section: AdminSection;
  label: string;
  path: string;
}

/**
 * Evolução de `a tela navegável de validação do Gate E/src/pages/admin/AdminLayout.tsx` (Gate D, Fase 11/12):
 * mesma disciplina de lá ("sidebar só lista o que a fase implementa de fato"). "Dados e
 * branding" e "Usuários e equipes" desde a Fase 1; "Integrações" desde a Fase 7; "Regras
 * comerciais" desde a Fase 9. Fase 10 (doc 10 §3) adiciona o segundo grupo "Inteligência
 * Artificial" — as 8 rotas antes `StubPage` (doc 09 §2) ganham conteúdo real aqui; a 8ª
 * (`/app/admin/ai/agents/communication/test`) não tem item de nav próprio — é alcançada a
 * partir de um botão "Testar" na tela de Skills/Agentes (mesmo padrão de navegação
 * secundária já usado em `AdminUsersPage`/`initialTab`).
 */
const NAV_ITEMS: AdminNavItem[] = [
  { section: "organizacao", label: "Dados e branding", path: "/app/admin/organization" },
  // F11 (01/09/2026): CPU/memória/disco/serviços DESTE processo - dado próprio da instalação
  // (não vem do CMSaaS, ao contrário de Subscrição/Atualizações logo abaixo), mas vizinho por
  // ser a mesma pergunta ("como esta instalação está indo?").
  { section: "saude-do-sistema", label: "Saúde do Sistema", path: "/app/admin/system-health" },
  // Fase 2 de `fleet-manager:docs/cdc/14` (ADR 0013 §2.3): área nova, separada por DONO DO DADO —
  // tudo o que vem do CMSaaS (contrato, licença, módulos, credencial, mensagens) sai de "Dados e
  // branding" e vem para cá. Logo abaixo dela de propósito: quem procurar plano/contrato onde
  // sempre esteve encontra a vizinha na linha seguinte.
  { section: "subscricao", label: "Subscrição", path: "/app/admin/subscription" },
  // Fase 5 de `fleet-manager:docs/cdc/14` (ADR 0013 §2.8): Sistema de Atualização de Produção.
  // Vizinha da Subscrição porque é o mesmo dono de dado — o que o CMSaaS oferece a esta
  // instalação — e porque quem procura "em que versão eu estou" procura perto do contrato.
  { section: "atualizacoes", label: "Atualizações", path: "/app/admin/updates" },
  { section: "usuarios", label: "Usuários e equipes", path: "/app/admin/users" },
  { section: "integracoes", label: "Integrações", path: "/app/admin/integrations" },
  // Fase 7 do doc 14: fila de resolução manual das reuniões do Read.ai sem casamento automático.
  {
    section: "readai-fila",
    label: "Read.ai — reuniões pendentes",
    path: "/app/admin/integrations/read-ai/unmatched",
  },
  { section: "comercial", label: "Regras comerciais", path: "/app/admin/commercial-rules" },
  { section: "pipelines", label: "Pipelines e etapas", path: "/app/admin/pipelines" },
  { section: "auditoria-geral", label: "Trilha de auditoria", path: "/app/admin/audit-trail" },
  // Fase 1 do doc 14 (LGPD): retenção, pedidos de titular e exportação do tenant.
  { section: "retencao", label: "Dados e retenção", path: "/app/admin/data-retention" },
  // Fase 7 do doc 14: deduplicação assistida de empresas/pessoas.
  { section: "duplicatas", label: "Duplicatas", path: "/app/admin/duplicates" },
];

const AI_NAV_ITEMS: AdminNavItem[] = [
  { section: "ia-skills", label: "Agentes e skills", path: "/app/admin/ai/skills" },
  { section: "ia-conhecimento", label: "Conhecimento", path: "/app/admin/ai/knowledge" },
  { section: "ia-autonomia", label: "Autonomia", path: "/app/admin/ai/autonomy" },
  // doc 19: a chave de IA passou a viver no CMSaaS (uma por instalacao, com markup e ciclo
  // proprios), entao a instalacao nao cadastra credencial — ela pergunta quanto consumiu.
  { section: "ia-consumo", label: "Consumo de IA", path: "/app/admin/ai/usage" },
  { section: "ia-execucoes", label: "Execuções (trace)", path: "/app/admin/ai/runs" },
  // Fase 7 do doc 14: "desfazer ação de IA" em um clique — lista geral, mais recentes primeiro.
  { section: "ia-acoes", label: "Ações da IA recentes", path: "/app/admin/ai/actions" },
  { section: "privacidade", label: "Privacidade", path: "/app/admin/privacy" },
  { section: "auditoria", label: "Auditoria de IA", path: "/app/admin/audit" },
];

export interface AdminLayoutProps {
  active: AdminSection;
  title: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
  /**
   * Defeito medido 11/10/2026 (`AppShellLayout.tsx`): sem título publicado, sub-rotas de
   * Administração sem item próprio em `nav.ts` caíam no nome da organização. `title` acima já
   * é passado por TODAS as telas deste layout (histórico, nunca usado); forçar a publicação
   * para todas de uma vez migraria o lote inteiro em silêncio. `publishTitle` é o opt-in
   * tela a tela — por ora só `AdminUsersPage`, prova de conceito; o lote migra numa fase à
   * parte.
   */
  publishTitle?: boolean;
}

export function AdminLayout({
  active,
  title,
  description,
  actions,
  children,
  publishTitle,
}: AdminLayoutProps) {
  const navigate = useNavigate();
  usePageChrome({ title: publishTitle ? title : undefined, subtitle: description, actions });

  return (
    <div className="flex min-h-full flex-col lg:flex-row">
      <nav
        aria-label="Navegação de Administração"
        className="flex flex-shrink-0 flex-wrap gap-1 overflow-x-auto border-b border-border bg-surface px-2 py-2 lg:hidden"
      >
        {[...NAV_ITEMS, ...AI_NAV_ITEMS].map((item) => (
          <AdminNavPill
            key={item.section}
            item={item}
            active={active === item.section}
            onNavigate={() => navigate({ to: item.path })}
          />
        ))}
      </nav>
      <aside className="hidden w-[220px] flex-shrink-0 border-r border-border bg-surface px-2 py-4 lg:block">
        <div className="mb-3 flex flex-col gap-0.5">
          <span className="px-2.5 pb-1 font-sans text-[10.5px] font-semibold uppercase tracking-wide text-text-muted">
            Organização
          </span>
          {NAV_ITEMS.map((item) => (
            <AdminNavLink
              key={item.section}
              item={item}
              active={active === item.section}
              onNavigate={() => navigate({ to: item.path })}
            />
          ))}
        </div>
        <div className="flex flex-col gap-0.5">
          <span className="px-2.5 pb-1 font-sans text-[10.5px] font-semibold uppercase tracking-wide text-text-muted">
            Inteligência Artificial
          </span>
          {AI_NAV_ITEMS.map((item) => (
            <AdminNavLink
              key={item.section}
              item={item}
              active={active === item.section}
              onNavigate={() => navigate({ to: item.path })}
            />
          ))}
        </div>
      </aside>
      <div className="mx-auto flex min-w-0 flex-1 flex-col gap-3.5 px-4 py-6 lg:px-6 lg:py-8">
        {children}
      </div>
    </div>
  );
}

function AdminNavLink({
  item,
  active,
  onNavigate,
}: {
  item: AdminNavItem;
  active: boolean;
  onNavigate: () => void;
}) {
  return (
    <a
      href={item.path}
      aria-current={active ? "page" : undefined}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        onNavigate();
      }}
      className="flex h-8 items-center rounded-md px-2.5 font-sans text-[13px] text-text-soft transition-colors hover:bg-neutral-100 hover:text-text aria-[current=page]:bg-mist aria-[current=page]:font-semibold aria-[current=page]:text-accent"
    >
      {item.label}
    </a>
  );
}

function AdminNavPill({
  item,
  active,
  onNavigate,
}: {
  item: AdminNavItem;
  active: boolean;
  onNavigate: () => void;
}) {
  return (
    <a
      href={item.path}
      aria-current={active ? "page" : undefined}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        onNavigate();
      }}
      className="flex h-8 flex-shrink-0 items-center whitespace-nowrap rounded-full border border-border px-3 font-sans text-[12.5px] text-text-soft transition-colors hover:bg-neutral-100 hover:text-text aria-[current=page]:border-accent aria-[current=page]:bg-mist aria-[current=page]:font-semibold aria-[current=page]:text-accent"
    >
      {item.label}
    </a>
  );
}
