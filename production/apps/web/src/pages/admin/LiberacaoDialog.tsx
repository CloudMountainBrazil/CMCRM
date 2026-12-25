import { useState } from "react";
import { ApiError } from "../../api/client.js";
import {
  approveGrant,
  createGrant,
  getGrantStatus,
  type GrantResultDto,
  type GrantStatusDto,
} from "../../api/contingency.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import { Acoes, Grade } from "../../shared/Formulario.js";
import { InlineError } from "../../shared/InlineError.js";
import { formatEventTimestamp } from "../../shared/datetime.js";
import { Button, Dialog, Field, Select, Textarea } from "./ui.js";

function Resultado({ resultado }: { resultado: GrantResultDto }) {
  return (
    <div className="flex flex-col gap-2 type-aux text-text">
      {resultado.grant_code ? (
        <>
          <p>Entregue este código à pessoa. Ele não será mostrado de novo.</p>
          <p className="select-all font-mono text-sm font-bold">{resultado.grant_code}</p>
        </>
      ) : (
        <p>Pedido registrado. Outro administrador precisa aprovar para o código existir.</p>
      )}
      <p className="text-text-muted">Vale até {formatEventTimestamp(resultado.expires_at)}.</p>
    </div>
  );
}

interface Alvo {
  userId: string;
  alvoAdmin: boolean;
  onFechar: () => void;
}

function Formulario({
  userId,
  alvoAdmin,
  pendenteId,
  podeAprovar = true,
  onFechar,
  onPronto,
}: Alvo & {
  pendenteId?: string;
  podeAprovar?: boolean;
  onPronto: (resultado: GrantResultDto) => void;
}) {
  const [tipo, setTipo] = useState<"mfa_waiver" | "no_credential">("mfa_waiver");
  const [motivo, setMotivo] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function enviar() {
    setEnviando(true);
    setErro(null);
    try {
      onPronto(
        pendenteId
          ? await approveGrant(pendenteId)
          : await createGrant({ local_user_id: userId, grant_type: tipo, reason: motivo.trim() }),
      );
    } catch (err) {
      setErro(err instanceof ApiError ? err.message : "Não foi possível liberar o acesso.");
      setEnviando(false);
    }
  }

  const opcoes = [{ value: "mfa_waiver", label: "Entrar sem o segundo fator" }];
  if (!alvoAdmin) opcoes.push({ value: "no_credential", label: "Entrar só com o código" });

  return (
    <>
      {pendenteId ? (
        <p className="type-aux text-text">
          {podeAprovar
            ? "Você é o segundo administrador. Ao aprovar, o código aparece para você entregar."
            : "Esta liberação precisa de outro administrador: quem pediu e a própria pessoa não aprovam."}
        </p>
      ) : (
        <Grade>
          <Field label="O que liberar" htmlFor="liberacao-tipo" largura="inteiro">
            <Select
              id="liberacao-tipo"
              aria-label="O que liberar"
              value={tipo}
              onValueChange={(v) => setTipo(v as typeof tipo)}
              options={opcoes}
            />
          </Field>
          <Field label="Motivo (mínimo 10 letras)" htmlFor="liberacao-motivo" largura="inteiro">
            <Textarea
              id="liberacao-motivo"
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
            />
          </Field>
        </Grade>
      )}
      {erro ? <InlineError message={erro} /> : null}
      <Acoes
        rotulo={pendenteId ? "Aprovar" : "Liberar"}
        desabilitado={enviando || !podeAprovar || (!pendenteId && motivo.trim().length < 10)}
        onConfirmar={() => void enviar()}
        onCancelar={onFechar}
      />
    </>
  );
}

/** O que mostrar depende do servidor: contingência fechada, pedido novo ou segunda assinatura. */
function Fechar({ onFechar }: { onFechar: () => void }) {
  return (
    <div className="flex justify-end pt-3">
      <Button variant="secondary" onClick={onFechar}>
        Fechar
      </Button>
    </div>
  );
}

function Conteudo(alvo: Alvo) {
  const situacao = useAsyncData<GrantStatusDto>(getGrantStatus, []);
  const [resultado, setResultado] = useState<GrantResultDto | null>(null);
  if (resultado) {
    return (
      <>
        <Resultado resultado={resultado} />
        <Fechar onFechar={alvo.onFechar} />
      </>
    );
  }
  if (situacao.error) {
    return (
      <>
        <InlineError message="Não foi possível consultar a liberação temporária." />
        <Fechar onFechar={alvo.onFechar} />
      </>
    );
  }
  if (!situacao.data) return <p className="type-aux text-text-muted">Consultando…</p>;
  if (!situacao.data.open) {
    return (
      <>
        <p className="type-aux text-text">
          Só há liberação temporária com o CMIaM fora do ar. Agora a entrada é pelo CMIaM.
        </p>
        <Fechar onFechar={alvo.onFechar} />
      </>
    );
  }
  const pendente = situacao.data.pending.find((p) => p.localUserId === alvo.userId);
  return (
    <Formulario
      {...alvo}
      pendenteId={pendente?.id}
      podeAprovar={pendente?.viewerCanApprove !== false}
      onPronto={setResultado}
    />
  );
}

/**
 * Liberação temporária com o CMIaM fora do ar. Havendo pedido pendente para a pessoa (alvo
 * administrador), o diálogo é o da segunda assinatura. O código aparece uma única vez.
 */
export function LiberacaoDialog({ nome, ...alvo }: Alvo & { nome: string }) {
  return (
    <Dialog
      open
      tamanho="curto"
      onOpenChange={(open) => !open && alvo.onFechar()}
      title="Liberar acesso temporário"
      description={nome}
    >
      <Conteudo {...alvo} />
    </Dialog>
  );
}
