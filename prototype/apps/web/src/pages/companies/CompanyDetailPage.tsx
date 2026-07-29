import { type ReactNode, useState } from "react";
import { useNavigate, useParams } from "@tanstack/react-router";
import { Badge, Button, EmptyState, SkeletonStack, Tabs } from "design-system";
import { getActiveScenarioId, type Task } from "mock-data";
import { useToast } from "../../shell/ToastContext";
import { companyIdFromSlug, communicationRoute, formatCurrencyBRL, opportunityRoute } from "../today/format";
import { AccountStrategy } from "./AccountStrategy";
import {
  COMPANIES_REFERENCE_NOW,
  aggregatedStakeholdersFor,
  companyStatusBadge,
  formatLastInteraction,
  openOpportunitiesFor,
  opportunitiesFor,
  pipelineValueFor,
  stageName,
} from "./format";
import { useCompaniesData } from "./useCompaniesData";

function AccountCard({ title, aiMark, children }: { title: string; aiMark?: boolean; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2 rounded-ds border border-border bg-surface px-3.5 py-3">
      <h4 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
        {aiMark ? <span className="mr-1 font-bold text-accent">◆</span> : null}
        {title}
      </h4>
      {children}
    </div>
  );
}

function ListRow({ name, meta }: { name: string; meta?: string }) {
  return (
    <div className="flex items-center gap-2 py-0.5 font-sans text-xs">
      <span className="flex-1 font-semibold text-text">{name}</span>
      {meta ? <span className="text-[11px] text-text-muted">{meta}</span> : null}
    </div>
  );
}

function ClickableRow({ name, meta, onClick }: { name: string; meta?: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex w-full items-center gap-2 py-0.5 text-left font-sans text-xs hover:text-accent">
      <span className="flex-1 font-semibold text-text">{name}</span>
      {meta ? <span className="text-[11px] text-text-muted">{meta}</span> : null}
    </button>
  );
}

function CardEmpty({ children }: { children: ReactNode }) {
  return <p className="font-sans text-xs text-text-muted">{children}</p>;
}

export function CompanyDetailPage() {
  const params = useParams({ strict: false }) as { companySlug?: string };
  const data = useCompaniesData();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const [extraTasks, setExtraTasks] = useState<Task[]>([]);

  const activeScenarioId = getActiveScenarioId();
  const [stateScenarioId, setStateScenarioId] = useState(activeScenarioId);
  if (stateScenarioId !== activeScenarioId) {
    setStateScenarioId(activeScenarioId);
    setExtraTasks([]);
  }

  const companyId = companyIdFromSlug(params.companySlug);
  const company = data.companies.find((candidate) => candidate.id === companyId) ?? null;

  if (data.loading) {
    return (
      <div className="mx-auto flex max-w-[1200px] flex-col gap-3" aria-live="polite" aria-busy="true">
        <SkeletonStack widths={["30%", "70%", "50%"]} />
      </div>
    );
  }

  if (!company) {
    return (
      <div className="mx-auto flex max-w-[1200px] flex-col gap-4 px-6 py-8">
        <EmptyState
          title="Empresa não encontrada"
          description="Esta empresa não existe no cenário de dados atual."
          action={
            <Button variant="secondary" onClick={() => navigate({ to: "/app/companies" })}>
              Voltar para Empresas
            </Button>
          }
        />
      </div>
    );
  }

  const groupName = data.economicGroups.find((group) => group.id === company.economicGroupId)?.name;
  const owner = data.users.find((user) => user.id === company.ownerUserId);
  const statusBadge = companyStatusBadge(company);
  const openOpps = openOpportunitiesFor(company.id, data.opportunities);
  const allOpps = opportunitiesFor(company.id, data.opportunities);
  const pipelineValue = pipelineValueFor(company.id, data.opportunities);
  const keyPeople = data.people.filter((person) => person.companyLinks.some((link) => link.companyId === company.id));
  const stakeholders = aggregatedStakeholdersFor(company.id, data.opportunities);
  const companyTasks = [...data.tasks, ...extraTasks].filter(
    (task) => task.relatedCompanyId === company.id && task.status !== "concluida" && task.status !== "cancelada",
  );
  const companyCommunications = data.communications.filter((communication) => communication.relatedCompanyId === company.id);
  const companyMeetings = data.meetings.filter((meeting) => meeting.companyId === company.id);
  const risks = openOpps.flatMap((opportunity) => opportunity.risks ?? []);

  const activityItems = [
    ...companyCommunications.map((communication) => ({
      date: communication.receivedAt,
      text:
        communication.direction === "inbound"
          ? `${communication.channel === "email" ? "E-mail" : "WhatsApp"} recebido de ${communication.fromLabel}`
          : `${communication.channel === "email" ? "E-mail" : "WhatsApp"} enviado — ${communication.subject ?? communication.preview}`,
    })),
    ...companyMeetings.map((meeting) => ({
      date: meeting.scheduledAt,
      text: `Reunião: ${meeting.title}${meeting.status === "processada" ? " — processada" : ""}`,
    })),
  ].sort((a, b) => b.date.localeCompare(a.date));

  function createTask() {
    if (!company) return;
    const newTask: Task = {
      id: `task-local-360-${company.id}-${extraTasks.length}`,
      title: `Ação — ${company.name}`,
      assigneeUserId: data.currentUserId ?? "user-alvaro",
      priority: "media",
      dueAt: COMPANIES_REFERENCE_NOW.toISOString(),
      status: "aberta",
      relatedCompanyId: company.id,
      origin: "manual",
      createdByUserId: data.currentUserId ?? "user-alvaro",
    };
    setExtraTasks((current) => [...current, newTask]);
    showToast("Tarefa criada.");
  }

  return (
    <div className="mx-auto flex max-w-[1200px] flex-col gap-3.5 px-6 py-8">
      <div className="flex flex-col gap-1 rounded-ds border border-border bg-surface px-4 py-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <h1 className="text-[19px] font-semibold text-text">{company.name}</h1>
            <Badge variant={statusBadge.variant}>{statusBadge.label}</Badge>
          </div>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => showToast("Edição fica fora do escopo deste protótipo.")}>
              Editar
            </Button>
            <Button variant="secondary" onClick={createTask}>
              Criar ação
            </Button>
          </div>
        </div>
        <span className="font-sans text-xs text-text-soft">
          {[groupName ? `Grupo ${groupName}` : null, owner ? `Responsável ${owner.name}` : null, company.segment ?? company.sector]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </div>

      <Tabs
        ariaLabel={`Abas de ${company.name}`}
        items={[
          {
            value: "visao",
            label: "Visão geral",
            content: (
              <div className="flex flex-col gap-3">
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  <AccountCard title="Resumo executivo" aiMark>
                    {company.executiveSummary ? (
                      <p className="font-sans text-xs text-text">{company.executiveSummary}</p>
                    ) : (
                      <CardEmpty>Sem resumo executivo registrado para esta conta ainda.</CardEmpty>
                    )}
                  </AccountCard>
                  <AccountCard title="Situação comercial">
                    <ListRow name="Pipeline aberto" meta={pipelineValue > 0 ? formatCurrencyBRL(pipelineValue) : "—"} />
                    <ListRow name="Oportunidades abertas" meta={String(openOpps.length)} />
                    <ListRow name="Última interação" meta={formatLastInteraction(company.lastInteractionAt)} />
                  </AccountCard>
                  <AccountCard title="Pessoas-chave">
                    {keyPeople.length === 0 ? (
                      <CardEmpty>Nenhuma pessoa cadastrada para esta empresa ainda.</CardEmpty>
                    ) : (
                      keyPeople.slice(0, 4).map((person) => <ListRow key={person.id} name={person.name} meta={person.title} />)
                    )}
                  </AccountCard>
                  <AccountCard title="Próximos passos">
                    {companyTasks.length === 0 && !company.nextAction ? (
                      <CardEmpty>Nenhum próximo passo registrado.</CardEmpty>
                    ) : (
                      <>
                        {company.nextAction ? <ListRow name={company.nextAction} meta="Conta" /> : null}
                        {companyTasks.slice(0, 3).map((task) => (
                          <ListRow key={task.id} name={task.title} meta={task.priority === "alta" ? "Alta prioridade" : undefined} />
                        ))}
                      </>
                    )}
                  </AccountCard>
                  <AccountCard title="Oportunidades">
                    {allOpps.length === 0 ? (
                      <CardEmpty>Nenhuma oportunidade registrada.</CardEmpty>
                    ) : (
                      allOpps.map((opportunity) => (
                        <ClickableRow
                          key={opportunity.id}
                          name={opportunity.name}
                          meta={formatCurrencyBRL(opportunity.value)}
                          onClick={() => navigate({ to: opportunityRoute(opportunity.id) })}
                        />
                      ))
                    )}
                  </AccountCard>
                  <AccountCard title="Riscos">
                    {risks.length === 0 ? (
                      <CardEmpty>Nenhum risco registrado no momento.</CardEmpty>
                    ) : (
                      risks.map((risk, index) => (
                        <div key={index} className="flex items-start gap-1.5 font-sans text-xs text-warning">
                          <span aria-hidden="true">⚠</span>
                          <span>{risk}</span>
                        </div>
                      ))
                    )}
                  </AccountCard>
                </div>

                <AccountStrategy company={company} stakeholders={stakeholders} people={data.people} />
              </div>
            ),
          },
          {
            value: "pessoas",
            label: "Pessoas",
            content:
              keyPeople.length === 0 ? (
                <EmptyState title="Nenhuma pessoa cadastrada" description="Esta empresa ainda não tem contatos vinculados no CMCRM." />
              ) : (
                <AccountCard title="Contatos">
                  {keyPeople.map((person) => (
                    <ListRow key={person.id} name={person.name} meta={person.title} />
                  ))}
                </AccountCard>
              ),
          },
          {
            value: "oportunidades",
            label: "Oportunidades",
            content:
              allOpps.length === 0 ? (
                <EmptyState title="Nenhuma oportunidade" description="Esta empresa ainda não tem oportunidades registradas." />
              ) : (
                <AccountCard title="Oportunidades">
                  {allOpps.map((opportunity) => (
                    <ClickableRow
                      key={opportunity.id}
                      name={opportunity.name}
                      meta={`${stageName(opportunity.stageId)} · ${formatCurrencyBRL(opportunity.value)}`}
                      onClick={() => navigate({ to: opportunityRoute(opportunity.id) })}
                    />
                  ))}
                </AccountCard>
              ),
          },
          {
            value: "atividades",
            label: "Atividades",
            content:
              activityItems.length === 0 ? (
                <EmptyState title="Nenhuma atividade registrada" description="Comunicações e reuniões vinculadas a esta empresa aparecem aqui." />
              ) : (
                <AccountCard title="Linha do tempo">
                  <div className="flex flex-col">
                    {activityItems.map((item, index) => (
                      <div key={index} className="ml-1 flex gap-3 border-l-2 border-border py-1.5 pl-3.5 last:border-transparent">
                        <span className="font-sans text-[10.5px] text-text-muted">{formatLastInteraction(item.date)}</span>
                        <span className="font-sans text-xs text-text">{item.text}</span>
                      </div>
                    ))}
                  </div>
                </AccountCard>
              ),
          },
          {
            value: "comunicacoes",
            label: "Comunicações",
            content:
              companyCommunications.length === 0 ? (
                <EmptyState title="Nenhuma conversa vinculada" description="Comunicações associadas a esta empresa aparecem aqui." />
              ) : (
                <AccountCard title="Conversas vinculadas">
                  {companyCommunications.map((communication) => (
                    <ClickableRow
                      key={communication.id}
                      name={`${communication.fromLabel} · ${communication.channel === "email" ? "E-mail" : "WhatsApp"}`}
                      meta={formatLastInteraction(communication.receivedAt)}
                      onClick={() => navigate({ to: communicationRoute(communication.id) })}
                    />
                  ))}
                </AccountCard>
              ),
          },
          {
            value: "documentos",
            label: "Documentos",
            content: (
              <EmptyState
                title="Nenhum documento vinculado"
                description="Este protótipo não modela uma entidade de Documento — anexos aparecem hoje só dentro das conversas, na aba Comunicações."
              />
            ),
          },
          {
            value: "produtos",
            label: "Produtos",
            content: (
              <EmptyState
                title="Nenhum produto vinculado"
                description="Este protótipo não modela um catálogo de produtos ou base instalada por conta."
              />
            ),
          },
          {
            value: "inteligencia",
            label: "Inteligência",
            content: company.executiveSummary ? (
              <AccountCard title="Inteligência da conta" aiMark>
                <p className="font-sans text-xs text-text">{company.executiveSummary}</p>
              </AccountCard>
            ) : (
              <EmptyState title="Sem inteligência de conta disponível" description="Ainda não há dados suficientes para gerar uma análise desta conta." />
            ),
          },
          {
            value: "historico",
            label: "Histórico",
            content: (
              <EmptyState title="Nenhuma alteração registrada" description="O histórico de alterações de campos desta empresa aparecerá aqui." />
            ),
          },
        ]}
      />
    </div>
  );
}
