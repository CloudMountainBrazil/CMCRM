import { useState } from "react";
import { ApiError } from "../../api/client.js";
import {
  prepararArquivoDoTitular,
  registrarEntrega,
  type ArquivoDoTitularDto,
  type DataSubjectRequestDto,
  type FormaDeEntrega,
} from "../../api/privacy.js";
import { Acoes, FormDialog } from "../../shared/Formulario.js";
import { InlineError } from "../../shared/InlineError.js";
import { formatEventTimestamp } from "../../shared/datetime.js";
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
  const prazo = prazoDoPedido(pedido.createdAt);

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

/** Na lista: o prazo de quem está pendente e, no concluído, como e o que foi respondido. */
export function AndamentoDoPedido({ pedido }: { pedido: DataSubjectRequestDto }) {
  if (pedido.kind === "esquecimento") return null;
  if (pedido.status === "pendente") {
    const prazo = prazoDoPedido(pedido.createdAt);
    return (
      <span className={`block type-aux ${prazo.atrasado ? "text-danger" : "text-text-muted"}`}>
        Prazo {prazo.data} · {prazo.quando}
      </span>
    );
  }
  const cru = typeof pedido.result === "string" ? JSON.parse(pedido.result) : pedido.result;
  const entrega = (cru as { entrega?: { forma?: FormaDeEntrega; resposta?: string } } | null)
    ?.entrega;
  if (!entrega) return null;
  return (
    <span className="block max-w-xs whitespace-normal type-aux text-text-muted">
      Entregue: {FORMAS[entrega.forma ?? "outro"]}
      {entrega.resposta ? `. ${entrega.resposta}` : ""}
    </span>
  );
}
