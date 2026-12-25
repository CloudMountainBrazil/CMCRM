import { useEffect, useState } from "react";
import { listLossReasons, type LossReasonTermDto } from "../../api/loss-reasons.js";
import { Campo, Input, Selecao } from "../../shared/Formulario.js";
import { InlineError } from "../../shared/InlineError.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";

const ehOutro = (label: string) => label.trim().toLowerCase() === "outro";

/**
 * Motivo da perda, igual no cartão do funil e na ficha: lista dos cadastrados em Funis; "Outro"
 * (quando cadastrado) pede explicação e vai como "Outro: …"; sem cadastro nenhum, texto livre.
 * `value` é o que será enviado; vazio enquanto falta escolher ou explicar.
 */
export function CampoMotivoDaPerda({
  id,
  value,
  onChange,
  mostrarErro,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  mostrarErro: boolean;
}) {
  const [motivos, setMotivos] = useState<LossReasonTermDto[] | null>(null);
  const [falha, setFalha] = useState<string | null>(null);
  const [escolhido, setEscolhido] = useState("");
  const [explicacao, setExplicacao] = useState("");

  useEffect(() => {
    let cancelado = false;
    listLossReasons()
      .then((lista) => {
        if (!cancelado) setMotivos(lista);
      })
      .catch((err) => {
        if (!cancelado) setFalha(mensagemDeCarregamento(err, "os motivos de perda"));
      });
    return () => {
      cancelado = true;
    };
  }, []);

  if (falha) return <InlineError message={falha} />;
  if (motivos === null) {
    return (
      <p role="status" className="font-sans type-aux text-text-muted">
        Carregando motivos de perda…
      </p>
    );
  }

  const falta = mostrarErro && value.trim() === "";
  if (motivos.length === 0) {
    return (
      <Campo
        label="Motivo da perda"
        htmlFor={id}
        error={falta}
        help={falta ? "Informe o motivo." : undefined}
      >
        <Input
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="Descreva o motivo"
        />
      </Campo>
    );
  }

  const outro = ehOutro(escolhido);
  const faltaEscolher = falta && !escolhido;
  return (
    <>
      <Campo
        label="Motivo da perda"
        htmlFor={id}
        error={faltaEscolher}
        help={faltaEscolher ? "Escolha o motivo." : undefined}
      >
        <Selecao
          id={id}
          value={escolhido}
          onValueChange={(label) => {
            setEscolhido(label);
            setExplicacao("");
            onChange(ehOutro(label) ? "" : label);
          }}
          options={motivos.map((m) => ({ value: m.label, label: m.label }))}
        />
      </Campo>
      {outro ? (
        <Campo
          label="Explicação"
          htmlFor={`${id}-explicacao`}
          error={falta}
          help={falta ? "Explique o motivo." : undefined}
        >
          <Input
            id={`${id}-explicacao`}
            value={explicacao}
            onChange={(e) => {
              setExplicacao(e.target.value);
              onChange(e.target.value.trim() ? `${escolhido}: ${e.target.value}` : "");
            }}
          />
        </Campo>
      ) : null}
    </>
  );
}
