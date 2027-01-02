import { FotoDoCadastro } from "../../shared/FotoDoCadastro.js";
import { formatarTotaisPorMoeda } from "../../shared/currency.js";
import { InlineError } from "../../shared/InlineError.js";
import { ComEscrita } from "../../shared/ComEscrita.js";
import { useEffect, useState, type ReactNode } from "react";
import { useNavigate, useParams } from "@tanstack/react-router";
import { listCompanies, type CompanyListItemDto } from "../../api/companies.js";
import { ApiError } from "../../api/client.js";
import {
  addKeyPerson,
  getEconomicGroup,
  linkCompanyToGroup,
  removeKeyPerson,
  unlinkCompanyFromGroup,
  type EconomicGroupDetailDto,
} from "../../api/economic-groups.js";
import { listPeople, type PersonListItemDto } from "../../api/people.js";
import { EditEconomicGroupDialog } from "./EditEconomicGroupDialog.js";
import {
  formatCurrencyBRL,
  formatDateBR,
  POTENTIAL_LABEL,
  POTENTIAL_VARIANT,
  type BadgeTone,
} from "./format.js";
import { AccountCard, CardEmpty, ListRow } from "../../shared/DetailCard.js";
import { useChaveDeCriacao } from "../../shared/useChaveDeCriacao.js";

/** Variante do selo local — superconjunto do `BadgeTone` de `format.ts`: aqui também mostra
 * o status "perdida" de uma oportunidade, que não existe na escala de potencial do grupo. */
type DetailBadgeTone = BadgeTone | "danger";

const badgeToneClasses: Record<DetailBadgeTone, string> = {
  success: "bg-success-bg text-success",
  warning: "bg-warning-bg text-warning",
  inactive: "bg-inactive-bg text-inactive",
  danger: "bg-danger-bg text-danger",
};

const badgeDotClasses: Record<DetailBadgeTone, string> = {
  success: "bg-success",
  warning: "bg-warning",
  inactive: "bg-inactive",
  danger: "bg-danger",
};

/** Selo local — mesma anatomia (ponto + rótulo) do `Badge` do pacote compartilhado, sem o import. */
function Badge({ variant, children }: { variant: DetailBadgeTone; children: ReactNode }) {
  return (
    <span
      className={`inline-flex h-[22px] items-center gap-1.5 rounded-full px-2.5 font-sans text-xs font-semibold ${badgeToneClasses[variant]}`}
    >
      <span className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${badgeDotClasses[variant]}`} />
      {children}
    </span>
  );
}

/**
 * Grupo econômico 360 (doc 12 Fase 1) — 6 relações do doc 01 §7.4: empresas (FK real,
 * `companies.economic_group_id`), pessoas estratégicas (`economic_group_key_people`,
 * curadoria explícita), oportunidades/atividades/documentos (derivados via `list()` público
 * dos módulos donos, filtrado pelas empresas do grupo — nunca SELECT direto), e
 * "inteligência de conta" como painel agregado de dado real (não uma feature de IA nova,
 * decisão registrada em doc 12 §6 — construir isso seria exatamente o tipo de módulo novo
 * silencioso que a Fase 1 do doc 12 pede para NÃO fazer sem decisão do proprietário do
 * produto).
 *
 * Fase 3 do refactor de interface (doc VOCABULARIO-DE-CLASSES.md): classes Tailwind inline,
 * sem o pacote compartilhado — mesma técnica já aplicada a `OpportunitiesPage.tsx` (tela-modelo).
 * `AccountCard`/`ListRow`/`CardEmpty` continuam vindo de `shared/DetailCard.js` (já não eram
 * do pacote antes desta fase; a Fase 4, ao remover o pacote do repo, segue por aquele arquivo).
 */
export function EconomicGroupDetailPage() {
  const criar = useChaveDeCriacao();
  const params = useParams({ strict: false }) as { groupId?: string };
  const navigate = useNavigate();
  const groupId = params.groupId;

  const [group, setGroup] = useState<EconomicGroupDetailDto | null>(null);
  const [allCompanies, setAllCompanies] = useState<CompanyListItemDto[]>([]);
  const [candidatePeople, setCandidatePeople] = useState<PersonListItemDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [linkCompanyId, setLinkCompanyId] = useState<string | undefined>(undefined);
  const [keyPersonId, setKeyPersonId] = useState<string | undefined>(undefined);
  const [actionError, setActionError] = useState<string | null>(null);

  async function loadAll() {
    if (!groupId) return;
    setLoading(true);
    setNotFound(false);
    try {
      const [groupData, companies] = await Promise.all([
        getEconomicGroup(groupId),
        listCompanies(),
      ]);
      setGroup(groupData);
      setAllCompanies(companies);
      const peopleByCompany = await Promise.all(
        groupData.companies.map((company) => listPeople(undefined, company.id)),
      );
      setCandidatePeople(peopleByCompany.flat());
    } catch {
      setNotFound(true);
    } finally {
      setLoading(false);
    }
  }

  /**
   * Fase 2.5 (doc 18 §2.5 item 2): justificado como exceção ao `useAsyncData` — `loadAll` é
   * chamada e AGUARDADA (`await loadAll()`) em 4 handlers fora deste efeito, antes de liberar
   * o estado de "salvando"/fechar diálogos. `useAsyncData.refetch()` não é aguardável.
   */
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- justificado acima: `loadAll` é reaproveitada (aguardada) em 4 handlers fora deste efeito.
    void loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupId]);

  if (loading) {
    return (
      <div
        className="flex flex-col gap-3 px-4 py-6 lg:px-6 lg:py-8"
        aria-live="polite"
        aria-busy="true"
      >
        <div className="flex max-w-[420px] flex-col gap-2.5">
          <div className="skeleton-line" style={{ width: "30%" }} />
          <div className="skeleton-line" style={{ width: "70%" }} />
          <div className="skeleton-line" style={{ width: "50%" }} />
        </div>
      </div>
    );
  }

  if (notFound || !group) {
    return (
      <div className="flex flex-col gap-4 px-4 py-6 lg:px-6 lg:py-8">
        <div className="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-border bg-surface px-6 py-8 text-center">
          <h4 className="text-xs font-semibold text-text">Grupo não encontrado</h4>
          <p className="max-w-[52ch] type-aux text-text-soft">
            Este grupo não existe ou você não tem acesso a ele.
          </p>
          <div className="pt-2">
            <button
              type="button"
              onClick={() => navigate({ to: "/app/groups" })}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-1.5 type-button text-text hover:bg-neutral-100"
            >
              Voltar para Grupos econômicos
            </button>
          </div>
        </div>
      </div>
    );
  }

  const linkableCompanies = allCompanies.filter((company) => company.economicGroupId !== group.id);
  const linkedPersonIds = new Set(group.keyPeople.map((link) => link.personId));
  const linkablePeople = candidatePeople.filter(
    (person, index, all) =>
      all.findIndex((p) => p.id === person.id) === index && !linkedPersonIds.has(person.id),
  );

  async function handleLinkCompany() {
    if (!linkCompanyId || !group) return;
    setActionError(null);
    try {
      await criar((chave) => linkCompanyToGroup(group.id, linkCompanyId, chave));
      setLinkCompanyId(undefined);
      await loadAll();
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err.message : "Não foi possível vincular a empresa.",
      );
    }
  }

  async function handleUnlinkCompany(companyId: string) {
    if (!group) return;
    setActionError(null);
    try {
      await unlinkCompanyFromGroup(group.id, companyId);
      await loadAll();
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err.message : "Não foi possível remover a empresa do grupo.",
      );
    }
  }

  async function handleAddKeyPerson() {
    if (!keyPersonId || !group) return;
    setActionError(null);
    try {
      await criar((chave) => addKeyPerson(group.id, keyPersonId, undefined, chave));
      setKeyPersonId(undefined);
      await loadAll();
    } catch (err) {
      setActionError(
        err instanceof ApiError
          ? err.message
          : "Não foi possível marcar a pessoa como estratégica.",
      );
    }
  }

  async function handleRemoveKeyPerson(personId: string) {
    if (!group) return;
    setActionError(null);
    try {
      await removeKeyPerson(group.id, personId);
      await loadAll();
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err.message : "Não foi possível remover a pessoa estratégica.",
      );
    }
  }

  const linhaDeContexto = [
    group.sector || null,
    group.classification,
    group.responsibleName ? `Responsável ${group.responsibleName}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="flex flex-col gap-3.5 px-4 py-6 lg:px-6 lg:py-8">
      <header className="flex flex-wrap items-start justify-between gap-4 rounded-lg border border-border bg-surface px-4 py-3.5 shadow-sm">
        <FotoDoCadastro tipo="economic-group" id={group.id} nome={group.name} />
        <div className="min-w-0 flex-1">
          <div className="type-eyebrow text-text-muted">Grupo econômico</div>
          <h2 className="type-page-title text-text">{group.name}</h2>
          <p className="mt-0.5 flex flex-wrap items-center gap-2 font-sans text-xs text-text-soft">
            {group.potential ? (
              <Badge variant={POTENTIAL_VARIANT[group.potential] ?? "inactive"}>
                Potencial {POTENTIAL_LABEL[group.potential] ?? group.potential}
              </Badge>
            ) : null}
            <span>{linhaDeContexto}</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <EditEconomicGroupDialog group={group} onUpdated={setGroup} />
        </div>
      </header>

      {actionError ? <InlineError message={actionError} /> : null}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <AccountCard title="Dados do grupo">
          <ListRow name="Empresa controladora" meta={group.controllingCompanyName ?? "—"} />
          <ListRow
            name="Regiões"
            meta={group.regions.length > 0 ? group.regions.join(", ") : "—"}
          />
          <ListRow
            name="Receita estimada"
            meta={group.estimatedRevenue ? formatCurrencyBRL(Number(group.estimatedRevenue)) : "—"}
          />
          <ListRow name="Última revisão" meta={formatDateBR(group.lastReviewedAt)} />
        </AccountCard>

        <AccountCard title="Inteligência de conta (todas as empresas do grupo)">
          <ListRow name="Empresas no grupo" meta={String(group.intelligence.companiesCount)} />
          <ListRow name="Pessoas estratégicas" meta={String(group.intelligence.keyPeopleCount)} />
          <ListRow
            name="Pipeline aberto"
            meta={formatarTotaisPorMoeda(
              group.intelligence.openPipelineValueByCurrency,
              group.intelligence.openPipelineValue,
            )}
          />
          <ListRow
            name="Pipeline ganho"
            meta={formatarTotaisPorMoeda(
              group.intelligence.wonPipelineValueByCurrency,
              group.intelligence.wonPipelineValue,
            )}
          />
          <ListRow
            name="Oportunidades em risco"
            meta={String(group.intelligence.riskyOpportunitiesCount)}
          />
          <ListRow name="Última atividade" meta={formatDateBR(group.intelligence.lastActivityAt)} />
        </AccountCard>

        <AccountCard title="Resumo">
          {group.summary ? (
            <p className="font-sans type-aux text-text">{group.summary}</p>
          ) : (
            <CardEmpty>Nenhum resumo registrado.</CardEmpty>
          )}
        </AccountCard>

        <AccountCard title="Riscos">
          {group.risks.length > 0 ? (
            <ul className="list-inside list-disc font-sans type-aux text-text">
              {group.risks.map((risk) => (
                <li key={risk}>{risk}</li>
              ))}
            </ul>
          ) : (
            <CardEmpty>Nenhum risco registrado.</CardEmpty>
          )}
        </AccountCard>
      </div>

      <AccountCard
        title={`Empresas do grupo (${group.companies.length})`}
        action={
          <ComEscrita>
            <div className="flex items-center gap-2">
              <select
                aria-label="Selecionar empresa para vincular"
                value={linkCompanyId ?? ""}
                onChange={(event) => setLinkCompanyId(event.target.value || undefined)}
                className="h-[34px] w-48 rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-xs text-text focus:border-accent"
              >
                <option value="">Vincular empresa…</option>
                {linkableCompanies.map((company) => (
                  <option key={company.id} value={company.id}>
                    {company.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={!linkCompanyId}
                onClick={() => void handleLinkCompany()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-1.5 type-button text-text hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-45"
              >
                Vincular
              </button>
            </div>
          </ComEscrita>
        }
      >
        {group.companies.length === 0 ? (
          <CardEmpty>Nenhuma empresa vinculada a este grupo ainda.</CardEmpty>
        ) : (
          group.companies.map((company) => (
            <div key={company.id} className="flex items-center gap-2 py-0.5 font-sans type-aux">
              <button
                type="button"
                className="-my-1 flex min-h-6 flex-1 items-center py-1 text-left font-semibold text-text hover:text-accent"
                onClick={() => navigate({ to: `/app/companies/${company.id}` })}
              >
                {company.name}
              </button>
              <span className="type-aux text-text-muted">{company.segment ?? company.sector}</span>
              <span>
                {Object.values(company.openPipelineValueByCurrency ?? {}).some((v) => v > 0) ||
                company.openPipelineValue > 0
                  ? formatarTotaisPorMoeda(
                      company.openPipelineValueByCurrency,
                      company.openPipelineValue,
                    )
                  : "—"}
              </span>
              <ComEscrita>
                <button
                  type="button"
                  className="-my-1 inline-flex min-h-6 items-center py-1 text-xs text-danger hover:underline"
                  onClick={() => void handleUnlinkCompany(company.id)}
                >
                  Remover
                </button>
              </ComEscrita>
            </div>
          ))
        )}
      </AccountCard>

      <AccountCard
        title={`Pessoas estratégicas (${group.keyPeople.length})`}
        action={
          <ComEscrita>
            <div className="flex items-center gap-2">
              <select
                aria-label="Selecionar pessoa estratégica"
                value={keyPersonId ?? ""}
                onChange={(event) => setKeyPersonId(event.target.value || undefined)}
                className="h-[34px] w-48 rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-xs text-text focus:border-accent"
              >
                <option value="">Adicionar pessoa…</option>
                {linkablePeople.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={!keyPersonId}
                onClick={() => void handleAddKeyPerson()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-1.5 type-button text-text hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-45"
              >
                Adicionar
              </button>
            </div>
          </ComEscrita>
        }
      >
        {group.keyPeople.length === 0 ? (
          <CardEmpty>Nenhuma pessoa marcada como estratégica ainda.</CardEmpty>
        ) : (
          group.keyPeople.map((person) => (
            <ListRow
              key={person.id}
              name={person.personName}
              meta={person.personTitle ?? undefined}
              onRemove={() => void handleRemoveKeyPerson(person.personId)}
            />
          ))
        )}
      </AccountCard>

      <AccountCard title={`Oportunidades das empresas do grupo (${group.opportunities.length})`}>
        {group.opportunities.length === 0 ? (
          <CardEmpty>Nenhuma oportunidade vinculada às empresas deste grupo.</CardEmpty>
        ) : (
          group.opportunities.map((opportunity) => (
            <div key={opportunity.id} className="flex items-center gap-2 py-0.5 font-sans type-aux">
              <span className="flex-1 font-semibold text-text">{opportunity.name}</span>
              <span className="type-aux text-text-muted">{opportunity.companyName}</span>
              <Badge
                variant={
                  opportunity.status === "ganha"
                    ? "success"
                    : opportunity.status === "perdida"
                      ? "danger"
                      : "inactive"
                }
              >
                {opportunity.stageName}
              </Badge>
              <span>{formatCurrencyBRL(Number(opportunity.value), opportunity.currency)}</span>
            </div>
          ))
        )}
      </AccountCard>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <AccountCard title={`Atividades recentes (${group.recentActivities.length})`}>
          {group.recentActivities.length === 0 ? (
            <CardEmpty>Nenhuma atividade registrada para as empresas deste grupo.</CardEmpty>
          ) : (
            group.recentActivities.map((activity) => (
              <ListRow
                key={activity.id}
                name={activity.subject}
                meta={`${activity.companyName ?? "—"} · ${formatDateBR(activity.occurredAt)}`}
              />
            ))
          )}
        </AccountCard>

        <AccountCard title={`Documentos recentes (${group.recentDocuments.length})`}>
          {group.recentDocuments.length === 0 ? (
            <CardEmpty>Nenhum documento anexado às empresas deste grupo.</CardEmpty>
          ) : (
            group.recentDocuments.map((document) => (
              <ListRow
                key={document.id}
                name={document.fileName}
                meta={`${document.companyName ?? "—"} · ${formatDateBR(document.createdAt)}`}
              />
            ))
          )}
        </AccountCard>
      </div>
    </div>
  );
}
