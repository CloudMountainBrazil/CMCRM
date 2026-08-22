import { useEffect, useState } from "react";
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
  SkeletonStack,
} from "design-system";
import { InlineError } from "../../shared/InlineError.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { listPeople, type PersonListItemDto } from "../../api/people.js";
import { formatLastInteraction } from "../companies/format.js";
import { CreatePersonDialog } from "./CreatePersonDialog.js";
import { decisionRoleLabel, influenceBadge, stanceBadge } from "./format.js";
import { formatCount, formatPercentFromRatio } from "../../shared/number.js";

/**
 * Fase 0 do doc 19 — tela piloto dos padrões de composição.
 *
 * A faixa mede a **completude do cadastro** a partir da lista já carregada. Papel de decisão e
 * postura são exatamente os dois campos que a Fase 4 do doc 14 introduziu e que ninguém nunca
 * mediu: existem como coluna na tabela, mas não havia como saber de quantos contatos eles
 * estão preenchidos sem contar à mão.
 *
 * O percentual sai de `formatPercentFromRatio` porque a entrada é FRAÇÃO (0–1) — a função
 * gêmea, `formatPercentFromPoints`, daria um número 100× maior. As duas dizem a unidade no
 * nome justamente por isso.
 */
function summarize(people: PersonListItemDto[]) {
  const withRole = people.filter((person) => Boolean(person.decisionRole)).length;
  const withStance = people.filter((person) => Boolean(person.stance)).length;
  const withEmail = people.filter((person) => person.emails.length > 0).length;
  return { total: people.length, withRole, withStance, withEmail };
}

/**
 * Fase 4 do doc 14 (§4.2): os mapas de influência que viviam aqui foram para `format.js` e
 * passaram a aceitar as DUAS grafias que existiam em produção (`alta/media/baixa` desta tela e
 * `alto/medio/baixo` do `AccountIntelligencePanel`), normalizando na leitura. Duplicar o mapa em
 * cada tela foi o que permitiu as duas divergirem sem ninguém notar.
 */

/**
 * Pessoas (Fase 2, doc 10 §3, módulo `people`) — primeira vez que esta lista existe em
 * produção (não portada de nenhuma tela anterior do Gate F; o protótipo tinha uma versão
 * equivalente na Fase 13 do Gate D). Dado real via `GET /people`, busca real (`?q=`, FTS +
 * pg_trgm), nunca filtro em memória.
 */
export function PeoplePage() {
  const navigate = useNavigate();
  const [people, setPeople] = useState<PersonListItemDto[]>([]);
  const [loading, setLoading] = useState(true);
  /** Fase 8 do doc 19: uma leitura que falhou não pode virar lista vazia */
  const [erroDeCarregamento, setErroDeCarregamento] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [generation, setGeneration] = useState(0);

  /**
   * Fase 2.5 (doc 18 §2.5 item 2): justificado como exceção ao `useAsyncData` — mesmo motivo
   * de `CompaniesPage.tsx`: busca real debounced em 250ms.
   */
  useEffect(() => {
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- justificado acima: busca real com debounce de 250ms, não um fetch simples de `useAsyncData`.
    setLoading(true);
    const handle = setTimeout(() => {
      listPeople(searchQuery).then(
        (data) => {
          if (cancelled) return;
          setPeople(data);
          setErroDeCarregamento(null);
          setLoading(false);
        },
        (erro: unknown) => {
          if (cancelled) return;
          setErroDeCarregamento(mensagemDeCarregamento(erro, "as pessoas"));
          setLoading(false);
        },
      );
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }, [searchQuery, generation]);

  const columns: ColumnDef<PersonListItemDto>[] = [
    {
      id: "nome",
      header: "Nome",
      accessorFn: (row) => row.name,
      cell: ({ row }) => <span className="font-semibold text-text">{row.original.name}</span>,
    },
    { id: "cargo", header: "Cargo", accessorFn: (row) => row.title ?? "—" },
    {
      id: "empresa",
      header: "Empresa",
      accessorFn: (row) => row.companyName ?? "—",
      cell: ({ getValue }) => <span className="text-text-muted">{getValue<string>()}</span>,
    },
    {
      id: "papel",
      header: "Papel de decisão",
      accessorFn: (row) => decisionRoleLabel(row.decisionRole),
    },
    { id: "email", header: "E-mail", accessorFn: (row) => row.emails[0] ?? "—" },
    { id: "responsavel", header: "Responsável", accessorFn: (row) => row.ownerName ?? "—" },
    {
      id: "influencia",
      header: "Influência",
      accessorFn: (row) => row.influence ?? "",
      cell: ({ row }) => {
        const badge = influenceBadge(row.original.influence);
        return badge ? (
          <Badge variant={badge.variant}>{badge.label}</Badge>
        ) : (
          <span className="text-text-muted">—</span>
        );
      },
    },
    {
      /** Campo NOVO da Fase 4 (D11) — postura, distinta do papel na decisão. */
      id: "postura",
      header: "Postura",
      accessorFn: (row) => row.stance ?? "",
      cell: ({ row }) => {
        const badge = stanceBadge(row.original.stance);
        return badge ? (
          <Badge variant={badge.variant}>{badge.label}</Badge>
        ) : (
          <span className="text-text-muted">—</span>
        );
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
  ];

  const summary = summarize(people);
  const ratio = (part: number) => (summary.total === 0 ? 0 : part / summary.total);
  /* doc 21 Fase 1 — denominador na `scale`, colado ao número; ver o mesmo comentário em
   * `CompaniesPage`, que é a outra metade desta faixa de completude. */
  const escala = (part: number) => `${formatCount(part)} de ${formatCount(summary.total)}`;

  return (
    <div className={PAGE_FRAME}>
      <PageHeader
        title="Pessoas"
        subtitle={
          loading
            ? "Carregando…"
            : `${people.length} ${people.length === 1 ? "registro" : "registros"}`
        }
        actions={<CreatePersonDialog onCreated={() => setGeneration((g) => g + 1)} />}
      />

      {loading || people.length === 0 ? null : (
        <SectionCard
          title="Completude do cadastro"
          description="Quanto dos contatos carregados tem os campos que sustentam a estratégia de conta."
          density="compacta"
        >
          <KpiRow columns={4}>
            <KpiCard
              label="Contatos"
              value={formatCount(summary.total)}
              caption="no resultado atual"
            />
            <KpiCard
              label="Com papel de decisão"
              value={formatPercentFromRatio(ratio(summary.withRole))}
              scale={escala(summary.withRole)}
            />
            <KpiCard
              label="Com postura mapeada"
              value={formatPercentFromRatio(ratio(summary.withStance))}
              scale={escala(summary.withStance)}
            />
            <KpiCard
              label="Com e-mail"
              value={formatPercentFromRatio(ratio(summary.withEmail))}
              scale={escala(summary.withEmail)}
            />
          </KpiRow>
        </SectionCard>
      )}

      <FilterBar
        searchValue={searchQuery}
        onSearchChange={setSearchQuery}
        searchPlaceholder="Buscar pessoa…"
        searchLabel="Buscar pessoas"
      />

      {loading ? (
        <div className="flex flex-col gap-3" aria-live="polite" aria-busy="true">
          <SkeletonStack widths={["30%", "70%", "50%"]} />
        </div>
      ) : erroDeCarregamento ? (
        <InlineError message={erroDeCarregamento} variant="banner" />
      ) : people.length === 0 && !searchQuery.trim() ? (
        /**
         * Fase 0 do doc 19: estado vazio **sempre com ação** — reaproveita o mesmo
         * `CreatePersonDialog` do cabeçalho, só com outro rótulo no gatilho.
         */
        <EmptyState
          title="Nenhuma pessoa cadastrada ainda"
          description="Crie a primeira pessoa ou vincule contatos a partir da Empresa 360."
          action={
            <CreatePersonDialog
              onCreated={() => setGeneration((g) => g + 1)}
              triggerLabel="Cadastrar primeira pessoa"
            />
          }
        />
      ) : people.length === 0 ? (
        <EmptyState
          title="Nenhum resultado para a busca"
          description="Ajuste o termo buscado ou limpe a busca."
          action={
            <Button variant="secondary" onClick={() => setSearchQuery("")}>
              Limpar busca
            </Button>
          }
        />
      ) : (
        <DataTable
          columns={columns}
          data={people}
          getRowId={(row) => row.id}
          onRowClick={(row) => navigate({ to: `/app/people/${row.id}` })}
          caption="Pessoas"
        />
      )}
    </div>
  );
}
