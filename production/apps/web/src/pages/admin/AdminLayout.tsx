import { useContext, useEffect, useRef, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { usePageChrome } from "../../shell/PageChromeContext.js";
import { ShellDataContext } from "../../shell/ShellDataContext.js";
import { useShellData } from "../../shell/useSession.js";
import { perfilDoUsuarioLabel } from "../../shell/perfil.js";
import { CmiamAdminMenuItem } from "./CmiamAdminMenuItem.js";

import { GRUPOS } from "./grupos.js";
import { gruposVisiveis, UsuarioDaAdministracao } from "./acesso.js";
import type { AdminGroup, AdminGroupPage, AdminSection } from "./grupos.js";
export type { AdminGroup, AdminGroupPage, AdminSection } from "./grupos.js";

export interface AdminActiveLocation {
  group: AdminGroup;
  page: AdminGroupPage;
}

/** Todo grupo nasce com ao menos uma página (ver `GRUPOS` acima) — evita o `pages[0]` opcional. */
function firstPagePath(group: AdminGroup): string {
  return group.pages[0]!.path;
}

/**
 * Função pura (testada à parte em `AdminLayout.test.ts`): acha o grupo e a página ativos a
 * partir do `section` que a página corrente passa ao layout. Devolve `undefined` só se algum
 * dia existir um `section` sem página em nenhum grupo — hoje os 20 caem todos em algum.
 */
export function findActiveLocation(section: AdminSection): AdminActiveLocation | undefined {
  for (const group of GRUPOS) {
    const page = group.pages.find((candidate) => candidate.section === section);
    if (page) return { group, page };
  }
  return undefined;
}

export interface AdminHeaderText {
  heading: string;
  overline: string;
}

/**
 * Função pura (testada à parte em `AdminLayout.test.ts`): decide o texto do cartão de
 * cabeçalho. Defeito medido 12/10/2026 (R4): o `<h1>` repetia o `title` da página, que às
 * vezes divergia do rótulo da aba ativa (ex.: aba "Licença" × h1 "Subscrição"). Em grupo com
 * mais de uma página, o `heading` passa a ser o rótulo da aba (`location.page.tab`), igual ao
 * que a faixa de abas já mostra abaixo; em grupo de página única não há aba para repetir,
 * então o `heading` vira o nome do grupo e o `overline` volta ao padrão "Administração do
 * sistema" para não duplicar o mesmo texto duas vezes no cartão.
 */
export function resolveHeaderText(
  location: AdminActiveLocation | undefined,
  title: string,
): AdminHeaderText {
  const activeGroup = location?.group;
  const isMultiPageGroup = !!activeGroup && activeGroup.pages.length > 1;
  return {
    heading: isMultiPageGroup ? location!.page.tab : activeGroup ? activeGroup.label : title,
    overline: isMultiPageGroup ? activeGroup!.label : "Administração do sistema",
  };
}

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
  /** A sessão não pôde ser lida: o menu fica inteiro, e cada rota refaz a própria guarda. */
  semSessao?: boolean;
}

export function AdminLayout({
  active,
  title,
  description,
  actions,
  children,
  publishTitle,
  semSessao,
}: AdminLayoutProps) {
  const navigate = useNavigate();
  const shellData = useShellData();
  const { user: usuarioDaSessao, cmiamAdminUrl } = shellData;
  // `GuardaAdmin` já resolveu o usuário antes de montar a página; a própria busca de sessão do
  // layout só vale fora de uma rota guardada (CRM-F, G-01).
  const user = useContext(UsuarioDaAdministracao) ?? usuarioDaSessao;
  const grupos = gruposVisiveis(
    semSessao ? ({ role: "org_admin", capabilities: [] } as unknown as typeof user) : user,
  );
  const location = findActiveLocation(active);
  const activeGroup = location?.group;
  const { heading, overline } = resolveHeaderText(location, title);
  // As abas são só as páginas que ESTE usuário abre (G-01): uma aba que leva a "Sem acesso" é
  // a mesma armadilha do item de menu.
  const abasDoGrupo = grupos.find((group) => group.id === activeGroup?.id)?.pages ?? [];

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
    // CRM-ADM: tudo abaixo (linhas, diálogos, painéis) lê o dado do shell daqui em vez de buscar
    // a própria sessão — ver `ShellDataContext`.
    <ShellDataContext.Provider value={shellData}>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
        <nav
          aria-label="Navegação de Administração"
          className="flex flex-shrink-0 gap-1 overflow-x-auto border-b border-border bg-surface px-2 py-2 lg:hidden"
        >
          {grupos.map((group) => (
            <AdminNavPill
              key={group.id}
              label={group.label}
              active={activeGroup?.id === group.id}
              onNavigate={() => navigate({ to: firstPagePath(group) })}
            />
          ))}
          <CmiamAdminMenuItem role={user?.role ?? null} url={cmiamAdminUrl} compact />
        </nav>
        <aside className="hidden w-72 flex-shrink-0 flex-col border-r border-nav-border bg-nav-bg text-nav-text-muted lg:flex">
          <div className="border-b border-nav-border p-5">
            <p className="type-meta mb-1 text-nav-text-muted">Administração</p>
            <h2 className="text-lg font-bold text-nav-text">Configurações</h2>
            <p className="mt-1 type-aux leading-relaxed text-nav-text-muted">
              Central de configuração global do sistema.
            </p>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            <div className="flex flex-col gap-1">
              {grupos.map((group) => (
                <AdminNavLink
                  key={group.id}
                  label={group.label}
                  description={group.description}
                  active={activeGroup?.id === group.id}
                  onNavigate={() => navigate({ to: firstPagePath(group) })}
                />
              ))}
              <CmiamAdminMenuItem role={user?.role ?? null} url={cmiamAdminUrl} />
            </div>
          </div>
        </aside>
        <div className="relative mx-auto flex w-full min-w-0 flex-1 flex-col gap-4 overflow-y-auto bg-page-bg p-3 sm:p-4 lg:p-5">
          <header className="flex flex-col gap-2 rounded-xl border border-border bg-surface p-2.5 shadow-sm">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="type-meta text-text-muted">{overline}</p>
                <h1 className="mt-0.5 text-base font-bold text-text">{heading}</h1>
                {description ? (
                  <p className="mt-0.5 type-aux text-text-soft">{description}</p>
                ) : null}
              </div>
              <div className="flex flex-shrink-0 items-center gap-2">
                {actions}
                {user ? (
                  <span className="type-aux rounded-full bg-brand-action px-2.5 py-1 font-mono font-bold text-brand-action-contrast">
                    {perfilDoUsuarioLabel(user)}
                  </span>
                ) : null}
              </div>
            </div>
            {activeGroup && abasDoGrupo.length > 1 ? (
              <AdminGroupTabs
                pages={abasDoGrupo}
                activeSection={active}
                onNavigate={(path) => navigate({ to: path })}
              />
            ) : null}
          </header>
          {children}
        </div>
      </div>
    </ShellDataContext.Provider>
  );
}

function AdminNavLink({
  label,
  description,
  active,
  onNavigate,
}: {
  label: string;
  description: string;
  active: boolean;
  onNavigate: () => void;
}) {
  return (
    <a
      href="#"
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
      <span className="block text-xs font-bold">{label}</span>
      <span className={`mt-0.5 block type-caption ${active ? "text-text-muted" : ""}`}>
        {description}
      </span>
    </a>
  );
}

function AdminNavPill({
  label,
  active,
  onNavigate,
}: {
  label: string;
  active: boolean;
  onNavigate: () => void;
}) {
  // No celular o menu é uma linha que rola: o grupo aberto tem de nascer à vista.
  const pilula = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (active) pilula.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [active]);
  return (
    <a
      ref={pilula}
      href="#"
      aria-current={active ? "page" : undefined}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        onNavigate();
      }}
      className="flex h-8 flex-shrink-0 items-center whitespace-nowrap rounded-full border border-border px-3 font-sans text-xs text-text-soft transition-colors hover:bg-neutral-100 hover:text-text aria-[current=page]:border-accent aria-[current=page]:bg-mist aria-[current=page]:font-semibold aria-[current=page]:text-accent"
    >
      {label}
    </a>
  );
}

/**
 * Faixa de abas do GRUPO, dentro do cartão de cabeçalho — desenho sublinhado (`border-b-2`) de
 * propósito DIFERENTE das pílulas internas que algumas páginas já têm (Usuários e equipes,
 * Integrações, Dados e retenção, Duplicatas, Consumo de IA), para os dois níveis não se
 * confundirem na mesma tela.
 */
export function AdminGroupTabs({
  pages,
  activeSection,
  onNavigate,
}: {
  pages: AdminGroupPage[];
  activeSection: AdminSection;
  onNavigate: (path: string) => void;
}) {
  // A 390 px a faixa rola de lado: a aba aberta tem de nascer à vista.
  const abaAtiva = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    abaAtiva.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [activeSection]);
  return (
    <nav
      aria-label="Abas do grupo"
      role="tablist"
      className="-mx-2.5 mt-1 flex gap-4 overflow-x-auto border-t border-border px-2.5 pt-1"
    >
      {pages.map((page) => {
        const active = page.section === activeSection;
        return (
          <a
            key={page.section}
            ref={active ? abaAtiva : undefined}
            href={page.path}
            role="tab"
            aria-current={active ? "page" : undefined}
            onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
              event.preventDefault();
              onNavigate(page.path);
            }}
            className={`type-button-sm -mb-px flex-shrink-0 whitespace-nowrap border-b-2 px-3 py-2 transition-colors ${
              active
                ? "border-accent text-accent"
                : "border-transparent text-text-muted hover:border-border-strong hover:text-text"
            }`}
          >
            {page.tab}
          </a>
        );
      })}
    </nav>
  );
}
