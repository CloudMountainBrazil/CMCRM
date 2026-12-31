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
import { formatEventDate } from "../../shared/datetime.js";
import { BLOCO, BOTAO, quando, textoDoOrcamento } from "./comum.js";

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

// Datas de edital são sempre lidas e digitadas no horário de Brasília, seja qual for o do aparelho.
const paraCampo = (iso: string | null | undefined) => {
  if (!iso) return "";
  return new Date(iso)
    .toLocaleString("sv-SE", { timeZone: "America/Sao_Paulo" })
    .slice(0, 16)
    .replace(" ", "T");
};
const deBrasilia = (campo: string) => new Date(`${campo}-03:00`).toISOString();

type Lembrete = Licitacao["lembretes"][number];

function origemDaData(lembrete: Lembrete | undefined, data: string) {
  if (!data) return "A confirmar: a fonte não informa.";
  if (!lembrete?.manual) return "Informada pela fonte.";
  const quem = lembrete.ajustadaPor ? ` por ${lembrete.ajustadaPor}` : "";
  return `Ajustada à mão${quem} em ${formatEventDate(lembrete.ajustadaEm)}.`;
}

function situacaoDoLembrete(lembrete: Lembrete | undefined, data: string) {
  if (!data) return null;
  if (!lembrete) return "Sem lembrete: ele começa quando a licitação tem lead.";
  if (lembrete.estado === "suspenso") return "Lembrete suspenso junto com o edital.";
  if (lembrete.estado === "cancelado") return "Lembrete cancelado.";
  return "Lembrete ativo.";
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
  const daFonte = l[item.campo];
  // Lembrete cancelado sem ajuste à mão é data que a fonte retirou: o campo volta a ficar vazio.
  const retirada = lembrete?.estado === "cancelado" && !lembrete.manual && !daFonte;
  const atual = paraCampo(retirada ? null : (lembrete?.data ?? daFonte));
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
          <button type="button" className={BOTAO} onClick={() => salvar(deBrasilia(valor))}>
            Salvar data
          </button>
        ) : null}
        {pode && lembrete?.manual ? (
          <button type="button" className={BOTAO} onClick={() => salvar(null)}>
            Voltar à data da fonte
          </button>
        ) : null}
      </div>
      <span className="type-aux text-text-muted">{origemDaData(lembrete, atual)}</span>
      {lembrete?.manual && daFonte && paraCampo(daFonte) !== atual ? (
        <span className="type-aux text-warning">A fonte informa {quando(daFonte)}.</span>
      ) : null}
      <span className="type-aux text-text-muted">{situacaoDoLembrete(lembrete, atual)}</span>
    </div>
  );
}

export function Datas({ l, agir, pode }: { l: Licitacao; agir: Agir; pode: boolean }) {
  return (
    <section className={BLOCO} aria-label="Datas do edital">
      <h3 className="type-eyebrow text-text-muted">Datas e lembretes</h3>
      <p className="pb-2 pt-1 type-aux text-text-muted">Horário de Brasília.</p>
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
      {l.previsao ? <Previsao l={l} previsao={l.previsao} /> : null}
    </section>
  );
}

function Previsao({ l, previsao }: { l: Licitacao; previsao: NonNullable<Licitacao["previsao"]> }) {
  const origem = previsao.manual
    ? "Definida à mão: o edital não muda."
    : "Segue a sessão do edital.";
  return (
    <p className="mt-3 border-t border-border pt-3 type-aux text-text">
      <strong>Previsão de fechamento: </strong>
      {previsao.data ? previsao.data.split("-").reverse().join("/") : "a confirmar"}
      <span className="block text-text-muted">
        {previsao.data ? origem : "Sem sessão confirmada."}{" "}
        <Link
          to="/app/opportunities/$opportunityId"
          params={{ opportunityId: l.oportunidadeId! }}
          className="text-accent underline"
        >
          Ver na oportunidade
        </Link>
      </span>
    </p>
  );
}

function SepararLote({ l, lote, agir }: { l: Licitacao; lote: LoteDaLicitacao; agir: Agir }) {
  const [aberto, setAberto] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [dono, setDono] = useState("");
  const [valorDaOrigem, setValorDaOrigem] = useState("");
  const [usuarios, setUsuarios] = useState<UserDto[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [semLote, setSemLote] = useState(false);
  const proposta = l.propostaLiberada;
  const valorDoLote = lote.valorConvertido ?? lote.orcamento.valor;
  // Com proposta liberada o valor é o dela: não se digita, e o lote tem de ter saído dela.
  const presoNaProposta = proposta !== null && !proposta.menorQueAnterior;
  const pedeValor = Boolean(l.oportunidadeId) && !proposta && lote.valorConvertido === null;

  useEffect(() => {
    if (aberto) void listUsers({ eligibleOwner: true }).then(setUsuarios);
  }, [aberto]);

  function faltando(valor: number | undefined): string | null {
    if (!dono) return "Escolha o responsável pelo lote.";
    if (motivo.trim().length < 3) return "Escreva a justificativa.";
    if (pedeValor && (valor === undefined || Number.isNaN(valor)))
      return "Informe o novo valor da oportunidade de origem, sem este lote.";
    if (proposta && !semLote) return "Confirme que a proposta liberada não inclui este lote.";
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
        proposalWithoutLot: proposta && semLote ? proposta.id : undefined,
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
          {proposta && !presoNaProposta ? (
            <label className="col-span-full flex items-start gap-2 type-aux text-text">
              <input
                type="checkbox"
                checked={semLote}
                onChange={(event) => setSemLote(event.target.checked)}
              />
              <span>
                Confirmo que a proposta liberada v{proposta.versao} (
                {formatCurrencyExactBRL(proposta.total)}) não inclui o lote {lote.numero}.
              </span>
            </label>
          ) : null}
          {proposta && !presoNaProposta ? (
            <div className="col-span-full type-aux text-text">
              <p>
                Queda em relação à proposta anterior: {formatCurrencyExactBRL(proposta.queda)}.{" "}
                {valorDoLote === null
                  ? "O lote não tem valor informado para comparar."
                  : `Valor do lote ${lote.numero}: ${formatCurrencyExactBRL(valorDoLote)}.`}
              </p>
              {proposta.jaJustificou.length ? (
                <p className="text-warning">
                  Esta proposta já justificou a separação do lote {proposta.jaJustificou.join(", ")}
                  . A mesma queda precisa cobrir este também.
                </p>
              ) : null}
            </div>
          ) : null}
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
        {presoNaProposta ? (
          <p className="type-aux text-warning">
            A proposta liberada v{proposta.versao} dá o valor desta oportunidade. Se o lote saísse
            agora, contaria duas vezes na meta. Peça no CMPCP uma proposta nova sem o lote{" "}
            {lote.numero}, de valor menor, e volte aqui.
          </p>
        ) : (
          <Acoes rotulo="Separar" rotuloEnviando="Separando…" />
        )}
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
