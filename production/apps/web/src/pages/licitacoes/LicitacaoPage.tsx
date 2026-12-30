import { Link, useParams } from "@tanstack/react-router";
import { useState } from "react";
import { ApiError } from "../../api/client.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import {
  darCiencia,
  decidirLicitacao,
  verLicitacao,
  type Licitacao,
} from "../../api/licitacoes.js";
import { usePageChrome } from "../../shell/PageChromeContext.js";
import { InlineError } from "../../shared/InlineError.js";
import { usePodeEscrever } from "../../shared/permissao.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import {
  BLOCO,
  BOTAO,
  BOTAO_PRINCIPAL,
  Fontes,
  Selos,
  identificacao,
  textoDoOrcamento,
} from "./comum.js";
import { Arquivos, Datas, Lotes, type Agir } from "./partes.js";

interface Parte {
  l: Licitacao;
  agir: Agir;
  pode: boolean;
  ocupado: boolean;
}

function Decisao({ l, agir, pode, ocupado }: Parte) {
  if (l.leadId)
    return (
      <Link to="/app/leads/$leadId" params={{ leadId: l.leadId }} className={BOTAO_PRINCIPAL}>
        Abrir o lead
      </Link>
    );
  if (!pode) return null;
  return (
    <>
      {l.decisao === "recusar" ? null : (
        <button
          type="button"
          className={BOTAO}
          disabled={ocupado}
          onClick={() => void agir(() => decidirLicitacao(l.id, l.sequence, false))}
        >
          Recusar
        </button>
      )}
      <button
        type="button"
        className={BOTAO_PRINCIPAL}
        disabled={ocupado}
        onClick={() => void agir(() => decidirLicitacao(l.id, l.sequence, true))}
      >
        Criar lead
      </button>
    </>
  );
}

function Mudancas({ l, agir, pode, ocupado }: Parte) {
  if (!l.mudou) return null;
  return (
    <section className="rounded-lg border border-warning bg-surface p-4" aria-label="O que mudou">
      <h3 className="type-eyebrow text-text-muted">O edital mudou</h3>
      <ul className="list-disc pl-4 pt-1.5 type-aux text-text">
        {l.mudancas.length ? (
          l.mudancas.map((m) => <li key={m}>{m}</li>)
        ) : (
          <li>Nova publicação na fonte.</li>
        )}
      </ul>
      {pode ? (
        <button
          type="button"
          className={`${BOTAO} mt-2`}
          disabled={ocupado}
          onClick={() => void agir(() => darCiencia(l.id, l.sequence))}
        >
          Marcar como visto
        </button>
      ) : null}
    </section>
  );
}

function Resumo({ l }: { l: Licitacao }) {
  const semEmpresa = Boolean(l.leadId) && !l.empresa;
  return (
    <section className={BLOCO} aria-label="Resumo">
      <dl className="grid gap-3 type-aux text-text sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <dt className="text-text-muted">Orçamento</dt>
          <dd className="font-semibold">{textoDoOrcamento(l.orcamento)}</dd>
        </div>
        <div>
          <dt className="text-text-muted">Aderência ao que vendemos</dt>
          <dd className="font-semibold">{l.aderencia.score}</dd>
          <dd className="text-text-muted">{l.aderencia.motivos.join(" · ")}</dd>
        </div>
        <div>
          <dt className="text-text-muted">Empresa vinculada</dt>
          <dd className="font-semibold">{l.empresa ?? (l.leadId ? "Nenhuma ainda" : "—")}</dd>
          {semEmpresa ? (
            <dd className="text-text-muted">A empresa é escolhida ao converter o lead.</dd>
          ) : null}
        </div>
        <div>
          <dt className="text-text-muted">Fonte e data do dado</dt>
          <dd>
            <Fontes fontes={l.fontes} />
          </dd>
          {l.fontes.map((f) =>
            f.atribuicao ? (
              <dd key={`${f.fonte}:${f.referencia}`} className="text-text-muted">
                {f.atribuicao}
              </dd>
            ) : null,
          )}
          <dd>
            <a href={l.link} target="_blank" rel="noreferrer" className="text-accent underline">
              Ver na fonte
            </a>
          </dd>
        </div>
      </dl>
    </section>
  );
}

export function LicitacaoPage() {
  const { entradaId } = useParams({ strict: false }) as { entradaId: string };
  const pode = usePodeEscrever();
  const consulta = useAsyncData(() => verLicitacao(entradaId), [entradaId]);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const l = consulta.data;

  const agir: Agir = async (acao) => {
    setOcupado(true);
    setErro(null);
    try {
      await acao();
      return true;
    } catch (err) {
      setErro(err instanceof ApiError ? err.message : "Não foi possível concluir. Tente de novo.");
      return false;
    } finally {
      consulta.refetch();
      setOcupado(false);
    }
  };

  usePageChrome({
    title: "Licitações",
    subtitle: l ? identificacao(l) : "Carregando…",
    actions: (
      <Link to="/app/leads/licitacoes" className={BOTAO}>
        Voltar às licitações
      </Link>
    ),
  });

  if (!l)
    return (
      <div className="px-4 py-6 lg:px-6 lg:py-8">
        {consulta.error ? (
          <InlineError
            message={mensagemDeCarregamento(consulta.error, "a licitação")}
            variant="banner"
          />
        ) : (
          <div className="skeleton-line" style={{ width: "50%" }} />
        )}
      </div>
    );

  const parte = { l, agir, pode, ocupado };
  return (
    <div className="flex w-full flex-col gap-3.5 px-4 py-6 lg:px-6 lg:py-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-80">
          <h2 className="type-page-title text-text">{l.objeto}</h2>
          <p className="mt-1 type-aux text-text-soft">
            {l.orgao} ({l.uf}) · Responsável: {l.responsavel ?? "sem responsável"}
          </p>
          <div className="mt-1.5">
            <Selos l={l} />
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Decisao {...parte} />
        </div>
      </div>

      {erro ? <InlineError message={erro} variant="banner" /> : null}

      {l.temDuvida ? (
        <p className={`${BLOCO} type-aux text-text`}>
          Pode ser a mesma licitação de outra já registrada.{" "}
          <Link to="/app/leads/licitacoes/pares" className="text-accent underline">
            Comparar e decidir
          </Link>
        </p>
      ) : null}

      <Mudancas {...parte} />
      <Resumo l={l} />
      <Datas l={l} agir={agir} pode={pode} />
      <Lotes l={l} agir={agir} pode={pode} />
      <Arquivos l={l} agir={agir} pode={pode} />
    </div>
  );
}
