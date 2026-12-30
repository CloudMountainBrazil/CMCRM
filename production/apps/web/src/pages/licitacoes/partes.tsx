import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import {
  ajustarData,
  copiarArquivo,
  separarLote,
  type Licitacao,
  type LoteDaLicitacao,
  type TipoDeData,
} from "../../api/licitacoes.js";
import { downloadDocument } from "../../api/documents.js";
import { listUsers, type UserDto } from "../../api/users-teams.js";
import { Acoes, Campo, FormDialog, Grade, Input, InputDeReais } from "../../shared/Formulario.js";
import { InlineError } from "../../shared/InlineError.js";
import { formatCurrencyExactBRL } from "../../shared/currency.js";
import { lerNumero } from "../../shared/numero.js";
import { BLOCO, BOTAO, textoDoOrcamento } from "./comum.js";

/** Executa, mostra a recusa do servidor e recarrega; devolve se deu certo. */
export type Agir = (acao: () => Promise<unknown>) => Promise<boolean>;

const DATAS: {
  kind: TipoDeData;
  rotulo: string;
  campo: "prazoProposta" | "abertura" | "sessao";
}[] = [
  { kind: "proposta", rotulo: "Prazo da proposta", campo: "prazoProposta" },
  { kind: "abertura", rotulo: "Abertura das propostas", campo: "abertura" },
  { kind: "sessao", rotulo: "Sessão", campo: "sessao" },
];

const paraCampo = (iso: string | null | undefined) => {
  if (!iso) return "";
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

function situacaoDoLembrete(lembrete: Licitacao["lembretes"][number] | undefined, data: string) {
  if (!data) return "A fonte não informa.";
  if (!lembrete) return "Sem lembrete: ele começa quando a licitação tem lead.";
  if (lembrete.estado === "suspenso") return "Lembrete suspenso junto com o edital.";
  if (lembrete.estado === "cancelado") return "Lembrete cancelado.";
  return lembrete.manual
    ? "Lembrete ativo, data ajustada à mão."
    : "Lembrete ativo, data da fonte.";
}

function DataDoEdital({
  l,
  item,
  agir,
  pode,
}: {
  l: Licitacao;
  item: (typeof DATAS)[number];
  agir: Agir;
  pode: boolean;
}) {
  const lembrete = l.lembretes.find((x) => x.kind === item.kind);
  const atual = paraCampo(lembrete?.data ?? l[item.campo]);
  const [valor, setValor] = useState(atual);
  const id = `data-${item.kind}`;
  const salvar = (data: string | null) =>
    void agir(() => ajustarData(l.id, l.sequence, item.kind, data));
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="font-mono text-xs font-bold text-text-soft">
        {item.rotulo}
      </label>
      <div className="flex flex-wrap gap-1.5">
        <input
          id={id}
          type="datetime-local"
          value={valor}
          disabled={!pode}
          onChange={(event) => setValor(event.target.value)}
          className="h-[34px] min-w-0 rounded-lg border border-border-strong bg-surface px-2 font-sans text-xs text-text"
        />
        {pode && valor && valor !== atual ? (
          <button
            type="button"
            className={BOTAO}
            onClick={() => salvar(new Date(valor).toISOString())}
          >
            Salvar data
          </button>
        ) : null}
        {pode && lembrete?.manual ? (
          <button type="button" className={BOTAO} onClick={() => salvar(null)}>
            Voltar à data da fonte
          </button>
        ) : null}
      </div>
      <span className="type-aux text-text-muted">{situacaoDoLembrete(lembrete, atual)}</span>
    </div>
  );
}

export function Datas({ l, agir, pode }: { l: Licitacao; agir: Agir; pode: boolean }) {
  return (
    <section className={BLOCO} aria-label="Datas do edital">
      <h3 className="type-eyebrow pb-2 text-text-muted">Datas e lembretes</h3>
      <div className="grid gap-3 lg:grid-cols-3">
        {DATAS.map((item) => (
          <DataDoEdital
            key={`${item.kind}:${l.lembretes.find((x) => x.kind === item.kind)?.data ?? ""}`}
            l={l}
            item={item}
            agir={agir}
            pode={pode}
          />
        ))}
      </div>
    </section>
  );
}

function SepararLote({ l, lote, agir }: { l: Licitacao; lote: LoteDaLicitacao; agir: Agir }) {
  const [aberto, setAberto] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [dono, setDono] = useState("");
  const [valorDaOrigem, setValorDaOrigem] = useState("");
  const [usuarios, setUsuarios] = useState<UserDto[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const pedeValor = Boolean(l.oportunidadeId) && lote.valorConvertido === null;

  useEffect(() => {
    if (aberto) void listUsers({ eligibleOwner: true }).then(setUsuarios);
  }, [aberto]);

  function faltando(valor: number | undefined): string | null {
    if (!dono) return "Escolha o responsável pelo lote.";
    if (motivo.trim().length < 3) return "Escreva a justificativa.";
    if (pedeValor && (valor === undefined || Number.isNaN(valor)))
      return "Informe o novo valor da oportunidade de origem, sem este lote.";
    return null;
  }

  async function separar() {
    const valor = valorDaOrigem.trim() ? lerNumero(valorDaOrigem) : undefined;
    const falta = faltando(valor);
    setErro(falta);
    if (falta) return;
    const ok = await agir(() =>
      separarLote(l.id, {
        sequence: l.sequence,
        item: lote.numero,
        reason: motivo.trim(),
        ownerId: dono,
        originValue: valor,
      }),
    );
    if (ok) setAberto(false);
  }

  return (
    <FormDialog
      trigger={
        <button type="button" className={BOTAO}>
          Separar lote
        </button>
      }
      title={`Separar o lote ${lote.numero}`}
      description="O lote vira um lead próprio, da mesma licitação. O valor não soma duas vezes."
      open={aberto}
      onOpenChange={setAberto}
    >
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void separar();
        }}
      >
        <Grade>
          <Campo label="Responsável pelo lote" htmlFor="lote-dono" largura="inteiro">
            <select
              id="lote-dono"
              value={dono}
              onChange={(event) => setDono(event.target.value)}
              className="border-border-strong bg-surface text-text"
            >
              <option value="">Escolha</option>
              {usuarios.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </Campo>
          <Campo label="Justificativa" htmlFor="lote-motivo" largura="inteiro">
            <Input
              id="lote-motivo"
              value={motivo}
              maxLength={500}
              onChange={(event) => setMotivo(event.target.value)}
            />
          </Campo>
          {pedeValor ? (
            <Campo
              label="Novo valor da oportunidade de origem"
              htmlFor="lote-valor"
              largura="inteiro"
            >
              <InputDeReais
                id="lote-valor"
                value={valorDaOrigem}
                onChange={(event) => setValorDaOrigem(event.target.value)}
              />
            </Campo>
          ) : null}
        </Grade>
        {erro ? <InlineError message={erro} /> : null}
        <Acoes rotulo="Separar" rotuloEnviando="Separando…" />
      </form>
    </FormDialog>
  );
}

function Lote({
  l,
  lote,
  agir,
  pode,
}: {
  l: Licitacao;
  lote: LoteDaLicitacao;
  agir: Agir;
  pode: boolean;
}) {
  const separavel = pode && l.podeSeparar && l.leadId && !lote.separado && l.itens.length > 1;
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5">
      <span className="min-w-0 flex-1 basis-60 type-aux text-text">
        <strong>Lote {lote.numero}.</strong> {lote.descricao}
        <span className="block text-text-muted">
          Orçamento: {textoDoOrcamento(lote.orcamento)}
          {lote.valorConvertido === null
            ? ""
            : ` · Na oportunidade: ${formatCurrencyExactBRL(lote.valorConvertido)}`}
          {lote.atende ? ` · Atende por “${lote.atende}”` : ""}
        </span>
        {lote.separado ? (
          <span className="block text-warning">
            Separado para {lote.separado.responsavel ?? "outro responsável"}
            {lote.separado.motivo ? `: ${lote.separado.motivo}` : ""}
          </span>
        ) : null}
      </span>
      {lote.separado?.leadId ? (
        <Link to="/app/leads/$leadId" params={{ leadId: lote.separado.leadId }} className={BOTAO}>
          Abrir lead do lote
        </Link>
      ) : null}
      {separavel ? <SepararLote l={l} lote={lote} agir={agir} /> : null}
    </li>
  );
}

export function Lotes({ l, agir, pode }: { l: Licitacao; agir: Agir; pode: boolean }) {
  return (
    <section className={BLOCO} aria-label="Lotes">
      <h3 className="type-eyebrow text-text-muted">Lotes e itens ({l.itens.length})</h3>
      {l.itens.length === 0 ? (
        <p className="pt-2 type-aux text-text-soft">A fonte não informou itens.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {l.itens.map((lote) => (
            <Lote key={lote.numero} l={l} lote={lote} agir={agir} pode={pode} />
          ))}
        </ul>
      )}
    </section>
  );
}

export function Arquivos({ l, agir, pode }: { l: Licitacao; agir: Agir; pode: boolean }) {
  return (
    <section className={BLOCO} aria-label="Arquivos do edital">
      <h3 className="type-eyebrow text-text-muted">Arquivos do edital</h3>
      {l.arquivos.length === 0 ? (
        <p className="pt-2 type-aux text-text-soft">A fonte não publicou arquivos.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {l.arquivos.map((a) => (
            <li key={a.numero} className="flex flex-wrap items-center gap-2 py-2.5">
              <a
                href={a.url}
                target="_blank"
                rel="noreferrer"
                className="min-w-0 flex-1 basis-48 break-words type-aux text-accent underline"
              >
                {a.nome}
              </a>
              {a.documentoId ? (
                <button
                  type="button"
                  className={BOTAO}
                  onClick={() => void agir(() => downloadDocument(a.documentoId!))}
                >
                  Baixar a cópia guardada
                </button>
              ) : pode && l.leadId ? (
                <button
                  type="button"
                  className={BOTAO}
                  onClick={() => void agir(() => copiarArquivo(l.id, l.sequence, a.numero))}
                >
                  Guardar cópia em PDF
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
