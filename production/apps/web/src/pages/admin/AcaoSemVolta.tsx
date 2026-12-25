import { useState, type ReactNode } from "react";
import { ApiError, SEM_RESPOSTA_DO_SERVIDOR } from "../../api/client.js";
import { getConfirmacao, type ConfirmacaoDto } from "../../api/privacy.js";
import { Acoes, FormDialog } from "../../shared/Formulario.js";
import { InlineError } from "../../shared/InlineError.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import { Field, Input, SkeletonStack } from "./ui.js";

/**
 * Ação sem volta (expurgo, esquecimento): mostra o que vai acontecer, pede a confirmação de
 * identidade e só então habilita o botão. A recusa do servidor aparece no próprio popup.
 */
export function AcaoSemVolta<T>({
  titulo,
  rotulo,
  carregar,
  resumo,
  podeExecutar = () => true,
  executar,
  onFechar,
}: {
  titulo: string;
  rotulo: string;
  carregar: () => Promise<T>;
  resumo: (previa: T) => ReactNode;
  podeExecutar?: (previa: T) => boolean;
  executar: (senha?: string) => Promise<unknown>;
  onFechar: () => void;
}) {
  const dados = useAsyncData<{ previa: T; confirmacao: ConfirmacaoDto }>(async () => {
    const [previa, confirmacao] = await Promise.all([carregar(), getConfirmacao()]);
    return { previa, confirmacao };
  }, []);
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [executando, setExecutando] = useState(false);

  async function confirmar() {
    setExecutando(true);
    setErro(null);
    try {
      await executar(senha || undefined);
      onFechar();
    } catch (err) {
      // Sem resposta, o servidor pode ter seguido: não mandar repetir sem conferir.
      if (err instanceof ApiError && err.status === SEM_RESPOSTA_DO_SERVIDOR) {
        setErro("A conexão caiu. Feche esta janela e confira a lista antes de repetir.");
      } else {
        setErro(err instanceof ApiError ? err.message : "Não foi possível concluir.");
      }
      setExecutando(false);
    }
  }

  const d = dados.data;
  const porSenha = d?.confirmacao.modo === "senha";
  const identidadeOk = porSenha ? senha.length > 0 : d?.confirmacao.confirmada === true;

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && !executando && onFechar()}
      title={titulo}
      description="Esta ação é irreversível."
      tamanho="curto"
    >
      {dados.error ? (
        <InlineError message={mensagemDeCarregamento(dados.error, "a prévia")} />
      ) : !d ? (
        <SkeletonStack />
      ) : (
        <div className="flex flex-col gap-3">
          {resumo(d.previa)}
          {porSenha ? (
            <Field label="Sua senha, para confirmar que é você" htmlFor="confirmar-senha">
              <Input
                id="confirmar-senha"
                type="password"
                autoComplete="current-password"
                value={senha}
                onChange={(e) => setSenha(e.target.value)}
              />
            </Field>
          ) : d.confirmacao.confirmada ? (
            <p className="type-aux text-text-soft">
              Identidade confirmada: você entrou pelo CMIaM há menos de 10 minutos.
            </p>
          ) : (
            <p role="alert" className="type-aux text-danger">
              Para confirmar que é você, saia, entre de novo pelo CMIaM e repita a ação em até 10
              minutos.
            </p>
          )}
        </div>
      )}
      {executando ? (
        <p role="status" className="type-aux text-text-muted">
          Pode levar alguns minutos quando há muito histórico. Deixe esta janela aberta.
        </p>
      ) : null}
      {erro ? <InlineError message={erro} /> : null}
      <Acoes
        rotulo={rotulo}
        rotuloEnviando="Executando…"
        enviando={executando}
        desabilitado={!d || !identidadeOk || !podeExecutar(d.previa)}
        perigo
        onConfirmar={() => void confirmar()}
        onCancelar={onFechar}
      />
    </FormDialog>
  );
}
