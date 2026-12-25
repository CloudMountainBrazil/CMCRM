import { Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import { useUsuarioDaSessao } from "../../shell/useSession.js";
import { InlineError, recarregar } from "../../shared/InlineError.js";
import { AdminLayout } from "./AdminLayout.js";
import { SessaoResolvidaContext } from "../../shell/ShellDataContext.js";
import { Button, EmptyState, SkeletonStack } from "../../shell/ui.js";
import {
  exigenciaEmPalavras,
  secaoDoCaminho,
  podeVerSecao,
  UsuarioDaAdministracao,
} from "./acesso.js";

/**
 * CRM-F (G-01/G-02) — guarda de rota de TODA tela `/app/admin/*`. É o pai pathless das rotas de
 * Administração: quem não tem a capacidade da seção vê "Sem acesso" e a página NEM MONTA — então
 * ela não chama a API para levar 403 no console (as páginas buscam dados no próprio corpo, por
 * isso a decisão tem de vir antes dela, não de dentro do `AdminLayout`).
 *
 * Só compõe peças que o projeto já tem (`EmptyState`, `InlineError`, `SkeletonStack`); o conteúdo
 * da mensagem segue o padrão de "acesso negado" do catálogo (cadeado/explicação do que falta/volta
 * ao painel) sem componente novo. A API continua sendo a autoridade: a guarda só evita pedir o que
 * o servidor vai recusar.
 */
export function GuardaAdmin() {
  const { user, cmiamAdminUrl, loading, erro } = useUsuarioDaSessao();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (state) => state.location.pathname });

  if (loading) {
    return (
      <div className="p-6" data-testid="guarda-admin-carregando">
        <p className="mb-3 type-aux text-text-muted">Carregando a Administração…</p>
        <SkeletonStack />
      </div>
    );
  }
  if (erro) {
    // Não se sabe o que o perfil pode: dizer "sem acesso" seria afirmar o que ninguém sabe.
    return (
      <AdminLayout active={secaoDoCaminho(pathname)} title="Administração" semSessao>
        <InlineError variant="banner" message={erro} onRetry={recarregar} />
      </AdminLayout>
    );
  }

  const secao = secaoDoCaminho(pathname);
  if (!podeVerSecao(user, secao)) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center p-6">
        <EmptyState
          title="Sem acesso a esta área"
          description={exigenciaEmPalavras(secao)}
          action={
            <Button variant="secondary" onClick={() => navigate({ to: "/app/today" })}>
              Voltar ao Meu Dia
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <SessaoResolvidaContext.Provider value={{ user, cmiamAdminUrl: cmiamAdminUrl ?? null }}>
      <UsuarioDaAdministracao.Provider value={user}>
        <Outlet />
      </UsuarioDaAdministracao.Provider>
    </SessaoResolvidaContext.Provider>
  );
}
