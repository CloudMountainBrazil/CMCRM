import { useId, useState, type ReactNode } from "react";
import { Ban, Check, CircleAlert, X } from "lucide-react";
import { rotuloDoEvento, type DemandaDto } from "../../api/presales.js";
import { formatarData } from "./presalesFormatters.js";
import { chipsDoEvento, chipsDoPasso, passosDoFunil, type Passo } from "./presalesFunil.js";

/**
 * Obra 2 (frente 1B) — a lista de etapas da aba PreSales, no lugar da antiga `FaseBar`.
 *
 * A estrutura segue o padrão "Steps" do 21st.dev (referência de estrutura e acessibilidade, nada
 * dele foi instalado): `<ol>` com um `<li>` por passo, `data-status`, `aria-current="step"` no
 * passo atual, marcador e conector `aria-hidden`, e o estado dito por extenso só para leitor de
 * tela (`sr-only`) — para quem enxerga, a cor e o ícone do marcador carregam o estado.
 *
 * Quem decide o que cada passo é, é `passosDoFunil()` (função pura, `presalesFunil.ts`); este
 * componente só desenha. O testid `presales-barra-de-fase` foi mantido de propósito: o roteiro
 * e2e do manual (`cdc16-f14-manual`) procura a aba PreSales por ele.
 */

type StatusDoPasso = "complete" | "pending" | "current" | "upcoming" | "error" | "cancelled";

function statusDe(passo: Passo): StatusDoPasso {
  switch (passo.estado) {
    case "aceso":
      return passo.tom === "ambar" ? "pending" : "complete";
    case "atual":
      return "current";
    case "terminal":
      return passo.tom === "cinza" ? "cancelled" : "error";
    default:
      return "upcoming"; // apagado e sem_registro
  }
}

/** Só para leitor de tela — a cor é o canal de quem enxerga. */
const ROTULO_DO_STATUS_FALADO: Record<Passo["estado"], string> = {
  aceso: "Concluído",
  atual: "Etapa atual",
  apagado: "Não iniciado",
  sem_registro: "Sem registro",
  terminal: "Encerrado",
};

const CLASSE_DO_MARCADOR: Record<StatusDoPasso, string> = {
  complete: "border-success bg-success-bg text-success",
  pending: "border-warning bg-warning-bg text-warning",
  current: "border-accent bg-surface text-accent ring-2 ring-accent/30",
  upcoming: "border-border bg-surface text-text-soft",
  error: "border-danger bg-danger-bg text-danger",
  cancelled: "border-neutral-400 bg-inactive-bg text-inactive",
};

function Marcador({
  passo,
  numero,
  status,
}: {
  passo: Passo;
  numero: number;
  status: StatusDoPasso;
}) {
  let conteudo: ReactNode = numero;
  if (status === "complete") {
    conteudo =
      passo.tom === "vermelho" ? (
        <X className="h-3.5 w-3.5" strokeWidth={3} />
      ) : (
        <Check className="h-3.5 w-3.5" strokeWidth={3} />
      );
  } else if (status === "error" || status === "pending") {
    conteudo = <CircleAlert className="h-3.5 w-3.5" />;
  } else if (status === "cancelled") {
    conteudo = <Ban className="h-3.5 w-3.5" />;
  }
  const vermelho = status === "complete" && passo.tom === "vermelho";
  const classe = vermelho ? CLASSE_DO_MARCADOR.error : CLASSE_DO_MARCADOR[status];
  const tracejado = passo.estado === "sem_registro" ? "border-dashed" : "";
  return (
    <span
      aria-hidden
      className={`relative z-10 flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full border font-sans text-xs font-semibold ${classe} ${tracejado}`}
    >
      {conteudo}
    </span>
  );
}

function Chips({ chips }: { chips: string[] }) {
  if (chips.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-1.5">
      {chips.map((chip) => (
        <li
          key={chip}
          className="inline-flex h-5 items-center rounded-full bg-inactive-bg px-2 font-sans type-aux text-text"
        >
          {chip}
        </li>
      ))}
    </ul>
  );
}

function Ocorrencias({ passo, id }: { passo: Passo; id: string }) {
  return (
    <ul
      id={id}
      className="flex flex-col gap-1.5 border-l border-border-soft pl-3"
      data-testid="presales-passo-ocorrencias"
    >
      {passo.ocorrencias.map((evento) => (
        <li key={evento.id} className="flex flex-col gap-1">
          <span className="font-sans type-aux text-text">
            {rotuloDoEvento(evento.event)}
            <span className="text-text-soft">
              {" · "}
              {formatarData(evento.occurredAt)}
              {evento.actorName ? ` · por ${evento.actorName}` : ""}
            </span>
          </span>
          <Chips chips={chipsDoEvento(evento.details)} />
        </li>
      ))}
    </ul>
  );
}

function corDoTitulo(passo: Passo, status: StatusDoPasso): string {
  if (status === "error" || (status === "complete" && passo.tom === "vermelho"))
    return "text-danger";
  if (status === "pending") return "text-warning";
  return passo.estado === "apagado" || passo.estado === "sem_registro"
    ? "text-text-soft"
    : "text-text";
}

function BotaoDasOcorrencias({
  passo,
  aberto,
  controla,
  onAlternar,
}: {
  passo: Passo;
  aberto: boolean;
  controla: string;
  onAlternar: () => void;
}) {
  return (
    <button
      type="button"
      aria-expanded={aberto}
      aria-controls={controla}
      aria-label={`${aberto ? "Ocultar" : "Mostrar"} as ${passo.vezes} ocorrências de ${passo.rotulo}`}
      onClick={onAlternar}
      className="rounded px-1 font-sans type-aux font-semibold text-accent hover:bg-inactive-bg focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
    >
      ×{passo.vezes}
    </button>
  );
}

function LinhaDoPasso({
  passo,
  numero,
  ultimo,
}: {
  passo: Passo;
  numero: number;
  ultimo: boolean;
}) {
  const [aberto, setAberto] = useState(false);
  const idDasOcorrencias = useId();
  const status = statusDe(passo);
  const registro = passo.ultimo;
  const repetido = passo.vezes >= 2 && passo.ocorrencias.length > 0;

  return (
    <li
      data-slot="step"
      data-testid="presales-passo"
      data-passo={passo.chave}
      data-status={status}
      aria-current={status === "current" ? "step" : undefined}
      className="relative flex gap-3 pb-4 last:pb-0"
    >
      <Marcador passo={passo} numero={numero} status={status} />
      {ultimo ? null : (
        <span
          aria-hidden
          className={`absolute left-3 top-6 -ml-px h-[calc(100%-1.5rem)] w-px ${
            passo.estado === "aceso" ? "bg-success" : "bg-border-soft"
          }`}
        />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className={`font-sans text-xs font-semibold ${corDoTitulo(passo, status)}`}>
            {passo.rotulo}
          </span>
          {repetido ? (
            <BotaoDasOcorrencias
              passo={passo}
              aberto={aberto}
              controla={idDasOcorrencias}
              onAlternar={() => setAberto((v) => !v)}
            />
          ) : null}
          <span className="sr-only">
            {status === "pending" ? "Revisão pendente" : ROTULO_DO_STATUS_FALADO[passo.estado]}
          </span>
        </div>
        {registro ? (
          <p className="font-sans type-aux text-text-soft">
            {formatarData(registro.occurred_at)}
            {registro.actor_name ? ` · por ${registro.actor_name}` : ""}
          </p>
        ) : null}
        <Chips chips={chipsDoPasso(passo)} />
        {repetido && aberto ? <Ocorrencias passo={passo} id={idDasOcorrencias} /> : null}
      </div>
    </li>
  );
}

export function PresalesFunilStepper({ demanda }: { demanda: DemandaDto }) {
  const passos = passosDoFunil(demanda.eventos, demanda.remoteStatus, {
    occurred_at: demanda.deliveredAt ?? demanda.sentAt,
    actor_name: demanda.sentByName,
    entregue:
      !["pendente", "entregando", "falhou"].includes(demanda.deliveryStatus) ||
      demanda.remoteStatus !== null,
  });
  return (
    <ol
      aria-label="Etapas da pré-venda"
      className="flex flex-col"
      data-testid="presales-barra-de-fase"
    >
      {passos.map((passo, indice) => (
        <LinhaDoPasso
          key={passo.chave}
          passo={passo}
          numero={indice + 1}
          ultimo={indice === passos.length - 1}
        />
      ))}
    </ol>
  );
}
