import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  eventoConhecido,
  rotuloDoEvento,
  type DemandaDto,
  type DemandaEventoDto,
  type NomeDeEvento,
} from "../../api/presales.js";
import { duracao, estadoDoPrazo, formatarData } from "./presalesFormatters.js";

/**
 * F4 do doc 16 (item 09 do catálogo do dono) — a timeline detalhada da demanda, redesenhada como
 * trilho HORIZONTAL animado. Adaptado de `ai-agent-pipeline` (catálogo local
 * `~/projects/ui/components`), sem copiar o DAG fixo daquele componente: aqui o número de eventos
 * é real e variável (a demanda pode ter muitos eventos ao vivo via SSE), então a posição de cada
 * nó é CALCULADA pelo índice (`CARD_W`/`GAP`), nunca hardcoded por nome de fase como no original.
 *
 * `framer-motion` não é dependência deste app (`apps/web/package.json`) — o ponto animado
 * (`AnimatedDot`) e o indicador pulsante (`StatusIndicator`) usam animação SVG nativa
 * (`<animateMotion>`/`<animate>`, SMIL), suportada por todos os browsers evergreen, em vez de
 * acrescentar uma dependência nova só para dois efeitos que o próprio SVG já resolve.
 *
 * As duas camadas (SVG dos conectores/pontos + `<ol>` dos cartões) compartilham a MESMA aritmética
 * de posição (`indice * (CARD_W + GAP)`) — como as duas usam largura fixa por cartão (não largura
 * de conteúdo), o alinhamento entre as camadas não depende de medir o DOM.
 */

const CARD_W = 156;
const CARD_H = 76;
const GAP = 48;
/**
 * Espaço reservado ABAIXO dos cartões para o balão de detalhe expandir. Não dá para confiar em
 * `overflow-y: visible` aqui: a regra do CSS (CSS Overflow §3) força o eixo Y para `auto` sempre
 * que o eixo X não é `visible` — e o trilho PRECISA de `overflow-x: auto` para rolar. Com isso, o
 * balão (que nasce fora da altura do cartão, via `top-full`) ficava CORTADO pelo próprio
 * `overflow-x-auto` do trilho, mesmo com `presales-timeline-detalhe` reportando `visible` para o
 * Playwright (o corte é visual, não de `display`/`visibility`) — achado real ao validar a fase
 * manualmente. A saída é reservar altura suficiente no contêiner para o balão nunca precisar
 * escapar da caixa.
 */
const RESERVA_PARA_DETALHE = 150;

/** Variante do selo local — equivalente a `BadgeVariant` do pacote compartilhado, sem importar de lá. */
type BadgeTone = "success" | "warning" | "danger" | "inactive";

const badgeToneClasses: Record<BadgeTone, string> = {
  success: "bg-success-bg text-success",
  warning: "bg-warning-bg text-warning",
  danger: "bg-danger-bg text-danger",
  inactive: "bg-inactive-bg text-inactive",
};

const badgeDotClasses: Record<BadgeTone, string> = {
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
  inactive: "bg-inactive",
};

/** Selo local — mesma anatomia (ponto + rótulo) do `Badge` do pacote compartilhado, sem o import. */
function Badge({ variant, children }: { variant: BadgeTone; children: ReactNode }) {
  return (
    <span
      className={`inline-flex h-[22px] items-center gap-1.5 rounded-full px-2.5 font-sans text-xs font-semibold ${badgeToneClasses[variant]}`}
    >
      <span className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${badgeDotClasses[variant]}`} />
      {children}
    </span>
  );
}

type CorEvento = "verde" | "azul" | "amarelo" | "vermelho" | "cinza";

/** As 5 cores da timeline — mapeamento pedido: concluído/execução/aguardando você/atrasada/lateral. */
const COR_DO_EVENTO: Record<NomeDeEvento, CorEvento> = {
  completed: "verde",
  proposal_accepted: "verde",
  poc_accepted: "verde",
  assigned: "azul",
  in_analysis: "azul",
  poc_started: "azul",
  pricing_ready: "azul",
  proposal_ready: "azul",
  proposal_sent: "azul",
  analysis_completed: "azul",
  proposal_generated: "azul",
  proposal_submitted: "azul",
  proposal_step_approved: "azul",
  returned: "amarelo",
  poc_pending_approval: "amarelo",
  sla_breached: "vermelho",
  // Vermelho, e nao cinza como o `proposal_rejected` logo abaixo: perder o negocio e o unico
  // desfecho NEGATIVO e FINAL desta trilha, e precisa ser tao visivel quanto o verde do
  // `proposal_accepted`, que e o desfecho positivo. O `proposal_rejected` continua cinza porque
  // e um passo lateral interno — a proposta volta para correcao, o negocio segue vivo.
  //
  // Isso amplia a leitura do vermelho de "atrasada" para "atrasada ou perdida". A alternativa
  // seria uma sexta cor, que quebraria as 5 pedidas no desenho da F4. Pelo mesmo motivo a POC
  // perdida (`poc_lost`) e a analise que falhou (`analysis_failed`) sao vermelhas, e a POC
  // ganha (`poc_accepted`) verde — que antes era azul, quando "aceita" ainda nao dizia o
  // resultado.
  proposal_declined: "vermelho",
  poc_lost: "vermelho",
  analysis_failed: "vermelho",
  reassigned: "cinza",
  cancellation_ack: "cinza",
  proposal_rejected: "cinza",
  section_reanalyzed: "cinza",
  conformity_updated: "cinza",
  documents_added: "cinza",
  poc_created: "cinza",
  requirements_reviewed: "cinza",
  project_canceled: "cinza",
  // Amarelo, a cor de "atenção, pendente": a revisão que já tinha sido feita voltou a ficar aberta.
  requirements_review_reopened: "amarelo",
  // Cinza: é atividade que tira uma proposta de cena, não um desfecho de negócio.
  proposal_discarded: "cinza",
};

function corDoEvento(event: string): CorEvento {
  return eventoConhecido(event) ? COR_DO_EVENTO[event] : "cinza";
}

/** `svg` é o valor pronto para `fill`/`stroke` (SVG não entende classe Tailwind). */
const ESTILO_DA_COR: Record<CorEvento, { texto: string; svg: string }> = {
  verde: { texto: "text-success", svg: "var(--success)" },
  azul: { texto: "text-accent", svg: "var(--accent)" },
  amarelo: { texto: "text-warning", svg: "var(--warning)" },
  vermelho: { texto: "text-danger", svg: "var(--danger)" },
  cinza: { texto: "text-text-soft", svg: "var(--neutral-400)" },
};

function horaCurta(iso: string): string {
  return new Date(iso).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** O ponto que percorre o trecho entre dois eventos consecutivos — sensação de fluxo contínuo. */
function AnimatedDot({
  path,
  duration,
  delay,
  size,
  opacity,
  color,
}: {
  path: string;
  duration: number;
  delay: number;
  size: number;
  opacity: number;
  color: string;
}) {
  return (
    <circle r={size} fill={color} opacity={opacity}>
      <animateMotion
        dur={`${duration}s`}
        repeatCount="indefinite"
        begin={`${delay}s`}
        path={path}
      />
    </circle>
  );
}

/** Sólido para histórico; pulsante só no evento mais recente quando ele ainda está "em movimento". */
function StatusIndicator({
  cx,
  cy,
  color,
  pulsing,
}: {
  cx: number;
  cy: number;
  color: string;
  pulsing: boolean;
}) {
  if (!pulsing) return <circle cx={cx} cy={cy} r={4} fill={color} opacity={0.95} />;
  return (
    <circle cx={cx} cy={cy} r={4} fill={color}>
      <animate attributeName="opacity" values="0.35;1;0.35" dur="1.8s" repeatCount="indefinite" />
    </circle>
  );
}

export function PresalesTimelineAnimada({ demanda }: { demanda: DemandaDto }) {
  const [expandidoId, setExpandidoId] = useState<string | null>(null);
  const ordenados = useMemo(
    () =>
      [...demanda.eventos].sort(
        (a, b) => new Date(a.occurredAt).getTime() - new Date(b.occurredAt).getTime(),
      ),
    [demanda.eventos],
  );
  const n = ordenados.length;
  if (n === 0) return null;
  const totalWidth = n * CARD_W + Math.max(n - 1, 0) * GAP;
  const midY = CARD_H / 2;
  const ultimoEvento = ordenados[n - 1];
  if (!ultimoEvento) return null;

  return (
    <div className="flex flex-col gap-2" data-testid="presales-timeline-animada">
      <div className="overflow-x-auto pb-1">
        <div
          className="relative"
          style={{ width: totalWidth, height: CARD_H + RESERVA_PARA_DETALHE }}
        >
          <svg
            aria-hidden
            className="pointer-events-none absolute left-0 top-0"
            width={totalWidth}
            height={CARD_H}
            viewBox={`0 0 ${totalWidth} ${CARD_H}`}
          >
            {ordenados.map((evento, indice) => {
              const proximo = ordenados[indice + 1];
              if (!proximo) return null;
              const cor = ESTILO_DA_COR[corDoEvento(proximo.event)].svg;
              const x1 = indice * (CARD_W + GAP) + CARD_W;
              const x2 = x1 + GAP;
              const caminho = `M${x1},${midY} L${x2},${midY}`;
              return (
                <g key={`linha-${evento.id}`}>
                  <path
                    d={caminho}
                    fill="none"
                    stroke={cor}
                    strokeOpacity={0.3}
                    strokeWidth={1.5}
                    strokeDasharray="3 4"
                  />
                  <AnimatedDot
                    path={caminho}
                    duration={1.1 + (indice % 3) * 0.15}
                    delay={0}
                    size={2.4}
                    opacity={0.9}
                    color={cor}
                  />
                  <AnimatedDot
                    path={caminho}
                    duration={1.1 + (indice % 3) * 0.15}
                    delay={0.45}
                    size={1.6}
                    opacity={0.5}
                    color={cor}
                  />
                </g>
              );
            })}
            {ordenados.map((evento, indice) => {
              const cor = corDoEvento(evento.event);
              const x = indice * (CARD_W + GAP) + CARD_W - 8;
              return (
                <StatusIndicator
                  key={`status-${evento.id}`}
                  cx={x}
                  cy={8}
                  color={ESTILO_DA_COR[cor].svg}
                  pulsing={indice === n - 1 && (cor === "azul" || cor === "amarelo")}
                />
              );
            })}
          </svg>

          <ol className="relative flex items-start" style={{ gap: GAP }} role="list">
            {ordenados.map((evento) => {
              const estilo = ESTILO_DA_COR[corDoEvento(evento.event)];
              const expandido = expandidoId === evento.id;
              const atrasou =
                Math.abs(
                  new Date(evento.receivedAt).getTime() - new Date(evento.occurredAt).getTime(),
                ) > 120_000;
              return (
                <li key={evento.id} style={{ width: CARD_W }} className="relative flex-shrink-0">
                  <button
                    type="button"
                    onClick={() => setExpandidoId(expandido ? null : evento.id)}
                    aria-expanded={expandido}
                    data-testid="presales-timeline-evento"
                    className="flex w-full flex-col gap-0.5 rounded-md border border-border-soft bg-surface px-2 py-1.5 text-left transition-colors hover:border-border"
                    style={{ height: CARD_H }}
                  >
                    <span className="type-badge text-text-soft">
                      {evento.isMilestone ? "marco" : "evento"}
                    </span>
                    <span
                      className={`line-clamp-2 font-sans type-aux leading-tight ${estilo.texto}`}
                    >
                      {rotuloDoEvento(evento.event)}
                    </span>
                    <span className=" type-meta text-text-soft">
                      {horaCurta(evento.occurredAt)}
                    </span>
                  </button>

                  {expandido ? (
                    <div
                      className="absolute left-0 top-full z-30 mt-1.5 w-56 rounded-md border border-border bg-surface p-2.5 shadow-lg"
                      data-testid="presales-timeline-detalhe"
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={`font-sans text-xs font-medium ${estilo.texto}`}>
                          {rotuloDoEvento(evento.event)}
                        </span>
                        {evento.isMilestone ? <Badge variant="inactive">marco</Badge> : null}
                      </div>
                      <p className="mt-1 font-sans type-aux text-text-soft">
                        {formatarData(evento.occurredAt)}
                        {atrasou ? ` · chegou em ${formatarData(evento.receivedAt)}` : ""}
                      </p>
                      {evento.actorName ? (
                        <p className="font-sans type-aux text-text-soft">por {evento.actorName}</p>
                      ) : null}
                      {evento.reason ? (
                        <p className="font-sans type-aux text-warning">{evento.reason}</p>
                      ) : null}
                      {evento.note ? (
                        <p className="font-sans type-aux text-text-soft">{evento.note}</p>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ol>
        </div>
      </div>

      <RodapeRotativo demanda={demanda} ultimoEvento={ultimoEvento} />
    </div>
  );
}

/**
 * Rodapé com rotação de detalhes REAIS da fase atual — nunca fabricados: cada item só entra na
 * lista quando o dado correspondente existe. Sem `framer-motion`, a rotação troca o texto direto
 * (sem crossfade); o requisito é mostrar os detalhes reais em rodízio, não a transição em si.
 */
function RodapeRotativo({
  demanda,
  ultimoEvento,
}: {
  demanda: DemandaDto;
  ultimoEvento: DemandaEventoDto;
}) {
  const itens = useMemo(() => {
    const lista: { rotulo: string; valor: string }[] = [];
    if (ultimoEvento.actorName) {
      lista.push({ rotulo: "Responsável pela fase atual", valor: ultimoEvento.actorName });
    }
    if (ultimoEvento.elapsedSinceAssignedSeconds !== null) {
      lista.push({
        rotulo: "Tempo decorrido nesta fase",
        valor: duracao(ultimoEvento.elapsedSinceAssignedSeconds),
      });
    }
    const prazo = estadoDoPrazo(demanda.remoteDueAt);
    if (prazo) {
      lista.push({ rotulo: "Prazo do pré-vendas", valor: prazo.texto });
    }
    const notaOuMotivo = ultimoEvento.note ?? ultimoEvento.reason;
    if (notaOuMotivo) {
      lista.push({
        rotulo: ultimoEvento.note ? "Nota do último evento" : "Motivo do último evento",
        valor: notaOuMotivo,
      });
    }
    return lista;
  }, [demanda.remoteDueAt, ultimoEvento]);

  const [indice, setIndice] = useState(0);

  useEffect(() => {
    if (itens.length < 2) return;
    const id = setInterval(() => {
      setIndice((atual) => (atual + 1) % itens.length);
    }, 3200);
    return () => clearInterval(id);
  }, [itens.length]);

  const atual = itens.length > 0 ? itens[indice % itens.length] : null;
  if (!atual) return null;

  return (
    <div
      className="flex items-center gap-2 rounded-md border border-border-soft bg-surface px-3 py-2"
      data-testid="presales-timeline-rodape"
    >
      <span aria-hidden className=" type-meta text-accent">
        ›
      </span>
      <div className="flex min-w-0 flex-col">
        <span className="font-sans type-aux uppercase tracking-wide text-text-soft">
          {atual.rotulo}
        </span>
        <span className="truncate font-sans type-aux text-text">{atual.valor}</span>
      </div>
    </div>
  );
}
