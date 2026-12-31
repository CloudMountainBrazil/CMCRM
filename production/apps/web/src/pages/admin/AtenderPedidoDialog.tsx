import { useState } from "react";
import { ApiError } from "../../api/client.js";
import {
  encerrarPedidoSemAbrir,
  prepararArquivoDoTitular,
  registrarEntrega,
  type ArquivoDoTitularDto,
  type DataSubjectRequestDto,
  type FormaDeEntrega,
} from "../../api/privacy.js";
import { Acoes, FormDialog } from "../../shared/Formulario.js";
import { InlineError } from "../../shared/InlineError.js";
import { formatEventTimestamp } from "../../shared/datetime.js";
import { AcaoSemVolta } from "./AcaoSemVolta.js";
import { Button, Field, Select, Textarea } from "./ui.js";

/** LGPD, art. 19, II: a declaração completa em até 15 dias do pedido. */
export function prazoDoPedido(criadoEm: string, agora = Date.now()) {
  const vence = new Date(new Date(criadoEm).getTime() + 15 * 86_400_000);
  const dias = Math.ceil((vence.getTime() - agora) / 86_400_000);
  const quando =
    dias < 0
      ? "prazo vencido"
      : dias === 0
        ? "vence hoje"
        : `faltam ${dias} dia${dias > 1 ? "s" : ""}`;
  const data = vence.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
  return { data, quando, atrasado: dias < 0 };
}

export const FORMAS: Record<FormaDeEntrega, string> = {
  email: "E-mail",
  pessoalmente: "Em mãos",
  correio: "Correio",
  outro: "Outro meio",
};

function baixar(arquivo: ArquivoDoTitularDto) {
  const url = URL.createObjectURL(new Blob([arquivo.conteudo], { type: arquivo.tipo }));
  const a = document.createElement("a");
  a.href = url;
  a.download = arquivo.nome;
  a.click();
  URL.revokeObjectURL(url);
}

/** Acesso ou portabilidade: preparar o arquivo, conferir, entregar e registrar a resposta. */
export function AtenderPedidoDialog({
  pedido,
  onFechar,
  onConcluido,
}: {
  pedido: DataSubjectRequestDto;
  onFechar: () => void;
  onConcluido: () => void;
}) {
  const [arquivo, setArquivo] = useState<ArquivoDoTitularDto | null>(null);
  const [conferido, setConferido] = useState(false);
  const [forma, setForma] = useState<FormaDeEntrega>("email");
  const [resposta, setResposta] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [encerrar, setEncerrar] = useState(false);
  const [motivo, setMotivo] = useState("");
  const prazo = prazoDoPedido(pedido.createdAt);
  const anterior = resultadoDe(pedido);
  const semAbrir = anterior.entrega ? (anterior.preparado?.ilegiveis ?? 0) : 0;

  async function tentar(acao: () => Promise<void>) {
    setOcupado(true);
    setErro(null);
    try {
      await acao();
    } catch (err) {
      setErro(err instanceof ApiError ? err.message : "Não foi possível concluir.");
    } finally {
      setOcupado(false);
    }
  }

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onFechar()}
      title={pedido.kind === "portabilidade" ? "Atender portabilidade" : "Atender pedido de acesso"}
      description={`${pedido.subjectLabel} · prazo até ${prazo.data} (${prazo.quando})`}
      tamanho="longo"
    >
      <div className="flex flex-col gap-3">
        {semAbrir > 0 ? (
          <div className="flex flex-col items-start gap-2 rounded-lg border border-border bg-mist p-3">
            <p className="type-aux text-text">
              A entrega foi registrada, e o arquivo diz ao titular que {semAbrir} registro(s) não
              puderam ser abertos. Se a chave voltar, prepare e entregue de novo. Se ela não volta,
              encerre o pedido.
            </p>
            <Button variant="secondary" onClick={() => setEncerrar(true)}>
              Encerrar sem abrir
            </Button>
          </div>
        ) : null}
        {encerrar ? (
          <AcaoSemVolta
            titulo="Encerrar sem abrir"
            rotulo="Encerrar (irreversível)"
            carregar={() => Promise.resolve(semAbrir)}
            podeExecutar={() => motivo.trim().length >= 10}
            executar={async (senha) => {
              await encerrarPedidoSemAbrir(pedido.id, { motivo: motivo.trim(), senha });
              onConcluido();
              onFechar();
            }}
            onFechar={() => setEncerrar(false)}
            resumo={(n) => (
              <>
                <p className="type-body text-text">
                  O pedido passa a concluído com {n} registro(s) sem abrir. O titular foi avisado no
                  arquivo entregue.
                </p>
                <Field label="Motivo (sem dados do titular)" htmlFor="motivo-encerrar-pedido">
                  <Textarea
                    id="motivo-encerrar-pedido"
                    maxLength={500}
                    value={motivo}
                    onChange={(e) => setMotivo(e.target.value)}
                  />
                </Field>
              </>
            )}
          />
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            disabled={ocupado}
            onClick={() =>
              void tentar(async () => {
                setConferido(false);
                setArquivo(await prepararArquivoDoTitular(pedido.id));
              })
            }
          >
            {arquivo ? "Preparar de novo" : "1. Preparar o arquivo"}
          </Button>
          {arquivo ? (
            <Button variant="secondary" onClick={() => baixar(arquivo)}>
              2. Baixar o arquivo
            </Button>
          ) : null}
        </div>

        {arquivo ? (
          <>
            <div
              role="region"
              aria-label="Conteúdo do arquivo"
              tabIndex={0}
              className="max-h-72 overflow-y-auto rounded-lg border border-border bg-mist p-3 type-aux text-text"
            >
              {arquivo.secoes.map((s) => (
                <section key={s.titulo} className="mb-2">
                  <h3 className="font-mono font-bold">{s.titulo}</h3>
                  {s.registros.length === 0 ? (
                    <p className="text-text-muted">Nada registrado.</p>
                  ) : (
                    s.registros.map((registro, i) => (
                      <dl key={i} className="mb-1 border-b border-border pb-1">
                        {registro.map((par) => (
                          <div key={par.campo} className="flex flex-col sm:flex-row sm:gap-2">
                            <dt className="shrink-0 text-text-muted sm:w-44">{par.campo}</dt>
                            <dd className="min-w-0 whitespace-pre-wrap break-words">{par.valor}</dd>
                          </div>
                        ))}
                      </dl>
                    ))
                  )}
                </section>
              ))}
            </div>
            {arquivo.avisos?.length ? (
              <ul aria-label="O que ficou de fora" className="list-disc pl-5 type-aux text-text">
                {arquivo.avisos.map((aviso) => (
                  <li key={aviso}>{aviso}</li>
                ))}
              </ul>
            ) : null}
            <label className="flex items-start gap-2 type-aux text-text">
              <input
                type="checkbox"
                checked={conferido}
                onChange={(e) => setConferido(e.target.checked)}
              />
              3. Conferi o conteúdo: é só desta pessoa e pode ser entregue.
            </label>
            <div className="formulario-grade">
              <Field label="4. Entregue por" htmlFor="entrega-forma" largura="curto">
                <Select
                  id="entrega-forma"
                  value={forma}
                  onValueChange={(v) => setForma(v as FormaDeEntrega)}
                  options={Object.entries(FORMAS).map(([value, label]) => ({ value, label }))}
                />
              </Field>
              <Field label="Resposta dada ao titular" htmlFor="entrega-resposta" largura="tres">
                <Textarea
                  id="entrega-resposta"
                  value={resposta}
                  onChange={(e) => setResposta(e.target.value)}
                />
              </Field>
            </div>
          </>
        ) : (
          <p className="type-aux text-text-soft">
            O arquivo reúne o cadastro, as empresas, os negócios, as mensagens e as atividades da
            pessoa. Pedido registrado em {formatEventTimestamp(pedido.createdAt)}.
          </p>
        )}
        {erro ? <InlineError message={erro} /> : null}
        <Acoes
          rotulo="Registrar entrega e concluir"
          rotuloEnviando="Registrando…"
          enviando={ocupado}
          desabilitado={!arquivo || !conferido || resposta.trim().length < 10}
          onConfirmar={() =>
            void tentar(async () => {
              await registrarEntrega(pedido.id, { forma, resposta: resposta.trim() });
              onConcluido();
              onFechar();
            })
          }
          onCancelar={onFechar}
        />
      </div>
    </FormDialog>
  );
}

/** Número curto do pedido, para distinguir um do outro (inclusive os sem nome). */
export const protocoloDoPedido = (id: string) => id.replace(/-/g, "").slice(0, 8).toUpperCase();

interface Resultado {
  entrega?: { forma?: FormaDeEntrega; resposta?: string };
  communicationsDeleted?: number;
  trocas?: { lugar: string; vezes: number }[];
  podeFicar?: string[];
  preparado?: { ilegiveis?: number };
  encerramento?: { motivo?: string; semAbrir?: Record<string, number> };
}

const resultadoDe = (pedido: DataSubjectRequestDto): Resultado =>
  ((typeof pedido.result === "string" ? JSON.parse(pedido.result) : pedido.result) ??
    {}) as Resultado;

/**
 * Prazo do pedido. Só acesso e portabilidade têm regra no produto (15 dias); o esquecimento não
 * tem, e a tela não inventa um.
 */
export function PrazoDoPedidoNaLista({ pedido }: { pedido: DataSubjectRequestDto }) {
  if (pedido.kind === "esquecimento")
    return <span className="text-text-muted">Sem prazo definido</span>;
  const prazo = prazoDoPedido(pedido.createdAt);
  if (pedido.status !== "pendente") return <span>{prazo.data}</span>;
  return (
    <span className={prazo.atrasado ? "font-semibold text-danger" : ""}>
      {prazo.data} · {prazo.atrasado ? "atrasado" : prazo.quando}
    </span>
  );
}

function textoDaEntrega(
  entrega: NonNullable<Resultado["entrega"]>,
  encerramento: Resultado["encerramento"],
): string {
  const resposta = entrega.resposta ? `. ${entrega.resposta}` : "";
  const texto = `Entregue: ${FORMAS[entrega.forma ?? "outro"]}${resposta}`;
  if (!encerramento) return texto;
  const onde = Object.entries(encerramento.semAbrir ?? {})
    .map(([lugar, n]) => `${lugar} (${n})`)
    .join("; ");
  const porque = encerramento.motivo ? ` Motivo: ${encerramento.motivo}` : "";
  return `${texto} Encerrado sem abrir: ${onde}.${porque}`;
}

/** No concluído ou rejeitado: o que foi feito. */
export function AndamentoDoPedido({ pedido }: { pedido: DataSubjectRequestDto }) {
  if (pedido.status === "rejeitado") {
    return <span className="block type-aux text-text-muted">Recusado. Nenhum dado mudou.</span>;
  }
  const r = resultadoDe(pedido);
  if (pedido.status === "pendente" && r.entrega && r.preparado?.ilegiveis) {
    return (
      <span className="block max-w-xs whitespace-normal type-aux text-text-muted">
        Entrega registrada. O pedido segue aberto: {r.preparado.ilegiveis} registro(s) ilegível(is).
      </span>
    );
  }
  if (pedido.status !== "concluido") return null;
  let texto: string | null = null;
  if (pedido.kind === "esquecimento") {
    const conversas = r.communicationsDeleted;
    const quantas = typeof conversas === "number" ? ` e ${conversas} conversa(s)` : "";
    texto = `Saiu: nome, contatos e dados pessoais do cadastro${quantas}. Ficou por obrigação de guarda: trilha de auditoria, negócios, atividades e este pedido.`;
    if (r.trocas?.length) {
      const lugares = r.trocas.map((t) => `${t.lugar} (${t.vezes})`).join("; ");
      texto += ` Trocado em: ${lugares}.`;
    }
    if (r.podeFicar?.length) texto += ` Pode ter ficado: ${r.podeFicar.join(" ")}`;
  } else if (r.entrega) {
    texto = textoDaEntrega(r.entrega, r.encerramento);
  }
  return texto ? (
    <span className="block max-w-xs whitespace-normal type-aux text-text-muted">{texto}</span>
  ) : null;
}
