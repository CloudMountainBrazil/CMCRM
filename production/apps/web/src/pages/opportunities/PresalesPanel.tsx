import { textoDaIA } from "../../shared/textoDaIA.js";
import { AvisoDeEspera } from "../../shared/AvisoDeEspera.js";
import { nomeDaDemanda } from "../../shared/codigos.js";
import { AvisoDeCustoDeIa, useCustoDeIa } from "../../shared/AvisoDeCustoDeIa.js";
import { InputNumero } from "../../shared/Formulario.js";
import { avisoDoNumero, lerNumero } from "../../shared/numero.js";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
  type ReactNode,
} from "react";
import {
  Badge,
  Button,
  Dialog,
  EmptyState,
  Field,
  Input,
  SectionCard,
  Select,
  SkeletonStack,
  Textarea,
} from "./ui.js";
import { listProposalsByOpportunity, type ProposalListItemDto } from "../../api/proposals.js";
import { rotuloDoStatusDaProposta, versaoExibida } from "../proposals/format.js";
import { AccountCard } from "../../shared/DetailCard.js";
import {
  AvisoSemVertical,
  catalogoVazio,
  escolhaPeloNome,
  SEM_ESCOLHA,
  useVerticals,
  VerticalFields,
  type EscolhaDeVertical,
} from "../../shared/VerticalFields.js";
import { ComEscrita } from "../../shared/ComEscrita.js";
import { InlineError } from "../../shared/InlineError.js";
import { usePresalesLiveUpdates } from "./usePresalesLiveUpdates.js";
import { PresalesTimelineAnimada } from "./PresalesTimelineAnimada.js";
import { PresalesFunilStepper } from "./PresalesFunilStepper.js";
import {
  duracao,
  estadoDoPrazo,
  formatarData,
  formatarTamanho,
  mensagemDeErro,
} from "./presalesFormatters.js";
import {
  createPresalesDemand,
  draftPresalesSheet,
  getPresalesResponseTimes,
  getPresalesStatus,
  IDIOMAS,
  listPresalesDemands,
  MODOS_DE_ORIENTACAO,
  novaChaveDeConfirmacao,
  reconcilePresalesDemand,
  ROTULO_DO_IDIOMA,
  requestPresalesCancellation,
  decidePresalesCancellation,
  retryPresalesDemand,
  retryPresalesCancellation,
  retryPresalesUpdates,
  ROTULO_DA_ORIENTACAO,
  ROTULO_DO_ESTADO_REMOTO,
  ROTULO_DA_DECISAO_DA_POC,
  ROTULO_DO_STATUS_DA_POC,
  ROTULO_DO_STATUS_DO_PROJETO,
  type DemandaCancelamentoDto,
  type DemandaDto,
  type DemandaProjetoDto,
  type DocumentoElegivelDto,
  type MediasDeRespostaDto,
  type ModoDeOrientacao,
  type PresalesStatusDto,
  type PreviaComercialDto,
  type ProjectSheetDto,
  type RascunhoDaFichaDto,
} from "../../api/presales.js";
import type { VerticalDto } from "../../api/verticals.js";
import { formatDecimalBR } from "../../shared/number.js";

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
  espelho: { rotulo: "Espelho do CMPCP", variante: "inactive" },
};

const ESTADOS_DE_UPLOAD: Record<string, string> = {
  pendente: "aguardando",
  enviado: "enviado",
  ja_existia: "já existia lá",
  falhou: "falhou",
};

/** "Entregue" só quando a demanda E todos os arquivos do envio estão no CMPCP. */
function estadoDaEntrega(demanda: DemandaDto) {
  if (demanda.deliveryStatus === "entregue") {
    if (demanda.documentos.some((d) => d.uploadStatus === "falhou"))
      return { rotulo: "Falta arquivo", variante: "danger" as const };
    if (demanda.documentos.some((d) => d.uploadStatus === "pendente"))
      return { rotulo: "Enviando arquivos", variante: "warning" as const };
  }
  return ESTADOS_DE_ENTREGA[demanda.deliveryStatus];
}

/**
 * Junta chamadas próximas no tempo numa só, sempre a MAIS RECENTE — extraído do corpo de
 * `PresalesPanel` só para não inflar a complexidade cognitiva daquele componente (o
 * comportamento é o mesmo, é reuso de forma, não de lógica de negócio).
 */
function useDebounced(fn: () => void, atrasoMs: number): () => void {
  const fnRef = useRef(fn);
  // Não pode mudar `.current` durante o render (react-hooks/refs) — só em efeito.
  useEffect(() => {
    fnRef.current = fn;
  });
  const pendente = useRef<ReturnType<typeof setTimeout> | null>(null);
  return () => {
    if (pendente.current) clearTimeout(pendente.current);
    pendente.current = setTimeout(() => fnRef.current(), atrasoMs);
  };
}

/**
 * Todo o estado e a busca de dados da aba, extraídos do componente por dois motivos: reduzir a
 * complexidade cognitiva de `PresalesPanel` (era só JSX condicional antes da F12 acrescentar o
 * canal de push e o resumo da proposta) e deixar o próprio canal auto-contido — quem lê o
 * componente não precisa entender o debounce ou o SSE para entender o que a tela mostra.
 *
 * F12 do doc 16 — o canal de push substitui o polling que a F3 tinha criado (D10, "o estado
 * mostrado ao vendedor é o estado real"). A F8 mediu o defeito do polling antigo: ele só rodava
 * enquanto havia demanda EM TRÂNSITO (`pendente`/`entregando`) e desligava assim que a entrega
 * terminava — exatamente o instante em que o trabalho técnico do outro lado começa (assumir,
 * analisar, propor). O canal SSE não tem esse ponto cego: ele ouve por toda a vida da demanda,
 * não só durante a entrega. `recarregarDebounced` existe porque vários eventos podem chegar em
 * sequência rápida — sem o debounce, cada um dispara a leitura completa e a tela pisca com
 * requisições redundantes.
 */
function usePresalesData(opportunityId: string | undefined) {
  const [status, setStatus] = useState<PresalesStatusDto | null>(null);
  const [demandas, setDemandas] = useState<DemandaDto[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [medias, setMedias] = useState<MediasDeRespostaDto | null>(null);
  const [propostas, setPropostas] = useState<ProposalListItemDto[] | null>(null);

  const recarregar = useCallback(async () => {
    if (!opportunityId) return;
    try {
      const [s, d, m, p] = await Promise.all([
        getPresalesStatus(),
        listPresalesDemands(opportunityId),
        getPresalesResponseTimes(),
        listProposalsByOpportunity(opportunityId),
      ]);
      setStatus(s);
      setDemandas(d);
      setMedias(m);
      setPropostas(p);
      setErro(null);
    } catch (e) {
      setErro(mensagemDeErro(e));
    }
  }, [opportunityId]);

  useEffect(() => {
    let cancelado = false;
    // O padrão com `cancelado`, e não `void recarregar()` direto, é o que faz o
    // `react-hooks/set-state-in-effect` aceitar um fetch de montagem — o guard é o que sinaliza
    // "isto é uma assinatura de um sistema externo", não uma chamada solta.
    Promise.all([
      getPresalesStatus(),
      listPresalesDemands(opportunityId ?? ""),
      getPresalesResponseTimes(),
      listProposalsByOpportunity(opportunityId ?? ""),
    ])
      .then(([s, d, m, p]) => {
        if (cancelado) return;
        setStatus(s);
        setDemandas(d);
        setMedias(m);
        setPropostas(p);
        setErro(null);
      })
      .catch((e: unknown) => {
        if (!cancelado) setErro(mensagemDeErro(e));
      });
    return () => {
      cancelado = true;
    };
  }, [opportunityId]);

  const recarregarDebounced = useDebounced(recarregar, 400);
  usePresalesLiveUpdates(opportunityId, recarregarDebounced, recarregarDebounced);

  return { status, demandas, erro, medias, propostas, recarregar };
}

/**
 * F14 (feedback do dono sobre a F13/F12, `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md`):
 * o card "Integração com o PreSales" (badge de estado, aviso de ambientes cruzados, chave do par,
 * "Verificar agora") saiu daqui — é estado da INSTALAÇÃO (D01: declarado no CMSaaS, nunca por
 * oportunidade), repetir isso em toda oportunidade era ruído, não informação. Mora agora em
 * Administração → Integrações → aba PreSales (`AdminIntegrationsPage.tsx`).
 *
 * O que fica NA oportunidade é só a ação (D07: o botão só existe no modo integrado) — sem card,
 * sem badge, sem verificação: quem está aqui já sabe se o CRM está integrado pelo simples fato de
 * o botão existir ou não.
 */
function BotaoEnviarParaPreVendas({
  status,
  onAbrirFormulario,
}: {
  status: PresalesStatusDto;
  onAbrirFormulario: () => void;
}) {
  if (!status.integrado) {
    return (
      <p className="font-sans type-aux text-text-soft">
        Este CRM ainda não está integrado com o CMPCP — quem administra a instalação resolve isso em
        Administração → Integrações → CMPCP.
      </p>
    );
  }
  return (
    <div>
      <Button onClick={onAbrirFormulario}>Enviar para o CMPCP</Button>
    </div>
  );
}

export function PresalesPanel({
  opportunityId,
  onEnviado,
}: {
  opportunityId?: string;
  /** 0174: o envio grava a vertical na oportunidade; a ficha de trás precisa reler. */
  onEnviado?: () => void;
}) {
  const { status, demandas, erro, medias, propostas, recarregar } = usePresalesData(opportunityId);
  const [formularioAberto, setFormularioAberto] = useState(false);
  const [demandaParaReabrir, setDemandaParaReabrir] = useState<DemandaDto | null>(null);
  const demandasAnterioresRef = useRef<DemandaDto[] | null>(null);

  /**
   * Parte C (F4 do doc 16): quando o pré-vendas DEVOLVE a demanda mais recente, o formulário
   * reabre sozinho para edição e reenvio — só na TRANSIÇÃO para "returned" (comparado com a
   * leitura anterior), nunca em toda recarga: senão o vendedor veria o modal reabrir de novo só
   * por revisitar a aba com uma devolução antiga. `!formularioAberto` evita interromper um envio
   * já em andamento (uma nova demanda sendo composta) para trocar o formulário por baixo dele.
   */
  useEffect(() => {
    if (!demandas || !status?.integrado) return;
    const anteriores = demandasAnterioresRef.current;
    if (anteriores && !formularioAberto) {
      for (const d of demandas) {
        const antes = anteriores.find((a) => a.id === d.id);
        if (d.remoteStatus === "returned" && antes?.remoteStatus !== "returned") {
          setDemandaParaReabrir(d);
          setFormularioAberto(true);
          break;
        }
      }
    }
    demandasAnterioresRef.current = demandas;
  }, [status, demandas, formularioAberto]);

  if (!opportunityId) return null;
  if (!status || !demandas) {
    return erro ? <InlineError message={erro} variant="banner" /> : <SkeletonStack />;
  }

  const demandaAtual =
    demandas.length > 0 ? demandas.reduce((a, b) => (a.sequence > b.sequence ? a : b)) : null;
  const somenteLeitura = !status.integrado;
  const devolvidaAgora = demandaAtual?.remoteStatus === "returned" ? demandaAtual : null;

  return (
    <div className="flex flex-col gap-4">
      {erro ? <InlineError message={erro} variant="banner" /> : null}

      <AcoesDaDemanda somenteLeitura={somenteLeitura}>
        {devolvidaAgora && !formularioAberto ? (
          <div
            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-warning/40 bg-warning/5 p-3"
            data-testid="presales-devolvida-banner"
          >
            <p className="font-sans type-aux text-warning">
              O CMPCP devolveu a demanda #{devolvidaAgora.sequence}
              {devolvidaAgora.remoteReturnedReason
                ? `: ${devolvidaAgora.remoteReturnedReason}`
                : "."}
            </p>
            <Button
              variant="secondary"
              onClick={() => {
                setDemandaParaReabrir(devolvidaAgora);
                setFormularioAberto(true);
              }}
            >
              Revisar e reenviar
            </Button>
          </div>
        ) : null}

        <BotaoEnviarParaPreVendas
          status={status}
          onAbrirFormulario={() => {
            setDemandaParaReabrir(null);
            setFormularioAberto(true);
          }}
        />

        {formularioAberto ? (
          <FormularioDeEnvio
            opportunityId={opportunityId}
            demandaParaReeditar={demandaParaReabrir}
            demandasAnteriores={demandas}
            onFechar={() => {
              setFormularioAberto(false);
              setDemandaParaReabrir(null);
            }}
            onEnviado={() => {
              setFormularioAberto(false);
              setDemandaParaReabrir(null);
              void recarregar();
              onEnviado?.();
            }}
          />
        ) : null}
      </AcoesDaDemanda>

      <ResumoDaProposta propostas={propostas} />

      <section className="flex flex-col gap-3">
        <h3 className="font-sans text-xs font-semibold text-text">
          Demandas desta oportunidade {demandas.length > 0 ? `(${demandas.length})` : ""}
        </h3>
        {demandas.length === 0 ? (
          <EmptyState
            title="Nenhuma demanda enviada"
            description="Quando esta oportunidade for enviada ao CMPCP, cada envio aparece aqui com o estado da entrega."
          />
        ) : (
          <ListaDeDemandas
            demandas={demandas}
            cartao={(demanda) => (
              <CartaoDaDemanda
                key={demanda.id}
                demanda={demanda}
                medias={medias}
                onMudou={() => void recarregar()}
                somenteLeitura={somenteLeitura}
              />
            )}
          />
        )}
      </section>
    </div>
  );
}

const DEMANDAS_ABERTAS = 3;

/** Lista longa: as três mais novas à vista, as anteriores recolhidas. */
export function ListaDeDemandas({
  demandas,
  cartao,
}: {
  demandas: DemandaDto[];
  cartao: (demanda: DemandaDto) => ReactNode;
}) {
  const ordem = [...demandas].sort((a, b) => b.sequence - a.sequence);
  const antigas = ordem.slice(DEMANDAS_ABERTAS);
  return (
    <>
      {ordem.slice(0, DEMANDAS_ABERTAS).map(cartao)}
      {antigas.length ? (
        <details className="rounded-md border border-border px-3">
          <summary className="min-h-11 cursor-pointer content-center type-aux font-semibold text-text">
            Demandas anteriores ({antigas.length})
          </summary>
          <div className="flex flex-col gap-3 pb-3">{antigas.map(cartao)}</div>
        </details>
      ) : null}
    </>
  );
}

/**
 * F12 do doc 16 (D22): a proposta que o Pre-Sales devolveu completa — itens, documento, resumo,
 * link e todas as versões — resumida aqui, com a UI de verdade (itens, documento, aprovação)
 * vivendo onde já vive, na aba Propostas (`ProposalsPanel.tsx`). Reconstruir aquela UI aqui
 * duplicaria uma tela que já existe; o que faltava era só o vendedor saber, sem trocar de aba,
 * que uma proposta chegou.
 */
function ResumoDaProposta({ propostas }: { propostas: ProposalListItemDto[] | null }) {
  const doPreSales = (propostas ?? []).filter((p) => p.origin === "presales");
  const versoes = [...doPreSales].sort((a, b) => b.version - a.version);
  const recente = versoes[0];
  if (!recente) return null;
  return (
    <AccountCard title="Proposta do CMPCP">
      <p className="font-sans text-xs text-text" data-testid="presales-resumo-da-proposta">
        Versão {versaoExibida(recente)} ·{" "}
        {recente.priceMissing
          ? "sem preço"
          : formatarDinheiro(Number(recente.totalValue), recente.currency)}{" "}
        · {minusculaInicial(rotuloDoStatusDaProposta(recente))}
        {versoes.length > 1 ? ` · ${versoes.length} versões no histórico` : ""}
      </p>
      <p className="font-sans type-aux text-text-soft">
        {recente.itemCount} {recente.itemCount === 1 ? "item" : "itens"} — histórico completo e
        aprovação na aba Propostas desta oportunidade.
      </p>
    </AccountCard>
  );
}

/** Só a primeira letra: "Entregue pelo CMPCP" não vira "cmpcp". */
function minusculaInicial(texto: string): string {
  return texto.charAt(0).toLowerCase() + texto.slice(1);
}

/** Ação sobre a demanda exige ligação com o CMPCP e permissão de escrita. */
function AcoesDaDemanda({
  somenteLeitura,
  children,
}: {
  somenteLeitura: boolean;
  children: ReactNode;
}) {
  return somenteLeitura ? null : <ComEscrita>{children}</ComEscrita>;
}

/**
 * Obra 2 (frente 1B): a antiga `FaseBar` — fileira de marcos sobre o `TimelineRail` — saiu daqui.
 * Quem mostra a fase da demanda agora é a lista de etapas (`PresalesFunilStepper.tsx`), que lê o
 * NOME do evento (e não `is_milestone`) e mostra também o que ainda não aconteceu.
 */

/** R2-05: nada volta a sair sem a pessoa ver o que vai e confirmar. */
function ConfirmacaoDoReenvio({
  aberto,
  demanda,
  ocupado,
  onVoltar,
  onConfirmar,
}: {
  aberto: boolean;
  demanda: DemandaDto;
  ocupado: boolean;
  onVoltar: () => void;
  onConfirmar: () => void;
}) {
  if (!aberto) return null;
  const soArquivos = demanda.deliveryStatus === "entregue";
  const arquivos = demanda.documentos.filter(
    (d) => d.uploadStatus !== "ja_existia" && (!soArquivos || d.uploadStatus !== "enviado"),
  );
  return (
    <div
      role="alert"
      className="flex flex-col gap-2 rounded-md border border-border p-3"
      data-testid="presales-confirmar-reenvio"
    >
      <p className="font-sans type-aux text-text">
        {soArquivos
          ? `Reenviar ao CMPCP os arquivos que faltam da demanda #${demanda.sequence}?`
          : `Reenviar ao CMPCP a demanda #${demanda.sequence}, com a ficha já confirmada? Não abre um pedido novo.`}
      </p>
      {arquivos.length > 0 ? (
        <ul className="flex flex-col gap-1 font-sans type-aux text-text-soft">
          {arquivos.map((d) => (
            <li key={d.id} className="break-all">
              {d.filename} · sha256 {d.sha256.slice(0, 12)}…
            </li>
          ))}
        </ul>
      ) : (
        <p className="font-sans type-aux text-text-soft">Nenhum arquivo: só a ficha.</p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button disabled={ocupado} onClick={onConfirmar}>
          Confirmar reenvio
        </Button>
        <Button variant="secondary" disabled={ocupado} onClick={onVoltar}>
          Voltar
        </Button>
      </div>
    </div>
  );
}

/** LOTE17: a atualização que não chegou, e o envio do mesmo pedido. */
function AtualizacaoPresa({
  erro,
  somenteLeitura,
  ocupado,
  onEnviar,
}: {
  erro: string | null | undefined;
  somenteLeitura: boolean;
  ocupado: boolean;
  onEnviar: () => void;
}) {
  if (!erro) return null;
  return (
    <div className="flex flex-col items-start gap-2" data-testid="presales-atualizacao-presa">
      <InlineError message={erro} variant="text" />
      <AcoesDaDemanda somenteLeitura={somenteLeitura}>
        <Button variant="secondary" disabled={ocupado} onClick={onEnviar}>
          Enviar atualização de novo
        </Button>
      </AcoesDaDemanda>
    </div>
  );
}

export function CartaoDaDemanda({
  demanda,
  medias,
  onMudou,
  somenteLeitura = false,
}: {
  demanda: DemandaDto;
  medias: MediasDeRespostaDto | null;
  onMudou: () => void;
  somenteLeitura?: boolean;
}) {
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const entrega = estadoDaEntrega(demanda);
  // F7 (D18): o formulário do pedido de cancelamento, aberto sob demanda.
  const [pedindo, setPedindo] = useState(false);
  const [confirmandoReenvio, setConfirmandoReenvio] = useState(false);
  const pendente = demanda.cancelamentos?.find((c) => c.status === "pendente") ?? null;
  const podePedirCancelamento = cabePedirCancelamento(demanda);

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
    // F12 do doc 16 (item 09 do catálogo do dono, F8): o cartão compartilhado que o painel
    // vizinho (`ValueTrailPanel`, `CompanyDetailPage`) já usa — não mais uma casca própria.
    <AccountCard
      title={`Demanda #${demanda.sequence} · ${demanda.sheet?.title ?? "(sem título)"}`}
      action={
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={entrega.variante}>{entrega.rotulo}</Badge>
          {/* Estado local e estado remoto são coisas diferentes, e a tela mostra os dois: uma
              demanda entregue ainda pode estar na fila sem dono do outro lado. */}
          {demanda.remoteStatus ? (
            <Badge variant={demanda.remoteStatus === "returned" ? "warning" : "inactive"}>
              {ROTULO_DO_ESTADO_REMOTO[demanda.remoteStatus] ?? demanda.remoteStatus}
            </Badge>
          ) : null}
          <AcoesDaDemanda somenteLeitura={somenteLeitura}>
            {demanda.deliveryStatus === "falhou" || demanda.deliveryStatus === "pendente" ? (
              <Button
                variant="secondary"
                disabled={ocupado}
                onClick={() => setConfirmandoReenvio(true)}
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
          </AcoesDaDemanda>
        </div>
      }
    >
      <ConfirmacaoDoReenvio
        aberto={confirmandoReenvio}
        demanda={demanda}
        ocupado={ocupado}
        onVoltar={() => setConfirmandoReenvio(false)}
        onConfirmar={() => {
          setConfirmandoReenvio(false);
          void agir(() => retryPresalesDemand(demanda.id));
        }}
      />

      <PresalesFunilStepper demanda={demanda} />

      {erro ? <InlineError message={erro} variant="text" /> : null}
      {demanda.deliveryError ? (
        <InlineError message={demanda.deliveryError} variant="text" />
      ) : null}
      <AtualizacaoPresa
        erro={demanda.atualizacaoNaoEnviada}
        somenteLeitura={somenteLeitura}
        ocupado={ocupado}
        onEnviar={() => void agir(() => retryPresalesUpdates(demanda.id))}
      />
      {demanda.proximaTentativa ? (
        <p className="font-sans type-aux text-warning">
          <AvisoDeEspera
            oQue="demanda"
            botao="Reenviar"
            em={demanda.proximaTentativa.em}
            onPassouAHora={onMudou}
          />
        </p>
      ) : null}
      {demanda.remoteReturnedReason ? (
        <p className="font-sans type-aux text-warning">Devolvida: {demanda.remoteReturnedReason}</p>
      ) : null}

      {/* F7 (D27/D29): o que já foi mandado e ainda não foi incorporado do outro lado. É o número
          que o PATCH devolve, e ele separa "eu mandei" de "eles decidiram". */}
      {demanda.remotePendingUpdates > 0 ? (
        <p
          className="font-sans type-aux text-text-soft"
          data-testid="presales-atualizacoes-pendentes"
        >
          {demanda.remotePendingUpdates} atualização(ões) enviada(s) aguardando decisão do CMPCP
          {demanda.lastPatchAt ? ` · última em ${formatarData(demanda.lastPatchAt)}` : ""}.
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
        somenteLeitura={somenteLeitura}
      />

      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div>
          <dt className="font-sans type-aux text-text-soft">Enviada em</dt>
          <dd className="font-sans text-xs text-text">{formatarData(demanda.sentAt)}</dd>
        </div>
        <div>
          <dt className="font-sans type-aux text-text-soft">Por</dt>
          <dd className="font-sans text-xs text-text">{demanda.sentByName ?? "—"}</dd>
        </div>
        <div>
          <dt className="font-sans type-aux text-text-soft">Quem assumiu</dt>
          <dd className="font-sans text-xs text-text">
            {demanda.remoteAssignedTo ?? "ninguém ainda"}
          </dd>
        </div>
        <div>
          <dt className="font-sans type-aux text-text-soft">Referência</dt>
          <dd className="font-sans type-aux text-text-soft">
            {nomeDaDemanda(demanda.demandRef) ?? demanda.demandRef}
            {nomeDaDemanda(demanda.demandRef) ? (
              <details>
                <summary className="cursor-pointer">Detalhe técnico</summary>
                <span className="break-all font-mono">{demanda.demandRef}</span>
              </details>
            ) : null}
          </dd>
        </div>
      </dl>

      <MedicaoDaDemanda demanda={demanda} medias={medias} />

      {demanda.documentos.length > 0 ? (
        <ul className="flex flex-col gap-1">
          {demanda.documentos.map((doc) => (
            <li
              key={doc.id}
              className="flex flex-wrap items-center gap-2 font-sans type-aux text-text-soft"
            >
              <span className="text-text">{doc.filename}</span>
              <span>{formatarTamanho(Number(doc.sizeBytes))}</span>
              <span>· {ESTADOS_DE_UPLOAD[doc.uploadStatus] ?? doc.uploadStatus}</span>
              {doc.uploadError ? <span className="text-danger">— {doc.uploadError}</span> : null}
              {/* Mesma rota do Reenviar: numa demanda entregue ela só sobe o que falta. */}
              {!somenteLeitura &&
              doc.uploadStatus === "falhou" &&
              demanda.deliveryStatus === "entregue" ? (
                <ComEscrita>
                  <Button
                    variant="secondary"
                    disabled={ocupado}
                    onClick={() => setConfirmandoReenvio(true)}
                  >
                    Reenviar arquivo
                  </Button>
                </ComEscrita>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      <PainelDoProjeto projeto={demanda.projeto} cancelada={demanda.remoteStatus === "cancelled"} />
      <PresalesTimelineAnimada demanda={demanda} />
    </AccountCard>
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
export function CancelamentoDaDemanda({
  demanda,
  pendente,
  pedindo,
  ocupado,
  onFechar,
  agir,
  somenteLeitura = false,
}: {
  demanda: DemandaDto;
  pendente: DemandaCancelamentoDto | null;
  pedindo: boolean;
  ocupado: boolean;
  onFechar: () => void;
  agir: (acao: () => Promise<unknown>) => Promise<void>;
  somenteLeitura?: boolean;
}) {
  const [justificativa, setJustificativa] = useState("");
  const decidido = demanda.cancelamentos?.find((c) => c.status !== "pendente") ?? null;

  return (
    <>
      {/* F7 (D27/D29): o que já foi mandado e ainda não foi incorporado do outro lado. É o número
          que o PATCH devolve, e ele separa "eu mandei" de "eles decidiram". */}
      {demanda.remotePendingUpdates > 0 ? (
        <p
          className="font-sans type-aux text-text-soft"
          data-testid="presales-atualizacoes-pendentes"
        >
          {demanda.remotePendingUpdates} atualização(ões) enviada(s) aguardando decisão do CMPCP
          {demanda.lastPatchAt ? ` · última em ${formatarData(demanda.lastPatchAt)}` : ""}.
        </p>
      ) : null}

      {pedindo ? (
        <div className="flex flex-col gap-2" data-testid="presales-form-cancelamento">
          <p className="font-sans type-aux text-text-soft">
            O cancelamento precisa de justificativa e de aprovação: a do líder direto ou, não
            havendo outra pessoa habilitada, a sua, com registro. Nada é mandado ao CMPCP antes
            disso.
          </p>
          <textarea
            value={justificativa}
            onChange={(e) => setJustificativa(e.target.value)}
            rows={3}
            data-testid="presales-cancelamento-justificativa"
            placeholder="Por que esta demanda deve ser cancelada?"
            className="w-full rounded border border-border bg-surface p-2 font-sans text-xs text-text"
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

      {pendente ? (
        <PendenciaDoCancelamento
          pendente={pendente}
          ocupado={ocupado}
          agir={agir}
          somenteLeitura={somenteLeitura}
        />
      ) : null}

      {!pendente && decidido ? <DesfechoDoCancelamento demanda={demanda} c={decidido} /> : null}
      {!pendente && decidido?.podeReenviar ? (
        <AcoesDaDemanda somenteLeitura={somenteLeitura}>
          <div>
            <Button
              variant="secondary"
              disabled={ocupado}
              data-testid="presales-cancelamento-reenviar"
              onClick={() => void agir(() => retryPresalesCancellation(decidido.id))}
            >
              Enviar cancelamento de novo
            </Button>
          </div>
        </AcoesDaDemanda>
      ) : null}
    </>
  );
}

/**
 * O pedido aberto, e os botões para quem pode decidir. O nome de quem decide aparece em voz alta:
 * um "aguardando aprovação" sem dizer de quem manda todo mundo perguntar por aí.
 */
function PendenciaDoCancelamento({
  pendente,
  ocupado,
  agir,
  somenteLeitura,
}: {
  pendente: DemandaCancelamentoDto;
  ocupado: boolean;
  agir: (acao: () => Promise<unknown>) => Promise<void>;
  somenteLeitura: boolean;
}) {
  return (
    <div
      className="flex flex-col gap-2 rounded border border-warning/40 bg-warning/5 p-2"
      data-testid="presales-cancelamento-pendente"
    >
      <p className="font-sans type-aux text-warning">
        Cancelamento pedido por {pendente.requestedByName ?? "—"}
        {pendente.approverIsRequester ? (
          ". Não havia outra pessoa habilitada: quem pediu decide, e fica registrado."
        ) : (
          <>
            , aguardando {pendente.approverName ?? "o líder direto"}
            {pendente.approverKind === "org_admin" ? " (administrador da organização)" : ""}.
          </>
        )}
      </p>
      <p className="font-sans text-xs text-text">{pendente.justification}</p>
      {pendente.viewerCanDecide === false ? (
        <p className="type-aux text-text-muted">
          {pendente.approverIsRequester
            ? "Agora há outra pessoa habilitada: um administrador decide este pedido."
            : `Só ${pendente.approverName ?? "o líder direto"} ou um administrador decide este pedido.`}
        </p>
      ) : null}
      <AcoesDaDemanda somenteLeitura={somenteLeitura}>
        <div className="flex gap-2">
          <Button
            variant="secondary"
            disabled={ocupado || pendente.viewerCanDecide === false}
            data-testid="presales-cancelamento-recusar"
            onClick={() => void agir(() => decidePresalesCancellation(pendente.id, false))}
          >
            Recusar
          </Button>
          <Button
            disabled={ocupado || pendente.viewerCanDecide === false}
            data-testid="presales-cancelamento-aprovar"
            onClick={() => void agir(() => decidePresalesCancellation(pendente.id, true))}
          >
            Aprovar cancelamento
          </Button>
        </div>
      </AcoesDaDemanda>
    </div>
  );
}

/** Pedido decidido: o motivo, quem pediu, quem decidiu, quando, e onde está no CMPCP. */
function DesfechoDoCancelamento({
  demanda,
  c,
}: {
  demanda: DemandaDto;
  c: DemandaCancelamentoDto;
}) {
  const encerramento = demanda.eventos?.find((e) => e.event === "cancellation_ack");
  return (
    <div
      className="flex flex-col gap-1 font-sans type-aux text-text-soft"
      data-testid="presales-cancelamento-decidido"
    >
      <p className="text-text">Motivo do cancelamento: {c.justification}</p>
      <p>
        Pedido por {c.requestedByName ?? "—"} em {formatarData(c.createdAt)}.
      </p>
      <p>
        Cancelamento {c.status} por {c.decidedByName ?? "—"} em {formatarData(c.decidedAt)}
        {c.selfDecided ? " (sem outra pessoa habilitada, decidiu o próprio pedido)" : ""}.
      </p>
      {c.decisionNote ? <p>Observação de quem decidiu: {c.decisionNote}</p> : null}
      {c.status === "aprovado" ? (
        <p>
          Situação: {estadoDoCancelamento(c)}
          {c.acknowledgedAt ? ` em ${formatarData(c.acknowledgedAt)}` : ""}
          {encerramento?.actorName ? ` · encerrada por ${encerramento.actorName}` : ""}.
        </p>
      ) : null}
      {c.sendError ? <p className="text-danger">{c.sendError}</p> : null}
    </div>
  );
}

/** Aprovado e a caminho (ou com quem assumiu): pedir de novo só se o envio falhou. */
export function cabePedirCancelamento(
  demanda: Pick<DemandaDto, "deliveryStatus" | "remoteStatus" | "cancelamentos">,
): boolean {
  return (
    demanda.deliveryStatus === "entregue" &&
    !demanda.cancelamentos?.some(
      (c) => c.status === "pendente" || (c.status === "aprovado" && !c.sendError),
    ) &&
    !["returned", "cancelled", "completed"].includes(demanda.remoteStatus ?? "")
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
  if (c.acknowledgedAt) return "confirmado pelo CMPCP";
  if (c.outcome === "cancellation_requested") return "aguardando quem assumiu encerrar";
  if (c.sendError) return "não foi entregue ao CMPCP";
  if (c.sentAt) return "entregue ao CMPCP";
  return "a caminho do CMPCP";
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
        <span className="font-sans type-aux text-text-soft">
          Prazo do CMPCP:{" "}
          <span className={prazo.vencido ? "text-danger" : "text-text"}>
            {formatarData(demanda.remoteDueAt)} · {prazo.texto}
          </span>
        </span>
      ) : null}
      {venceu ? <Badge variant="danger">prazo vencido</Badge> : null}
      {assumida ? (
        <span className="font-sans type-aux text-text-soft">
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

/** O CMPCP não muda o status do projeto no cancelamento: quem vale é o da demanda. */
function SeloDoProjeto({ status, cancelada }: { status: string; cancelada: boolean }) {
  if (cancelada) {
    return (
      <span data-testid="presales-projeto-cancelado">
        <Badge variant="danger">Demanda cancelada</Badge>
      </span>
    );
  }
  return (
    <Badge variant={status === "completed" ? "success" : "inactive"}>
      {ROTULO_DO_STATUS_DO_PROJETO[status] ?? status}
    </Badge>
  );
}

/**
 * F3 (D25): o retrato do projeto do lado do PreSales — status, escopo, riscos técnicos e POC.
 *
 * Só aparece depois que o outro lado manda o primeiro `PUT`. Um painel vazio com rótulos e
 * travessões diria que o pré-vendas não fez nada, quando o que houve é que ainda não contou.
 */
function PainelDoProjeto({
  projeto,
  cancelada,
}: {
  projeto: DemandaProjetoDto | null;
  cancelada: boolean;
}) {
  if (!projeto) return null;
  return (
    <div className="flex flex-col gap-2 rounded-md border border-border-soft p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-sans text-xs font-semibold text-text-soft">Projeto no CMPCP</span>
        <SeloDoProjeto status={projeto.status} cancelada={cancelada} />
        {projeto.ownerName ? (
          <span className="font-sans type-aux text-text-soft">com {projeto.ownerName}</span>
        ) : null}
        {projeto.link ? (
          <a
            className="font-sans type-aux text-brand underline"
            href={projeto.link}
            target="_blank"
            rel="noreferrer"
          >
            Abrir no CMPCP
          </a>
        ) : null}
      </div>

      {projeto.scopeSummary ? (
        <p className="font-sans text-xs text-text">{projeto.scopeSummary}</p>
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
        <p className="font-sans type-aux text-text-soft">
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
              <span className="font-sans type-aux text-text">{risco.description}</span>
            </li>
          ))}
        </ul>
      ) : null}

      {projeto.poc?.exists ? (
        <p className="font-sans type-aux text-text-soft">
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
 * F3 (D30): a timeline detalhada — a partir da F4 (item 09 do catálogo do dono), redesenhada como
 * trilho HORIZONTAL animado (`PresalesTimelineAnimada.tsx`, ponto animado percorrendo o caminho
 * entre eventos + rodapé com rotação de detalhes reais). Extraída para arquivo próprio porque o
 * componente cresceu bastante (layout calculado + tooltip por evento + rodapé rotativo) — mesmo
 * motivo que já levou `usePresalesLiveUpdates` para fora deste arquivo.
 */

function formatarDinheiro(valor: number, moeda: string): string {
  try {
    return new Intl.NumberFormat("pt-BR", { style: "currency", currency: moeda }).format(valor);
  } catch {
    // Moeda que o Intl não conhece não pode derrubar o painel inteiro.
    return `${moeda} ${formatDecimalBR(valor, 2)}`;
  }
}

/**
 * Parte A (F4 do doc 16): "nada fica opcional" — a lista dos campos da ficha que precisam estar
 * preenchidos, mais o mínimo de 1 documento, checados fora do JSX para o botão e a mensagem de
 * pendência lerem da MESMA fonte. `procurement_subtype`, `ai_orientation_text` e `margem`
 * continuam opcionais — não estão nesta lista porque o pedido do dono não os incluiu.
 */
const CAMPOS_OBRIGATORIOS: { chave: keyof ProjectSheetDto; rotulo: string }[] = [
  { chave: "title", rotulo: "Título" },
  { chave: "vertical", rotulo: "Vertical" },
  { chave: "description", rotulo: "Descrição" },
  { chave: "deadline", rotulo: "Prazo de entrega" },
  { chave: "proposal_validity_date", rotulo: "Validade da proposta" },
  { chave: "output_language", rotulo: "Idioma de saída" },
  { chave: "proposal_language", rotulo: "Idioma da proposta" },
  { chave: "ai_orientation_mode", rotulo: "Orientação de marca" },
  { chave: "procurement_modality", rotulo: "Modalidade de compra" },
];

function calcularPendencias(ficha: Partial<ProjectSheetDto>): string[] {
  const campos = CAMPOS_OBRIGATORIOS.filter((c) => !String(ficha[c.chave] ?? "").trim()).map(
    (c) => c.rotulo,
  );
  return campos;
}

/**
 * Parte C: a ficha inicial do formulário. Sem `reeditando`, é o rascunho novo da IA. Com
 * `reeditando` (reabertura por devolução), parte do que foi ENVIADO da vez anterior.
 *
 * R4-3-008: nenhum arquivo entra marcado por omissão. Na reabertura voltam marcados só os que
 * foram na vez anterior e ainda podem ir.
 */
function fichaInicial(
  r: RascunhoDaFichaDto,
  reeditando: DemandaDto | null,
): { ficha: Partial<ProjectSheetDto>; objetivo: string; selecionados: string[] } {
  if (!reeditando) return { ficha: r.sheet, objetivo: "", selecionados: [] };
  const idsAnteriores = new Set(
    reeditando.documentos.map((d) => d.documentRef.replace(/^doc-/, "")),
  );
  const selecionados = r.documentos
    .filter((d) => d.enviavel && idsAnteriores.has(d.id))
    .map((d) => d.id);
  return { ficha: reeditando.sheet, objetivo: reeditando.objective ?? "", selecionados };
}

/** O sha256 que estava na tela: se o arquivo mudar até o envio, a API recusa. */
function hashesConferidos(
  documentos: DocumentoElegivelDto[],
  marcados: string[],
): Record<string, string> {
  return Object.fromEntries(
    documentos
      .filter((d) => marcados.includes(d.id) && d.sha256)
      .map((d) => [d.id, d.sha256 as string]),
  );
}

function DocumentosParaEnviar({
  documentos,
  selecionados,
  onAlternar,
}: {
  documentos: DocumentoElegivelDto[];
  selecionados: string[];
  onAlternar: (id: string, marcado: boolean) => void;
}) {
  if (documentos.length === 0) {
    return (
      <p className="font-sans type-aux text-text-soft">
        Esta oportunidade não tem documentos anexados.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      {documentos.map((doc) => (
        <label
          key={doc.id}
          className="flex flex-wrap items-center gap-2 font-sans type-aux text-text-soft"
        >
          <input
            type="checkbox"
            checked={selecionados.includes(doc.id)}
            disabled={!doc.enviavel}
            onChange={(e) => onAlternar(doc.id, e.target.checked)}
          />
          <span className="text-text">{doc.fileName}</span>
          <span>{formatarTamanho(doc.sizeBytes)}</span>
          <span>{doc.sha256 ? "esta versão será conferida no envio" : "ainda processando"}</span>
          <span>
            {doc.extractedChars > 0
              ? `${doc.extractedChars.toLocaleString("pt-BR")} caracteres de texto`
              : "sem texto extraído"}
          </span>
          {doc.motivo ? <span className="text-danger">— {doc.motivo}</span> : null}
        </label>
      ))}
    </div>
  );
}

function InfoDoRascunho({
  erro,
  rascunho,
  documentosComTexto,
}: {
  erro: string | null;
  rascunho: RascunhoDaFichaDto | null;
  documentosComTexto: number;
}) {
  return (
    <>
      {erro ? <InlineError message={erro} variant="banner" /> : null}
      {rascunho?.aviso ? <p className="font-sans type-aux text-warning">{rascunho.aviso}</p> : null}
      {rascunho && rascunho.caracteresLidos > 0 ? (
        <p className="font-sans type-aux text-text-soft">
          A IA leu {rascunho.caracteresLidos.toLocaleString("pt-BR")} caracteres de{" "}
          {documentosComTexto} documento(s).
        </p>
      ) : null}
    </>
  );
}

/** Parte C: o motivo da devolução e o histórico de tentativas anteriores desta oportunidade. */
function HistoricoDeDevolucao({
  reeditando,
  tentativasAnteriores,
}: {
  reeditando: DemandaDto;
  tentativasAnteriores: DemandaDto[];
}) {
  return (
    <SectionCard title="Devolvida pelo CMPCP — revise e reenvie" density="compacta">
      <p className="font-sans type-aux text-warning">
        {reeditando.remoteReturnedReason
          ? `Motivo: ${reeditando.remoteReturnedReason}`
          : "O CMPCP devolveu esta demanda sem motivo registrado."}
      </p>
      {tentativasAnteriores.length > 0 ? (
        <ul className="mt-2 flex flex-col gap-1" data-testid="presales-historico-tentativas">
          {tentativasAnteriores.map((d) => (
            <li key={d.id} className="font-sans type-aux text-text-soft">
              Tentativa #{d.sequence} · enviada em {formatarData(d.sentAt)}
              {d.remoteReturnedReason ? ` · devolvida: ${d.remoteReturnedReason}` : ""}
            </li>
          ))}
        </ul>
      ) : null}
    </SectionCard>
  );
}

/** R2-01: os sete campos comerciais, como vão. Ausente não é zero nem lista vazia. */
function CamposComerciais({
  comercial,
  margem,
}: {
  comercial: PreviaComercialDto | undefined;
  margem: string;
}) {
  if (!comercial) return null;
  const semDado = "não informado";
  const linhas: [string, string][] = [
    [
      "Valor",
      comercial.value === null
        ? semDado
        : comercial.value.toLocaleString("pt-BR", {
            style: "currency",
            currency: comercial.currency,
          }),
    ],
    ["Margem informada", margem.trim() === "" ? "não informada" : `${margem.trim()}%`],
    ["Probabilidade", comercial.probability === null ? semDado : `${comercial.probability}%`],
    ["Previsão", comercial.expectedCloseDate?.split("-").reverse().join("/") ?? semDado],
    [
      "Riscos",
      comercial.risks.length === 0
        ? "nenhum registrado"
        : comercial.risks.map((r) => textoDaIA(r)).join("; "),
    ],
    ["Etapa", comercial.stage ?? semDado],
    ["Origem", comercial.origin ?? semDado],
  ];
  return (
    <SectionCard title="Dados comerciais que vão junto" density="compacta">
      <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
        {linhas.map(([rotulo, valor]) => (
          <div key={rotulo} className="flex flex-wrap gap-x-2 font-sans type-aux">
            <dt className="text-text-soft">{rotulo}:</dt>
            <dd className="text-text">{valor}</dd>
          </div>
        ))}
      </dl>
    </SectionCard>
  );
}

/** A ficha com o par escolhido; sem escolha, sem vertical (o texto solto não vai). */
function fichaComVertical(
  ficha: Partial<ProjectSheetDto>,
  verticals: VerticalDto[],
  escolha: EscolhaDeVertical,
): Partial<ProjectSheetDto> {
  const vertical = verticals.find((v) => v.id === escolha.verticalId);
  const sub = vertical?.subverticals.find((s) => s.id === escolha.subverticalId);
  return {
    ...ficha,
    vertical: vertical?.name ?? "",
    vertical_id: vertical?.id,
    subvertical: sub?.name,
    subvertical_id: sub?.id,
  };
}

/**
 * 0174: a vertical vem do cadastro. A ficha que chega só com o nome (IA, demanda anterior) é
 * ligada por nome igual; sem igual, fica pendente e a pessoa escolhe.
 */
function useVerticalDaFicha(
  ficha: Partial<ProjectSheetDto>,
  setFicha: Dispatch<SetStateAction<Partial<ProjectSheetDto>>>,
) {
  const { verticals, falhou } = useVerticals(true);
  const escolha = verticals ? escolhaPeloNome(verticals, ficha) : SEM_ESCOLHA;
  return {
    fichaParaEnviar: fichaComVertical(ficha, verticals ?? [], escolha),
    semCadastro: catalogoVazio(verticals) ? <AvisoSemVertical antesDeEnviar /> : null,
    campos: {
      idPrefix: "ficha",
      verticals,
      falhou,
      value: escolha,
      onChange: (nova: EscolhaDeVertical) =>
        setFicha((atual) => fichaComVertical(atual, verticals ?? [], nova)),
      textoAntigo: ficha.vertical,
    },
  };
}

function rotuloDoEnvio(enviando: boolean, reenvio: boolean): string {
  if (enviando) return "Enviando…";
  return reenvio ? "Reenviar para o CMPCP" : "Enviar para o CMPCP";
}

function LeituraPorIa({
  visivel,
  lendo,
  marcados,
  onLer,
}: {
  visivel: boolean;
  lendo: boolean;
  marcados: number;
  onLer: () => void;
}) {
  const custo = useCustoDeIa(visivel ? "ficha" : null);
  if (!visivel) return null;
  return (
    <div className="mt-3 flex flex-col items-start gap-1">
      <Button
        variant="secondary"
        onClick={onLer}
        disabled={lendo || marcados === 0 || custo.bloqueado}
      >
        {lendo ? "Lendo…" : "Preencher a ficha com IA"}
      </Button>
      <AvisoDeCustoDeIa custo={custo}>
        A IA lê só os arquivos marcados. A mesma leitura não é cobrada de novo.
      </AvisoDeCustoDeIa>
    </div>
  );
}

function RodapeDoEnvio({
  confirmarSoFicha,
  enviando,
  bloqueado,
  rotulo,
  onVoltar,
  onCancelar,
  onEnviar,
}: {
  confirmarSoFicha: boolean;
  enviando: boolean;
  bloqueado: boolean;
  rotulo: string;
  onVoltar: () => void;
  onCancelar: () => void;
  onEnviar: () => void;
}) {
  return (
    <>
      {confirmarSoFicha ? (
        <p
          role="alert"
          className="mt-2 rounded-lg border border-warning bg-warning-bg px-3.5 py-2 font-sans type-aux text-text"
        >
          Nenhum arquivo marcado. Vão só a ficha e os dados comerciais: nenhum arquivo e nenhum
          texto de arquivo.
        </p>
      ) : null}
      <div className="mt-2 flex flex-wrap justify-end gap-2">
        <Button
          variant="secondary"
          onClick={confirmarSoFicha ? onVoltar : onCancelar}
          disabled={enviando}
        >
          {confirmarSoFicha ? "Voltar" : "Cancelar"}
        </Button>
        <Button onClick={onEnviar} disabled={enviando || bloqueado}>
          {confirmarSoFicha && !enviando ? "Confirmar: enviar só a ficha" : rotulo}
        </Button>
      </div>
    </>
  );
}

function FormularioDeEnvio({
  opportunityId,
  demandaParaReeditar,
  demandasAnteriores,
  onFechar,
  onEnviado,
}: {
  opportunityId: string;
  /** Parte C: presente quando este envio é uma resposta a uma devolução — pré-preenche a ficha. */
  demandaParaReeditar?: DemandaDto | null;
  demandasAnteriores?: DemandaDto[];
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
  const [lendo, setLendo] = useState(false);
  const [lidos, setLidos] = useState(0);
  const [confirmarSoFicha, setConfirmarSoFicha] = useState(false);
  // Congelado no instante em que o formulário abriu (inicializador preguiçoso do `useState`, só
  // roda na primeira renderização): o valor NÃO deve mudar por causa de um recarregamento de
  // `demandas` vindo do SSE enquanto o vendedor ainda está editando — isso sobrescreveria a
  // edição em andamento por baixo dele.
  const [reeditando] = useState(() => demandaParaReeditar ?? null);
  // R2-05: uma chave por formulário aberto, e a última demanda que a PRIMEIRA prévia mostrava
  // (reler com a IA não vale como ter visto um envio novo).
  const [chaveDaConfirmacao] = useState(novaChaveDeConfirmacao);
  const sequenciaVista = useRef<number | null>(null);

  useEffect(() => {
    let cancelado = false;
    // `carregando` já nasce `true` (useState acima): reafirmá-lo aqui seria um setState síncrono
    // dentro do efeito, que dispara uma renderização em cascata sem mudar nada.
    draftPresalesSheet(opportunityId)
      .then((r) => {
        if (cancelado) return;
        sequenciaVista.current ??= r.ultimaSequencia ?? 0;
        setRascunho(r);
        const inicial = fichaInicial(r, reeditando);
        setFicha(inicial.ficha);
        setObjetivo(inicial.objetivo);
        setSelecionados(inicial.selecionados);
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
  }, [opportunityId, reeditando]);

  /** R4-3-008: a IA só lê o que está marcado; o que ela não devolve fica como estava. */
  async function preencherComIa() {
    setLendo(true);
    setErro(null);
    try {
      const r = await draftPresalesSheet(opportunityId, selecionados);
      setRascunho(r);
      setLidos(selecionados.length);
      const propostos = Object.entries(r.sheet).filter(([, valor]) => valor);
      setFicha((atual) => ({ ...atual, ...Object.fromEntries(propostos) }));
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setLendo(false);
    }
  }

  function alternarDocumento(id: string, marcado: boolean) {
    setConfirmarSoFicha(false);
    setSelecionados((atual) => (marcado ? [...atual, id] : atual.filter((outro) => outro !== id)));
  }

  function campo(nome: keyof ProjectSheetDto, valor: string) {
    setFicha((atual) => ({ ...atual, [nome]: valor }));
  }

  const { fichaParaEnviar, semCadastro, campos } = useVerticalDaFicha(ficha, setFicha);

  async function enviar() {
    if (avisoDoNumero(margem)) {
      setErro("Margem inválida. Use o formato 12,5.");
      return;
    }
    // Sem arquivo marcado, só a ficha vai, e isso precisa ser dito antes.
    if (selecionados.length === 0 && !confirmarSoFicha) {
      setConfirmarSoFicha(true);
      return;
    }
    setEnviando(true);
    try {
      await createPresalesDemand(opportunityId, {
        sheet: fichaParaEnviar as ProjectSheetDto,
        objective: objetivo || undefined,
        documentIds: selecionados,
        documentHashes: hashesConferidos(documentos, selecionados),
        marginPercent: margem.trim() === "" ? undefined : lerNumero(margem),
        clientRequestId: chaveDaConfirmacao,
        baseSequence: sequenciaVista.current ?? 0,
      });
      onEnviado();
    } catch (e) {
      setErro(mensagemDeErro(e));
    } finally {
      setEnviando(false);
    }
  }

  const documentos: DocumentoElegivelDto[] = rascunho?.documentos ?? [];
  const pendencias = calcularPendencias(fichaParaEnviar);
  const podeEnviar = pendencias.length === 0;
  const tentativasAnteriores = (demandasAnteriores ?? [])
    .slice()
    .sort((a, b) => a.sequence - b.sequence);
  const rotuloDoBotaoEnviar = rotuloDoEnvio(enviando, !!reeditando);

  return (
    <Dialog
      open
      onOpenChange={(aberto) => {
        if (!aberto) onFechar();
      }}
      title={reeditando ? "Revisar e reenviar para o CMPCP" : "Enviar para o CMPCP"}
      description={
        reeditando
          ? "O CMPCP devolveu a demanda anterior. Revise a ficha abaixo e reenvie — o histórico de tentativas fica visível logo abaixo."
          : // U-INT-14-cmcrm (QA F3, 09/11/2026, INT-013): esta frase afirmava que a IA leu o
            // texto mesmo quando `rascunho.caracteresLidos` é 0 (nenhum documento com texto
            // extraído, ou a extração falhou) — mesmo sinal que `InfoDoRascunho` já usa abaixo
            // para decidir se mostra "A IA leu N caracteres...".
            rascunho && rascunho.caracteresLidos > 0
            ? "A IA leu o texto dos arquivos marcados e propôs esta ficha. Confira antes de enviar — o CMPCP abre o projeto com o que estiver aqui."
            : "Preencha a ficha abaixo antes de enviar — o CMPCP abre o projeto com o que estiver aqui."
      }
      className="max-w-[1200px]"
    >
      {carregando ? (
        <SkeletonStack />
      ) : (
        <div className="formulario flex max-h-[65vh] flex-col gap-4 overflow-y-auto">
          {reeditando ? (
            <HistoricoDeDevolucao
              reeditando={reeditando}
              tentativasAnteriores={tentativasAnteriores}
            />
          ) : null}
          <InfoDoRascunho erro={erro} rascunho={rascunho} documentosComTexto={lidos} />

          {/*
           * F14 (feedback do dono sobre a F13): os campos estavam todos numa coluna/grid só, sem
           * agrupamento — uma parede de campos. `Field`/`Input`/`Select`/`Textarea` já eram os
           * componentes certos (não trocados); o que faltava era a camada de cima. Reagrupado em
           * 4 `SectionCard` por assunto, mesmo componente que o resto do produto já usa para essa
           * função (doc 19 Fase 0). O desalinhamento apontado (Prazo/Validade com `help`,
           * campos vizinhos sem) era Título/Vertical e Orientação/Modalidade sem `help` na MESMA
           * grade que Prazo/Validade — cada card agora tem seu próprio ritmo de linha, então a
           * altura maior da linha de datas lê como limite do card, não como grade quebrada.
           */}
          <SectionCard title="Dados do projeto" density="compacta">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Field label="Título" htmlFor="ficha-titulo" className="max-w-none lg:col-span-2">
                <Input
                  id="ficha-titulo"
                  value={ficha.title ?? ""}
                  onChange={(e) => campo("title", e.target.value)}
                />
              </Field>
              {/* Mesmo ritmo de rótulo e campo dos `Field` vizinhos. */}
              <div className="contents [&>div]:gap-1.5 [&_label]:leading-[1.125rem]">
                <VerticalFields {...campos} />
              </div>
            </div>
            {semCadastro}
            <Field label="Descrição" htmlFor="ficha-descricao" className="mt-3 max-w-none">
              <Textarea
                id="ficha-descricao"
                rows={4}
                value={ficha.description ?? ""}
                onChange={(e) => campo("description", e.target.value)}
              />
            </Field>
          </SectionCard>

          <SectionCard title="Prazo e modalidade" density="compacta">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Field label="Prazo de entrega" htmlFor="ficha-prazo" className="max-w-none">
                <Input
                  id="ficha-prazo"
                  type="date"
                  value={ficha.deadline ?? ""}
                  onChange={(e) => campo("deadline", e.target.value)}
                />
              </Field>
              <Field label="Validade da proposta" htmlFor="ficha-validade" className="max-w-none">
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
              <Field
                label="Modalidade de compra"
                htmlFor="ficha-modalidade"
                className="max-w-none lg:col-span-2"
              >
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
              <Field label="Idioma de saída" htmlFor="ficha-idioma-saida" className="max-w-none">
                <Select
                  id="ficha-idioma-saida"
                  value={ficha.output_language ?? ""}
                  onValueChange={(v) => campo("output_language", v)}
                  options={IDIOMAS.map((i) => ({ value: i, label: ROTULO_DO_IDIOMA[i] }))}
                  placeholder="Escolha"
                />
              </Field>
              <Field label="Idioma da proposta" htmlFor="ficha-idioma" className="max-w-none">
                <Select
                  id="ficha-idioma"
                  value={ficha.proposal_language ?? ""}
                  onValueChange={(v) => campo("proposal_language", v)}
                  options={IDIOMAS.map((i) => ({ value: i, label: ROTULO_DO_IDIOMA[i] }))}
                  placeholder="Escolha"
                />
              </Field>
            </div>
          </SectionCard>

          <SectionCard title="Contexto para quem for atender" density="compacta">
            <div className="flex flex-col gap-3">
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
                label="Margem (%)"
                htmlFor="ficha-margem"
                help="Opcional. Vai para quem assumir a demanda e não é gravada na oportunidade."
                className="max-w-[220px]"
              >
                <InputNumero
                  id="ficha-margem"
                  value={margem}
                  onChange={(e) => setMargem(e.target.value)}
                />
              </Field>
            </div>
          </SectionCard>

          <SectionCard
            title="Documentos que vão junto"
            description={
              documentos.length === 0
                ? undefined
                : "Marque o que vai. Só os marcados são enviados, inclusive o texto; nenhum vem marcado."
            }
            density="compacta"
          >
            <DocumentosParaEnviar
              documentos={documentos}
              selecionados={selecionados}
              onAlternar={alternarDocumento}
            />
            <LeituraPorIa
              visivel={documentos.length > 0}
              lendo={lendo}
              marcados={selecionados.length}
              onLer={() => void preencherComIa()}
            />
          </SectionCard>

          <CamposComerciais comercial={rascunho?.comercial} margem={margem} />

          <SectionCard title="O que viaja, e o que não viaja" density="compacta">
            <div className="flex flex-col gap-1.5">
              <p className="font-sans type-aux text-text-soft">
                Vão: a empresa por referência (razão social, CNPJ e raiz, setor), o retrato da
                oportunidade (valor, probabilidade, margem quando informada, prazo, riscos, origem e
                etapa), esta ficha, os documentos marcados acima, com o texto já extraído, e o seu
                nome como quem enviou.
              </p>
              <p className="font-sans text-xs font-medium text-text-soft">
                Não vai nenhum contato pessoal: nem pessoas da empresa, nem e-mail, nem telefone.
              </p>
            </div>
          </SectionCard>
        </div>
      )}

      {!carregando && pendencias.length > 0 ? (
        <p
          className="mt-2 font-sans type-aux text-text-soft"
          data-testid="presales-pendencias-envio"
        >
          Faltam: {pendencias.join(", ")}.
        </p>
      ) : null}
      <RodapeDoEnvio
        confirmarSoFicha={confirmarSoFicha}
        enviando={enviando}
        bloqueado={lendo || carregando || !podeEnviar}
        rotulo={rotuloDoBotaoEnviar}
        onVoltar={() => setConfirmarSoFicha(false)}
        onCancelar={onFechar}
        onEnviar={() => void enviar()}
      />
    </Dialog>
  );
}
