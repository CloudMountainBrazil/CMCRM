import { useState } from "react";
import {
  forceHeartbeat,
  getPlatformOperationsStatus,
  updateCmsaasCredential,
} from "../api/platform-operations.js";
import { Button, SectionCard } from "../pages/admin/ui.js";
import { InlineError } from "../shared/InlineError.js";
import { TEXTO_DA_CHAVE_NO_BLOQUEIO } from "../shared/licenca.js";

const mensagem = (erro: unknown, padrao: string) =>
  erro instanceof Error && erro.message ? erro.message : padrao;

/**
 * A única gravação que o Bloqueio Total deixa passar: a chave do CMSaaS. A tela não lê nada que o
 * servidor recusaria (nem a chave atual); quem libera é a licença que chega pelo sinal de vida.
 */
export function ChaveNoBloqueio() {
  const [chave, setChave] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [liberado, setLiberado] = useState(false);

  async function agir(acao: () => Promise<string>, falha: string) {
    setOcupado(true);
    setAviso(null);
    setErro(null);
    try {
      setAviso(await acao());
    } catch (e) {
      setErro(mensagem(e, falha));
    } finally {
      setOcupado(false);
    }
  }

  const gravar = () =>
    agir(async () => {
      await updateCmsaasCredential(chave);
      setChave("");
      return "Chave gravada. Envie o sinal de vida para buscar a licença.";
    }, "Não foi possível gravar a chave.");

  const enviarSinal = () =>
    agir(async () => {
      await forceHeartbeat();
      const status = await getPlatformOperationsStatus();
      const solto = status?.block_mode !== "full_lockout";
      setLiberado(solto);
      return solto
        ? "A licença liberou o acesso. Recarregue a página; pode levar até 30 segundos."
        : "O bloqueio continua. Confira no CMSaaS a chave e a situação da assinatura.";
    }, "Não foi possível enviar o sinal de vida.");

  return (
    <SectionCard className="mx-auto mt-4 max-w-xl" bodyClassName="flex flex-col gap-3">
      <h2 className="type-card-title text-text">Chave da API do CMSaaS</h2>
      <p className="type-aux text-text-soft">{TEXTO_DA_CHAVE_NO_BLOQUEIO}</p>
      <form
        className="formulario flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void gravar();
        }}
      >
        <label className="flex flex-col gap-1.5">
          <span className="type-eyebrow text-text-muted">Nova chave</span>
          <input
            type="password"
            autoComplete="off"
            value={chave}
            onChange={(e) => setChave(e.target.value)}
            placeholder="Cole a chave gerada no CMSaaS"
            className="h-9 w-full rounded-lg border border-border bg-surface px-3 font-mono text-xs text-text"
            data-testid="chave-no-bloqueio"
          />
        </label>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="primary" disabled={ocupado || chave.trim().length < 8}>
            Gravar chave
          </Button>
          <Button type="button" disabled={ocupado} onClick={() => void enviarSinal()}>
            Enviar sinal de vida agora
          </Button>
          {liberado ? (
            <Button type="button" onClick={() => window.location.reload()}>
              Recarregar
            </Button>
          ) : null}
        </div>
      </form>
      {erro ? <InlineError message={erro} /> : null}
      {aviso ? (
        <p role="status" className="type-aux text-text">
          {aviso}
        </p>
      ) : null}
    </SectionCard>
  );
}
