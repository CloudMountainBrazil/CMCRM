import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { listarLicitacoes, type Grupo, type LicitacaoResumo } from "../../api/licitacoes.js";
import { usePageChrome } from "../../shell/PageChromeContext.js";
import { InlineError } from "../../shared/InlineError.js";
import { cartoes } from "../../shared/cartoes.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import { BOTAO, Fontes, Prazo, Selos, identificacao, textoDoOrcamento } from "./comum.js";

const ABAS: { grupo: Grupo; rotulo: string; vazio: string }[] = [
  { grupo: "decidir", rotulo: "Para decidir", vazio: "Nada esperando decisão." },
  { grupo: "lead", rotulo: "Com lead", vazio: "Nenhuma licitação virou lead ainda." },
  { grupo: "mudancas", rotulo: "Com mudança", vazio: "Nenhum edital mudou sem você ver." },
  { grupo: "radar", rotulo: "No radar", vazio: "Nada no radar." },
  { grupo: "arquivo", rotulo: "Arquivadas", vazio: "Nada arquivado." },
  { grupo: "todas", rotulo: "Todas", vazio: "Nenhuma licitação na sua carteira." },
];

const TITULOS = [
  "Licitação",
  "Proposta até",
  "Órgão",
  "Orçamento",
  "Aderência",
  "Responsável",
  "Fonte",
];
const TD = `px-2.5 py-2 align-top text-text ${cartoes.celula}`;

function Linha({ l }: { l: LicitacaoResumo }) {
  return (
    <tr className={`${cartoes.linha} border-b border-border last:border-b-0`}>
      <td className={`${TD} md:w-[32%]`}>
        <span className="flex flex-col gap-1">
          <span className="type-aux font-semibold text-text">{identificacao(l)}</span>
          <Link
            to="/app/leads/licitacoes/$entradaId"
            params={{ entradaId: l.id }}
            className="line-clamp-2 font-semibold text-accent underline-offset-2 hover:underline"
          >
            {l.objeto}
          </Link>
          <Selos l={l} />
        </span>
      </td>
      <td className={TD} data-rotulo="Proposta até: ">
        <Prazo l={l} />
      </td>
      <td className={TD} data-rotulo="Órgão: ">
        {l.orgao} <span className="text-text-muted">({l.uf})</span>
      </td>
      <td className={`${TD} md:whitespace-nowrap`} data-rotulo="Orçamento: ">
        {textoDoOrcamento(l.orcamento)}
      </td>
      <td className={TD} data-rotulo="Aderência: ">
        {l.aderencia.score}
      </td>
      <td className={TD} data-rotulo="Responsável: ">
        {l.responsavel ?? "Sem responsável"}
        {l.leadId ? (
          <span className="block type-aux text-text-muted">
            {l.empresa ?? "Sem empresa vinculada"}
          </span>
        ) : null}
      </td>
      <td className={TD} data-rotulo="Fonte: ">
        <Fontes fontes={l.fontes} />
      </td>
    </tr>
  );
}

function Paginas({
  pagina,
  total,
  porPagina,
  nesta,
  ir,
}: {
  pagina: number;
  total: number;
  porPagina: number;
  nesta: number;
  ir: (p: number) => void;
}) {
  if (total <= porPagina) return null;
  return (
    <div className="flex items-center justify-between type-aux text-text-muted">
      <span>
        {pagina * porPagina + 1}–{pagina * porPagina + nesta} de {total}
      </span>
      <span className="flex gap-1.5">
        <button
          type="button"
          className={BOTAO}
          disabled={pagina === 0}
          onClick={() => ir(pagina - 1)}
        >
          Anterior
        </button>
        <button
          type="button"
          className={BOTAO}
          disabled={(pagina + 1) * porPagina >= total}
          onClick={() => ir(pagina + 1)}
        >
          Próxima
        </button>
      </span>
    </div>
  );
}

export function LicitacoesPage() {
  const [grupo, setGrupo] = useState<Grupo>("decidir");
  const [busca, setBusca] = useState("");
  const [pagina, setPagina] = useState(0);
  const consulta = useAsyncData(
    () => listarLicitacoes(grupo, busca.trim(), pagina),
    [grupo, busca, pagina],
  );
  const dados = consulta.data;

  usePageChrome({
    title: "Licitações",
    subtitle: dados ? `${dados.contagem.todas} na sua carteira` : "Carregando…",
    actions: (
      <>
        <Link to="/app/leads" className={BOTAO}>
          Voltar aos leads
        </Link>
        <Link to="/app/leads/licitacoes/pares" className={BOTAO}>
          Pares parecidos
        </Link>
      </>
    ),
  });

  return (
    <div className="flex w-full flex-col gap-3.5 px-4 py-6 lg:px-6 lg:py-8">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex max-w-full flex-wrap gap-1 rounded-2xl bg-mist p-1">
          {ABAS.map((aba) => (
            <button
              key={aba.grupo}
              type="button"
              aria-pressed={grupo === aba.grupo}
              onClick={() => {
                setGrupo(aba.grupo);
                setPagina(0);
              }}
              className="whitespace-nowrap rounded-full px-2.5 py-1 type-button-sm text-text-soft hover:text-text aria-pressed:bg-accent aria-pressed:font-semibold aria-pressed:text-accent-contrast"
            >
              {aba.rotulo}
              {dados ? ` (${dados.contagem[aba.grupo]})` : ""}
            </button>
          ))}
        </div>
        <input
          type="search"
          aria-label="Buscar licitações"
          placeholder="Objeto, órgão ou número…"
          value={busca}
          maxLength={120}
          onChange={(event) => {
            setBusca(event.target.value);
            setPagina(0);
          }}
          className="h-[34px] w-56 rounded-lg border border-border-strong bg-surface px-2.5 font-sans text-xs text-text focus:border-accent"
        />
      </div>

      {consulta.error ? (
        <InlineError
          message={mensagemDeCarregamento(consulta.error, "as licitações")}
          variant="banner"
        />
      ) : consulta.loading || !dados ? (
        <div className="flex max-w-[420px] flex-col gap-2.5" aria-busy="true">
          <div className="skeleton-line" style={{ width: "70%" }} />
          <div className="skeleton-line" style={{ width: "50%" }} />
        </div>
      ) : dados.itens.length === 0 ? (
        <p className="rounded-lg border border-border bg-surface px-6 py-8 text-center type-aux text-text-soft">
          {busca ? "Nenhum resultado para a busca." : ABAS.find((a) => a.grupo === grupo)?.vazio}
        </p>
      ) : (
        <>
          <div className="overflow-x-auto rounded-lg border border-border bg-surface shadow-sm">
            <table
              className={`lista-com-respiro w-full border-collapse font-sans text-xs ${cartoes.bloco}`}
            >
              <caption className="sr-only">Licitações</caption>
              <thead className={cartoes.cabecalho}>
                <tr>
                  {TITULOS.map((titulo) => (
                    <th
                      key={titulo}
                      scope="col"
                      className="h-9 border-b border-border px-2.5 text-left type-th text-text-muted"
                    >
                      {titulo}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className={cartoes.bloco}>
                {dados.itens.map((l) => (
                  <Linha key={l.id} l={l} />
                ))}
              </tbody>
            </table>
          </div>
          <Paginas
            pagina={pagina}
            total={dados.total}
            porPagina={dados.porPagina}
            nesta={dados.itens.length}
            ir={setPagina}
          />
        </>
      )}
    </div>
  );
}
