import { useState } from "react";
import { ApiError } from "../../api/client.js";
import type { EncerramentoPayload, MotivoDeEncerramento } from "../../api/privacy.js";
import { AcaoSemVolta } from "./AcaoSemVolta.js";
import { Button, Checkbox, Field, Select } from "./ui.js";

const MOTIVOS: Array<{ value: MotivoDeEncerramento; label: string }> = [
  { value: "chave_perdida", label: "A chave de cifra se perdeu" },
  { value: "registro_danificado", label: "O registro está danificado" },
];

/**
 * Encerrar sem abrir: motivo da lista (nunca texto livre, que iria para a trilha) e, por chave
 * perdida ou quando o servidor diz que falta uma chave, a confirmação de que ela se perdeu.
 */
export function EncerrarSemAbrirDialog({
  titulo,
  explicacao,
  executar,
  onFechar,
}: {
  titulo: string;
  explicacao: string;
  executar: (payload: EncerramentoPayload) => Promise<void>;
  onFechar: () => void;
}) {
  const [motivo, setMotivo] = useState<MotivoDeEncerramento | "">("");
  const [faltaChave, setFaltaChave] = useState(false);
  const [perdida, setPerdida] = useState(false);
  const pedeConfirmacao = faltaChave || motivo === "chave_perdida";
  return (
    <AcaoSemVolta
      titulo={titulo}
      rotulo="Encerrar (irreversível)"
      carregar={() => Promise.resolve(null)}
      podeExecutar={() => motivo !== "" && (!pedeConfirmacao || perdida)}
      executar={async (senha) => {
        if (motivo === "") return;
        try {
          await executar({
            motivo,
            senha,
            ...(pedeConfirmacao ? { confirmaPerdaDaChave: perdida } : {}),
          });
        } catch (erro) {
          const corpo = erro instanceof ApiError ? (erro.details as { code?: string }) : null;
          if (corpo?.code === "CHAVE_AUSENTE") setFaltaChave(true);
          throw erro;
        }
      }}
      onFechar={onFechar}
      resumo={() => (
        <>
          <p className="type-body text-text">{explicacao}</p>
          <Field label="Motivo" htmlFor="motivo-encerrar">
            <Select
              id="motivo-encerrar"
              aria-label="Motivo"
              placeholder="Escolha o motivo"
              value={motivo}
              onValueChange={(v) => setMotivo(v as MotivoDeEncerramento)}
              options={MOTIVOS}
            />
          </Field>
          {pedeConfirmacao ? (
            <label className="flex items-start gap-2 type-aux text-text">
              <Checkbox
                id="perda-da-chave"
                checked={perdida}
                onChange={(e) => setPerdida(e.target.checked)}
              />
              Confirmo que a chave se perdeu e não vai voltar.
            </label>
          ) : null}
        </>
      )}
    />
  );
}

/** A ressalva que o produto não envia sozinho: o administrador copia e manda ao titular. */
export function RessalvaAoTitular({ texto }: { texto: string }) {
  const [estado, setEstado] = useState<"" | "Copiado" | "Não copiou: selecione o texto">("");
  return (
    <div className="flex flex-col items-start gap-2 whitespace-normal rounded-lg border border-border bg-mist p-3">
      <h4 className="font-semibold text-text">Ressalva para enviar ao titular</h4>
      <p className="type-aux text-text">{texto}</p>
      <Button
        type="button"
        variant="secondary"
        onClick={() =>
          void Promise.resolve()
            .then(() => navigator.clipboard.writeText(texto))
            .then(
              () => setEstado("Copiado"),
              () => setEstado("Não copiou: selecione o texto"),
            )
        }
      >
        {estado || "Copiar ressalva"}
      </Button>
    </div>
  );
}
