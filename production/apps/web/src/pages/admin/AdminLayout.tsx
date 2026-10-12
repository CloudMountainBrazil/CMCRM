import type { ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { usePageChrome } from "../../shell/PageChromeContext.js";
import { useShellData } from "../../shell/useSession.js";
import type { ShellUser } from "../../shell/useSession.js";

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
  /**
   * Fase 5 da casca (feedbacks do dono, 12/10/2026 — "veja a diferenca entre a tela dentro de
   * administracao do presales e do CMCRM"): o PreSales mostra uma segunda linha sob cada item
   * do menu lateral, dizendo o que a tela FAZ. Frase curta, sem repetir o `label`; o texto vem
   * do `description=` real que cada página passa a este layout (`grep -n "description=" Admin*.tsx`).
   */
  description: string;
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
  {
    section: "organizacao",
    label: "Dados e branding",
    path: "/app/admin/organization",
    description: "Nome, logo e identidade",
  },
  // F11 (01/09/2026): CPU/memória/disco/serviços DESTE processo - dado próprio da instalação
  // (não vem do CMSaaS, ao contrário de Subscrição/Atualizações logo abaixo), mas vizinho por
  // ser a mesma pergunta ("como esta instalação está indo?").
  {
    section: "saude-do-sistema",
    label: "Saúde do Sistema",
    path: "/app/admin/system-health",
    description: "CPU, memória, disco e serviços",
  },
  // Fase 2 de `fleet-manager:docs/cdc/14` (ADR 0013 §2.3): área nova, separada por DONO DO DADO —
  // tudo o que vem do CMSaaS (contrato, licença, módulos, credencial, mensagens) sai de "Dados e
  // branding" e vem para cá. Logo abaixo dela de propósito: quem procurar plano/contrato onde
  // sempre esteve encontra a vizinha na linha seguinte.
  {
    section: "subscricao",
    label: "Subscrição",
    path: "/app/admin/subscription",
    description: "Plano, chave e limites",
  },
  // Fase 5 de `fleet-manager:docs/cdc/14` (ADR 0013 §2.8): Sistema de Atualização de Produção.
  // Vizinha da Subscrição porque é o mesmo dono de dado — o que o CMSaaS oferece a esta
  // instalação — e porque quem procura "em que versão eu estou" procura perto do contrato.
  {
    section: "atualizacoes",
    label: "Atualizações",
    path: "/app/admin/updates",
    description: "Versão, agendamento e histórico",
  },
  {
    section: "usuarios",
    label: "Usuários e equipes",
    path: "/app/admin/users",
    description: "Perfis, equipes e permissões",
  },
  {
    section: "integracoes",
    label: "Integrações",
    path: "/app/admin/integrations",
    description: "E-mail, calendário e conectores",
  },
  // Fase 7 do doc 14: fila de resolução manual das reuniões do Read.ai sem casamento automático.
  {
    section: "readai-fila",
    label: "Read.ai — reuniões pendentes",
    path: "/app/admin/integrations/read-ai/unmatched",
    description: "Reuniões sem vínculo",
  },
  {
    section: "comercial",
    label: "Regras comerciais",
    path: "/app/admin/commercial-rules",
    description: "Alçadas e limites de desconto",
  },
  {
    section: "pipelines",
    label: "Pipelines e etapas",
    path: "/app/admin/pipelines",
    description: "Funis, etapas e probabilidades",
  },
  {
    section: "auditoria-geral",
    label: "Trilha de auditoria",
    path: "/app/admin/audit-trail",
    description: "Quem fez o quê e quando",
  },
  // Fase 1 do doc 14 (LGPD): retenção, pedidos de titular e exportação do tenant.
  {
    section: "retencao",
    label: "Dados e retenção",
    path: "/app/admin/data-retention",
    description: "Prazos, expurgo e exportação",
  },
  // Fase 7 do doc 14: deduplicação assistida de empresas/pessoas.
  {
    section: "duplicatas",
    label: "Duplicatas",
    path: "/app/admin/duplicates",
    description: "Comparar e mesclar cadastros",
  },
];

const AI_NAV_ITEMS: AdminNavItem[] = [
  {
    section: "ia-skills",
    label: "Agentes e skills",
    path: "/app/admin/ai/skills",
    description: "O que cada agente pode fazer",
  },
  {
    section: "ia-conhecimento",
    label: "Conhecimento",
    path: "/app/admin/ai/knowledge",
    description: "Base usada pelos agentes",
  },
  {
    section: "ia-autonomia",
    label: "Autonomia",
    path: "/app/admin/ai/autonomy",
    description: "Limites de ação sem aprovação",
  },
  // doc 19: a chave de IA passou a viver no CMSaaS (uma por instalacao, com markup e ciclo
  // proprios), entao a instalacao nao cadastra credencial — ela pergunta quanto consumiu.
  {
    section: "ia-consumo",
    label: "Consumo de IA",
    path: "/app/admin/ai/usage",
    description: "Tokens, custo e ciclo",
  },
  {
    section: "ia-execucoes",
    label: "Execuções (trace)",
    path: "/app/admin/ai/runs",
    description: "Passo a passo de cada execução",
  },
  // Fase 7 do doc 14: "desfazer ação de IA" em um clique — lista geral, mais recentes primeiro.
  {
    section: "ia-acoes",
    label: "Ações da IA recentes",
    path: "/app/admin/ai/actions",
    description: "O que os agentes fizeram",
  },
  {
    section: "privacidade",
    label: "Privacidade",
    path: "/app/admin/privacy",
    description: "Dados pessoais: exportar e eliminar",
  },
  {
    section: "auditoria",
    label: "Auditoria de IA",
    path: "/app/admin/audit",
    description: "Decisões e justificativas",
  },
];

/** Mesmo rótulo de `shell/JobsFooter.tsx` (`ROLE_LABEL`) — não exportado de lá, repetido aqui. */
const ROLE_LABEL: Record<ShellUser["role"], string> = {
  org_admin: "Administrador",
  member: "Membro",
};

export interface AdminLayoutProps {
  active: AdminSection;
  title: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
  /**
   * Defeito medido 11/10/2026 (`AppShellLayout.tsx`): sem título publicado, sub-rotas de
   * Administração sem item próprio em `nav.ts` caíam no nome da organização. Mantido por
   * compatibilidade com as páginas que já chamam `AdminLayout` com esta prop — desde a Fase 5
   * da casca (12/10/2026) o `<h1>` que o usuário VÊ é o cartão de cabeçalho logo abaixo, dentro
   * deste layout, não mais o do shell (`hideHeader: true`, publicado abaixo); `publishTitle`
   * só decide o que continuaria valendo se `hideHeader` algum dia voltasse a ser falso aqui.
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
  const { user } = useShellData();
  /**
   * Fase 5 da casca (feedbacks do dono, 12/10/2026): a Administração passa a ser cópia do
   * PreSales — menu lateral e conteúdo rolam SEPARADOS, e o cabeçalho vem num cartão dentro do
   * conteúdo, não mais na barra do shell. `fills: true` tira o `<main>` do shell da rolagem
   * (`AppShellLayout.tsx`/`PageViewport`); `hideHeader: true` apaga o `<h1>` do shell
   * (`PageChromeContext.tsx`) para não duplicar o título que este layout já desenha abaixo.
   */
  usePageChrome({
    title: publishTitle ? title : undefined,
    subtitle: description,
    actions,
    fills: true,
    hideHeader: true,
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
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
      <aside className="hidden w-72 flex-shrink-0 flex-col border-r border-nav-border bg-nav-bg text-nav-text-muted lg:flex">
        <div className="border-b border-nav-border p-5">
          <p className="type-meta mb-1 uppercase tracking-[0.25em] text-nav-text-muted">
            Administração
          </p>
          <h2 className="text-lg font-bold text-nav-text">Configurações</h2>
          <p className="mt-1 type-aux leading-relaxed text-nav-text-muted">
            Central de configuração global do sistema.
          </p>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          <div className="flex flex-col gap-1">
            <span className="block px-3 pt-3 pb-1 type-eyebrow text-nav-text-muted">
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
          <div className="mt-3 flex flex-col gap-1">
            <span className="block px-3 pt-3 pb-1 type-eyebrow text-nav-text-muted">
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
        </div>
      </aside>
      <div className="mx-auto flex w-full min-w-0 flex-1 flex-col gap-4 overflow-y-auto bg-page-bg p-3 sm:p-4 lg:p-5">
        <header className="flex flex-col gap-2 rounded-xl border border-border bg-surface p-2.5 shadow-sm sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="type-meta uppercase tracking-[0.2em] text-text-muted">
              Administração do sistema
            </p>
            <h1 className="mt-0.5 text-base font-bold text-text">{title}</h1>
            {description ? <p className="mt-0.5 type-aux text-text-soft">{description}</p> : null}
          </div>
          <div className="flex flex-shrink-0 items-center gap-2">
            {actions}
            {user ? (
              <span className="type-aux rounded-full bg-brand-action px-2.5 py-1 font-mono font-bold uppercase text-brand-action-contrast">
                {ROLE_LABEL[user.role]}
              </span>
            ) : null}
          </div>
        </header>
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
      className={`block w-full rounded-lg border px-3 py-2 text-left transition-colors ${
        active
          ? "border-surface bg-surface text-text shadow"
          : "border-transparent text-nav-text-muted hover:bg-nav-hover-bg hover:text-nav-text"
      }`}
    >
      <span className="block text-xs font-bold">{item.label}</span>
      <span className={`mt-0.5 block type-caption ${active ? "text-text-muted" : ""}`}>
        {item.description}
      </span>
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
      className="flex h-8 flex-shrink-0 items-center whitespace-nowrap rounded-full border border-border px-3 font-sans text-xs text-text-soft transition-colors hover:bg-neutral-100 hover:text-text aria-[current=page]:border-accent aria-[current=page]:bg-mist aria-[current=page]:font-semibold aria-[current=page]:text-accent"
    >
      {item.label}
    </a>
  );
}
