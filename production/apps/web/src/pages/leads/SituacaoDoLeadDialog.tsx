import { useState } from "react";
import { ApiError } from "../../api/client.js";
import { updateLead, type LeadDto } from "../../api/leads.js";
import { Acoes, Campo, FormDialog, Grade, Input } from "../../shared/Formulario.js";
import { InlineError } from "../../shared/InlineError.js";

const TEXTOS = {
  qualificado: {
    botao: "Qualificar",
    titulo: "Marcar como qualificado",
    motivo: "Motivo (opcional)",
    obrigatorio: false,
  },
  descartado: {
    botao: "Descartar",
    titulo: "Descartar lead",
    motivo: "Motivo do descarte",
    obrigatorio: true,
  },
} as const;

/** Qualificar ou descartar um lead, guardando o porquê (dono, 24/12/2026). */
export function SituacaoDoLeadDialog({
  lead,
  situacao,
  desabilitado,
  dica,
  onSalvo,
}: {
  lead: LeadDto;
  situacao: keyof typeof TEXTOS;
  desabilitado?: boolean;
  dica?: string;
  onSalvo: (lead: LeadDto) => void;
}) {
  const textos = TEXTOS[situacao];
  const [aberto, setAberto] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  function aoMudarAbertura(proximo: boolean) {
    setAberto(proximo);
    setMotivo("");
    setErro(null);
  }

  async function salvar() {
    if (textos.obrigatorio && !motivo.trim()) {
      setErro("Informe o motivo do descarte.");
      return;
    }
    setEnviando(true);
    setErro(null);
    try {
      const salvo = await updateLead(lead.id, {
        status: situacao,
        statusReason: motivo.trim() || undefined,
      });
      aoMudarAbertura(false);
      onSalvo(salvo);
    } catch (err) {
      setErro(err instanceof ApiError ? err.message : "Não foi possível salvar o lead.");
    } finally {
      setEnviando(false);
    }
  }

  return (
    <FormDialog
      trigger={
        <button
          type="button"
          disabled={desabilitado}
          title={dica}
          className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-1.5 type-button text-text hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-45"
        >
          {textos.botao}
        </button>
      }
      title={textos.titulo}
      tamanho="curto"
      open={aberto}
      onOpenChange={aoMudarAbertura}
    >
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(evento) => {
          evento.preventDefault();
          void salvar();
        }}
      >
        <Grade>
          <Campo label={textos.motivo} htmlFor="motivo-do-lead" largura="inteiro">
            <Input
              id="motivo-do-lead"
              maxLength={500}
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
            />
          </Campo>
        </Grade>
        {erro ? <InlineError message={erro} /> : null}
        <Acoes rotulo={textos.botao} rotuloEnviando="Salvando…" enviando={enviando} />
      </form>
    </FormDialog>
  );
}
