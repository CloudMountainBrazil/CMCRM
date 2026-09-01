import { useEffect, useState } from "react";
import { Badge, Button, EmptyState, Field, Input, SectionCard, SkeletonStack } from "design-system";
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
  type PecaDoPlanoDto,
  type PlanoDeAtualizacaoDto,
  type StatusDeAtualizacaoDto,
} from "../../api/platform-operations.js";
import { AdminLayout } from "./AdminLayout.js";

/**
 * `/app/admin/updates` — Fase 5 de `fleet-manager:docs/cdc/14` (ADR 0013 §2.8).
 *
 * ## A latência tem nome nesta tela (item 5 do escopo, S4c)
 *
 * O heartbeat roda a cada 30 minutos, e tudo o que esta tela sabe sobre a versão nova veio da
 * última resposta dele. Duas coisas decorrem disso, e as duas estão visíveis:
 *
 * 1. A idade da informação aparece ao lado dela ("conferido há 4 minutos"), em vez de o dado ser
 *    apresentado como se fosse de agora.
 * 2. "Atualizar agora" **força um heartbeat antes de agir** — então "agora" é agora de verdade, e
 *    não uma decisão tomada sobre uma release que pode ter sido retratada há vinte minutos. O que
 *    tem latência de até 30 minutos é o **agendamento**, e a tela diz isso onde se agenda.
 *
 * ## A tela diz que não aplica, em vez de fingir que aplicou
 *
 * Não existe servidor de produção do CMCRM (decisão D5). O que a ação faz hoje é registrar a
 * solicitação com o plano por peça e devolver o desfecho real — `nao_aplicado`. Isso aparece no
 * aviso do topo, no resultado da ação e no histórico: um botão que registra e diz "pronto!" seria
 * a única coisa nesta tela capaz de causar dano de verdade.
 *
 * ## Quem pode agir
 *
 * `podeAgir` vem do servidor (papel de realm `cmcrm-platform-operator`, D6). Sem ele os botões
 * ficam desabilitados **com o motivo escrito ao lado** — esconder o botão faria a tela parecer
 * quebrada para quem tem permissão de leitura, que é a maioria de quem a abre.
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
function descreverIdade(segundos: number | null): string {
  if (segundos === null) return "nunca conferido";
  if (segundos < 60) return "há menos de um minuto";
  const minutos = Math.floor(segundos / 60);
  if (minutos < 60) return `há ${minutos} minuto${minutos === 1 ? "" : "s"}`;
  const horas = Math.floor(minutos / 60);
  if (horas < 24) return `há ${horas} hora${horas === 1 ? "" : "s"}`;
  const dias = Math.floor(horas / 24);
  return `há ${dias} dia${dias === 1 ? "" : "s"}`;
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

function InfoRow({ name, value, testId }: { name: string; value: string; testId?: string }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-border py-2 font-sans text-xs last:border-b-0">
      <span className="flex-shrink-0 text-text-muted">{name}</span>
      <span className="text-right font-medium text-text" data-testid={testId}>
        {value}
      </span>
    </div>
  );
}

function SituacaoBadge({ situacao }: { situacao: StatusDeAtualizacaoDto["situacao"] }) {
  if (situacao === "atualizada") return <Badge variant="success">Atualizada</Badge>;
  if (situacao === "desatualizada") return <Badge variant="warning">Versão nova disponível</Badge>;
  // "Desconhecida" é uma resposta honesta, e é o estado real enquanto o CMSaaS não oferecer
  // release nenhuma para este produto — não um erro a esconder atrás de "Atualizada".
  return <Badge variant="inactive">Situação desconhecida</Badge>;
}

const ROTULO_VERBO: Record<PecaDoPlanoDto["verbo"], string> = {
  restaurar: "Restaurar",
  drenar: "Drenar",
  reaplicar: "Reaplicar",
  nao_tocar: "Não tocar",
};

function VerboBadge({ verbo }: { verbo: PecaDoPlanoDto["verbo"] }) {
  // `restaurar` é o caminho comum e reversível (verde); `drenar` e `reaplicar` pedem atenção
  // porque envolvem parar serviço e reescrever configuração (âmbar); `nao_tocar` é ausência de
  // ação e não deve competir por atenção com o que exige ação (cinza).
  const variante =
    verbo === "nao_tocar" ? "inactive" : verbo === "restaurar" ? "success" : "warning";
  return <Badge variant={variante}>{ROTULO_VERBO[verbo]}</Badge>;
}

const ROTULO_ORIGEM: Record<string, string> = {
  cmsaas_command: "Comando do CMSaaS",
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

function PlanoPorPeca({ plano }: { plano: PlanoDeAtualizacaoDto }) {
  return (
    <SectionCard bodyClassName="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="font-sans text-[13px] font-semibold text-text">
          O que aconteceria, peça por peça
        </h4>
        <Badge variant="inactive">
          {plano.refAtual.slice(0, 20)} → {plano.refAlvo}
        </Badge>
      </div>

      <p className="font-sans text-xs text-text-muted">
        Derivado do diff real entre a versão em execução e a versão oferecida — não de uma lista
        fixa de passos. É o que decide, por exemplo, se o banco precisa de backup antes.
      </p>

      <div className="flex flex-wrap gap-1.5" data-testid="plano-resumo">
        <Badge variant="inactive">{plano.arquivosAlterados} arquivo(s)</Badge>
        {plano.commitsDeDiferenca !== null && (
          <Badge variant="inactive">{plano.commitsDeDiferenca} commit(s)</Badge>
        )}
        <Badge variant={plano.migrationsNovas.length > 0 ? "warning" : "inactive"}>
          {plano.migrationsNovas.length} migration(s) nova(s)
        </Badge>
        <Badge variant={plano.tocaTemporal ? "warning" : "inactive"}>
          Temporal {plano.tocaTemporal ? "tocado" : "não tocado"}
        </Badge>
      </div>

      {plano.impedimentos.length > 0 && (
        <ul className="flex flex-col gap-1.5 rounded-md border border-border bg-warning-bg p-3">
          {plano.impedimentos.map((impedimento) => (
            <li key={impedimento} className="font-sans text-xs text-text" data-testid="impedimento">
              {impedimento}
            </li>
          ))}
        </ul>
      )}

      <ul className="flex flex-col gap-3">
        {plano.pecas.map((peca) => (
          <li
            key={peca.chave}
            className="flex flex-col gap-1.5 border-b border-border pb-3 last:border-b-0 last:pb-0"
            data-testid={`peca-${peca.chave}`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-sans text-xs font-semibold text-text">{peca.rotulo}</span>
              <VerboBadge verbo={peca.verbo} />
            </div>
            <ol className="ml-4 flex list-decimal flex-col gap-1">
              {peca.passos.map((passo) => (
                <li key={passo} className="font-sans text-xs text-text-muted">
                  {passo}
                </li>
              ))}
            </ol>
            <p className="font-sans text-[11px] italic text-text-muted">{peca.motivo}</p>
          </li>
        ))}
      </ul>
    </SectionCard>
  );
}

export function AdminUpdatesPage() {
  const [dados, setDados] = useState<DadosDeAtualizacao | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [acaoEmCurso, setAcaoEmCurso] = useState(false);
  const [resultado, setResultado] = useState<string | null>(null);
  const [erroDaAcao, setErroDaAcao] = useState<string | null>(null);
  const [quandoAgendar, setQuandoAgendar] = useState("");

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
      description="Qual versão esta instalação está rodando, qual o CMSaaS está oferecendo, e o que aconteceria se ela fosse atualizada."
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
            {!podeAgir && (
              <div
                className="rounded-md border border-border bg-mist p-3 font-sans text-xs text-text-muted"
                data-testid="aviso-somente-leitura"
              >
                Você pode <strong>ver</strong> o Sistema de Atualização, mas não acioná-lo: agir
                exige o papel de operador de plataforma (<code>cmcrm-platform-operator</code>), que
                não pertence a nenhuma organização — administrar a própria organização não autoriza
                trocar a versão da instalação inteira.
              </div>
            )}

            <SectionCard bodyClassName="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="font-sans text-[13px] font-semibold text-text">Versões</h4>
                <SituacaoBadge situacao={status.situacao} />
              </div>

              <InfoRow
                name="Versão em execução"
                value={status.versaoAtual ?? "desconhecida"}
                testId="versao-atual"
              />
              <InfoRow
                name="Versão oferecida pelo CMSaaS"
                value={
                  status.releaseOferecida
                    ? `${status.releaseOferecida.versao} (${status.releaseOferecida.canal ?? "canal desconhecido"})`
                    : "nenhuma"
                }
                testId="versao-oferecida"
              />
              <InfoRow
                name="Referência de código da versão oferecida"
                value={status.releaseOferecida?.codeRef ?? "—"}
              />
              <InfoRow
                name="Publicada em"
                value={formatDateTimeBR(status.releaseOferecida?.publicadaEm ?? null)}
              />

              {/*
                A idade do dado ao lado do dado (item 5, S4c). Sem isto, a tela apresentaria uma
                informação de até 30 minutos atrás como se fosse de agora.
              */}
              <p className="font-sans text-xs text-text-muted" data-testid="idade-da-informacao">
                O CMSaaS é consultado a cada {minutosDoIntervalo} minutos. Esta informação foi
                conferida {descreverIdade(status.conferidoHaSegundos)}
                {status.conferidoEm ? ` (${formatDateTimeBR(status.conferidoEm)})` : ""}.{" "}
                <strong>Atualizar agora</strong> consulta o CMSaaS na hora, antes de decidir.
              </p>

              {status.ultimoHeartbeatOk === false && (
                <p className="font-sans text-xs text-danger" data-testid="erro-do-heartbeat">
                  O último heartbeat falhou: {status.ultimoHeartbeatErro ?? "motivo não informado"}.
                  A versão oferecida acima pode estar desatualizada.
                </p>
              )}
            </SectionCard>

            {status.releaseOferecida?.notasMd && (
              <SectionCard bodyClassName="flex flex-col gap-2">
                <h4 className="font-sans text-[13px] font-semibold text-text">
                  O que muda em {status.releaseOferecida.versao}
                </h4>
                {/*
                  Texto de origem remota: renderizado como texto puro, com quebras preservadas —
                  nunca `dangerouslySetInnerHTML`. Mesma disciplina das mensagens da Subscrição.
                */}
                <pre
                  className="whitespace-pre-wrap break-words font-sans text-xs text-text-muted"
                  data-testid="notas-da-release"
                >
                  {aparaMarcacaoDeMarkdown(status.releaseOferecida.notasMd)}
                </pre>
              </SectionCard>
            )}

            <SectionCard bodyClassName="flex flex-col gap-3">
              <h4 className="font-sans text-[13px] font-semibold text-text">Ações</h4>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="primary"
                  disabled={!podeAgir || acaoEmCurso || !status.releaseOferecida}
                  onClick={() =>
                    void executar(async () => {
                      const r = await applyUpdateNow();
                      return `${r.detalhe}${
                        r.heartbeatForcado.ok
                          ? ""
                          : " (a consulta ao CMSaaS feita agora não teve sucesso)"
                      }`;
                    })
                  }
                  data-testid="botao-atualizar-agora"
                >
                  {acaoEmCurso ? "Processando…" : "Atualizar agora"}
                </Button>
                {!status.releaseOferecida && (
                  <span className="font-sans text-xs text-text-muted">
                    Nada a atualizar: o CMSaaS não está oferecendo versão nova.
                  </span>
                )}
              </div>

              <div className="flex flex-col gap-2 border-t border-border pt-3">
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
                  <span className="font-sans text-xs text-text-muted">
                    O agendamento é disparado pelo heartbeat, então pode levar até{" "}
                    {minutosDoIntervalo} minutos depois do horário escolhido.
                  </span>
                </div>
              </div>

              {status.agendamento && (
                <div
                  className="flex flex-col gap-2 rounded-md border border-border bg-mist p-3"
                  data-testid="agendamento-existente"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-sans text-xs text-text">
                      Atualização planejada para{" "}
                      <strong>{formatDateTimeBR(status.agendamento.paraQuando)}</strong>
                      {status.agendamento.versao ? ` (${status.agendamento.versao})` : ""}
                      {status.agendamento.agendadoPor
                        ? `, por ${status.agendamento.agendadoPor}`
                        : ""}
                      .
                    </span>
                    {status.agendamento.vencido && (
                      <Badge variant="warning">Aguardando o próximo heartbeat</Badge>
                    )}
                  </div>
                  <div>
                    <Button
                      variant="ghost"
                      disabled={!podeAgir || acaoEmCurso}
                      onClick={() =>
                        void executar(async () => {
                          await cancelScheduledUpdate();
                          return "Agendamento cancelado.";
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
                  className="rounded-md border border-border bg-mist p-3 font-sans text-xs text-text"
                  data-testid="resultado-da-acao"
                >
                  {resultado}
                </p>
              )}
              {erroDaAcao && <InlineError message={erroDaAcao} />}
            </SectionCard>

            {status.plano && <PlanoPorPeca plano={status.plano} />}
          </>
        )}

        {dados && (
          <SectionCard bodyClassName="flex flex-col gap-3">
            <h4 className="font-sans text-[13px] font-semibold text-text">Histórico</h4>
            {dados.historico.length === 0 ? (
              <EmptyState
                title="Nenhuma solicitação de atualização ainda"
                description="Toda solicitação — desta tela, de um agendamento ou de um comando do CMSaaS — fica registrada aqui com o desfecho real dela."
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
                        {linha.codeRef ? ` → ${linha.codeRef}` : ""}
                      </span>
                      <DesfechoBadge desfecho={linha.desfecho} />
                    </div>
                    <span className="font-sans text-[11px] text-text-muted">
                      {formatDateTimeBR(linha.solicitadoEm)}
                      {linha.solicitadoPor ? ` · ${linha.solicitadoPor}` : ""}
                      {linha.versaoAnterior ? ` · de ${linha.versaoAnterior}` : ""}
                    </span>
                    {linha.desfecheDetalhe && (
                      <p className="font-sans text-xs text-text-muted">{linha.desfecheDetalhe}</p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>
        )}
      </div>
    </AdminLayout>
  );
}
