import { InlineError } from "../../shared/InlineError.js";
import { type ReactNode, useEffect, useState } from "react";
import { useNavigate, useParams } from "@tanstack/react-router";
import { Badge, Button, EmptyState, Select, SkeletonStack } from "design-system";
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
import { formatCurrencyBRL, formatDateBR, POTENTIAL_LABEL, POTENTIAL_VARIANT } from "./format.js";

function AccountCard({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2 rounded-ds border border-border bg-surface px-3.5 py-3">
      <div className="flex items-center justify-between gap-2">
        <h4 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
          {title}
        </h4>
        {action}
      </div>
      {children}
    </div>
  );
}

function ListRow({ name, meta, onRemove }: { name: string; meta?: string; onRemove?: () => void }) {
  return (
    <div className="flex items-center gap-2 py-0.5 font-sans text-xs">
      <span className="flex-1 font-semibold text-text">{name}</span>
      {meta ? <span className="text-[11px] text-text-muted">{meta}</span> : null}
      {onRemove ? (
        <button
          type="button"
          className="text-[11px] text-danger hover:underline"
          onClick={onRemove}
        >
          Remover
        </button>
      ) : null}
    </div>
  );
}

function CardEmpty({ children }: { children: ReactNode }) {
  return <p className="font-sans text-xs text-text-muted">{children}</p>;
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
 */
export function EconomicGroupDetailPage() {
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
      <div className="flex flex-col gap-3 px-6 py-8" aria-live="polite" aria-busy="true">
        <SkeletonStack widths={["30%", "70%", "50%"]} />
      </div>
    );
  }

  if (notFound || !group) {
    return (
      <div className="flex flex-col gap-4 px-6 py-8">
        <EmptyState
          title="Grupo não encontrado"
          description="Este grupo não existe ou você não tem acesso a ele."
          action={
            <Button variant="secondary" onClick={() => navigate({ to: "/app/groups" })}>
              Voltar para Grupos econômicos
            </Button>
          }
        />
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
      await linkCompanyToGroup(group.id, linkCompanyId);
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
      await addKeyPerson(group.id, keyPersonId);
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

  return (
    <div className="flex flex-col gap-3.5 px-6 py-8">
      <div className="flex flex-col gap-1 rounded-ds border border-border bg-surface px-4 py-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <h1 className="text-[19px] font-semibold text-text">{group.name}</h1>
            {group.potential ? (
              <Badge variant={POTENTIAL_VARIANT[group.potential] ?? "inactive"}>
                Potencial {POTENTIAL_LABEL[group.potential] ?? group.potential}
              </Badge>
            ) : null}
          </div>
          <EditEconomicGroupDialog group={group} onUpdated={setGroup} />
        </div>
        <span className="font-sans text-xs text-text-soft">
          {[
            group.sector || null,
            group.classification,
            group.responsibleName ? `Responsável ${group.responsibleName}` : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </div>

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

        <AccountCard title="Inteligência de conta (agregado real)">
          <ListRow name="Empresas no grupo" meta={String(group.intelligence.companiesCount)} />
          <ListRow name="Pessoas estratégicas" meta={String(group.intelligence.keyPeopleCount)} />
          <ListRow
            name="Pipeline aberto"
            meta={formatCurrencyBRL(group.intelligence.openPipelineValue)}
          />
          <ListRow
            name="Pipeline ganho"
            meta={formatCurrencyBRL(group.intelligence.wonPipelineValue)}
          />
          <ListRow
            name="Oportunidades em risco"
            meta={String(group.intelligence.riskyOpportunitiesCount)}
          />
          <ListRow name="Última atividade" meta={formatDateBR(group.intelligence.lastActivityAt)} />
        </AccountCard>

        <AccountCard title="Resumo">
          {group.summary ? (
            <p className="font-sans text-xs text-text">{group.summary}</p>
          ) : (
            <CardEmpty>Nenhum resumo registrado.</CardEmpty>
          )}
        </AccountCard>

        <AccountCard title="Riscos">
          {group.risks.length > 0 ? (
            <ul className="list-inside list-disc font-sans text-xs text-text">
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
          <div className="flex items-center gap-2">
            <Select
              aria-label="Selecionar empresa para vincular"
              value={linkCompanyId}
              onValueChange={setLinkCompanyId}
              placeholder="Vincular empresa…"
              options={linkableCompanies.map((company) => ({
                value: company.id,
                label: company.name,
              }))}
              className="w-48"
            />
            <Button
              type="button"
              variant="secondary"
              disabled={!linkCompanyId}
              onClick={() => void handleLinkCompany()}
            >
              Vincular
            </Button>
          </div>
        }
      >
        {group.companies.length === 0 ? (
          <CardEmpty>Nenhuma empresa vinculada a este grupo ainda.</CardEmpty>
        ) : (
          group.companies.map((company) => (
            <div key={company.id} className="flex items-center gap-2 py-0.5 font-sans text-xs">
              <button
                type="button"
                className="flex-1 text-left font-semibold text-text hover:text-accent"
                onClick={() => navigate({ to: `/app/companies/${company.id}` })}
              >
                {company.name}
              </button>
              <span className="text-[11px] text-text-muted">
                {company.segment ?? company.sector}
              </span>
              <span>
                {company.openPipelineValue > 0 ? formatCurrencyBRL(company.openPipelineValue) : "—"}
              </span>
              <button
                type="button"
                className="text-[11px] text-danger hover:underline"
                onClick={() => void handleUnlinkCompany(company.id)}
              >
                Remover
              </button>
            </div>
          ))
        )}
      </AccountCard>

      <AccountCard
        title={`Pessoas estratégicas (${group.keyPeople.length})`}
        action={
          <div className="flex items-center gap-2">
            <Select
              aria-label="Selecionar pessoa estratégica"
              value={keyPersonId}
              onValueChange={setKeyPersonId}
              placeholder="Adicionar pessoa…"
              options={linkablePeople.map((person) => ({ value: person.id, label: person.name }))}
              className="w-48"
            />
            <Button
              type="button"
              variant="secondary"
              disabled={!keyPersonId}
              onClick={() => void handleAddKeyPerson()}
            >
              Adicionar
            </Button>
          </div>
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
            <div key={opportunity.id} className="flex items-center gap-2 py-0.5 font-sans text-xs">
              <span className="flex-1 font-semibold text-text">{opportunity.name}</span>
              <span className="text-[11px] text-text-muted">{opportunity.companyName}</span>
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
              <span>{formatCurrencyBRL(Number(opportunity.value))}</span>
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
