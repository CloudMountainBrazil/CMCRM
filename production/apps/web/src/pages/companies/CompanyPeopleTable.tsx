import { ExternalLink, Mail, Phone } from "lucide-react";
import { Badge, DataTable } from "design-system";
import type { ColumnDef } from "@tanstack/react-table";
import type { PersonListItemDto } from "../../api/people.js";
import {
  decisionRoleLabel,
  influenceBadge,
  relationshipStrengthLabel,
  stanceBadge,
} from "../people/format.js";

/**
 * Aba **Pessoas** da ficha da empresa (doc 14 §2 Fase 4, escopos 5 e 6).
 *
 * O achado do escopo: esta aba mostrava **nome e cargo**, e nada mais — descartando e-mail,
 * telefone, departamento e influência que **já vinham** da API. Era uma lista de botões, não
 * uma tabela.
 *
 * Passa a usar o mesmo `DataTable` da página de Pessoas (mesmo componente, mesma leitura,
 * mesma ordenação) e a mostrar o que a empresa realmente precisa para trabalhar a conta:
 * quem é, como falar com a pessoa, que peso ela tem na decisão e de que lado ela está.
 *
 * ### Por que contato fica numa coluna só
 * E-mail e telefone são arrays e a maioria dos contatos tem no máximo um de cada. Duas colunas
 * dedicadas ficariam vazias na maior parte das linhas e roubariam a largura de que o cargo
 * precisa. Uma coluna "Contato" com ícone por canal densifica sem esconder.
 */
export function CompanyPeopleTable({
  people,
  onOpen,
}: {
  people: PersonListItemDto[];
  onOpen: (personId: string) => void;
}) {
  const columns: ColumnDef<PersonListItemDto>[] = [
    {
      id: "pessoa",
      header: "Pessoa",
      cell: ({ row }) => {
        const person = row.original;
        return (
          <div className="flex flex-col">
            <span className="font-semibold text-text">{person.name}</span>
            <span className="text-[11px] text-text-muted">
              {[person.title, person.department].filter(Boolean).join(" · ") || "—"}
            </span>
          </div>
        );
      },
    },
    {
      id: "contato",
      header: "Contato",
      cell: ({ row }) => {
        const person = row.original;
        const email = person.emails[0] ?? null;
        const phone = person.phones[0] ?? null;
        if (!email && !phone && !person.linkedinUrl) {
          return <span className="text-[11px] text-text-muted">—</span>;
        }
        return (
          <div className="flex flex-col gap-0.5 text-[11px]">
            {email ? (
              <a
                href={`mailto:${email}`}
                className="flex items-center gap-1 text-accent hover:underline"
                onClick={(event) => event.stopPropagation()}
              >
                <Mail aria-hidden className="h-3 w-3 shrink-0" />
                <span className="truncate">{email}</span>
              </a>
            ) : null}
            {phone ? (
              <span className="flex items-center gap-1 text-text-muted">
                <Phone aria-hidden className="h-3 w-3 shrink-0" />
                {phone}
              </span>
            ) : null}
            {person.linkedinUrl ? (
              <a
                href={person.linkedinUrl}
                target="_blank"
                rel="noreferrer noopener"
                className="flex items-center gap-1 text-accent hover:underline"
                onClick={(event) => event.stopPropagation()}
              >
                <ExternalLink aria-hidden className="h-3 w-3 shrink-0" />
                LinkedIn
              </a>
            ) : null}
          </div>
        );
      },
    },
    {
      id: "papel",
      header: "Papel na decisão",
      cell: ({ row }) => (
        <div className="flex flex-col text-[11px]">
          {/**
           * Um "—" logo acima do nível de decisão real (o caso mais comum: a fonte trouxe
           * `nivelDecisao` e ninguém classificou o papel ainda) só polui — visto na captura.
           * Havendo nível, ele é a informação; o travessão volta quando não há nada.
           */}
          {row.original.decisionRole || !row.original.decisionLevel ? (
            <span className="text-text">{decisionRoleLabel(row.original.decisionRole)}</span>
          ) : null}
          {/* Nível cru da fonte — vocabulário da Econodata, exibido como veio. */}
          {row.original.decisionLevel ? (
            <span className="uppercase tracking-wide text-text-muted">
              {row.original.decisionLevel}
            </span>
          ) : null}
        </div>
      ),
    },
    {
      id: "influencia",
      header: "Influência",
      cell: ({ row }) => {
        const badge = influenceBadge(row.original.influence, { short: true });
        return badge ? <Badge variant={badge.variant}>{badge.label}</Badge> : <span>—</span>;
      },
    },
    {
      id: "postura",
      header: "Postura",
      cell: ({ row }) => {
        const badge = stanceBadge(row.original.stance);
        return badge ? <Badge variant={badge.variant}>{badge.label}</Badge> : <span>—</span>;
      },
    },
    {
      id: "relacao",
      header: "Relação",
      cell: ({ row }) => (
        <span className="text-[11px] text-text-muted">
          {relationshipStrengthLabel(row.original.relationshipStrength, { short: true }) ?? "—"}
        </span>
      ),
    },
    {
      id: "origem",
      header: "Origem do dado",
      cell: ({ row }) => {
        const person = row.original;
        if (!person.enrichmentSource) {
          return <span className="text-[11px] text-text-muted">Cadastro manual</span>;
        }
        const observed = person.enrichmentObservedAt
          ? new Date(person.enrichmentObservedAt).toLocaleDateString("pt-BR")
          : null;
        return (
          <span className="text-[11px] text-text-muted">
            {person.enrichmentSource === "econodata" ? "Econodata" : person.enrichmentSource}
            {/* Data em que a FONTE observou, não a da nossa consulta — o contrato traz `dataDado`. */}
            {observed ? ` · ${observed}` : ""}
          </span>
        );
      },
    },
  ];

  return (
    <DataTable
      columns={columns}
      data={people}
      getRowId={(person) => person.id}
      onRowClick={(person) => onOpen(person.id)}
      caption={`Contatos vinculados a esta empresa (${people.length})`}
    />
  );
}
