import { type ReactNode, useEffect, useState } from "react";
import { useNavigate, useParams } from "@tanstack/react-router";
import { Badge, EmptyState, SkeletonStack, Tabs } from "design-system";
import { getCompany, type CompanyDetailDto } from "../../api/companies.js";
import { listPeople, type PersonListItemDto } from "../../api/people.js";
import { ActivityTimeline } from "../activities/ActivityTimeline.js";
import { DocumentsPanel } from "../documents/DocumentsPanel.js";
import { CreatePersonDialog } from "../people/CreatePersonDialog.js";
import { EditCompanyDialog } from "./EditCompanyDialog.js";
import { companyStatusBadge, formatLastInteraction, segmentLabel } from "./format.js";

function AccountCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2 rounded-ds border border-border bg-surface px-3.5 py-3">
      <h4 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">{title}</h4>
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

function CardEmpty({ children }: { children: ReactNode }) {
  return <p className="font-sans text-xs text-text-muted">{children}</p>;
}

/** Empty state real e honesto para abas cujo módulo ainda não existe nesta fase (doc 10 §2 item 9: nenhuma fase promete o que não construiu). */
function ModuleNotBuiltYet({ moduleLabel, phaseLabel }: { moduleLabel: string; phaseLabel: string }) {
  return <EmptyState title={`${moduleLabel} ainda não existe`} description={`Este módulo entra no Gate F na ${phaseLabel} — nada é fabricado aqui até lá.`} />;
}

/**
 * Empresa 360 (Fase 2, doc 10 §3) — evolução real de `CompanyDetailPage.tsx` do protótipo:
 * mesmas 9 abas (`Tabs`), agora dado real via `GET /companies/:id` + `GET /people?
 * companyId=`. "Visão geral", "Pessoas", "Atividades" (Fase 4) e "Documentos" (Fase 6, real
 * via `DocumentsPanel`) têm dado real — as demais abas dependem de módulos que só existem em
 * fases futuras (Oportunidades: Fase 3, gap conhecido não religado nesta tela — doc 10 §6 v1.6;
 * Comunicações: Fase 5, gap idêntico; Produtos: Fase 8; Inteligência: Fase 10;
 * Histórico/auditoria: Fase 11) — mostram um vazio real e honesto (`ModuleNotBuiltYet`), nunca
 * dado fabricado (doc 08, decisão 37, doc 10 §2 item 9).
 */
export function CompanyDetailPage() {
  const params = useParams({ strict: false }) as { companyId?: string };
  const navigate = useNavigate();
  const [company, setCompany] = useState<CompanyDetailDto | null>(null);
  const [people, setPeople] = useState<PersonListItemDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  const companyId = params.companyId;

  useEffect(() => {
    if (!companyId) return;
    let cancelled = false;
    setLoading(true);
    setNotFound(false);
    Promise.all([getCompany(companyId), listPeople(undefined, companyId)])
      .then(([companyData, peopleData]) => {
        if (cancelled) return;
        setCompany(companyData);
        setPeople(peopleData);
        setLoading(false);
      })
      .catch(() => {
        if (!cancelled) {
          setNotFound(true);
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [companyId]);

  if (loading) {
    return (
      <div className="flex flex-col gap-3 px-6 py-8" aria-live="polite" aria-busy="true">
        <SkeletonStack widths={["30%", "70%", "50%"]} />
      </div>
    );
  }

  if (notFound || !company) {
    return (
      <div className="flex flex-col gap-4 px-6 py-8">
        <EmptyState title="Empresa não encontrada" description="Esta empresa não existe ou você não tem acesso a ela." />
      </div>
    );
  }

  const statusBadge = companyStatusBadge(company);

  return (
    <div className="flex flex-col gap-3.5 px-6 py-8">
      <div className="flex flex-col gap-1 rounded-ds border border-border bg-surface px-4 py-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <h1 className="text-[19px] font-semibold text-text">{company.name}</h1>
            <Badge variant={statusBadge.variant}>{statusBadge.label}</Badge>
          </div>
          <div className="flex gap-2">
            <EditCompanyDialog company={company} onUpdated={setCompany} />
          </div>
        </div>
        <span className="font-sans text-xs text-text-soft">
          {[company.ownerName ? `Responsável ${company.ownerName}` : null, segmentLabel(company)].filter(Boolean).join(" · ")}
        </span>
      </div>

      <Tabs
        ariaLabel={`Abas de ${company.name}`}
        items={[
          {
            value: "visao",
            label: "Visão geral",
            content: (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <AccountCard title="Dados da empresa">
                  <ListRow name="CNPJ" meta={company.taxId ?? "—"} />
                  <ListRow name="Domínio" meta={company.domain ?? "—"} />
                  <ListRow name="Origem" meta={company.origin ?? "—"} />
                  <ListRow name="Última interação" meta={formatLastInteraction(company.lastInteractionAt)} />
                  {company.economicGroupName ? (
                    <div className="flex items-center gap-2 py-0.5 font-sans text-xs">
                      <span className="flex-1 font-semibold text-text">Grupo econômico</span>
                      <button type="button" className="text-[11px] text-accent hover:underline" onClick={() => navigate({ to: `/app/groups/${company.economicGroupId}` })}>
                        {company.economicGroupName}
                      </button>
                    </div>
                  ) : (
                    <ListRow name="Grupo econômico" meta="—" />
                  )}
                </AccountCard>
                <AccountCard title="Pessoas-chave">
                  {people.length === 0 ? (
                    <CardEmpty>Nenhuma pessoa cadastrada para esta empresa ainda.</CardEmpty>
                  ) : (
                    people.slice(0, 4).map((person) => <ListRow key={person.id} name={person.name} meta={person.title ?? undefined} />)
                  )}
                </AccountCard>
                <AccountCard title="Próximos passos">
                  {company.nextAction ? <ListRow name={company.nextAction} meta="Empresa" /> : <CardEmpty>Nenhum próximo passo registrado.</CardEmpty>}
                </AccountCard>
                <AccountCard title="Oportunidades">
                  <CardEmpty>Módulo `opportunities` ainda não existe (Fase 3).</CardEmpty>
                </AccountCard>
              </div>
            ),
          },
          {
            value: "pessoas",
            label: "Pessoas",
            content: (
              <div className="flex flex-col gap-3">
                <div className="flex justify-end">
                  <CreatePersonDialog companyId={company.id} onCreated={(person) => setPeople((current) => [person, ...current])} />
                </div>
                {people.length === 0 ? (
                  <EmptyState title="Nenhuma pessoa cadastrada" description="Esta empresa ainda não tem contatos vinculados no CMCRM." />
                ) : (
                  <AccountCard title="Contatos">
                    {people.map((person) => (
                      <button
                        key={person.id}
                        type="button"
                        className="flex w-full items-center gap-2 py-0.5 text-left hover:text-accent"
                        onClick={() => void navigate({ to: `/app/people/${person.id}` })}
                      >
                        <ListRow name={person.name} meta={person.title ?? undefined} />
                      </button>
                    ))}
                  </AccountCard>
                )}
              </div>
            ),
          },
          { value: "oportunidades", label: "Oportunidades", content: <ModuleNotBuiltYet moduleLabel="Oportunidades" phaseLabel="Fase 3" /> },
          { value: "atividades", label: "Atividades", content: <ActivityTimeline companyId={company.id} /> },
          { value: "comunicacoes", label: "Comunicações", content: <ModuleNotBuiltYet moduleLabel="Comunicações" phaseLabel="Fase 5" /> },
          { value: "documentos", label: "Documentos", content: <DocumentsPanel companyId={company.id} /> },
          { value: "produtos", label: "Produtos", content: <ModuleNotBuiltYet moduleLabel="Produtos" phaseLabel="Fase 8" /> },
          { value: "inteligencia", label: "Inteligência", content: <ModuleNotBuiltYet moduleLabel="Inteligência de conta (IA)" phaseLabel="Fase 10" /> },
          { value: "historico", label: "Histórico", content: <ModuleNotBuiltYet moduleLabel="Trilha de auditoria" phaseLabel="Fase 11" /> },
        ]}
      />
    </div>
  );
}
