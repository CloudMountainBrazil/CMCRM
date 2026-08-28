import { useEffect, useState } from "react";
import {
  Badge,
  Button,
  CARD_PADDING,
  CARD_SURFACE,
  Dialog,
  EmptyState,
  Field,
  Input,
  Select,
  SkeletonStack,
  Textarea,
} from "design-system";
import { ApiError } from "../../api/client.js";
import { InlineError } from "../../shared/InlineError.js";
import {
  createPresalesDemand,
  draftPresalesSheet,
  getPresalesResponseTimes,
  getPresalesStatus,
  IDIOMAS,
  listPresalesDemands,
  MODOS_DE_ORIENTACAO,
  reconcilePresalesDemand,
  requestPresalesCancellation,
  decidePresalesCancellation,
  retryPresalesDemand,
  ROTULO_DA_ORIENTACAO,
  ROTULO_DO_ESTADO_REMOTO,
  ROTULO_DO_EVENTO,
  ROTULO_DA_DECISAO_DA_POC,
  ROTULO_DO_STATUS_DA_POC,
  ROTULO_DO_STATUS_DO_PROJETO,
  verifyPresalesPair,
  type DemandaCancelamentoDto,
  type DemandaDto,
  type DemandaEventoDto,
  type DemandaProjetoDto,
  type DocumentoElegivelDto,
  type MediasDeRespostaDto,
  type ModoDeOrientacao,
  type PresalesStatusDto,
  type ProjectSheetDto,
  type RascunhoDaFichaDto,
} from "../../api/presales.js";

/**
 * F2 de `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md` — a aba PreSales da oportunidade.
 *
 * Três coisas, nesta ordem, e a ordem é a decisão de desenho:
 *
 * 1. **o estado do par**, porque um botão que some sem explicação é pior do que um botão ausente
 *    com motivo escrito (D07: o botão só existe no modo integrado);
 * 2. **o que viaja e o que não viaja**, no próprio formulário — a lista do §2.4 do plano, com
 *    "nenhum contato pessoal" dito em voz alta (D32), porque quem aperta o botão é quem responde
 *    pelo dado que sai do CRM;
 * 3. **o histórico**, porque uma oportunidade gera várias demandas (D26) e a segunda precisa
 *    nascer sabendo da primeira.
 */

const ESTADOS_DE_ENTREGA: Record<
  DemandaDto["deliveryStatus"],
  { rotulo: string; variante: "success" | "warning" | "danger" | "inactive" }
> = {
  pendente: { rotulo: "Aguardando entrega", variante: "inactive" },
  entregando: { rotulo: "Entregando", variante: "warning" },
  entregue: { rotulo: "Entregue", variante: "success" },
  falhou: { rotulo: "Falhou", variante: "danger" },
  // A demanda ESPELHO da F6: ela nasceu do outro lado e nunca foi entregue daqui, então "entregue"
  // afirmaria um envio que não houve. Faltava aqui desde a F6 — e a falta não era cosmética: o
  // `Record` é indexado pelo estado, e um estado sem entrada devolvia `undefined`, derrubando a
  // aba inteira ao ler `.variante`. A F7 achou porque passou a desenhar nesse mesmo cartão.
  espelho: { rotulo: "Espelho do pré-vendas", variante: "inactive" },
};

const ESTADOS_DE_UPLOAD: Record<string, string> = {
  pendente: "aguardando",
  enviado: "enviado",
  ja_existia: "já existia lá",
  falhou: "falhou",
};

function formatarTamanho(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatarData(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

/** F5: duração legível. Segundos crus na tela do vendedor não são resposta. */
function duracao(segundos: number | null | undefined): string {
  if (segundos === null || segundos === undefined) return "—";
  const s = Math.max(0, segundos);
  const dias = Math.floor(s / 86400);
  const horas = Math.floor((s % 86400) / 3600);
  const minutos = Math.floor((s % 3600) / 60);
  if (dias > 0) return horas > 0 ? `${dias}d ${horas}h` : `${dias}d`;
  if (horas > 0) return minutos > 0 ? `${horas}h ${minutos}min` : `${horas}h`;
  return `${minutos}min`;
}

/**
 * F5 (D19): o prazo que o PreSales prometeu para a etapa que a demanda ainda deve.
 *
 * Vencido é `danger`, e não um texto cinza a mais: o vendedor precisa distinguir num relance a
 * demanda que está andando da que passou do prazo — é para isso que o prazo viaja.
 */
function estadoDoPrazo(iso: string | null): { texto: string; vencido: boolean } | null {
  if (!iso) return null;
  const restante = new Date(iso).getTime() - Date.now();
  if (Number.isNaN(restante)) return null;
  return restante < 0
    ? { texto: `vencido há ${duracao(Math.round(-restante / 1000))}`, vencido: true }
    : { texto: `faltam ${duracao(Math.round(restante / 1000))}`, vencido: false };
}

function mensagemDeErro(erro: unknown): string {
  if (erro instanceof ApiError) return erro.message;
  return erro instanceof Error ? erro.message : String(erro);
}

export function PresalesPanel({ opportunityId }: { opportunityId?: string }) {
  const [status, setStatus] = useState<PresalesStatusDto | null>(null);
  const [demandas, setDemandas] = useState<DemandaDto[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [verificando, setVerificando] = useState(false);
  const [formularioAberto, setFormularioAberto] = useState(false);
  const [medias, setMedias] = useState<MediasDeRespostaDto | null>(null);

  async function recarregar() {
    if (!opportunityId) return;
    try {
      const [s, d, m] = await Promise.all([
        getPresalesStatus(),
        listPresalesDemands(opportunityId),
        getPresalesResponseTimes(),
      ]);
      setStatus(s);
      setDemandas(d);
      setMedias(m);
      setErro(null);
    } catch (e) {
      setErro(mensagemDeErro(e));
    }
  }

  useEffect(() => {
    let cancelado = false;
    // Nenhum `setState` no corpo síncrono do efeito: o estado só muda quando as duas chamadas
    // voltam, e o `cancelado` evita escrever num componente que já saiu da tela.
    Promise.all([
      getPresalesStatus(),
      listPresalesDemands(opportunityId ?? ""),
      getPresalesResponseTimes(),
    ])
      .then(([s, d, m]) => {
        if (cancelado) return;
        setStatus(s);
        setDemandas(d);
        setMedias(m);
        setErro(null);
      })
      .catch((e: unknown) => {
        if (!cancelado) setErro(mensagemDeErro(e));
      });
    return () => {
      cancelado = true;
    };
  }, [opportunityId]);

  /**
   * D10 — "o estado mostrado ao vendedor é o estado real". A entrega acontece no worker, então o
   * estado muda DEPOIS da resposta que criou a demanda: sem esta releitura, o vendedor ficaria
   * olhando "Aguardando entrega" até recarregar a página à mão, e concluiria que o envio travou.
   *
   * Só enquanto há demanda em trânsito, e para sozinho quando não há mais nenhuma — um polling
   * que continua depois de tudo entregue seria tráfego eterno numa aba aberta e esquecida.
   */
  const emTransito = (demandas ?? []).some(
    (d) => d.deliveryStatus === "pendente" || d.deliveryStatus === "entregando",
  );
  useEffect(() => {
    if (!opportunityId || !emTransito) return;
    let cancelado = false;
    const timer = setInterval(() => {
      listPresalesDemands(opportunityId)
        .then((d) => {
          if (!cancelado) setDemandas(d);
        })
        .catch(() => undefined);
    }, 3000);
    return () => {
      cancelado = true;
      clearInterval(timer);
    };
  }, [opportunityId, emTransito]);

  async function verificarAgora() {
    setVerificando(true);
    try {
      setStatus(await verifyPresalesPair());
      setErro(null);
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setVerificando(false);
    }
  }

  if (!opportunityId) return null;
  if (!status || !demandas) {
    return erro ? <InlineError message={erro} variant="banner" /> : <SkeletonStack />;
  }

  return (
    <div className="flex flex-col gap-4">
      {erro ? <InlineError message={erro} variant="banner" /> : null}

      <section className={`${CARD_SURFACE} ${CARD_PADDING} flex flex-col gap-3`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="font-sans text-sm font-semibold text-text">Integração com o PreSales</h3>
            <Badge variant={status.integrado ? "success" : "inactive"}>
              {status.integrado ? "Integrado" : "Não integrado"}
            </Badge>
            {/* D03: o par que cruza ambientes é marcado VISIVELMENTE nos dois lados — é o aviso que
                impede dado de teste de entrar no CRM de produção sem ninguém perceber. */}
            {status.crossEnvironment ? (
              <Badge variant="warning">
                Ambientes cruzados: este CRM em {status.environment}, o PreSales em{" "}
                {status.presalesEnvironment}
              </Badge>
            ) : null}
          </div>
          <Button variant="secondary" onClick={() => void verificarAgora()} disabled={verificando}>
            {verificando ? "Verificando…" : "Verificar agora"}
          </Button>
        </div>

        {status.motivo ? <p className="font-sans text-xs text-text-soft">{status.motivo}</p> : null}

        <dl className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <div>
            <dt className="font-sans text-xs text-text-soft">Chave do par</dt>
            <dd className="font-sans text-sm text-text">
              {status.hasKey
                ? `recebida do CMSaaS (final ${status.keyHint ?? "····"})`
                : "não entregue"}
            </dd>
          </div>
          <div>
            <dt className="font-sans text-xs text-text-soft">Instalação do PreSales</dt>
            <dd className="font-sans text-sm text-text">{status.presalesInstallationId ?? "—"}</dd>
          </div>
          <div>
            <dt className="font-sans text-xs text-text-soft">Última verificação</dt>
            <dd className="font-sans text-sm text-text">{formatarData(status.verifiedAt)}</dd>
          </div>
        </dl>

        {/* D07: o botão só existe no modo integrado. Fora dele, o lugar do botão explica por quê —
            e a explicação vem do estado real do par, não de um texto fixo. */}
        {status.integrado ? (
          <div>
            <Button onClick={() => setFormularioAberto(true)}>Enviar para pré-vendas</Button>
          </div>
        ) : null}
      </section>

      {formularioAberto ? (
        <FormularioDeEnvio
          opportunityId={opportunityId}
          onFechar={() => setFormularioAberto(false)}
          onEnviado={() => {
            setFormularioAberto(false);
            void recarregar();
          }}
        />
      ) : null}

      <section className="flex flex-col gap-3">
        <h3 className="font-sans text-sm font-semibold text-text">
          Demandas desta oportunidade {demandas.length > 0 ? `(${demandas.length})` : ""}
        </h3>
        {demandas.length === 0 ? (
          <EmptyState
            title="Nenhuma demanda enviada"
            description="Quando esta oportunidade for enviada ao pré-vendas, cada envio aparece aqui com o estado real da entrega."
          />
        ) : (
          demandas.map((demanda) => (
            <CartaoDaDemanda
              key={demanda.id}
              demanda={demanda}
              medias={medias}
              onMudou={() => void recarregar()}
            />
          ))
        )}
      </section>
    </div>
  );
}

function CartaoDaDemanda({
  demanda,
  medias,
  onMudou,
}: {
  demanda: DemandaDto;
  medias: MediasDeRespostaDto | null;
  onMudou: () => void;
}) {
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const entrega = ESTADOS_DE_ENTREGA[demanda.deliveryStatus];
  // F7 (D18): o formulário do pedido de cancelamento, aberto sob demanda.
  const [pedindo, setPedindo] = useState(false);
  const pendente = demanda.cancelamentos?.find((c) => c.status === "pendente") ?? null;
  const podePedirCancelamento =
    demanda.deliveryStatus === "entregue" &&
    !pendente &&
    !["returned", "cancelled", "completed"].includes(demanda.remoteStatus ?? "");

  async function agir(acao: () => Promise<unknown>) {
    setOcupado(true);
    try {
      await acao();
      setErro(null);
      onMudou();
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setOcupado(false);
    }
  }

  return (
    <article className={`${CARD_SURFACE} ${CARD_PADDING} flex flex-col gap-3`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-sans text-sm font-semibold text-text">#{demanda.sequence}</span>
          <span className="font-sans text-sm text-text">
            {demanda.sheet?.title ?? "(sem título)"}
          </span>
          <Badge variant={entrega.variante}>{entrega.rotulo}</Badge>
          {/* Estado local e estado remoto são coisas diferentes, e a tela mostra os dois: uma
              demanda entregue ainda pode estar na fila sem dono do outro lado. */}
          {demanda.remoteStatus ? (
            <Badge variant={demanda.remoteStatus === "returned" ? "warning" : "inactive"}>
              {ROTULO_DO_ESTADO_REMOTO[demanda.remoteStatus] ?? demanda.remoteStatus}
            </Badge>
          ) : null}
        </div>
        <div className="flex gap-2">
          {demanda.deliveryStatus === "falhou" || demanda.deliveryStatus === "pendente" ? (
            <Button
              variant="secondary"
              disabled={ocupado}
              onClick={() => void agir(() => retryPresalesDemand(demanda.id))}
            >
              Reenviar
            </Button>
          ) : null}
          {demanda.deliveryStatus === "entregue" ? (
            <Button
              variant="secondary"
              disabled={ocupado}
              onClick={() => void agir(() => reconcilePresalesDemand(demanda.id))}
            >
              Atualizar estado
            </Button>
          ) : null}
          {/* F7 (D18): pedir o cancelamento. O botão some quando já há pedido aberto e quando a
              demanda acabou do outro lado — não há o que cancelar em nenhum dos dois casos. */}
          {podePedirCancelamento ? (
            <Button variant="secondary" disabled={ocupado} onClick={() => setPedindo((v) => !v)}>
              Cancelar demanda
            </Button>
          ) : null}
        </div>
      </div>

      {erro ? <InlineError message={erro} variant="text" /> : null}
      {demanda.deliveryError ? (
        <InlineError message={demanda.deliveryError} variant="text" />
      ) : null}
      {demanda.remoteReturnedReason ? (
        <p className="font-sans text-xs text-warning">Devolvida: {demanda.remoteReturnedReason}</p>
      ) : null}

      {/* F7 (D27/D29): o que já foi mandado e ainda não foi incorporado do outro lado. É o número
          que o PATCH devolve, e ele separa "eu mandei" de "eles decidiram". */}
      {demanda.remotePendingUpdates > 0 ? (
        <p
          className="font-sans text-xs text-text-soft"
          data-testid="presales-atualizacoes-pendentes"
        >
          {demanda.remotePendingUpdates} atualização(ões) enviada(s) aguardando decisão do
          pré-vendas{demanda.lastPatchAt ? ` · última em ${formatarData(demanda.lastPatchAt)}` : ""}
          .
        </p>
      ) : null}

      {/* F7 (D18): o pedido de cancelamento — formulário, pendência e desfecho — vive num
          componente próprio. Ele saiu daqui porque o cartão passou do teto de complexidade que o
          lint deste repositório cobra, e a saída é a certa: são três estados de UM assunto. */}
      <CancelamentoDaDemanda
        demanda={demanda}
        pendente={pendente}
        pedindo={pedindo}
        ocupado={ocupado}
        onFechar={() => setPedindo(false)}
        agir={agir}
      />

      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div>
          <dt className="font-sans text-xs text-text-soft">Enviada em</dt>
          <dd className="font-sans text-sm text-text">{formatarData(demanda.sentAt)}</dd>
        </div>
        <div>
          <dt className="font-sans text-xs text-text-soft">Por</dt>
          <dd className="font-sans text-sm text-text">{demanda.sentByName ?? "—"}</dd>
        </div>
        <div>
          <dt className="font-sans text-xs text-text-soft">Quem assumiu</dt>
          <dd className="font-sans text-sm text-text">
            {demanda.remoteAssignedTo ?? "ninguém ainda"}
          </dd>
        </div>
        <div>
          <dt className="font-sans text-xs text-text-soft">Referência</dt>
          <dd className="font-sans text-xs text-text-soft">{demanda.demandRef}</dd>
        </div>
      </dl>

      <MedicaoDaDemanda demanda={demanda} medias={medias} />

      {demanda.documentos.length > 0 ? (
        <ul className="flex flex-col gap-1">
          {demanda.documentos.map((doc) => (
            <li
              key={doc.id}
              className="flex flex-wrap items-center gap-2 font-sans text-xs text-text-soft"
            >
              <span className="text-text">{doc.filename}</span>
              <span>{formatarTamanho(Number(doc.sizeBytes))}</span>
              <span>· {ESTADOS_DE_UPLOAD[doc.uploadStatus] ?? doc.uploadStatus}</span>
              {doc.uploadError ? <span className="text-danger">— {doc.uploadError}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
      <PainelDoProjeto projeto={demanda.projeto} />
      <Timeline eventos={demanda.eventos} />
    </article>
  );
}

/**
 * F5 (D19, D20): o prazo desta demanda e o tempo dela ao lado da média da equipe.
 *
 * Os dois juntos, e não em painéis separados, porque é assim que o número é lido: "assumida em
 * 6 h" não diz nada sozinho — só diz alguma coisa ao lado de "a equipe costuma levar 11 h". A
 * média é da EQUIPE, e nunca da pessoa que assumiu (D20).
 *
 * Nada aparece quando não há o que mostrar. Uma linha de rótulos com travessões diria que a
 * pré-venda não respondeu, quando o que houve é que esta instalação não configurou prazo nenhum.
 */
/**
 * F7 do doc 16 (D18) — o cancelamento pedido pelo vendedor, no cartão da demanda.
 *
 * Três estados de um assunto só: o formulário do pedido, a pendência que espera o líder direto, e
 * o desfecho de quem já decidiu. Componente próprio porque `CartaoDaDemanda` já é grande — e
 * porque este bloco é o único do painel em que uma pessoa DECIDE, e não só lê.
 */
function CancelamentoDaDemanda({
  demanda,
  pendente,
  pedindo,
  ocupado,
  onFechar,
  agir,
}: {
  demanda: DemandaDto;
  pendente: DemandaCancelamentoDto | null;
  pedindo: boolean;
  ocupado: boolean;
  onFechar: () => void;
  agir: (acao: () => Promise<unknown>) => Promise<void>;
}) {
  const [justificativa, setJustificativa] = useState("");
  const decidido = demanda.cancelamentos?.find((c) => c.status !== "pendente") ?? null;

  return (
    <>
      {/* F7 (D27/D29): o que já foi mandado e ainda não foi incorporado do outro lado. É o número
          que o PATCH devolve, e ele separa "eu mandei" de "eles decidiram". */}
      {demanda.remotePendingUpdates > 0 ? (
        <p
          className="font-sans text-xs text-text-soft"
          data-testid="presales-atualizacoes-pendentes"
        >
          {demanda.remotePendingUpdates} atualização(ões) enviada(s) aguardando decisão do
          pré-vendas{demanda.lastPatchAt ? ` · última em ${formatarData(demanda.lastPatchAt)}` : ""}
          .
        </p>
      ) : null}

      {pedindo ? (
        <div className="flex flex-col gap-2" data-testid="presales-form-cancelamento">
          <p className="font-sans text-xs text-text-soft">
            O cancelamento precisa de justificativa e da aprovação do seu líder direto (D18). Nada é
            mandado ao pré-vendas antes disso.
          </p>
          <textarea
            value={justificativa}
            onChange={(e) => setJustificativa(e.target.value)}
            rows={3}
            data-testid="presales-cancelamento-justificativa"
            placeholder="Por que esta demanda deve ser cancelada?"
            className="w-full rounded border border-border bg-surface p-2 font-sans text-sm text-text"
          />
          <div className="flex gap-2">
            <Button
              disabled={ocupado || justificativa.trim().length < 10}
              data-testid="presales-cancelamento-enviar"
              onClick={() =>
                void agir(async () => {
                  await requestPresalesCancellation(demanda.id, justificativa.trim());
                  setJustificativa("");
                  onFechar();
                })
              }
            >
              Pedir cancelamento
            </Button>
            <Button variant="secondary" onClick={onFechar}>
              Voltar
            </Button>
          </div>
        </div>
      ) : null}

      {/* O pedido aberto, e os botões para quem o pedido NOMEOU como líder direto. O nome de quem
          decide aparece em voz alta: um "aguardando aprovação" sem dizer de quem manda todo mundo
          perguntar por aí. */}
      {pendente ? (
        <div
          className="flex flex-col gap-2 rounded border border-warning/40 bg-warning/5 p-2"
          data-testid="presales-cancelamento-pendente"
        >
          <p className="font-sans text-xs text-warning">
            Cancelamento pedido por {pendente.requestedByName ?? "—"}, aguardando{" "}
            {pendente.approverName ?? "o líder direto"}
            {pendente.approverKind === "org_admin" ? " (administrador da organização)" : ""}.
          </p>
          <p className="font-sans text-sm text-text">{pendente.justification}</p>
          <div className="flex gap-2">
            <Button
              variant="secondary"
              disabled={ocupado}
              data-testid="presales-cancelamento-recusar"
              onClick={() => void agir(() => decidePresalesCancellation(pendente.id, false))}
            >
              Recusar
            </Button>
            <Button
              disabled={ocupado}
              data-testid="presales-cancelamento-aprovar"
              onClick={() => void agir(() => decidePresalesCancellation(pendente.id, true))}
            >
              Aprovar cancelamento
            </Button>
          </div>
        </div>
      ) : null}

      {!pendente && decidido ? (
        <p
          className="font-sans text-xs text-text-soft"
          data-testid="presales-cancelamento-decidido"
        >
          Cancelamento {decidido.status} por {decidido.decidedByName ?? "—"}
          {decidido.status === "aprovado" ? ` · ${estadoDoCancelamento(decidido)}` : ""}
          {decidido.sendError ? ` · ${decidido.sendError}` : ""}
        </p>
      ) : null}
    </>
  );
}

/**
 * Onde o cancelamento aprovado está, do ponto de vista de quem pediu.
 *
 * Quatro estados, e a diferença entre os dois do meio é o que a D18 desenhou: o outro lado pode
 * ter cancelado NA HORA (a demanda estava na fila) ou registrado um pedido de encerramento que
 * quem assumiu conclui — e entre a aprovação e a confirmação podem passar dias.
 */
function estadoDoCancelamento(c: DemandaCancelamentoDto): string {
  if (c.acknowledgedAt) return "confirmado pelo pré-vendas";
  if (c.outcome === "cancellation_requested") return "aguardando quem assumiu encerrar";
  if (c.sentAt) return "entregue ao pré-vendas";
  return "a caminho do pré-vendas";
}

function MedicaoDaDemanda({
  demanda,
  medias,
}: {
  demanda: DemandaDto;
  medias: MediasDeRespostaDto | null;
}) {
  const prazo = estadoDoPrazo(demanda.remoteDueAt);
  // O tempo DESTA demanda sai do PRIMEIRO `assigned` da timeline. `reassigned` também é uma
  // atribuição, e pegá-lo mediria quanto tempo levou para trocar de pessoa.
  const assumida = [...demanda.eventos]
    .filter((e) => e.event === "assigned" && e.elapsedSinceSentSeconds !== null)
    .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt))[0];
  const venceu = demanda.eventos.some((e) => e.event === "sla_breached");

  if (!prazo && !assumida) return null;

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md border border-border-soft px-3 py-2">
      {prazo ? (
        <span className="font-sans text-xs text-text-soft">
          Prazo do pré-vendas:{" "}
          <span className={prazo.vencido ? "text-danger" : "text-text"}>
            {formatarData(demanda.remoteDueAt)} · {prazo.texto}
          </span>
        </span>
      ) : null}
      {venceu ? <Badge variant="danger">prazo vencido</Badge> : null}
      {assumida ? (
        <span className="font-sans text-xs text-text-soft">
          Assumida em <span className="text-text">{duracao(assumida.elapsedSinceSentSeconds)}</span>
          {medias?.ateAssumirSegundos !== null && medias !== null ? (
            <>
              {" · média da equipe "}
              <span className="text-text">{duracao(medias.ateAssumirSegundos)}</span>
              {/* O denominador vai junto: "11 h" sobre uma demanda só não é média. */}
              <span>
                {" "}
                ({medias.amostraAteAssumir} demanda(s), {medias.days} dias)
              </span>
            </>
          ) : null}
        </span>
      ) : null}
    </div>
  );
}

const VARIANTE_DA_SEVERIDADE: Record<string, "warning" | "danger" | "inactive"> = {
  baixa: "inactive",
  media: "warning",
  alta: "danger",
};

/**
 * F3 (D25): o retrato do projeto do lado do PreSales — status, escopo, riscos técnicos e POC.
 *
 * Só aparece depois que o outro lado manda o primeiro `PUT`. Um painel vazio com rótulos e
 * travessões diria que o pré-vendas não fez nada, quando o que houve é que ainda não contou.
 */
function PainelDoProjeto({ projeto }: { projeto: DemandaProjetoDto | null }) {
  if (!projeto) return null;
  return (
    <div className="flex flex-col gap-2 rounded-md border border-border-soft p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-sans text-xs font-semibold uppercase tracking-wide text-text-soft">
          Projeto no pré-vendas
        </span>
        <Badge variant={projeto.status === "completed" ? "success" : "inactive"}>
          {ROTULO_DO_STATUS_DO_PROJETO[projeto.status] ?? projeto.status}
        </Badge>
        {projeto.ownerName ? (
          <span className="font-sans text-xs text-text-soft">com {projeto.ownerName}</span>
        ) : null}
        {projeto.link ? (
          <a
            className="font-sans text-xs text-brand underline"
            href={projeto.link}
            target="_blank"
            rel="noreferrer"
          >
            Abrir no PreSales
          </a>
        ) : null}
      </div>

      {projeto.scopeSummary ? (
        <p className="font-sans text-sm text-text">{projeto.scopeSummary}</p>
      ) : null}

      {projeto.workingValue ? (
        /*
         * F4 do doc 16 (D21): esta frase MUDOU, e a mudança é a fase inteira em uma linha.
         *
         * Na F3 ela dizia "ainda não substitui o valor da oportunidade", porque não substituía
         * mesmo — a trilha não existia, e sobrescrever valor sem rastro é o que a D21 existe para
         * impedir. Com a trilha de pé, esse valor passa a valer, e a tela precisa dizer isso ou
         * mente na direção contrária: o vendedor veria o número mudar no funil e leria, ao lado,
         * que ele não muda nada.
         */
        <p className="font-sans text-xs text-text-soft">
          Valor em trabalho:{" "}
          <span className="text-text">
            {formatarDinheiro(projeto.workingValue.amount, projeto.workingValue.currency)}
          </span>{" "}
          — já aplicado ao valor da oportunidade, com registro na trilha de valor
        </p>
      ) : null}

      {projeto.technicalRisks.length > 0 ? (
        <ul className="flex flex-col gap-1">
          {projeto.technicalRisks.map((risco, i) => (
            <li key={`${i}-${risco.description}`} className="flex items-start gap-2">
              <Badge variant={VARIANTE_DA_SEVERIDADE[risco.severity ?? ""] ?? "inactive"}>
                {risco.severity ?? "risco"}
              </Badge>
              <span className="font-sans text-xs text-text">{risco.description}</span>
            </li>
          ))}
        </ul>
      ) : null}

      {projeto.poc?.exists ? (
        <p className="font-sans text-xs text-text-soft">
          POC:{" "}
          <span className="text-text">
            {projeto.poc.status
              ? (ROTULO_DO_STATUS_DA_POC[projeto.poc.status] ?? projeto.poc.status)
              : "em andamento"}
          </span>
          {projeto.poc.acceptance_decision
            ? ` — aceite: ${ROTULO_DA_DECISAO_DA_POC[projeto.poc.acceptance_decision] ?? projeto.poc.acceptance_decision}`
            : ""}
          {projeto.poc.accepted_at ? ` (${formatarData(projeto.poc.accepted_at)})` : ""}
        </p>
      ) : null}
    </div>
  );
}

/**
 * F3 (D30): a timeline detalhada.
 *
 * O horário mostrado é o do FATO. Quando a entrega atrasou, a linha diz também quando a mensagem
 * chegou — sem isso, uma demanda assumida às 9h e contada às 11h pareceria assumida às 11h, e a
 * medição de tempo de resposta (D20) mediria a rede em vez do trabalho.
 */
function Timeline({ eventos }: { eventos: DemandaEventoDto[] }) {
  if (eventos.length === 0) return null;
  return (
    <ol className="flex flex-col gap-2 border-l border-border-soft pl-3">
      {eventos.map((e) => {
        const atrasou =
          Math.abs(new Date(e.receivedAt).getTime() - new Date(e.occurredAt).getTime()) > 120_000;
        return (
          <li key={e.id} className="flex flex-col gap-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-sans text-sm text-text">
                {ROTULO_DO_EVENTO[e.event] ?? e.event}
              </span>
              {e.isMilestone ? <Badge variant="inactive">marco</Badge> : null}
              <span className="font-sans text-xs text-text-soft">{formatarData(e.occurredAt)}</span>
              {atrasou ? (
                <span className="font-sans text-xs text-text-soft">
                  (chegou em {formatarData(e.receivedAt)})
                </span>
              ) : null}
            </div>
            {e.actorName ? (
              <span className="font-sans text-xs text-text-soft">por {e.actorName}</span>
            ) : null}
            {e.reason ? <span className="font-sans text-xs text-warning">{e.reason}</span> : null}
            {e.note ? <span className="font-sans text-xs text-text-soft">{e.note}</span> : null}
          </li>
        );
      })}
    </ol>
  );
}

function formatarDinheiro(valor: number, moeda: string): string {
  try {
    return new Intl.NumberFormat("pt-BR", { style: "currency", currency: moeda }).format(valor);
  } catch {
    // Moeda que o Intl não conhece não pode derrubar o painel inteiro.
    return `${moeda} ${valor.toFixed(2)}`;
  }
}

function FormularioDeEnvio({
  opportunityId,
  onFechar,
  onEnviado,
}: {
  opportunityId: string;
  onFechar: () => void;
  onEnviado: () => void;
}) {
  const [rascunho, setRascunho] = useState<RascunhoDaFichaDto | null>(null);
  const [ficha, setFicha] = useState<Partial<ProjectSheetDto>>({});
  const [selecionados, setSelecionados] = useState<string[]>([]);
  const [objetivo, setObjetivo] = useState("");
  const [margem, setMargem] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    let cancelado = false;
    // `carregando` já nasce `true` (useState acima): reafirmá-lo aqui seria um setState síncrono
    // dentro do efeito, que dispara uma renderização em cascata sem mudar nada.
    draftPresalesSheet(opportunityId)
      .then((r) => {
        if (cancelado) return;
        setRascunho(r);
        setFicha(r.sheet);
        setSelecionados(r.documentos.filter((d) => d.enviavel).map((d) => d.id));
      })
      .catch((e) => {
        if (!cancelado) setErro(mensagemDeErro(e));
      })
      .finally(() => {
        if (!cancelado) setCarregando(false);
      });
    return () => {
      cancelado = true;
    };
  }, [opportunityId]);

  function alternarDocumento(id: string, marcado: boolean) {
    setSelecionados((atual) => (marcado ? [...atual, id] : atual.filter((outro) => outro !== id)));
  }

  function campo(nome: keyof ProjectSheetDto, valor: string) {
    setFicha((atual) => ({ ...atual, [nome]: valor }));
  }

  async function enviar() {
    setEnviando(true);
    try {
      await createPresalesDemand(opportunityId, {
        sheet: ficha as ProjectSheetDto,
        objective: objetivo || undefined,
        documentIds: selecionados,
        marginPercent: margem.trim() === "" ? undefined : Number(margem),
      });
      onEnviado();
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setEnviando(false);
    }
  }

  const documentos: DocumentoElegivelDto[] = rascunho?.documentos ?? [];

  return (
    <Dialog
      open
      onOpenChange={(aberto) => {
        if (!aberto) onFechar();
      }}
      title="Enviar para pré-vendas"
      description="A IA leu o texto já extraído dos documentos e propôs esta ficha. Confira antes de enviar — o pré-vendas abre o projeto com o que estiver aqui."
      className="max-w-3xl"
    >
      {carregando ? (
        <SkeletonStack />
      ) : (
        <div className="flex max-h-[65vh] flex-col gap-4 overflow-y-auto">
          {erro ? <InlineError message={erro} variant="banner" /> : null}
          {rascunho?.aviso ? (
            <p className="font-sans text-xs text-warning">{rascunho.aviso}</p>
          ) : null}
          {rascunho && rascunho.caracteresLidos > 0 ? (
            <p className="font-sans text-xs text-text-soft">
              A IA leu {rascunho.caracteresLidos.toLocaleString("pt-BR")} caracteres de{" "}
              {documentos.filter((d) => d.extractedChars > 0).length} documento(s).
            </p>
          ) : null}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Título" htmlFor="ficha-titulo" className="max-w-none">
              <Input
                id="ficha-titulo"
                value={ficha.title ?? ""}
                onChange={(e) => campo("title", e.target.value)}
              />
            </Field>
            <Field label="Vertical" htmlFor="ficha-vertical" className="max-w-none">
              <Input
                id="ficha-vertical"
                value={ficha.vertical ?? ""}
                onChange={(e) => campo("vertical", e.target.value)}
              />
            </Field>
            <Field
              label="Prazo de entrega"
              htmlFor="ficha-prazo"
              help="AAAA-MM-DD"
              className="max-w-none"
            >
              <Input
                id="ficha-prazo"
                type="date"
                value={ficha.deadline ?? ""}
                onChange={(e) => campo("deadline", e.target.value)}
              />
            </Field>
            <Field
              label="Validade da proposta"
              htmlFor="ficha-validade"
              help="AAAA-MM-DD"
              className="max-w-none"
            >
              <Input
                id="ficha-validade"
                type="date"
                value={ficha.proposal_validity_date ?? ""}
                onChange={(e) => campo("proposal_validity_date", e.target.value)}
              />
            </Field>
            <Field label="Orientação de marca" htmlFor="ficha-orientacao" className="max-w-none">
              <Select
                id="ficha-orientacao"
                value={ficha.ai_orientation_mode ?? ""}
                onValueChange={(v) => campo("ai_orientation_mode", v as ModoDeOrientacao)}
                options={MODOS_DE_ORIENTACAO.map((m) => ({
                  value: m,
                  label: ROTULO_DA_ORIENTACAO[m],
                }))}
                placeholder="Escolha"
              />
            </Field>
            <Field label="Modalidade de compra" htmlFor="ficha-modalidade" className="max-w-none">
              <Input
                id="ficha-modalidade"
                value={ficha.procurement_modality ?? ""}
                onChange={(e) => campo("procurement_modality", e.target.value)}
              />
            </Field>
            <Field label="Subtipo / critério" htmlFor="ficha-subtipo" className="max-w-none">
              <Input
                id="ficha-subtipo"
                value={ficha.procurement_subtype ?? ""}
                onChange={(e) => campo("procurement_subtype", e.target.value)}
              />
            </Field>
            <Field label="Idioma da proposta" htmlFor="ficha-idioma" className="max-w-none">
              <Select
                id="ficha-idioma"
                value={ficha.proposal_language ?? ""}
                onValueChange={(v) => campo("proposal_language", v)}
                options={IDIOMAS.map((i) => ({ value: i, label: i }))}
                placeholder="Escolha"
              />
            </Field>
          </div>

          <Field label="Descrição" htmlFor="ficha-descricao" className="max-w-none">
            <Textarea
              id="ficha-descricao"
              rows={4}
              value={ficha.description ?? ""}
              onChange={(e) => campo("description", e.target.value)}
            />
          </Field>
          <Field
            label="Trecho que sustenta a orientação de marca"
            htmlFor="ficha-orientacao-texto"
            className="max-w-none"
          >
            <Textarea
              id="ficha-orientacao-texto"
              rows={2}
              value={ficha.ai_orientation_text ?? ""}
              onChange={(e) => campo("ai_orientation_text", e.target.value)}
            />
          </Field>
          <Field
            label="O que você precisa da pré-venda"
            htmlFor="ficha-objetivo"
            className="max-w-none"
          >
            <Textarea
              id="ficha-objetivo"
              rows={2}
              value={objetivo}
              onChange={(e) => setObjetivo(e.target.value)}
            />
          </Field>
          <Field
            label="Margem (%)"
            htmlFor="ficha-margem"
            help="Opcional. Viaja no envelope para quem assumir a demanda (D33) e não é gravada na oportunidade."
          >
            <Input
              id="ficha-margem"
              type="number"
              value={margem}
              onChange={(e) => setMargem(e.target.value)}
            />
          </Field>

          <div className="flex flex-col gap-2">
            <h4 className="font-sans text-sm font-semibold text-text">Documentos que vão junto</h4>
            {documentos.length === 0 ? (
              <p className="font-sans text-xs text-text-soft">
                Esta oportunidade não tem documentos anexados.
              </p>
            ) : (
              documentos.map((doc) => (
                <label
                  key={doc.id}
                  className="flex flex-wrap items-center gap-2 font-sans text-xs text-text-soft"
                >
                  <input
                    type="checkbox"
                    checked={selecionados.includes(doc.id)}
                    disabled={!doc.enviavel}
                    onChange={(e) => alternarDocumento(doc.id, e.target.checked)}
                  />
                  <span className="text-text">{doc.fileName}</span>
                  <span>{formatarTamanho(doc.sizeBytes)}</span>
                  {/* O hash aparece porque é ele que o outro lado confere, e é ele que evita o
                      reenvio duplicado (D11) — não é enfeite técnico. */}
                  <span>
                    sha256 {doc.sha256 ? `${doc.sha256.slice(0, 12)}…` : "ainda não calculado"}
                  </span>
                  <span>
                    {doc.extractedChars > 0
                      ? `${doc.extractedChars.toLocaleString("pt-BR")} caracteres de texto`
                      : "sem texto extraído"}
                  </span>
                  {doc.motivo ? <span className="text-danger">— {doc.motivo}</span> : null}
                </label>
              ))
            )}
          </div>

          <div className="rounded-md border border-border bg-surface-soft p-3">
            <h4 className="font-sans text-xs font-semibold text-text">
              O que viaja, e o que não viaja
            </h4>
            <p className="font-sans text-xs text-text-soft">
              Vão: a empresa por referência (razão social, CNPJ e raiz, setor), o retrato da
              oportunidade (valor, probabilidade, margem quando informada, prazo, riscos, origem e
              etapa), esta ficha, os documentos marcados acima com o hash e o texto já extraído, e o
              seu nome como quem enviou.
            </p>
            <p className="font-sans text-xs text-text-soft">
              Não vai nenhum contato pessoal: nem pessoas da empresa, nem e-mail, nem telefone.
            </p>
          </div>
        </div>
      )}

      <div className="mt-4 flex justify-end gap-2">
        <Button variant="secondary" onClick={onFechar} disabled={enviando}>
          Cancelar
        </Button>
        <Button onClick={() => void enviar()} disabled={enviando || carregando}>
          {enviando ? "Enviando…" : "Enviar para pré-vendas"}
        </Button>
      </div>
    </Dialog>
  );
}
