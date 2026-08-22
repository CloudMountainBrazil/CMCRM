import { InlineError } from "../../shared/InlineError.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import type { ColumnDef } from "@tanstack/react-table";
import {
  Badge,
  Button,
  DataTable,
  EmptyState,
  FilterBar,
  KpiCard,
  KpiRow,
  PAGE_FRAME,
  PageHeader,
  SectionCard,
  Select,
  SkeletonStack,
} from "design-system";
import { ApiError } from "../../api/client.js";
import {
  getCompaniesSummary,
  listCompanies,
  updateCompany,
  type CompaniesSummaryDto,
  type CompanyDetailDto,
  type CompanyListItemDto,
} from "../../api/companies.js";
import { deltaDeCompletude, deltaDeContagem, serieOuNada } from "../../api/trends.js";
import { isIrregularRegistration, runEnrichment } from "../../api/enrichment.js";
import { listUsers, type UserDto } from "../../api/users-teams.js";
import { CreateCompanyDialog } from "./CreateCompanyDialog.js";
import { companyStatusBadge, formatLastInteraction, segmentLabel } from "./format.js";
import { ImportCompaniesDialog } from "./ImportCompaniesDialog.js";
import { formatEventDate } from "../../shared/datetime.js";
import { useResumoDeFaixa } from "../../shared/useResumoDeFaixa.js";
import { formatCount, formatPercentFromPoints } from "../../shared/number.js";

const ALL_FILTER = "todos";

/**
 * doc 19 Fase 6 (leva 1) fixou QUAIS campos a faixa mede: CNPJ (sem ele não há enriquecimento
 * nem nota fiscal), responsável (sem ele ninguém cobra) e enriquecimento (a Fase 4 do doc 14
 * trouxe os campos e ninguém nunca mediu de quantas empresas eles estão preenchidos).
 *
 * doc 21 Fase 2 mudou DE ONDE eles saem. Eram `companies.filter(...)` sobre a lista já
 * carregada — e `GET /companies` corta em `.limit(500)`, sem paginação. Numa organização com
 * mais de 500 empresas o denominador que a Fase 1 levou para a `scale` ("412 de 900") virava
 * silenciosamente "de 500": número errado com cara de exato, exatamente na linha que existe
 * para tornar o percentual acionável. `GET /companies/summary` conta no banco, e a mesma
 * requisição já traz o período anterior e a série — que não existiam de jeito nenhum aqui,
 * porque a lista carregada não tem passado.
 */

/**
 * Empresas (Fase 2, doc 10 §3) — evolução real de `CompaniesPage.tsx` do protótipo (Gate
 * D): mesma tabela/posição de botões, agora dado real via `GET /companies` e busca real
 * (`?q=`, FTS + pg_trgm no backend — nunca `.filter()`/`.includes()` em memória, que era o
 * que o protótipo fazia e este critério de validação da fase proíbe explicitamente).
 * "Importar" e "+ Empresa" eram toasts/simulação fora de escopo no protótipo; aqui são
 * ações reais (`ImportCompaniesDialog`/`CreateCompanyDialog`).
 */
// eslint-disable-next-line sonarjs/cognitive-complexity -- achado fora do escopo da Fase 2.5 (doc 18 §2.5/§4.3: só as 4 funções 63/55/46/45 foram decompostas nesta fase; cc22 não estava na lista original e fica registrado como dívida explícita, não corrigido em silêncio).
export function CompaniesPage() {
  const navigate = useNavigate();
  const [companies, setCompanies] = useState<CompanyListItemDto[]>([]);
  const [loading, setLoading] = useState(true);
  /** Fase 8 do doc 19: uma leitura que falhou não pode virar lista vazia */
  const [erroDeCarregamento, setErroDeCarregamento] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [segmentFilter, setSegmentFilter] = useState(ALL_FILTER);
  const [ownerFilter, setOwnerFilter] = useState(ALL_FILTER);
  const [generation, setGeneration] = useState(0);
  /**
   * Fase 4 do doc 14 (escopo 4) — filtros de enriquecimento. Diferente de Segmento/Responsável
   * (que filtram em memória a página já carregada), estes vão para o BACKEND: "empresas com
   * situação cadastral irregular" é uma pergunta de risco comercial e precisa varrer a base
   * inteira, não as 500 linhas que por acaso vieram.
   */
  const [registrationFilter, setRegistrationFilter] = useState(ALL_FILTER);
  const [enrichmentFilter, setEnrichmentFilter] = useState(ALL_FILTER);
  const [selectedCompanies, setSelectedCompanies] = useState<CompanyListItemDto[]>([]);
  const [bulkOwnerId, setBulkOwnerId] = useState("");
  const [assigning, setAssigning] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [orgUsers, setOrgUsers] = useState<UserDto[]>([]);
  /**
   * Feedback do dono (F03, doc 21): "onde está o botão de enriquecer a empresa para
   * acionamento manual?". Ele existia só na ficha da empresa, e lá aparece desabilitado
   * quando falta o CNPJ — que é o caso das cinco empresas da carteira dele. Da lista, onde
   * ele procurou, não havia acionamento nenhum: só o filtro e a coluna "Enriquecida em".
   *
   * Guarda o id da empresa cujo enriquecimento está em curso (um por vez, porque a cota é
   * compartilhada e disparar em rajada esgotaria a do dia) e o erro da última tentativa.
   */
  const [enriquecendoId, setEnriquecendoId] = useState<string | null>(null);
  const [erroDeEnriquecimento, setErroDeEnriquecimento] = useState<string | null>(null);

  useEffect(() => {
    listUsers()
      .then(setOrgUsers)
      .catch(() => setOrgUsers([]));
  }, []);

  /**
   * Fase 2.5 (doc 18 §2.5 item 2): justificado como exceção ao `useAsyncData` — a busca real
   * (FTS/pg_trgm no backend) é debounced em 250ms (`setTimeout`); disparar a cada tecla
   * sobrecarregaria o backend. O hook genérico não tem noção de debounce; embuti-lo aqui
   * exigiria um segundo estado "debounced" atualizado por outro efeito — trocaria uma
   * ocorrência da regra por duas.
   */
  useEffect(() => {
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- justificado acima: busca real com debounce de 250ms, não um fetch simples de `useAsyncData`.
    setLoading(true);
    const handle = setTimeout(() => {
      listCompanies(searchQuery, {
        irregular: registrationFilter === "irregular",
        enrichment: enrichmentFilter === ALL_FILTER ? undefined : enrichmentFilter,
      }).then(
        (data) => {
          if (cancelled) return;
          setCompanies(data);
          setErroDeCarregamento(null);
          setLoading(false);
        },
        (erro: unknown) => {
          if (cancelled) return;
          setErroDeCarregamento(mensagemDeCarregamento(erro, "as empresas"));
          setLoading(false);
        },
      );
    }, 250); // debounce da busca real contra o backend (FTS não é filtro em memória — cada digitação aciona uma query real)
    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }, [searchQuery, generation, registrationFilter, enrichmentFilter]);

  function refetch() {
    setGeneration((g) => g + 1);
  }

  async function enriquecerAgora(company: CompanyListItemDto) {
    setEnriquecendoId(company.id);
    setErroDeEnriquecimento(null);
    try {
      await runEnrichment(company.id);
      refetch();
    } catch (err) {
      setErroDeEnriquecimento(
        err instanceof ApiError ? err.message : `Não foi possível enriquecer ${company.name}.`,
      );
    } finally {
      setEnriquecendoId(null);
    }
  }

  /*
   * Atribuição de responsável em massa (integração real do Checkbox do design-system,
   * doc12 §2) — sem endpoint de lote no contrato desta fase (`api/companies.ts` só tem
   * `updateCompany` por id), então N chamadas reais em paralelo, mesmo padrão de
   * tratamento de erro do `ConvertLeadDialog`/`LeadsPage` (sem toast em produção,
   * mensagem inline). Usa `listUsers()` (org toda) em vez do `ownerOptions` derivado da
   * própria listagem — achado real: `ownerOptions` só existe para quem JÁ tem uma empresa
   * atribuída (nenhuma tela de produção seta `ownerUserId` hoje), então numa organização
   * sem nenhum dono ainda atribuído o dropdown de atribuição ficaria sempre vazio.
   */
  async function handleBulkAssignOwner() {
    if (!bulkOwnerId) return;
    setAssigning(true);
    setBulkError(null);
    try {
      await Promise.all(
        selectedCompanies.map((company) => updateCompany(company.id, { ownerUserId: bulkOwnerId })),
      );
      setSelectedCompanies([]);
      setBulkOwnerId("");
      refetch();
    } catch (err) {
      setBulkError(
        err instanceof ApiError
          ? err.message
          : "Não foi possível atribuir o responsável às empresas selecionadas.",
      );
    } finally {
      setAssigning(false);
    }
  }

  function handleCreated(company: CompanyDetailDto) {
    refetch();
    void navigate({ to: `/app/companies/${company.id}` });
  }

  /**
   * Filtros de Segmento/Responsável (doc 12 Fase 4): mesma UX do protótipo
   * (`CompaniesPage.tsx`), aplicados em memória sobre a página já buscada — não é o mesmo
   * `filtro em array` proibido pelo doc 10 §3 (isso é sobre a BUSCA por texto, que aqui
   * continua real via `?q=` no backend); as opções derivam do dado real já carregado, não
   * de um catálogo fixo.
   */
  const segmentOptions = useMemo(
    () => Array.from(new Set(companies.map((company) => segmentLabel(company)))).sort(),
    [companies],
  );
  const ownerOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const company of companies) {
      if (company.ownerUserId && company.ownerName)
        seen.set(company.ownerUserId, company.ownerName);
    }
    return Array.from(seen, ([id, name]) => ({ id, name }));
  }, [companies]);
  const filteredCompanies = companies.filter((company) => {
    const matchesSegment = segmentFilter === ALL_FILTER || segmentLabel(company) === segmentFilter;
    const matchesOwner = ownerFilter === ALL_FILTER || company.ownerUserId === ownerFilter;
    return matchesSegment && matchesOwner;
  });
  const filtersActive =
    segmentFilter !== ALL_FILTER ||
    ownerFilter !== ALL_FILTER ||
    registrationFilter !== ALL_FILTER ||
    enrichmentFilter !== ALL_FILTER;

  /**
   * `generation` também recarrega o resumo: criar, importar ou atribuir empresa muda os
   * contadores, e uma faixa que só se atualiza no F5 mente logo depois de uma ação do usuário.
   * Falha aqui esconde a faixa em vez de derrubar a lista — o mesmo princípio de bloco que o
   * Meu Dia adotou na Fase 1 do doc 19.
   */
  const carteira = useResumoDeFaixa<CompaniesSummaryDto>(getCompaniesSummary, generation);
  /*
   * doc 21 Fase 1 — o denominador é a `scale` do `KpiCard`, não a `caption`.
   *
   * Os três indicadores de completude já mostravam "412 de 900", mas na legenda: duas linhas
   * abaixo do número, na menor escala tipográfica do cartão. Quem lê "46%" precisa do absoluto
   * NO MESMO fôlego para decidir — 46% de 900 são 488 empresas a cadastrar, 46% de 13 são sete.
   * `scale` é o slot que o `KpiCard` tem exatamente para isso (`valor → escala`, o padrão que o
   * Meu Dia fixou na Fase 0 do doc 19), e renderiza colado ao valor.
   *
   * A legenda fica livre para o que ela é: contexto, não denominador.
   */
  const escala = (parte: number, total: number) => `${formatCount(parte)} de ${formatCount(total)}`;

  function clearFilters() {
    setSegmentFilter(ALL_FILTER);
    setOwnerFilter(ALL_FILTER);
    setRegistrationFilter(ALL_FILTER);
    setEnrichmentFilter(ALL_FILTER);
  }

  const columns: ColumnDef<CompanyListItemDto>[] = [
    {
      id: "empresa",
      header: "Empresa",
      accessorFn: (row) => row.name,
      cell: ({ row }) => (
        <span className="flex items-center gap-2 font-semibold text-text">
          <span className="flex h-5 w-5 flex-shrink-0 items-center justify-center rounded bg-mist text-[8.5px] font-bold text-accent">
            {row.original.name
              .split(/\s+/)
              .slice(0, 2)
              .map((part) => part[0])
              .join("")
              .toUpperCase()}
          </span>
          {row.original.name}
        </span>
      ),
    },
    { id: "segmento", header: "Segmento", accessorFn: (row) => segmentLabel(row) },
    {
      id: "grupo",
      header: "Grupo",
      accessorFn: (row) => row.economicGroupName ?? "—",
      cell: ({ getValue }) => <span className="text-text-muted">{getValue<string>()}</span>,
    },
    { id: "responsavel", header: "Responsável", accessorFn: (row) => row.ownerName ?? "—" },
    {
      id: "status",
      header: "Status",
      accessorFn: (row) => row.relationshipStatus,
      cell: ({ row }) => {
        const badge = companyStatusBadge(row.original);
        return <Badge variant={badge.variant}>{badge.label}</Badge>;
      },
    },
    {
      id: "ultima",
      header: "Última interação",
      accessorFn: (row) => row.lastInteractionAt ?? "",
      cell: ({ row }) => (
        <span className="text-text-muted">
          {formatLastInteraction(row.original.lastInteractionAt)}
        </span>
      ),
    },
    { id: "proxima", header: "Próxima ação", accessorFn: (row) => row.nextAction ?? "—" },
    {
      /**
       * Fase 4 do doc 14 (escopo 4) — **situação cadastral na lista**, com destaque. Vender para
       * um CNPJ baixado ou inapto é risco de faturamento e de compliance; deixar isso só na
       * ficha significa descobrir depois de já ter trabalhado a conta. Por isso é uma coluna, e
       * por isso o irregular usa a variante de perigo em vez de um cinza discreto.
       */
      id: "situacao",
      header: "Situação cadastral",
      accessorFn: (row) => row.registrationStatus ?? "",
      cell: ({ row }) => {
        const status = row.original.registrationStatus;
        if (!status) return <span className="text-text-muted">—</span>;
        return isIrregularRegistration(status) ? (
          <Badge variant="danger">{status}</Badge>
        ) : (
          <span className="text-text-muted">{status}</span>
        );
      },
    },
    {
      id: "porte",
      header: "Porte / funcionários",
      accessorFn: (row) => row.headcount ?? 0,
      cell: ({ row }) => {
        const company = row.original;
        // Faixa mostrada como faixa: a Econodata deriva `headcount` do ponto médio quando não há
        // valor pontual, e "40 funcionários" a partir de "30 a 49" é precisão inventada.
        const range =
          company.headcountMin !== null &&
          company.headcountMax !== null &&
          company.headcountMin !== company.headcountMax
            ? `${company.headcountMin}–${company.headcountMax}`
            : company.headcount !== null
              ? String(company.headcount)
              : null;
        if (!range && !company.businessSize) return <span className="text-text-muted">—</span>;
        return (
          <div className="flex flex-col text-[11px]">
            {company.businessSize ? (
              <span className="text-text">{company.businessSize}</span>
            ) : null}
            {range ? <span className="text-text-muted">{range} funcionários</span> : null}
          </div>
        );
      },
    },
    {
      id: "enriquecida",
      header: "Enriquecida em",
      accessorFn: (row) => row.enrichedAt ?? "",
      cell: ({ row }) => (
        <span className="text-text-muted">{formatEventDate(row.original.enrichedAt)}</span>
      ),
    },
    {
      /**
       * F03 (doc 21) — o acionamento manual, na tela onde ele foi procurado.
       *
       * Sem CNPJ o enriquecimento não tem como identificar a empresa nas fontes, então o
       * botão não fica cinza e mudo: ele leva ao que destrava o resto. Um botão desabilitado
       * sem saída foi exatamente o que fez este item virar feedback.
       */
      id: "acaoEnriquecer",
      header: "Enriquecer",
      enableSorting: false,
      accessorFn: (row) => (row.taxId ? "1" : "0"),
      cell: ({ row }) => {
        const company = row.original;
        if (!company.taxId) {
          return (
            <Button
              type="button"
              variant="ghost"
              onClick={(event) => {
                event.stopPropagation();
                navigate({ to: `/app/companies/${company.id}` });
              }}
            >
              Cadastrar CNPJ
            </Button>
          );
        }
        const emCurso = enriquecendoId === company.id;
        return (
          <Button
            type="button"
            variant="secondary"
            disabled={enriquecendoId !== null}
            onClick={(event) => {
              event.stopPropagation();
              void enriquecerAgora(company);
            }}
          >
            {emCurso ? "Enriquecendo…" : "Enriquecer"}
          </Button>
        );
      },
    },
  ];

  const contagem = companies.length;
  const rotuloDeContagem = contagem === 1 ? "registro" : "registros";

  return (
    <div className={PAGE_FRAME}>
      <PageHeader
        title="Empresas"
        subtitle={loading ? "Carregando…" : `${formatCount(contagem)} ${rotuloDeContagem}`}
        actions={
          <>
            <ImportCompaniesDialog onImported={refetch} />
            <CreateCompanyDialog onCreated={handleCreated} />
          </>
        }
      />

      {carteira === null ? null : (
        <SectionCard
          title="Completude da carteira"
          description="Quanto da base de empresas tem os campos que sustentam cobrança, enriquecimento e emissão."
          density="compacta"
        >
          <KpiRow columns={4}>
            <KpiCard
              label="Empresas"
              value={formatCount(carteira.total.value)}
              caption="na organização"
              delta={deltaDeContagem(carteira.total)}
              sparklinePoints={serieOuNada(carteira.total.sparkline)}
            />
            <KpiCard
              label="Com CNPJ"
              value={formatPercentFromPoints(carteira.withCnpj.percent)}
              scale={escala(carteira.withCnpj.value, carteira.withCnpj.total)}
              delta={deltaDeCompletude(carteira.withCnpj)}
              sparklinePoints={serieOuNada(carteira.withCnpj.sparkline)}
            />
            <KpiCard
              label="Com responsável"
              value={formatPercentFromPoints(carteira.withOwner.percent)}
              scale={escala(carteira.withOwner.value, carteira.withOwner.total)}
              delta={deltaDeCompletude(carteira.withOwner)}
              sparklinePoints={serieOuNada(carteira.withOwner.sparkline)}
            />
            <KpiCard
              label="Enriquecidas"
              value={formatPercentFromPoints(carteira.enriched.percent)}
              scale={escala(carteira.enriched.value, carteira.enriched.total)}
              delta={deltaDeCompletude(carteira.enriched)}
              sparklinePoints={serieOuNada(carteira.enriched.sparkline)}
            />
          </KpiRow>
          {/*
            A nota diz POR QUE não há variação — série ainda enchendo, ou perfil com recorte.
            Sem ela, um cartão sem a linha de variação e um cartão com variação zero pareceriam
            a mesma coisa, e a diferença entre "não mudou" e "ninguém mediu" é o assunto inteiro
            desta fase.
          */}
          {carteira.note ? (
            <p className="mt-3 font-sans text-[11px] text-text-muted">{carteira.note}</p>
          ) : null}
        </SectionCard>
      )}

      <FilterBar
        searchValue={searchQuery}
        onSearchChange={setSearchQuery}
        searchPlaceholder="Buscar empresa…"
        searchLabel="Buscar empresas"
      >
        <Select
          aria-label="Filtrar por segmento"
          value={segmentFilter}
          onValueChange={setSegmentFilter}
          options={[
            { value: ALL_FILTER, label: "Segmento: todos" },
            ...segmentOptions.map((segment) => ({ value: segment, label: segment })),
          ]}
          className="w-44"
        />
        <Select
          aria-label="Filtrar por responsável"
          value={ownerFilter}
          onValueChange={setOwnerFilter}
          options={[
            { value: ALL_FILTER, label: "Responsável: todos" },
            ...ownerOptions.map((owner) => ({ value: owner.id, label: owner.name })),
          ]}
          className="w-44"
        />
        <Select
          aria-label="Filtrar por situação cadastral"
          value={registrationFilter}
          onValueChange={setRegistrationFilter}
          options={[
            { value: ALL_FILTER, label: "Situação: todas" },
            { value: "irregular", label: "Somente irregulares" },
          ]}
          className="w-44"
        />
        <Select
          aria-label="Filtrar por enriquecimento"
          value={enrichmentFilter}
          onValueChange={setEnrichmentFilter}
          options={[
            { value: ALL_FILTER, label: "Enriquecimento: todos" },
            { value: "enriquecida", label: "Já enriquecidas" },
            { value: "nao-enriquecida", label: "Nunca enriquecidas" },
          ]}
          className="w-48"
        />
        {filtersActive ? (
          <Button variant="secondary" className="h-8 px-2.5 text-xs" onClick={clearFilters}>
            Limpar filtros
          </Button>
        ) : null}
      </FilterBar>

      {selectedCompanies.length > 0 ? (
        <SectionCard density="compacta" bodyClassName="flex flex-wrap items-center gap-3">
          <span className="font-sans text-xs text-text">
            {selectedCompanies.length}{" "}
            {selectedCompanies.length === 1 ? "empresa selecionada" : "empresas selecionadas"}
          </span>
          <Select
            aria-label="Atribuir responsável às empresas selecionadas"
            value={bulkOwnerId}
            onValueChange={setBulkOwnerId}
            options={[
              { value: "", label: "Escolher responsável…" },
              ...orgUsers.map((user) => ({ value: user.id, label: user.name })),
            ]}
            className="w-48"
          />
          <Button
            type="button"
            variant="secondary"
            className="h-7 px-2.5 text-[12px]"
            onClick={handleBulkAssignOwner}
            disabled={assigning || !bulkOwnerId}
          >
            {assigning ? "Atribuindo…" : "Atribuir responsável"}
          </Button>
          {bulkError ? <InlineError message={bulkError} className="text-xs" /> : null}
        </SectionCard>
      ) : null}

      {/* F03 (doc 21): enriquecimento acionado da lista falha visível, não em silêncio. */}
      {erroDeEnriquecimento ? (
        <InlineError message={erroDeEnriquecimento} variant="banner" />
      ) : null}

      {loading ? (
        <div className="flex flex-col gap-3" aria-live="polite" aria-busy="true">
          <SkeletonStack widths={["30%", "70%", "50%"]} />
        </div>
      ) : erroDeCarregamento ? (
        <InlineError message={erroDeCarregamento} variant="banner" />
      ) : companies.length === 0 && !searchQuery.trim() ? (
        <EmptyState
          title="Nenhuma empresa cadastrada ainda"
          description="Crie a primeira empresa ou importe sua carteira atual por CSV."
          action={
            <>
              <CreateCompanyDialog
                onCreated={handleCreated}
                triggerLabel="Cadastrar primeira empresa"
              />
              <ImportCompaniesDialog onImported={refetch} />
            </>
          }
        />
      ) : companies.length === 0 ? (
        <EmptyState
          title="Nenhum resultado para a busca"
          description="Ajuste o termo buscado ou limpe a busca."
          action={
            <Button variant="secondary" onClick={() => setSearchQuery("")}>
              Limpar busca
            </Button>
          }
        />
      ) : filteredCompanies.length === 0 ? (
        <EmptyState
          title="Nenhum resultado para os filtros aplicados"
          description="Ajuste os filtros ou limpe-os para ver todos os registros."
          action={
            <Button variant="secondary" onClick={clearFilters}>
              Limpar filtros
            </Button>
          }
        />
      ) : (
        <DataTable
          columns={columns}
          data={filteredCompanies}
          getRowId={(row) => row.id}
          onRowClick={(row) => navigate({ to: `/app/companies/${row.id}` })}
          pageSize={20}
          caption="Empresas"
          selectable
          onSelectionChange={setSelectedCompanies}
        />
      )}
    </div>
  );
}
