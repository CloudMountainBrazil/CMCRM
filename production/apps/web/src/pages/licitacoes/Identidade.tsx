import type { CandidatoDeLicitacao, LicitacaoInformada } from "../../api/licitacoes.js";
import { Campo, Input } from "../../shared/Formulario.js";
import { identificacao, BOTAO } from "./comum.js";

export interface Identidade {
  orgao: string;
  cnpj: string;
  numero: string;
  processo: string;
  ano: string;
  objeto: string;
  valor: string;
  prazo: string;
}

export const identidadeVazia = (): Identidade => ({
  orgao: "",
  cnpj: "",
  numero: "",
  processo: "",
  ano: String(new Date().getFullYear()),
  objeto: "",
  valor: "",
  prazo: "",
});

/** "1.234,56" → 1234.56; vazio ou ilegível não vai. */
const emNumero = (texto: string) => {
  const n = Number(texto.trim().replace(/\./g, "").replace(",", "."));
  return texto.trim() && Number.isFinite(n) && n >= 0 ? n : undefined;
};

/** O que falta para identificar a licitação; `null` quando dá para enviar. */
export function faltaNaIdentidade(i: Identidade): string | null {
  if (i.orgao.trim().length < 2) return "Informe o órgão da licitação.";
  if (!i.numero.trim() && !i.processo.trim()) return "Informe o número do edital ou do processo.";
  if (!/^(19|20|21)\d{2}$/.test(i.ano.trim())) return "Informe o ano com quatro dígitos.";
  if (i.valor.trim() && emNumero(i.valor) === undefined)
    return "Valor inválido. Use o formato 1.234,56.";
  return null;
}

export const identidadeParaEnvio = (i: Identidade): LicitacaoInformada => ({
  orgao: i.orgao.trim(),
  cnpj: i.cnpj.trim() || undefined,
  numero: i.numero.trim() || undefined,
  processo: i.processo.trim() || undefined,
  ano: Number(i.ano),
  objeto: i.objeto.trim() || undefined,
  valor: emNumero(i.valor),
  prazo: i.prazo || undefined,
});

const CAMPOS = [
  { chave: "orgao", rotulo: "Órgão", largura: "metade", max: 300 },
  { chave: "cnpj", rotulo: "CNPJ do órgão (opcional)", largura: "curto", max: 20 },
  { chave: "ano", rotulo: "Ano", largura: "curto", max: 4 },
  { chave: "numero", rotulo: "Número do edital", largura: "metade", max: 80 },
  { chave: "processo", rotulo: "Número do processo", largura: "metade", max: 80 },
  { chave: "objeto", rotulo: "Objeto (opcional)", largura: "inteiro", max: 2000 },
  { chave: "valor", rotulo: "Valor estimado (opcional)", largura: "metade", max: 20 },
  { chave: "prazo", rotulo: "Prazo da proposta (opcional)", largura: "metade", max: 10 },
] as const;

export function CamposDaLicitacao({
  valor,
  aoMudar,
}: {
  valor: Identidade;
  aoMudar: (novo: Identidade) => void;
}) {
  return (
    <>
      {CAMPOS.map((c) => (
        <Campo key={c.chave} label={c.rotulo} htmlFor={`bid-${c.chave}`} largura={c.largura}>
          <Input
            id={`bid-${c.chave}`}
            type={c.chave === "prazo" ? "date" : "text"}
            value={valor[c.chave]}
            maxLength={c.max}
            onChange={(event) => aoMudar({ ...valor, [c.chave]: event.target.value })}
          />
        </Campo>
      ))}
    </>
  );
}

/** Recusa por lead que já existe: mostra qual é e, se for só parecido, deixa a pessoa afirmar que é outra. */
export function CandidatosDaLicitacao({
  codigo,
  candidatos,
  saoOutras,
}: {
  codigo: string;
  candidatos: CandidatoDeLicitacao[];
  saoOutras: () => void;
}) {
  if (candidatos.length === 0) return null;
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-warning p-3 type-aux text-text">
      <ul className="flex flex-col gap-1">
        {candidatos.map((c) => (
          <li key={c.bidId}>
            <strong>{c.orgao}</strong> · {identificacao(c)} ·{" "}
            {c.naOportunidade ? "oportunidade" : "lead"} de {c.responsavel ?? "ninguém"}
            {c.leadId ? (
              <>
                {" · "}
                <a href={`/app/leads/${c.leadId}`} className={`${BOTAO} inline-block`}>
                  Abrir o lead
                </a>
              </>
            ) : null}
          </li>
        ))}
      </ul>
      {codigo === "BID_SIMILAR" ? (
        <button type="button" className={`${BOTAO} self-start`} onClick={saoOutras}>
          São licitações diferentes: continuar
        </button>
      ) : null}
    </div>
  );
}
