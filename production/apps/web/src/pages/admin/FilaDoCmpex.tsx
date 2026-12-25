import { useState } from "react";
import {
  discardCmpexEvent,
  getCmpexOutbox,
  resumeCmpexEvent,
  type CmpexPendingEventDto,
} from "../../api/cmpex.js";
import { ApiError } from "../../api/client.js";
import { Acoes, FormDialog } from "../../shared/Formulario.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import { InlineError } from "../../shared/InlineError.js";
import { formatEventTimestamp } from "../../shared/datetime.js";
import { Badge, Button, Field, SectionCard, Textarea } from "./ui.js";

const AVISO: Record<string, string> = {
  "opportunity.won": "Venda ganha",
  "opportunity.reopened": "Venda reaberta",
  "opportunity.lost": "Venda perdida",
  "opportunity.archived": "Venda arquivada",
  "opportunity.value_changed": "Mudança de valor",
  "opportunity.stage_changed": "Mudança de etapa",
  "opportunity.owner_changed": "Troca de responsável",
  "proposal.accepted": "Proposta aceita",
};

/** Traduz o código gravado pelo enviador: o que aconteceu e o que fazer. */
export function motivoDoEnvio(codigo: string | null): string {
  if (!codigo) return "Ainda não houve tentativa.";
  if (codigo === "timeout") return "O CMPEX demorou demais para responder.";
  if (codigo === "transport") return "Não foi possível falar com o CMPEX. Confira o endereço.";
  if (codigo === "redirect") return "O endereço do CMPEX redireciona. Confira o endereço.";
  const http = Number(codigo.replace("http_", ""));
  if (http === 401 || http === 403)
    return "O CMPEX não aceitou a credencial do par. Confira a ligação no CMSaaS.";
  if (http === 404) return "O CMPEX não foi achado neste endereço. Confira o endereço.";
  if (http === 409) return "O CMPEX já tem um aviso diferente com a mesma identificação.";
  if (http === 408 || http === 429) return "O CMPEX está sobrecarregado. A fila tenta de novo.";
  if (http >= 500) return "O CMPEX falhou ao receber. A fila tenta de novo.";
  return `O CMPEX recusou o conteúdo do aviso (resposta ${http}).`;
}

function travado(p: CmpexPendingEventDto): boolean {
  return p.state === "rejected" || p.state === "paused" || p.attempts > 0;
}

function situacao(p: CmpexPendingEventDto): string {
  if (p.state === "rejected") return "Recusado";
  if (p.state === "paused") return "Pausado";
  return p.attempts > 0 ? "Tentando de novo" : "Na fila";
}

/** Rodapé do aviso travado: tentar de novo, ou confirmar a desistência. */
function Decisao(props: {
  desistir: boolean;
  enviando: boolean;
  motivo: string;
  onDesistir: (desistir: boolean) => void;
  onDescartar: () => void;
  onTentar: () => void;
  onFechar: () => void;
}) {
  if (props.desistir) {
    return (
      <Acoes
        rotulo="Desistir do envio"
        rotuloEnviando="Registrando…"
        enviando={props.enviando}
        desabilitado={props.motivo.trim().length < 10}
        perigo
        onConfirmar={props.onDescartar}
        onCancelar={() => props.onDesistir(false)}
      />
    );
  }
  return (
    <Acoes
      rotulo="Tentar de novo"
      rotuloEnviando="Enviando…"
      enviando={props.enviando}
      onConfirmar={props.onTentar}
      onCancelar={props.onFechar}
      extra={
        <Button variant="secondary" onClick={() => props.onDesistir(true)}>
          Desistir…
        </Button>
      }
    />
  );
}

/** Avisos de venda ainda não entregues ao CMPEX. Sem pendência, o cartão não aparece. */
export function FilaDoCmpex() {
  const fila = useAsyncData<{ pendentes: CmpexPendingEventDto[] }>(getCmpexOutbox, []);
  const [erro, setErro] = useState<string | null>(null);
  const [aberto, setAberto] = useState<CmpexPendingEventDto | null>(null);
  const [desistir, setDesistir] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [enviando, setEnviando] = useState(false);
  const pendentes = fila.data?.pendentes ?? [];
  if (pendentes.length === 0) return null;

  function fechar() {
    setAberto(null);
    setDesistir(false);
    setMotivo("");
    setErro(null);
  }

  async function agir(acao: () => Promise<unknown>) {
    setEnviando(true);
    setErro(null);
    try {
      await acao();
      fechar();
      fila.refetch();
    } catch (err) {
      setErro(err instanceof ApiError ? err.message : "Não foi possível concluir.");
    } finally {
      setEnviando(false);
    }
  }

  return (
    <SectionCard
      title="Vendas a enviar ao CMPEX"
      headingLevel={3}
      bodyClassName="flex flex-col gap-2"
    >
      {pendentes.map((p) => (
        <div
          key={p.id}
          className="flex flex-wrap items-center justify-between gap-2 type-aux text-text"
        >
          <span className="min-w-0 break-words">
            {p.opportunity_name ?? "Venda removida"} · {AVISO[p.event_type] ?? "Aviso de venda"} ·{" "}
            {formatEventTimestamp(p.occurred_at)}
          </span>
          <span className="flex items-center gap-2">
            <Badge variant={p.state === "rejected" ? "danger" : "warning"}>{situacao(p)}</Badge>
            <Button
              variant="secondary"
              className="px-2.5 py-1 type-button-sm"
              onClick={() => setAberto(p)}
            >
              Ver motivo
            </Button>
          </span>
        </div>
      ))}
      {aberto ? (
        <FormDialog
          open
          onOpenChange={(open) => !open && fechar()}
          title={desistir ? "Desistir do envio" : "Envio ao CMPEX"}
          description={`${aberto.opportunity_name ?? "Venda removida"} · ${AVISO[aberto.event_type] ?? "Aviso de venda"}`}
          tamanho="curto"
        >
          <div className="flex flex-col gap-3 type-aux text-text">
            <p>{travado(aberto) ? motivoDoEnvio(aberto.last_error_code) : "Aguardando a vez."}</p>
            <p className="text-text-muted">
              Aconteceu em {formatEventTimestamp(aberto.occurred_at)} · tentativas:{" "}
              {aberto.attempts}
              {aberto.last_error_code ? ` · código ${aberto.last_error_code}` : ""}
            </p>
            {desistir ? (
              <>
                <p>
                  O CMPEX não vai receber este aviso. Os próximos avisos da mesma venda seguem. O
                  motivo fica na trilha de auditoria.
                </p>
                <Field label="Motivo (mínimo 10 letras)" htmlFor="desistir-motivo">
                  <Textarea
                    id="desistir-motivo"
                    value={motivo}
                    onChange={(e) => setMotivo(e.target.value)}
                  />
                </Field>
              </>
            ) : null}
            {erro ? <InlineError message={erro} /> : null}
            {travado(aberto) ? (
              <Decisao
                desistir={desistir}
                enviando={enviando}
                motivo={motivo}
                onDesistir={setDesistir}
                onDescartar={() => void agir(() => discardCmpexEvent(aberto.id, motivo.trim()))}
                onTentar={() => void agir(() => resumeCmpexEvent(aberto.id))}
                onFechar={fechar}
              />
            ) : null}
          </div>
        </FormDialog>
      ) : null}
    </SectionCard>
  );
}
