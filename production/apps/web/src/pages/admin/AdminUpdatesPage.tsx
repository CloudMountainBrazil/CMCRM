import { useConfirmacao } from "../../shared/useConfirmacao.js";
import { versaoNoAr } from "../../shared/versaoNoAr.js";
import { useEffect, useState } from "react";
import {
  Badge,
  Button,
  DataPanel,
  DataPanelGrid,
  EmptyState,
  Field,
  Input,
  SectionCard,
  SkeletonStack,
} from "./ui.js";
import { ApiError } from "../../api/client.js";
import { InlineError } from "../../shared/InlineError.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { formatEventTimestamp } from "../../shared/datetime.js";
import {
  applyUpdateNow,
  cancelScheduledUpdate,
  getUpdateHistory,
  getUpdateStatus,
  scheduleUpdate,
  type HistoricoDeAtualizacaoDto,
  type StatusDeAtualizacaoDto,
} from "../../api/platform-operations.js";
import { AdminLayout } from "./AdminLayout.js";

/**
 * `/app/admin/updates`: a versão no ar, se há uma mais nova e o que fazer. Sem texto de obra: o
 * plano técnico e o detalhe do histórico ficam no servidor.
 */

interface DadosDeAtualizacao {
  status: StatusDeAtualizacaoDto;
  historico: HistoricoDeAtualizacaoDto[];
}

async function buscarDados(): Promise<DadosDeAtualizacao> {
  const [status, historico] = await Promise.all([getUpdateStatus(), getUpdateHistory(20)]);
  return { status, historico };
}

function formatDateTimeBR(iso: string | null): string {
  if (!iso) return "—";
  return formatEventTimestamp(iso);
}

/**
 * "há 4 minutos", não "há 250 segundos". A precisão de segundo não ajuda ninguém a decidir, e
 * uma tela que exibe 1.847 segundos obriga o leitor a fazer a conta que a tela deveria ter feito.
 */
function descreverIdade(segundos: number): string {
  if (segundos < 60) return "há menos de um minuto";
  const minutos = Math.floor(segundos / 60);
  if (minutos < 60) return `há ${minutos} minuto${minutos === 1 ? "" : "s"}`;
  const horas = Math.floor(minutos / 60);
  if (horas < 24) return `há ${horas} hora${horas === 1 ? "" : "s"}`;
  const dias = Math.floor(horas / 24);
  return `há ${dias} dia${dias === 1 ? "" : "s"}`;
}

function fraseDaConferencia(segundos: number | null, em: string | null): string {
  if (segundos === null) return "Esta instalação ainda não conferiu se há versão nova.";
  const quando = em ? ` (${formatDateTimeBR(em)})` : "";
  return `Última conferência ${descreverIdade(segundos)}${quando}.`;
}

/**
 * As notas da release chegam em Markdown (é o formato do campo no CMSaaS), e esta tela as exibe
 * como TEXTO PURO — nunca `dangerouslySetInnerHTML`: é conteúdo de origem remota renderizado para
 * um administrador, a mesma superfície de phishing que fez a Fase 2 decidir assinar as mensagens.
 *
 * Sem interpretar, o `##` e o `-` aparecem crus na tela, o que é ruído sobre um texto que existe
 * para ser lido. O tratamento aqui é deliberadamente mínimo e puramente tipográfico: tira os
 * marcadores de cabeçalho no início da linha e troca o hífen de lista por um marcador. Não
 * interpreta link, não interpreta ênfase, não produz HTML — o pior caso continua sendo texto.
 */
function aparaMarcacaoDeMarkdown(markdown: string): string {
  return markdown
    .split("\n")
    .map((linha) => linha.replace(/^\s{0,3}#{1,6}\s+/, "").replace(/^(\s*)[-*]\s+/, "$1• "))
    .join("\n")
    .trim();
}

/** O detalhe gravado é técnico; a tela diz só o que aconteceu. A linha gravada não muda. */
const O_QUE_ACONTECEU: Record<string, string> = {
  nao_aplicado:
    "Pedido registrado. A versão não foi trocada: a atualização é feita pela CloudMountain.",
  aplicado: "A instalação foi atualizada.",
  falhou: "A atualização não terminou. Avise o suporte da CloudMountain.",
};

const ROTULO_ORIGEM: Record<string, string> = {
  cmsaas_command: "Pedido da CloudMountain",
  tela_local: "Solicitado nesta tela",
  agendamento: "Agendamento disparado",
};

const ROTULO_DESFECHO: Record<string, string> = {
  nao_aplicado: "Não aplicado",
  aplicado: "Aplicado",
  falhou: "Falhou",
};

function DesfechoBadge({ desfecho }: { desfecho: string }) {
  if (desfecho === "aplicado") return <Badge variant="success">Aplicado</Badge>;
  if (desfecho === "falhou") return <Badge variant="danger">Falhou</Badge>;
  // `nao_aplicado` NÃO é vermelho: enquanto não houver servidor de produção, é o desfecho correto
  // e o mais frequente. Pintá-lo de erro ensinaria a ignorar o vermelho.
  return <Badge variant="inactive">{ROTULO_DESFECHO[desfecho] ?? desfecho}</Badge>;
}

export function AdminUpdatesPage() {
  const [dados, setDados] = useState<DadosDeAtualizacao | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [acaoEmCurso, setAcaoEmCurso] = useState(false);
  const [resultado, setResultado] = useState<string | null>(null);
  const [erroDaAcao, setErroDaAcao] = useState<string | null>(null);
  const [quandoAgendar, setQuandoAgendar] = useState("");
  const { pedir, dialogo } = useConfirmacao();

  // Mesmo formato do carregamento da Subscrição (tela vizinha, mesmo dono de dado): a promessa é
  // encadeada em vez de `await` dentro do efeito, e o `cancelled` evita gravar estado numa tela
  // que já saiu. Chamar uma função `async` daqui dispararia `setState` de forma síncrona no corpo
  // do efeito, que é o que a regra de renderização em cascata proíbe.
  useEffect(() => {
    let cancelled = false;
    buscarDados()
      .then((novos) => {
        if (!cancelled) setDados(novos);
      })
      .catch((e: unknown) => {
        if (!cancelled)
          setErro(e instanceof ApiError ? e.message : mensagemDeCarregamento(e, "as atualizações"));
      })
      .finally(() => {
        if (!cancelled) setCarregando(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function recarregar() {
    setErro(null);
    try {
      setDados(await buscarDados());
    } catch (e) {
      setErro(e instanceof ApiError ? e.message : mensagemDeCarregamento(e, "as atualizações"));
    }
  }

  async function executar(acao: () => Promise<string>) {
    setAcaoEmCurso(true);
    setErroDaAcao(null);
    setResultado(null);
    try {
      setResultado(await acao());
      setDados(await buscarDados());
    } catch (e) {
      setErroDaAcao(
        e instanceof ApiError ? e.message : mensagemDeCarregamento(e, "as atualizações"),
      );
    } finally {
      setAcaoEmCurso(false);
    }
  }

  const status = dados?.status;
  const podeAgir = status?.podeAgir ?? false;
  const minutosDoIntervalo = Math.round((status?.intervaloDoHeartbeatSegundos ?? 1800) / 60);

  return (
    <AdminLayout
      active="atualizacoes"
      title="Atualizações"
      description="A versão que está no ar e se há uma mais nova."
    >
      <div className="flex flex-col gap-4">
        {erro && (
          <div className="flex flex-col items-start gap-2">
            <InlineError message={erro} variant="banner" />
            <Button variant="secondary" onClick={() => void recarregar()}>
              Tentar de novo
            </Button>
          </div>
        )}
        {carregando && !dados && <SkeletonStack />}

        {status && (
          <>
            {/*
              Não é decoração: é a informação que impede alguém de clicar esperando uma coisa e
              receber outra. Fica ANTES dos botões, de propósito.
            */}
            {!podeAgir && status.releaseOferecida ? (
              <div
                className="rounded-md border border-border bg-mist p-3 font-sans type-aux text-text-muted"
                data-testid="aviso-somente-leitura"
              >
                Você pode ver a versão, mas quem atualiza é o operador da instalação. Fale com o
                suporte da CloudMountain.
              </div>
            ) : null}

            <SectionCard bodyClassName="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="type-card-title text-text">Versões</h4>
                {status.releaseOferecida ? (
                  <Badge variant="warning">Versão nova disponível</Badge>
                ) : (
                  <Badge variant="success">Nada a fazer</Badge>
                )}
              </div>

              <DataPanelGrid count={status.releaseOferecida ? 3 : 2}>
                <DataPanel
                  label="Versão no ar"
                  value={versaoNoAr() ?? "desconhecida"}
                  testId="versao-atual"
                />
                <DataPanel
                  label="Versão nova"
                  value={status.releaseOferecida?.versao ?? "nenhuma"}
                  testId="versao-oferecida"
                />
                {status.releaseOferecida ? (
                  <DataPanel
                    label="Publicada em"
                    value={formatDateTimeBR(status.releaseOferecida.publicadaEm)}
                  />
                ) : null}
              </DataPanelGrid>

              <p className="font-sans type-aux text-text-muted" data-testid="idade-da-informacao">
                {fraseDaConferencia(status.conferidoHaSegundos, status.conferidoEm)}
              </p>

              {status.ultimoHeartbeatOk === false && (
                <p className="font-sans type-aux text-danger" data-testid="erro-do-heartbeat">
                  A última conferência falhou. Pode haver uma versão nova que ainda não aparece
                  aqui.
                </p>
              )}
            </SectionCard>

            {status.releaseOferecida?.notasMd && (
              <SectionCard bodyClassName="flex flex-col gap-2">
                <h4 className="type-card-title text-text">
                  O que muda em {status.releaseOferecida.versao}
                </h4>
                <p className="type-aux text-text-muted">
                  Texto enviado pelo CMSaaS, sem assinatura.
                </p>
                {/*
                  Texto de origem remota: renderizado como texto puro, com quebras preservadas —
                  nunca `dangerouslySetInnerHTML`. Mesma disciplina das mensagens da Subscrição.
                */}
                <pre
                  className="whitespace-pre-wrap break-words font-sans type-aux text-text-muted"
                  data-testid="notas-da-release"
                >
                  {aparaMarcacaoDeMarkdown(status.releaseOferecida.notasMd)}
                </pre>
              </SectionCard>
            )}

            {status.releaseOferecida || status.agendamento ? (
              <SectionCard bodyClassName="flex flex-col gap-3">
                <h4 className="type-card-title text-text">Ações</h4>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="primary"
                    disabled={!podeAgir || acaoEmCurso || !status.releaseOferecida}
                    onClick={() =>
                      pedir({
                        titulo: "Atualizar agora",
                        texto:
                          "Registra o pedido de atualização desta instalação. O sistema pode ficar fora do ar enquanto a versão é trocada.",
                        rotulo: "Pedir atualização",
                        acao: () =>
                          executar(async () => {
                            const r = await applyUpdateNow();
                            return O_QUE_ACONTECEU[r.desfecho] ?? "Pedido registrado.";
                          }),
                      })
                    }
                    data-testid="botao-atualizar-agora"
                  >
                    {acaoEmCurso ? "Processando…" : "Atualizar agora"}
                  </Button>
                  {!status.releaseOferecida && (
                    <span className="font-sans type-aux text-text-muted">
                      Nada a atualizar: o CMSaaS não está oferecendo versão nova.
                    </span>
                  )}
                </div>

                <div className="formulario flex flex-col gap-2 border-t border-border pt-3">
                  <Field label="Planejar atualização para" htmlFor="quando-agendar">
                    <Input
                      id="quando-agendar"
                      type="datetime-local"
                      value={quandoAgendar}
                      onChange={(e) => setQuandoAgendar(e.target.value)}
                      disabled={!podeAgir || acaoEmCurso}
                      data-testid="campo-agendamento"
                    />
                  </Field>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant="secondary"
                      disabled={
                        !podeAgir || acaoEmCurso || !quandoAgendar || !status.releaseOferecida
                      }
                      onClick={() =>
                        void executar(async () => {
                          const agendado = await scheduleUpdate(
                            new Date(quandoAgendar).toISOString(),
                          );
                          setQuandoAgendar("");
                          return `Atualização planejada para ${formatDateTimeBR(agendado.paraQuando)}.`;
                        })
                      }
                      data-testid="botao-agendar"
                    >
                      Planejar atualização
                    </Button>
                    <span className="font-sans type-aux text-text-muted">
                      Pode começar até {minutosDoIntervalo} minutos depois do horário escolhido.
                    </span>
                  </div>
                </div>

                {status.agendamento && (
                  <div
                    className="flex flex-col gap-2 rounded-md border border-border bg-mist p-3"
                    data-testid="agendamento-existente"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-sans type-aux text-text">
                        Atualização planejada para{" "}
                        <strong>{formatDateTimeBR(status.agendamento.paraQuando)}</strong>
                        {status.agendamento.versao ? ` (${status.agendamento.versao})` : ""}
                        {status.agendamento.agendadoPor
                          ? `, por ${status.agendamento.agendadoPor}`
                          : ""}
                        .
                      </span>
                      {status.agendamento.vencido && (
                        <Badge variant="warning">Começa nos próximos minutos</Badge>
                      )}
                    </div>
                    <div>
                      <Button
                        variant="ghost"
                        disabled={!podeAgir || acaoEmCurso}
                        onClick={() =>
                          pedir({
                            titulo: "Cancelar o agendamento",
                            texto:
                              "A data marcada se perde. Para atualizar, será preciso marcar outra.",
                            rotulo: "Cancelar agendamento",
                            acao: () =>
                              executar(async () => {
                                await cancelScheduledUpdate();
                                return "Agendamento cancelado.";
                              }),
                          })
                        }
                        data-testid="botao-cancelar-agendamento"
                      >
                        Cancelar agendamento
                      </Button>
                    </div>
                  </div>
                )}

                {resultado && (
                  <p
                    className="rounded-md border border-border bg-mist p-3 font-sans type-aux text-text"
                    data-testid="resultado-da-acao"
                  >
                    {resultado}
                  </p>
                )}
                {erroDaAcao && <InlineError message={erroDaAcao} />}
              </SectionCard>
            ) : null}
          </>
        )}

        {dados && (
          <SectionCard bodyClassName="flex flex-col gap-3">
            <h4 className="type-card-title text-text">Histórico</h4>
            {dados.historico.length === 0 ? (
              <EmptyState
                title="Nenhuma solicitação de atualização ainda"
                description="Os pedidos de atualização aparecem aqui."
              />
            ) : (
              <ul className="flex flex-col gap-3" data-testid="historico-de-atualizacoes">
                {dados.historico.map((linha) => (
                  <li
                    key={linha.id}
                    className="flex flex-col gap-1.5 border-b border-border pb-3 last:border-b-0 last:pb-0"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-sans text-xs font-semibold text-text">
                        {ROTULO_ORIGEM[linha.origem] ?? linha.origem}
                        {linha.releaseVersion ? `: ${linha.releaseVersion}` : ""}
                      </span>
                      <DesfechoBadge desfecho={linha.desfecho} />
                    </div>
                    <span className="type-aux text-text-muted">
                      {formatDateTimeBR(linha.solicitadoEm)}
                      {linha.solicitadoPor ? ` · ${linha.solicitadoPor}` : ""}
                    </span>
                    {O_QUE_ACONTECEU[linha.desfecho] ? (
                      <p className="font-sans type-aux text-text-muted">
                        {O_QUE_ACONTECEU[linha.desfecho]}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>
        )}
      </div>
      {dialogo}
    </AdminLayout>
  );
}
