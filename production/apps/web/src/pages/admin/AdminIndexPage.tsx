import { Navigate, useNavigate } from "@tanstack/react-router";
import { useUsuarioDaSessao } from "../../shell/useSession.js";
import { InlineError } from "../../shared/InlineError.js";
import { Button, EmptyState, SkeletonStack } from "../../shell/ui.js";
import { primeiraRotaDeAdministracao } from "./acesso.js";

/**
 * CRM-ADM (HML58) — `/app/admin` (a raiz) caía em "Página não encontrada": só as folhas existiam.
 * Fica FORA de `GuardaAdmin` de propósito: a guarda decide pela seção do caminho e um caminho sem
 * seção cai na regra mais estrita (`org_admin`), o que mandaria o Gestor — que abre as telas de
 * IA — para "Sem acesso". Aqui o destino é o mesmo do item "Administração" do menu
 * (`primeiraRotaDeAdministracao`), por perfil; quem não abre nenhuma seção vê o aviso.
 */
export function AdminIndexPage() {
  const { user, loading, erro } = useUsuarioDaSessao();
  const navigate = useNavigate();

  if (loading) {
    return (
      <div className="p-6" data-testid="admin-indice-carregando">
        <SkeletonStack />
      </div>
    );
  }
  if (erro) {
    return (
      <div className="p-6">
        <InlineError variant="banner" message={erro} />
      </div>
    );
  }
  const destino = primeiraRotaDeAdministracao(user);
  if (destino) return <Navigate to={destino} replace />;
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center p-6">
      <EmptyState
        title="🔒 Sem acesso à Administração"
        description="O seu perfil de acesso não abre nenhuma tela da Administração."
        action={
          <Button variant="secondary" onClick={() => navigate({ to: "/app/today" })}>
            Voltar ao painel
          </Button>
        }
      />
    </div>
  );
}
