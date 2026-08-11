import { useEffect, useState } from "react";
import { Badge, SkeletonStack, Tabs } from "design-system";
import {
  listPermissionProfiles,
  listTeams,
  listUsers,
  type PermissionProfileDto,
  type TeamDto,
  type UserDto,
} from "../../api/users-teams.js";
import { AdminLayout } from "./AdminLayout.js";
import { CreateTeamDialog } from "./CreateTeamDialog.js";
import { userProfileLabel, userStatusBadge, userTeamLabel } from "./format.js";
import { InviteUserDialog } from "./InviteUserDialog.js";

export interface AdminUsersPageProps {
  initialTab?: "lista" | "perfis" | "equipes";
}

interface AdminUsersData {
  users: UserDto[];
  teams: TeamDto[];
  accessProfiles: PermissionProfileDto[];
  loading: boolean;
}

function useAdminUsersData(): AdminUsersData & { refetch: () => void } {
  const [data, setData] = useState<AdminUsersData>({
    users: [],
    teams: [],
    accessProfiles: [],
    loading: true,
  });
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    let cancelled = false;
    Promise.all([listUsers(), listTeams(), listPermissionProfiles()]).then(
      ([users, teams, accessProfiles]) => {
        if (!cancelled) setData({ users, teams, accessProfiles, loading: false });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [generation]);

  return { ...data, refetch: () => setGeneration((g) => g + 1) };
}

/**
 * `/app/admin/users` + `/app/admin/teams` — evolução de `AdminUsersPage.tsx` do protótipo
 * (Gate D, Fase 11): mesmas 3 abas (Usuários/Perfis de acesso/Equipes), dado real via
 * `useAdminUsersData` em vez de MSW. "Convidar usuário" e "+ Nova equipe" eram toasts fora
 * de escopo no protótipo — Fase 1 os torna reais (doc 10 §3). "Novo perfil"/"Editar
 * permissões" continuam fora de escopo (os 4 perfis são um catálogo fixo do doc 01
 * §13.3-13.6 — editá-los não é um critério desta fase), removidos em vez de virar toast
 * (doc 10 §2 item 9: nenhuma fase promete o que não construiu).
 */
export function AdminUsersPage({ initialTab = "lista" }: AdminUsersPageProps) {
  const data = useAdminUsersData();
  const [selectedProfileId, setSelectedProfileId] = useState<string | null>(null);

  if (data.loading) {
    return (
      <AdminLayout active="usuarios" title="Usuários e equipes">
        <SkeletonStack />
      </AdminLayout>
    );
  }

  const { users, teams, accessProfiles } = data;
  const activeProfile: PermissionProfileDto | undefined =
    accessProfiles.find((profile) => profile.id === selectedProfileId) ?? accessProfiles[0];

  return (
    <AdminLayout
      active="usuarios"
      title="Usuários e equipes"
      description={`${users.length} usuários ativos · ${teams.length} equipes · ${accessProfiles.length} perfis de acesso`}
      actions={<InviteUserDialog teams={teams} onInvited={data.refetch} />}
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
                          <td className="px-3 py-2 text-text-soft">{userProfileLabel(user)}</td>
                          <td className="px-3 py-2 text-text-muted">{userTeamLabel(user)}</td>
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
                </div>
                {activeProfile ? (
                  <div className="flex flex-col gap-2 rounded-ds border border-border bg-surface p-4">
                    <h4 className="flex items-center gap-1.5 font-sans text-[13px] font-semibold text-text">
                      {activeProfile.name}
                      <Badge variant="inactive">
                        {
                          users.filter((user) => user.permissionProfileId === activeProfile.id)
                            .length
                        }{" "}
                        usuários
                      </Badge>
                    </h4>
                    <div className="flex flex-col">
                      {activeProfile.permissions.map((row) => (
                        <div
                          key={row.category}
                          className="flex items-center justify-between gap-2 border-b border-border py-2 font-sans text-xs last:border-b-0"
                        >
                          <span className="text-text">{row.category}</span>
                          <span
                            className={
                              row.restricted ? "font-medium text-danger" : "text-text-muted"
                            }
                          >
                            {row.level}
                          </span>
                        </div>
                      ))}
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
              <div className="flex flex-col gap-3">
                <div className="flex justify-end">
                  <CreateTeamDialog onCreated={data.refetch} />
                </div>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                  {teams.map((team) => (
                    <div
                      key={team.id}
                      className="flex flex-col gap-1.5 rounded-ds border border-border bg-surface p-4"
                    >
                      <span className="font-sans text-[13px] font-semibold text-text">
                        {team.name}
                      </span>
                      <span className="font-sans text-xs text-text-muted">
                        {team.memberCount} membros
                      </span>
                      <span className="font-sans text-xs text-text-muted">
                        Gestor: {team.managerName ?? "—"}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ),
          },
        ]}
      />
    </AdminLayout>
  );
}
