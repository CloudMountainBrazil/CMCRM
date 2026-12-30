import { FotoDoCadastro } from "../../shared/FotoDoCadastro.js";
import { InlineError } from "../../shared/InlineError.js";
import { EscritaDaFicha, podeEscreverNaEmpresa, usePodeEscrever } from "../../shared/permissao.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate, useParams } from "@tanstack/react-router";
import { Tabs as RadixTabs } from "radix-ui";
import {
  Activity,
  ChevronRight,
  FileText,
  History,
  LayoutDashboard,
  MessageSquare,
  Network,
  Package,
  Sparkles,
  Target,
  Users,
} from "lucide-react";
import { CardEditButton } from "./ui.js";
import { useEscritaBloqueada } from "../../shared/licenca.js";
import {
  HISTORICO_RESTRITO_DESCRICAO,
  HISTORICO_RESTRITO_TITULO,
  entradaDoHistorico,
} from "../../shared/historicoDeAuditoria.js";
import { type AuditLogEntryDto, listAuditLog } from "../../api/audit.js";
import { getCompany, updateCompany, type CompanyDetailDto } from "../../api/companies.js";
import {
  ArchiveConfirmDialog,
  ArchivedBadge,
  useArchiveAction,
} from "../../shared/ArchiveAction.js";
import { useShellData } from "../../shell/useSession.js";
import { ApiError } from "../../api/client.js";
import {
  type CommunicationDto,
  type CommunicationStatus,
  listCommunications,
} from "../../api/communications.js";
import { listOpportunities, type OpportunityListItemDto } from "../../api/opportunities.js";
import { listPeople, type PersonListItemDto } from "../../api/people.js";
import { ActivityTimeline } from "../activities/ActivityTimeline.js";
import { DocumentsPanel } from "../documents/DocumentsPanel.js";
import { formatCurrencyBRL, opportunityValueNumber } from "../opportunities/format.js";
import { CreatePersonDialog } from "../people/CreatePersonDialog.js";
import {
  AccountIntelligencePanel,
  describeGeneration,
  HealthScoreCard,
  HEALTH_TONE,
  PurchasingPowerCard,
  ShareOfWalletCard,
  useAccountIntelligencePanelData,
  type AccountIntelligencePanelData,
} from "./AccountIntelligencePanel.js";
import { CompanyEnrichmentCard } from "./CompanyEnrichmentCard.js";
import { CompanyHierarchyTab } from "./CompanyHierarchyTab.js";
import { CompanyPeopleTable } from "./CompanyPeopleTable.js";
import { CompanyProductsPanel } from "./CompanyProductsPanel.js";
import { EditCompanyDialog } from "./EditCompanyDialog.js";
import { companyStatusBadge, formatLastInteraction, segmentLabel } from "./format.js";
import { formatEventTimestamp } from "../../shared/datetime.js";
import { AccountCard, CardEmpty, ListRow } from "../../shared/DetailCard.js";
import { CustomFieldsDetailSection } from "../../shared/CustomFieldsSection.js";

/*
 * Fecho da pasta Empresas (doc VOCABULARIO-DE-CLASSES.md): classes Tailwind inline, sem o
 * pacote `design-system`. `Badge`/`EmptyState`/`SkeletonStack`/`Tabs` duplicam a mesma
 * anatomia já usada em `pages/admin/ui.tsx`; o cabeçalho de página vai inline, mesma técnica
 * de `OpportunityDetailPage.tsx` ("único uso nesta página").
 */

/** Variante do selo local — o mesmo conjunto que `companyStatusBadge` de `format.ts` devolve. */
export type BadgeVariant = "success" | "warning" | "inactive";

const badgeToneClasses: Record<BadgeVariant, string> = {
  success: "bg-success-bg text-success",
  warning: "bg-warning-bg text-warning",
  inactive: "bg-inactive-bg text-inactive",
};

const badgeDotClasses: Record<BadgeVariant, string> = {
  success: "bg-success",
  warning: "bg-warning",
  inactive: "bg-inactive",
};

/** Selo — mesma anatomia (ponto + rótulo) do `Badge` do pacote compartilhado, sem o import. */
function Badge({ variant, children }: { variant: BadgeVariant; children: ReactNode }) {
  return (
    <span
      className={`inline-flex h-[22px] items-center gap-1.5 rounded-full px-2.5 font-sans text-xs font-semibold ${badgeToneClasses[variant]}`}
    >
      <span className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${badgeDotClasses[variant]}`} />
      {children}
    </span>
  );
}

/** Vazio de rota — porta de `EmptyState.tsx`, sem o import. */
function EmptyState({ title, description }: { title: string; description: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-border bg-surface px-6 py-8 text-center">
      <h4 className="text-xs font-semibold text-text">{title}</h4>
      <p className="max-w-[52ch] type-aux text-text-soft">{description}</p>
    </div>
  );
}

/** Esqueleto de carregamento — porta de `Skeleton.tsx` (`SkeletonStack`), sem o import. */
function SkeletonStack({ widths }: { widths: string[] }) {
  return (
    <div className="flex max-w-[420px] flex-col gap-2.5" aria-live="polite" aria-busy="true">
      {widths.map((width, index) => (
        <div key={index} className="skeleton-line" style={{ width }} />
      ))}
    </div>
  );
}

/**
 * Item C3 do roadmap (Fase 1, decisão do dono 24/09/2026 — "Essas informações precisam estar
 * no perfil do cliente. Não adianta ter e não mostrar"): os mesmos 3 cards da aba Inteligência
 * (`ShareOfWalletCard`, `PurchasingPowerCard`, `HealthScoreCard`, importados de
 * `AccountIntelligencePanel.tsx`), alimentados pelo `intelligence` que `CompanyDetailPage`
 * já busca com `useAccountIntelligencePanelData` — nenhuma segunda chamada a
 * `getAccountIntelligencePanel` aqui. Extraído num subcomponente próprio (mesma técnica da
 * Fase 2.5 de `AccountIntelligencePanel.tsx`) só para não empurrar a complexidade cognitiva de
 * `CompanyDetailPage` para cima do limite — não busca nada por conta própria.
 */
/** Exportado so para o teste cobrir o estado "sem analise" sem montar a pagina inteira. */
export function CompanyIntelligenceOverview({
  intelligence,
  onOpenIntelligenceTab,
}: {
  intelligence: AccountIntelligencePanelData;
  onOpenIntelligenceTab: () => void;
}) {
  if (intelligence.loading) {
    return (
      <div className="md:col-span-2 flex flex-col gap-3">
        <h3 className="type-card-title text-text">Inteligência da conta</h3>
        <SkeletonStack widths={["30%", "70%", "50%"]} />
      </div>
    );
  }
  if (intelligence.error || !intelligence.panel) {
    return (
      <div className="md:col-span-2 flex flex-col gap-3">
        <h3 className="type-card-title text-text">Inteligência da conta</h3>
        <InlineError
          message={intelligence.error ?? "Não foi possível carregar os dados desta conta."}
          variant="banner"
        />
      </div>
    );
  }

  const { panel } = intelligence;
  const { generated, cache, facts } = panel;

  return (
    <div className="md:col-span-2 flex flex-col gap-3">
      <h3 className="type-card-title text-text">Inteligência da conta</h3>
      {generated ? (
        <p className="font-sans type-aux text-text-muted">{describeGeneration(generated)}</p>
      ) : panel.aiUnavailableReason ? (
        <p className="type-body text-text-soft">{panel.aiUnavailableReason}</p>
      ) : (
        <p className="rounded-lg border border-border bg-warning-bg px-3.5 py-2.5 type-body text-text">
          Sem análise ainda — gere a análise de IA na{" "}
          <button
            type="button"
            className="font-semibold text-accent hover:underline"
            onClick={onOpenIntelligenceTab}
          >
            aba Inteligência
          </button>{" "}
          para ver Share of Wallet e poder de compra desta conta.
        </p>
      )}
      {generated && cache.isStale && cache.staleLabel ? (
        <p className="font-sans type-aux text-warning">{cache.staleLabel}</p>
      ) : null}
      <div
        className={generated ? "grid grid-cols-1 gap-3 lg:grid-cols-3" : "grid grid-cols-1 gap-3"}
      >
        {generated ? (
          <>
            <ShareOfWalletCard sections={generated.sections} />
            <PurchasingPowerCard sections={generated.sections} />
          </>
        ) : null}
        <HealthScoreCard facts={facts} tone={HEALTH_TONE[facts.health.severity]} />
      </div>
    </div>
  );
}

interface TabItem {
  value: string;
  label: string;
  content: ReactNode;
  icon?: ReactNode;
}

/**
 * Abas — porta de `Tabs.tsx` do pacote compartilhado, só o que esta página usa (`items`, não
 * controlado); mesma técnica já usada em `pages/admin/ui.tsx`, sem a camada de animação
 * (`motion/react`, que não é dependência direta de `apps/web`).
 */
/**
 * `value`/`onValueChange` opcionais (item C3 do roadmap, Fase 1): a Visão geral precisa de um
 * jeito de levar quem está lendo até a aba Inteligência (estado "sem análise ainda"). Único
 * call site deste componente é `CompanyDetailPage` abaixo, que agora controla a aba ativa;
 * sem os dois props a aba volta ao estado não controlado de antes (primeiro item).
 */
function Tabs({
  items,
  ariaLabel,
  value,
  onValueChange,
}: {
  items: TabItem[];
  ariaLabel: string;
  value?: string;
  onValueChange?: (value: string) => void;
}) {
  const [uncontrolledActive, setUncontrolledActive] = useState<string | undefined>(
    () => items[0]?.value,
  );
  const active = value ?? uncontrolledActive;
  const setActive = onValueChange ?? setUncontrolledActive;
  const listRef = useRef<HTMLDivElement>(null);
  const [hasMoreTabs, setHasMoreTabs] = useState(false);

  /**
   * A faixa corta em telas estreitas (375px) sem indicio de que ha mais abas a direita —
   * achado da revisao de UX. A mascara so aparece quando sobra conteudo rolavel a direita;
   * some ao chegar no fim, para nao sugerir rolagem que nao existe.
   */
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const updateMask = () => {
      const hasOverflow = el.scrollWidth > el.clientWidth;
      const atEnd = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1;
      setHasMoreTabs(hasOverflow && !atEnd);
    };
    updateMask();
    el.addEventListener("scroll", updateMask);
    const observer = new ResizeObserver(updateMask);
    observer.observe(el);
    return () => {
      el.removeEventListener("scroll", updateMask);
      observer.disconnect();
    };
  }, [items]);

  return (
    <RadixTabs.Root value={active} onValueChange={setActive}>
      <RadixTabs.List
        ref={listRef}
        aria-label={ariaLabel}
        className={`flex flex-shrink-0 gap-1 overflow-x-auto rounded-full bg-mist p-1 ${hasMoreTabs ? "[mask-image:linear-gradient(to_right,black_calc(100%-24px),transparent)]" : ""}`}
      >
        {items.map((item) => (
          <RadixTabs.Trigger
            key={item.value}
            value={item.value}
            className="relative flex flex-shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 type-button-sm text-text-soft [&_svg]:h-3.5 [&_svg]:w-3.5 [&_svg]:flex-shrink-0 hover:text-text data-[state=active]:bg-accent data-[state=active]:font-semibold data-[state=active]:text-accent-contrast"
          >
            <span aria-hidden="true">{item.icon}</span>
            <span>{item.label}</span>
          </RadixTabs.Trigger>
        ))}
      </RadixTabs.List>
      {items.map((item) => (
        <RadixTabs.Content
          key={item.value}
          value={item.value}
          className="pt-4 font-sans type-aux text-text"
        >
          {item.content}
        </RadixTabs.Content>
      ))}
    </RadixTabs.Root>
  );
}

const COMMUNICATION_STATUS_LABEL: Record<CommunicationStatus, string> = {
  aguardando_humano: "Aguardando humano",
  em_atendimento: "Em atendimento",
  resolvida: "Resolvida",
};

const COMMUNICATION_STATUS_VARIANT: Record<CommunicationStatus, BadgeVariant> = {
  aguardando_humano: "warning",
  em_atendimento: "success",
  resolvida: "inactive",
};

/**
 * Empresa 360 (Fase 2, doc 10 §3) — evolução real de `CompanyDetailPage.tsx` do protótipo:
 * mesmas 9 abas (`Tabs`), agora dado real via `GET /companies/:id` + `GET /people?
 * companyId=`. "Visão geral", "Pessoas", "Atividades" (Fase 4) e "Documentos" (Fase 6, real
 * via `DocumentsPanel`) tinham dado real desde as fases originais.
 *
 * doc 12 Fase 4 (auditoria de fidelidade): "Oportunidades"/"Comunicações"/"Histórico"
 * mostravam `ModuleNotBuiltYet` apontando para fases do Gate F que JÁ tinham fechado havia
 * muito tempo (Fase 3, Fase 5, Fase 11) — o texto nunca foi atualizado quando os módulos
 * ficaram reais, achado idêntico ao já registrado para o card "Oportunidades" da Visão
 * Geral (Fase 1 deste plano). As três agora religam para `listOpportunities`/
 * `listCommunications` (ambos já retornavam `companyId`/`companyName`, só faltava o filtro
 * de servidor) e `listAuditLog` (Fase 11 do Gate F, restrito a `org_admin` por decisão
 * original — perfis sem essa permissão veem um aviso, não um erro).
 *
 * "Produtos" ganhou dado real na F3 do programa CMCRM (`CompanyProductsPanel`) — vínculo
 * direto produto↔empresa, puro registro/histórico de relacionamento, nunca promove a Proposta
 * (proposta sempre nasce de uma oportunidade, ver a aba "Produtos" da Oportunidade 360).
 * "Inteligência" religou para `AccountIntelligencePanel` real (doc 12 §3 Fase 16) — mapa de
 * influência/SOW/poder de compra sintetizados por IA a partir de contato real (Econodata) +
 * histórico real do CRM.
 */
/** Extraída da função do componente — mantém a complexidade cognitiva de `CompanyDetailPage` sob o limite do lint (doc 18 §2.5, mesmo critério já aplicado a outras extrações desta fase). */
function DesarquivarCompanyButton({
  company,
  isOrgAdmin,
  onRequest,
}: {
  company: CompanyDetailDto;
  isOrgAdmin: boolean;
  onRequest: () => void;
}) {
  const escrita = useEscritaBloqueada();
  if (!company.archivedAt || !isOrgAdmin) return null;
  return (
    <button
      type="button"
      onClick={onRequest}
      disabled={escrita.desabilitado}
      title={escrita.dica}
      className="inline-flex items-center gap-1.5 rounded-lg border border-border-strong bg-surface px-3 py-1.5 type-button text-text hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-45"
    >
      Desarquivar
    </button>
  );
}

/** Aba "Histórico" da empresa — só montada para quem pode ler a trilha (CRM-AUD). */
function HistoricoDaEmpresa({
  auditForbidden,
  auditEntries,
}: {
  auditForbidden: boolean;
  auditEntries: AuditLogEntryDto[];
}) {
  if (auditForbidden) {
    return (
      <EmptyState title={HISTORICO_RESTRITO_TITULO} description={HISTORICO_RESTRITO_DESCRICAO} />
    );
  }
  if (auditEntries.length === 0) {
    return (
      <EmptyState
        title="Nenhuma alteração registrada"
        description="O histórico de criação/edição desta empresa aparecerá aqui."
      />
    );
  }
  return (
    <AccountCard title="Histórico de alterações">
      {auditEntries.map((entry) => {
        const { acao, summary, title } = entradaDoHistorico(entry);
        return (
          <div
            key={entry.id}
            className="flex flex-col gap-0.5 border-b border-border py-1.5 last:border-0"
            title={title}
          >
            <div className="flex items-center gap-2 font-sans type-aux text-text-muted">
              <span>{formatEventTimestamp(entry.createdAt)}</span>
              <span>·</span>
              <span>{entry.actorUserName ?? "Sistema"}</span>
              <span>·</span>
              <span>{acao}</span>
            </div>
            <span className="font-sans type-aux text-text">{summary}</span>
          </div>
        );
      })}
    </AccountCard>
  );
}

/**
 * CRM-AUD: `GET /audit-log` é restrito a `org_admin` (Fase 11 do Gate F). A tela não pede o que o
 * perfil não pode ver — antes pedia sempre e o Executivo levava 403 (um erro de console por
 * carga). Buscado à parte do resto da página; sem a permissão, a aba "Histórico" nem existe.
 */
function useTrilhaDaEmpresa(companyId: string | undefined, generation: number, podeVer: boolean) {
  const [auditEntries, setAuditEntries] = useState<AuditLogEntryDto[]>([]);
  const [auditForbidden, setAuditForbidden] = useState(false);
  useEffect(() => {
    if (!companyId || !podeVer) return;
    let cancelled = false;
    listAuditLog({ entityTable: "companies", entityId: companyId })
      .then((page) => {
        if (!cancelled) setAuditEntries(page.items);
      })
      .catch((err) => {
        if (!cancelled && err instanceof ApiError && err.status === 403) setAuditForbidden(true);
      });
    return () => {
      cancelled = true;
    };
  }, [companyId, generation, podeVer]);
  return { auditEntries, auditForbidden };
}

export function CompanyDetailPage() {
  const params = useParams({ strict: false }) as { companyId?: string };
  const navigate = useNavigate();
  const [company, setCompany] = useState<CompanyDetailDto | null>(null);
  /** F03 (doc 21): "Cadastrar CNPJ", no card de enriquecimento, abre este mesmo diálogo. */
  const [editandoEmpresa, setEditandoEmpresa] = useState(false);
  /** Feedback 12/10: qual campo o lapis do card pediu foco; undefined = abertura normal. */
  const [editCompanyFocus, setEditCompanyFocus] = useState<"nextAction" | undefined>(undefined);
  const [people, setPeople] = useState<PersonListItemDto[]>([]);
  const [opportunities, setOpportunities] = useState<OpportunityListItemDto[]>([]);
  const [communications, setCommunications] = useState<CommunicationDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  /** Fase 8 do doc 19: falhar ao ler não é o mesmo que não existir. */
  const [erroDeCarregamento, setErroDeCarregamento] = useState<string | null>(null);
  /**
   * Fase 4 do doc 14: o enriquecimento altera colunas da própria empresa (razão social, CNAE,
   * situação cadastral, headcount) e cria contatos novos. Sem um gatilho de recarga, a ficha
   * continuaria mostrando o estado anterior até o usuário navegar para fora e voltar. Mesmo
   * padrão de `generation` já usado em `CompaniesPage`.
   */
  const [generation, setGeneration] = useState(0);
  const reload = useCallback(() => setGeneration((current) => current + 1), []);

  /**
   * Item C3 do roadmap (Fase 1): a aba ativa precisa ser controlada de fora para o card "sem
   * análise ainda" da Visão geral conseguir levar quem está lendo até a aba Inteligência.
   */
  const [activeTab, setActiveTab] = useState("visao");
  /** D-ARQUIVAR (decisão do dono, 09/11/2026) — selo + desarquivar na ficha aberta por link direto. */
  const archiveAction = useArchiveAction(updateCompany);
  const usuarioDaSessao = useShellData().user;
  const isOrgAdmin = usuarioDaSessao?.role === "org_admin";
  // CRM-AUD2: editar a empresa exige `business.write`.
  const podeEscrever = usePodeEscrever();

  const companyId = params.companyId;

  /**
   * Item C3 do roadmap (Fase 1): a Visão geral mostra SOW, poder de compra e saúde da conta
   * (decisão do dono, 24/09/2026 — "Essas informações precisam estar no perfil do cliente. Não
   * adianta ter e não mostrar") chamando o MESMO hook que a aba Inteligência usa
   * (`useAccountIntelligencePanelData`, extraído de `AccountIntelligencePanel.tsx`) — não existe
   * uma segunda implementação da busca a `getAccountIntelligencePanel`. Chamado aqui, antes dos
   * `return` condicionais de carregamento/erro/não encontrada abaixo, porque hooks não podem
   * vir depois de um `return` — por isso usa `companyId` (parâmetro da rota, sempre presente
   * quando esta página monta) em vez de `company?.id` (que só existe depois do fetch de
   * `getCompany`).
   */
  const intelligence = useAccountIntelligencePanelData(companyId ?? "");

  /**
   * Fase 2.5 (doc 18 §2.5 item 2): justificado como exceção ao `useAsyncData` (mesmo padrão
   * de `OpportunityDetailPage.tsx`) — popula 6 estados a partir de DUAS chamadas paralelas
   * (empresa/pessoas/oportunidades/comunicações + audit log à parte, com fallback próprio de
   * 403). `useAsyncData` devolve um único `data`; não há ganho real em encaixar isso à força.
   */
  useEffect(() => {
    if (!companyId) return;
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- justificado acima: carga de 6 estados via 2 fetches paralelos, não um caso simples de `useAsyncData`.
    setLoading(true);
    setNotFound(false);
    Promise.all([
      getCompany(companyId),
      listPeople(undefined, companyId),
      listOpportunities(undefined, companyId),
      listCommunications({ companyId }),
    ])
      .then(([companyData, peopleData, opportunityData, communicationData]) => {
        if (cancelled) return;
        setCompany(companyData);
        setPeople(peopleData);
        setOpportunities(opportunityData);
        setCommunications(communicationData);
        setLoading(false);
      })
      .catch((erro: unknown) => {
        if (cancelled) return;
        /*
         * Fase 8 do doc 19: 404 significa "esta empresa não existe"; 500, 403 e queda de rede
         * significam "não deu para saber". Traduzir os três como "não encontrada" fazia a tela
         * afirmar algo sobre o dado que ela não conseguiu ler.
         */
        if (erro instanceof ApiError && erro.status === 404) setNotFound(true);
        else setErroDeCarregamento(mensagemDeCarregamento(erro, "esta empresa"));
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [companyId, generation]);

  const { auditEntries, auditForbidden } = useTrilhaDaEmpresa(companyId, generation, isOrgAdmin);

  if (loading) {
    return (
      <div
        className="flex flex-col gap-3 px-4 py-6 lg:px-6 lg:py-8"
        aria-live="polite"
        aria-busy="true"
      >
        <SkeletonStack widths={["30%", "70%", "50%"]} />
      </div>
    );
  }

  if (erroDeCarregamento) {
    return (
      <div className="flex flex-col gap-4 px-4 py-6 lg:px-6 lg:py-8">
        <InlineError message={erroDeCarregamento} variant="banner" />
      </div>
    );
  }

  if (notFound || !company) {
    return (
      <div className="flex flex-col gap-4 px-4 py-6 lg:px-6 lg:py-8">
        <EmptyState
          title="Empresa não encontrada"
          description="Esta empresa não existe ou você não tem acesso a ela."
        />
      </div>
    );
  }

  const statusBadge = companyStatusBadge(company);
  const linhaDeContexto = [
    company.ownerName ? `Responsável ${company.ownerName}` : null,
    segmentLabel(company),
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    // CRM-L12b: empresa que o viewer só lê (sem dono, Executivo) não oferece nenhuma escrita.
    <EscritaDaFicha permitida={podeEscreverNaEmpresa(usuarioDaSessao, company)}>
      <div className="flex flex-col gap-3.5 px-4 py-6 lg:px-6 lg:py-8">
        <header className="flex flex-wrap items-start justify-between gap-4 rounded-lg border border-border bg-surface px-4 py-3.5 shadow-sm">
          <FotoDoCadastro tipo="company" id={company.id} nome={company.name} />
          <div className="min-w-0 flex-1">
            <div className="type-eyebrow text-text-muted">Empresa</div>
            <h2 className="type-page-title text-text">{company.name}</h2>
            <p className="mt-0.5 type-body text-text-soft">
              <span className="flex flex-wrap items-center gap-2">
                <Badge variant={statusBadge.variant}>{statusBadge.label}</Badge>
                <ArchivedBadge archivedAt={company.archivedAt} />
                <span>{linhaDeContexto}</span>
              </span>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <DesarquivarCompanyButton
              company={company}
              isOrgAdmin={isOrgAdmin}
              onRequest={() => archiveAction.request(company.id, company.name, "unarchive")}
            />
            {podeEscrever && podeEscreverNaEmpresa(usuarioDaSessao, company) ? (
              <EditCompanyDialog
                company={company}
                onUpdated={(atualizada) => {
                  // CRM-L9: CNPJ apagado ou trocado muda o que a ficha lê (dados da Receita, sócios,
                  // pessoas candidatas). Refaz as consultas da página; o card de enriquecimento
                  // remonta no recarregamento e busca o dele de novo.
                  if ((atualizada.taxId ?? null) !== (company.taxId ?? null)) reload();
                  setCompany(atualizada);
                }}
                open={editandoEmpresa}
                onOpenChange={(next) => {
                  setEditandoEmpresa(next);
                  if (!next) setEditCompanyFocus(undefined);
                }}
                initialFocus={editCompanyFocus}
              />
            ) : null}
          </div>
        </header>

        <Tabs
          ariaLabel={`Abas de ${company.name}`}
          value={activeTab}
          onValueChange={setActiveTab}
          items={[
            {
              value: "visao",
              label: "Visão geral",
              icon: <LayoutDashboard />,
              content: (
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  <AccountCard
                    title="Dados da empresa"
                    action={
                      <CardEditButton
                        label="Editar dados da empresa"
                        onClick={() => setEditandoEmpresa(true)}
                      />
                    }
                  >
                    <ListRow name="CNPJ" meta={company.taxId ?? "—"} />
                    <ListRow name="Domínio" meta={company.domain ?? "—"} />
                    <ListRow name="Origem" meta={company.origin ?? "—"} />
                    <ListRow
                      name="Responsável"
                      meta={
                        company.ownerName ??
                        (company.ownerUserId ? "Responsável não identificado" : "Sem responsável")
                      }
                    />
                    <ListRow
                      name="Última interação"
                      meta={formatLastInteraction(company.lastInteractionAt)}
                    />
                    {company.economicGroupName ? (
                      <div className="flex items-center gap-2 py-0.5 font-sans type-aux">
                        <span className="flex-1 font-semibold text-text">Grupo econômico</span>
                        <button
                          type="button"
                          className="-my-1 inline-block py-1 text-xs text-accent hover:underline"
                          onClick={() => navigate({ to: `/app/groups/${company.economicGroupId}` })}
                        >
                          {company.economicGroupName}
                        </button>
                      </div>
                    ) : (
                      <ListRow name="Grupo econômico" meta="—" />
                    )}
                  </AccountCard>
                  <AccountCard title="Campos personalizados">
                    <CustomFieldsDetailSection entityType="company" entityId={company.id} />
                  </AccountCard>
                  <AccountCard
                    title="Pessoas-chave"
                    action={
                      <CreatePersonDialog
                        companyId={company.id}
                        triggerLabel="+ Adicionar"
                        onCreated={(person) => setPeople((current) => [person, ...current])}
                      />
                    }
                  >
                    {people.length === 0 ? (
                      <CardEmpty>Nenhuma pessoa cadastrada para esta empresa ainda.</CardEmpty>
                    ) : (
                      people
                        .slice(0, 4)
                        .map((person) => (
                          <ListRow
                            key={person.id}
                            name={person.name}
                            meta={person.title ?? undefined}
                          />
                        ))
                    )}
                  </AccountCard>
                  {/**
                   * Fase 4 do doc 14 (escopo 4 / D08) — **card próprio** de dados enriquecidos.
                   *
                   * Ocupa as duas colunas do grid porque cada linha carrega valor + fonte + origem
                   * dentro da fonte + data: espremido em meia largura, o rodapé de proveniência
                   * quebra em três linhas e a lista fica ilegível.
                   *
                   * Fica DEPOIS de "Pessoas-chave", e não logo após "Dados da empresa", por um
                   * motivo de layout que só apareceu na captura: um card de largura dupla no meio
                   * de uma grade de 2 colunas empurra o card seguinte para a linha de baixo e deixa
                   * um buraco visível ao lado do primeiro. Nesta posição a grade fecha certinho —
                   * identidade e pessoas na primeira linha, enriquecimento na segunda.
                   */}
                  <div className="md:col-span-2">
                    <CompanyEnrichmentCard
                      company={company}
                      onCompanyChanged={reload}
                      onCadastrarCnpj={() => setEditandoEmpresa(true)}
                    />
                  </div>
                  {/** Item C3 do roadmap — ver `CompanyIntelligenceOverview` acima. */}
                  <CompanyIntelligenceOverview
                    intelligence={intelligence}
                    onOpenIntelligenceTab={() => setActiveTab("inteligencia")}
                  />
                  <AccountCard
                    title="Próximos passos"
                    action={
                      <CardEditButton
                        label="Editar próximos passos"
                        onClick={() => {
                          setEditCompanyFocus("nextAction");
                          setEditandoEmpresa(true);
                        }}
                      />
                    }
                  >
                    {company.nextAction ? (
                      <ListRow name={company.nextAction} meta="Empresa" />
                    ) : (
                      <CardEmpty>Nenhum próximo passo registrado.</CardEmpty>
                    )}
                  </AccountCard>
                  <AccountCard title="Oportunidades">
                    {opportunities.length === 0 ? (
                      <CardEmpty>Nenhuma oportunidade registrada.</CardEmpty>
                    ) : (
                      opportunities.slice(0, 4).map((opportunity) => (
                        <button
                          key={opportunity.id}
                          type="button"
                          className="-mx-1 flex w-full items-center gap-2 rounded px-1 py-0.5 text-left transition-colors hover:bg-mist"
                          onClick={() =>
                            void navigate({ to: `/app/opportunities/${opportunity.id}` })
                          }
                        >
                          <ListRow
                            name={opportunity.name}
                            meta={formatCurrencyBRL(
                              opportunityValueNumber(opportunity),
                              opportunity.currency,
                            )}
                          />
                          <ChevronRight
                            aria-hidden
                            className="ml-auto h-3.5 w-3.5 shrink-0 text-text-muted"
                          />
                        </button>
                      ))
                    )}
                  </AccountCard>
                </div>
              ),
            },
            {
              value: "pessoas",
              label: "Pessoas",
              icon: <Users />,
              content: (
                <div className="flex flex-col gap-3">
                  <div className="flex justify-end">
                    <CreatePersonDialog
                      companyId={company.id}
                      onCreated={(person) => setPeople((current) => [person, ...current])}
                    />
                  </div>
                  {people.length === 0 ? (
                    <EmptyState
                      title="Nenhuma pessoa cadastrada"
                      description="Esta empresa ainda não tem contatos vinculados."
                    />
                  ) : (
                    /**
                     * Fase 4 do doc 14 (escopo 5): esta aba mostrava **só nome e cargo**,
                     * descartando e-mail, telefone, departamento e influência que já vinham da
                     * API — e ignorando por completo os campos novos (postura, força de relação,
                     * nível de decisão, LinkedIn).
                     */
                    <CompanyPeopleTable
                      people={people}
                      onOpen={(personId) => void navigate({ to: `/app/people/${personId}` })}
                    />
                  )}
                </div>
              ),
            },
            {
              value: "oportunidades",
              label: "Oportunidades",
              icon: <Target />,
              content:
                opportunities.length === 0 ? (
                  <EmptyState
                    title="Nenhuma oportunidade"
                    description="Esta empresa ainda não tem oportunidades registradas."
                  />
                ) : (
                  <AccountCard title="Oportunidades">
                    {opportunities.map((opportunity) => (
                      <button
                        key={opportunity.id}
                        type="button"
                        className="-mx-1 flex w-full items-center gap-2 rounded px-1 py-0.5 text-left transition-colors hover:bg-mist"
                        onClick={() =>
                          void navigate({ to: `/app/opportunities/${opportunity.id}` })
                        }
                      >
                        <ListRow
                          name={opportunity.name}
                          meta={`${opportunity.stageName} · ${formatCurrencyBRL(opportunityValueNumber(opportunity), opportunity.currency)}`}
                        />
                        <ChevronRight
                          aria-hidden
                          className="ml-auto h-3.5 w-3.5 shrink-0 text-text-muted"
                        />
                      </button>
                    ))}
                  </AccountCard>
                ),
            },
            {
              value: "atividades",
              label: "Atividades",
              icon: <Activity />,
              content: <ActivityTimeline companyId={company.id} />,
            },
            {
              value: "comunicacoes",
              label: "Comunicações",
              icon: <MessageSquare />,
              content:
                communications.length === 0 ? (
                  <EmptyState
                    title="Nenhuma conversa vinculada"
                    description="Comunicações associadas a esta empresa aparecem aqui."
                  />
                ) : (
                  <AccountCard title="Conversas vinculadas">
                    {communications.map((communication) => (
                      // `communications` não tem rota própria por id (a fila em `/app/communications`
                      // usa seleção em painel lateral, não navegação) — leva à fila real em vez de um
                      // link morto.
                      <button
                        key={communication.id}
                        type="button"
                        className="flex w-full items-center justify-between gap-2 py-1 text-left hover:text-accent"
                        onClick={() => void navigate({ to: "/app/communications" })}
                      >
                        <span className="flex-1 font-sans text-xs font-semibold text-text">
                          {communication.contactName ?? communication.contactPhone} ·{" "}
                          {communication.channel === "whatsapp"
                            ? "WhatsApp"
                            : communication.channel}
                        </span>
                        <Badge variant={COMMUNICATION_STATUS_VARIANT[communication.status]}>
                          {COMMUNICATION_STATUS_LABEL[communication.status]}
                        </Badge>
                      </button>
                    ))}
                  </AccountCard>
                ),
            },
            {
              value: "documentos",
              label: "Documentos",
              icon: <FileText />,
              content: <DocumentsPanel companyId={company.id} />,
            },
            {
              value: "produtos",
              label: "Produtos",
              icon: <Package />,
              content: <CompanyProductsPanel companyId={company.id} />,
            },
            {
              /**
               * Fase 4 do doc 14 (escopo 7 / D12) — aba **Hierarquia**. Fica logo depois de
               * Pessoas porque é a mesma matéria vista de outro ângulo: quem são os contatos vs.
               * como eles se organizam. Separar do resto (em vez de virar mais um bloco dentro de
               * Pessoas) evita que a tabela de contatos e a árvore disputem a mesma tela.
               */
              value: "hierarquia",
              label: "Hierarquia",
              icon: <Network />,
              content: <CompanyHierarchyTab companyId={company.id} />,
            },
            {
              value: "inteligencia",
              label: "Inteligência",
              icon: <Sparkles />,
              content: <AccountIntelligencePanel company={company} />,
            },
            // CRM-AUD: a trilha geral é do Administrador — sem a permissão, a aba não existe.
            ...(isOrgAdmin
              ? [
                  {
                    value: "historico",
                    label: "Histórico",
                    icon: <History />,
                    content: (
                      <HistoricoDaEmpresa
                        auditForbidden={auditForbidden}
                        auditEntries={auditEntries}
                      />
                    ),
                  },
                ]
              : []),
          ]}
        />
        <ArchiveConfirmDialog
          target={archiveAction.target}
          pending={archiveAction.pending}
          error={archiveAction.error}
          conflict={archiveAction.conflict}
          onConfirm={() => void archiveAction.confirm((updated) => setCompany(updated))}
          onClose={archiveAction.close}
        />
      </div>
    </EscritaDaFicha>
  );
}
