import { useState } from "react";

import {
  decidirPedidoDoPreVendas,
  listarPedidosDoPreVendas,
  type DecisaoDoPreVendas,
  type PedidoDoPreVendasDto,
} from "../../api/privacy.js";
import { ApiError } from "../../api/client.js";
import { formatEventTimestamp } from "../../shared/datetime.js";
import { InlineError } from "../../shared/InlineError.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { formatDecimalBR } from "../../shared/number.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import { useConfirmacao } from "../../shared/useConfirmacao.js";
import { protocoloDoPedido } from "./AtenderPedidoDialog.js";
import { Badge, Button, SectionCard, Textarea } from "./ui.js";

const DECIDIDO: Record<DecisaoDoPreVendas, string> = {
  swap_name: "Nome trocado",
  swap_name_remove_text: "Nome trocado e texto retirado",
  keep: "Mantido",
};

const mensagens = (n: number) => `${formatDecimalBR(n, 0)} ${n === 1 ? "mensagem" : "mensagens"}`;

function Onde({ pedido }: { pedido: PedidoDoPreVendasDto }) {
  if (!pedido.messageCount) return <p>Nenhuma mensagem dessa pessoa nesta empresa.</p>;
  return (
    <div>
      <p>{mensagens(pedido.messageCount)} dessa pessoa, nos negócios:</p>
      <ul className="list-disc pl-4">
        {pedido.opportunities.map((o) => (
          <li key={o.id} className="break-words">
            <a href={`/app/opportunities/${o.id}?tab=mensagens`} className="underline">
              {o.name}
            </a>{" "}
            · {mensagens(o.messages)}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Decidir({ pedido, onDecidido }: { pedido: PedidoDoPreVendasDto; onDecidido: () => void }) {
  const { pedir, dialogo } = useConfirmacao();
  const [mantendo, setMantendo] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [falha, setFalha] = useState<string | null>(null);

  async function decidir(decisao: DecisaoDoPreVendas) {
    setEnviando(true);
    setFalha(null);
    try {
      await decidirPedidoDoPreVendas(pedido.id, decisao, motivo);
      onDecidido();
    } catch (err) {
      setFalha(err instanceof ApiError ? err.message : "Não foi possível registrar a decisão.");
    } finally {
      setEnviando(false);
    }
  }

  const trocar = (decisao: DecisaoDoPreVendas, rotulo: string, texto: string) =>
    pedir({
      titulo: rotulo,
      texto: `${texto} Não há como desfazer. O nome escrito dentro do texto das mensagens pode continuar, e a trilha de auditoria não muda.`,
      rotulo,
      perigo: true,
      acao: () => decidir(decisao),
    });

  return (
    <div className="flex flex-col gap-2">
      <p>
        {pedido.messageCount
          ? "Ao trocar o nome, o nome escrito dentro do texto das mensagens pode continuar."
          : "Não há o que trocar. Registre a decisão para encerrar o pedido."}
      </p>
      {falha ? <InlineError message={falha} /> : null}
      {mantendo ? (
        <div className="flex flex-col gap-2">
          <label className="flex flex-col gap-1 text-text">
            Motivo para manter
            <Textarea
              value={motivo}
              maxLength={1000}
              onChange={(e) => setMotivo(e.target.value)}
              autoFocus
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              disabled={enviando || !motivo.trim()}
              onClick={() => void decidir("keep")}
            >
              {enviando ? "Registrando…" : "Registrar e manter"}
            </Button>
            <Button type="button" variant="secondary" onClick={() => setMantendo(false)}>
              Voltar
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {pedido.messageCount ? (
            <>
              <Button
                type="button"
                variant="secondary"
                disabled={enviando}
                onClick={() =>
                  trocar(
                    "swap_name",
                    "Trocar o nome",
                    "O autor dessas mensagens passa a ser “Usuário removido”.",
                  )
                }
              >
                Trocar o nome
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={enviando}
                onClick={() =>
                  trocar(
                    "swap_name_remove_text",
                    "Trocar o nome e retirar o texto",
                    "O autor passa a ser “Usuário removido” e o texto dessas mensagens é retirado.",
                  )
                }
              >
                Trocar o nome e retirar o texto
              </Button>
            </>
          ) : null}
          <Button
            type="button"
            variant="secondary"
            disabled={enviando}
            onClick={() => setMantendo(true)}
          >
            Manter, com motivo
          </Button>
        </div>
      )}
      {dialogo}
    </div>
  );
}

/** A página lê uma vez: o cabeçalho conta os pendentes e a aba mostra os pedidos. */
export function usePedidosDoPreVendas() {
  return useAsyncData(listarPedidosDoPreVendas, []);
}
type PedidosDoPreVendasEstado = ReturnType<typeof usePedidosDoPreVendas>;

/**
 * R10, seção 13: o que o pré-vendas pediu para esquecer e o que daqui ainda não chegou lá. Só
 * aparece quando há o que mostrar. Nada é trocado sem a decisão de uma pessoa.
 */
export function PedidosDoPreVendas({ estado }: { estado: PedidosDoPreVendasEstado }) {
  const { data, error, refetch } = estado;
  if (error) {
    const oQue = "os pedidos vindos do pré-vendas";
    return <InlineError message={mensagemDeCarregamento(error, oQue)} onRetry={refetch} />;
  }
  if (!data || (!data.requests.length && !data.undelivered.length)) return null;
  return (
    <div className="flex flex-col gap-3">
      {data.requests.map((p) => (
        <SectionCard
          key={p.id}
          bodyClassName="flex flex-col gap-2 font-sans type-aux text-text-soft"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold text-text">
              Esquecimento pedido pelo pré-vendas · protocolo {protocoloDoPedido(p.id)}
            </h3>
            <Badge variant={p.decision ? "success" : "warning"}>
              {p.decision ? DECIDIDO[p.decision] : "Aguarda decisão"}
            </Badge>
          </div>
          <p>
            Origem: CMPCP. Pessoa eliminada lá em {formatEventTimestamp(p.erasedAt)}; pedido
            recebido em {formatEventTimestamp(p.receivedAt)}.
          </p>
          <Onde pedido={p} />
          {p.decision ? (
            <p className="break-words">
              Decidido por {p.decidedByName ?? "usuário removido"} em{" "}
              {p.decidedAt ? formatEventTimestamp(p.decidedAt) : "—"}.
              {p.decisionReason ? ` Motivo: ${p.decisionReason}` : ""}
            </p>
          ) : (
            <Decidir pedido={p} onDecidido={refetch} />
          )}
        </SectionCard>
      ))}
      {data.undelivered.length ? (
        <SectionCard bodyClassName="flex flex-col gap-2 font-sans type-aux text-text-soft">
          <h3 className="font-semibold text-text">Avisos ao pré-vendas ainda não entregues</h3>
          <p>
            Contas eliminadas aqui que o CMPCP ainda não soube. O envio é repetido sozinho até ele
            confirmar.
          </p>
          <ul className="list-disc pl-4">
            {data.undelivered.map((a) => (
              <li key={a.id}>
                Eliminada em {formatEventTimestamp(a.erasedAt)}: {a.reason ?? "aguardando o envio."}
              </li>
            ))}
          </ul>
        </SectionCard>
      ) : null}
    </div>
  );
}
