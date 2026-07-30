import { useState } from "react";
import { Badge, Button, SkeletonStack, Tabs } from "design-system";
import type { AccessProfile } from "mock-data";
import { useToast } from "../../shell/ToastContext";
import { AdminLayout } from "./AdminLayout";
import { jobRoleLabel, teamLabelForUser, teamMemberCount, userStatusBadge } from "./format";
import { useAdminData } from "./useAdminData";

export interface AdminUsersPageProps {
  /**
   * `/app/admin/users` abre em "lista"; `/app/admin/teams` abre na mesma
   * tela com a aba "Equipes" pré-selecionada (item novo desta fase — o
   * wireframe só desenha "Usuários"/"Perfis de acesso" para esta seção,
   * mas o doc 05 §5 exige as duas rotas; "Equipes" reaproveita dado real
   * de `teams.ts`/`organization.ts` em vez de duplicar a tela de Usuários).
   */
  initialTab?: "lista" | "perfis" | "equipes";
}

/**
 * Usuários e equipes (Fase 11, `/app/admin/users` + `/app/admin/teams`,
 * doc 07 §2.17 "editor de perfis de acesso"). Aba "Perfis de acesso" mostra
 * as 4 linhas de permissão reais de cada `AccessProfile` (`organization.ts`,
 * grounded em doc 01 §13.3-13.6); a contagem de usuários por perfil é
 * derivada ao vivo do `jobRole` real, não armazenada. Edição de permissões
 * não é uma das 4 interações do doc 05 §9.7 desta fase — "Editar
 * permissões"/"Convidar usuário" abrem um toast honesto de fora de escopo,
 * mesmo padrão de outras ações não-modeladas nas fases anteriores.
 */
export function AdminUsersPage({ initialTab = "lista" }: AdminUsersPageProps) {
  const data = useAdminData();
  const { showToast } = useToast();
  const [selectedProfileId, setSelectedProfileId] = useState<string | null>(null);

  if (data.loading) {
    return (
      <AdminLayout active="usuarios" title="Usuários e equipes">
        <SkeletonStack />
      </AdminLayout>
    );
  }

  const { users, teams, accessProfiles } = data;
  const activeProfile: AccessProfile | undefined = accessProfiles.find((profile) => profile.id === selectedProfileId) ?? accessProfiles[0];

  return (
    <AdminLayout
      active="usuarios"
      title="Usuários e equipes"
      description={`${users.length} usuários ativos · ${teams.length} equipes · ${accessProfiles.length} perfis de acesso`}
      actions={
        <Button variant="primary" onClick={() => showToast("Convite de usuário fora do escopo deste protótipo.")}>
          Convidar usuário
        </Button>
      }
    >
      <Tabs
        ariaLabel="Abas de Usuários e equipes"
        defaultValue={initialTab}
        items={[
          {
            value: "lista",
            label: "Usuários",
            content: (
              <div className="overflow-x-auto rounded-ds border border-border">
                <table className="w-full border-collapse font-sans text-xs">
                  <thead>
                    <tr className="border-b border-border text-left text-[11px] uppercase text-text-muted">
                      <th className="px-3 py-2">Nome</th>
                      <th className="px-3 py-2">Perfil</th>
                      <th className="px-3 py-2">Equipe</th>
                      <th className="px-3 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {users.map((user) => {
                      const badge = userStatusBadge(user);
                      return (
                        <tr key={user.id} className="border-b border-border last:border-b-0">
                          <td className="px-3 py-2 font-medium text-text">{user.name}</td>
                          <td className="px-3 py-2 text-text-soft">{jobRoleLabel(user.jobRole)}</td>
                          <td className="px-3 py-2 text-text-muted">{teamLabelForUser(user, teams)}</td>
                          <td className="px-3 py-2">
                            <Badge variant={badge.variant}>{badge.label}</Badge>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ),
          },
          {
            value: "perfis",
            label: "Perfis de acesso",
            content: (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-[200px_1fr]">
                <div className="flex flex-col gap-0.5 rounded-ds border border-border bg-surface p-1.5">
                  {accessProfiles.map((profile) => (
                    <button
                      key={profile.id}
                      type="button"
                      aria-current={activeProfile?.id === profile.id ? "true" : undefined}
                      onClick={() => setSelectedProfileId(profile.id)}
                      className="flex h-8 items-center rounded-md px-2.5 text-left font-sans text-[13px] text-text-soft transition-colors hover:bg-neutral-100 hover:text-text aria-[current=true]:bg-mist aria-[current=true]:font-semibold aria-[current=true]:text-accent"
                    >
                      {profile.name}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => showToast("Criação de novo perfil fora do escopo deste protótipo.")}
                    className="mt-1 flex h-8 items-center rounded-md px-2.5 text-left font-sans text-[13px] text-accent hover:bg-mist"
                  >
                    + Novo perfil
                  </button>
                </div>
                {activeProfile ? (
                  <div className="flex flex-col gap-2 rounded-ds border border-border bg-surface p-4">
                    <h4 className="flex items-center gap-1.5 font-sans text-[13px] font-semibold text-text">
                      {activeProfile.name}
                      <Badge variant="inactive">
                        {users.filter((user) => user.jobRole === activeProfile.jobRole).length} usuários
                      </Badge>
                    </h4>
                    <div className="flex flex-col">
                      {activeProfile.permissions.map((row) => (
                        <div key={row.category} className="flex items-center justify-between gap-2 border-b border-border py-2 font-sans text-xs last:border-b-0">
                          <span className="text-text">{row.category}</span>
                          <span className={row.restricted ? "font-medium text-danger" : "text-text-muted"}>{row.level}</span>
                        </div>
                      ))}
                    </div>
                    <div className="flex justify-end pt-1">
                      <Button variant="secondary" onClick={() => showToast("Edição de permissões fora do escopo deste protótipo.")}>
                        Editar permissões
                      </Button>
                    </div>
                  </div>
                ) : null}
              </div>
            ),
          },
          {
            value: "equipes",
            label: "Equipes",
            content: (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                {teams.map((team) => {
                  const manager = users.find((user) => user.id === team.managerUserId);
                  return (
                    <div key={team.id} className="flex flex-col gap-1.5 rounded-ds border border-border bg-surface p-4">
                      <span className="font-sans text-[13px] font-semibold text-text">{team.name}</span>
                      <span className="font-sans text-xs text-text-muted">{teamMemberCount(team, users)} membros</span>
                      <span className="font-sans text-xs text-text-muted">Gestor: {manager?.name ?? "—"}</span>
                    </div>
                  );
                })}
              </div>
            ),
          },
        ]}
      />
    </AdminLayout>
  );
}
