import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { ApiError } from "../../api/client.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import {
  decidirPar,
  desfazerPar,
  listarPares,
  type LadoDoPar,
  type Pares,
} from "../../api/licitacoes.js";
import { usePageChrome } from "../../shell/PageChromeContext.js";
import { InlineError } from "../../shared/InlineError.js";
import { formatCurrencyExactBRL } from "../../shared/currency.js";
import { formatEventDateTime } from "../../shared/datetime.js";
import { usePodeEscrever } from "../../shared/permissao.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import { BLOCO, BOTAO, BOTAO_PRINCIPAL, identificacao, nomeDaFonte } from "./comum.js";

const RESULTADO = {
  igual: { texto: "Igual", cor: "text-success" },
  diferente: { texto: "Diferente", cor: "text-danger" },
  "sem-dado": { texto: "Falta em um lado", cor: "text-text-muted" },
} as const;

function valorDoCampo(campo: string, valor: string | number | null) {
  if (valor === null || valor === "") return "—";
  if (campo === "valor") return formatCurrencyExactBRL(Number(valor));
  if (campo === "prazo") return formatEventDateTime(String(valor));
  return String(valor);
}

function Lado({ lado, nome }: { lado: LadoDoPar; nome: string }) {
  return (
    <span className="flex flex-col font-normal normal-case">
      <strong className="font-semibold text-text">{nome}</strong>
      <span className="text-text-muted">{lado.fontes.map(nomeDaFonte).join(", ")}</span>
      <span className="text-text-muted">
        {lado.leadId ? (
          <Link
            to="/app/leads/$leadId"
            params={{ leadId: lado.leadId }}
            className="text-accent underline"
          >
            Lead{lado.leadArquivado ? " arquivado" : ""} de {lado.responsavel ?? "ninguém"}
          </Link>
        ) : (
          "Sem lead"
        )}
        {lado.oportunidadeId ? " · com oportunidade" : ""}
      </span>
    </span>
  );
}

function Par({
  par,
  decidir,
  pode,
  ocupado,
}: {
  par: Pares["pares"][number];
  decidir: (same: boolean) => void;
  pode: boolean;
  ocupado: boolean;
}) {
  const titulo = par.a.titulo ?? par.a.orgao;
  return (
    <section className={BLOCO} aria-label={`Comparação: ${titulo}`}>
      <h3 className="pb-2 type-aux font-semibold text-text">{titulo}</h3>
      <table className="w-full table-fixed border-collapse font-sans type-aux [overflow-wrap:anywhere]">
        <caption className="sr-only">O que coincide e o que difere</caption>
        <thead>
          <tr className="border-b border-border align-top">
            <th scope="col" className="w-[24%] py-1.5 pr-2 text-left type-th text-text-muted">
              Campo
            </th>
            <th scope="col" className="py-1.5 pr-2 text-left">
              <Lado lado={par.a} nome="Licitação A" />
            </th>
            <th scope="col" className="py-1.5 pr-2 text-left">
              <Lado lado={par.b} nome="Licitação B" />
            </th>
            <th
              scope="col"
              className="w-[16%] py-1.5 text-left type-th text-text-muted max-md:hidden"
            >
              Resultado
            </th>
          </tr>
        </thead>
        <tbody>
          {par.campos.map((c) => (
            <tr key={c.campo} className="border-b border-border align-top last:border-b-0">
              <th scope="row" className="py-1.5 pr-2 text-left font-normal text-text-muted">
                {c.rotulo}
                <span className={`block font-semibold md:hidden ${RESULTADO[c.resultado].cor}`}>
                  {RESULTADO[c.resultado].texto}
                </span>
              </th>
              <td className="py-1.5 pr-2 text-text">{valorDoCampo(c.campo, c.a)}</td>
              <td className="py-1.5 pr-2 text-text">{valorDoCampo(c.campo, c.b)}</td>
              <td className={`py-1.5 font-semibold max-md:hidden ${RESULTADO[c.resultado].cor}`}>
                {RESULTADO[c.resultado].texto}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {pode ? (
        <div className="flex flex-wrap justify-end gap-2 pt-3">
          <button type="button" className={BOTAO} disabled={ocupado} onClick={() => decidir(false)}>
            São duas: manter separadas
          </button>
          <button
            type="button"
            className={BOTAO_PRINCIPAL}
            disabled={ocupado}
            onClick={() => decidir(true)}
          >
            É a mesma: juntar
          </button>
        </div>
      ) : null}
    </section>
  );
}

function Decididos({
  itens,
  desfazer,
  pode,
  ocupado,
}: {
  itens: Pares["decididos"];
  desfazer: (id: string) => void;
  pode: boolean;
  ocupado: boolean;
}) {
  if (itens.length === 0) return null;
  return (
    <section className={BLOCO} aria-label="Decisões anteriores">
      <h3 className="type-eyebrow text-text-muted">Já decididas</h3>
      <ul className="flex flex-col divide-y divide-border">
        {itens.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center gap-2 py-2.5">
            <span className="min-w-0 flex-1 basis-60 type-aux text-text">
              <strong>{d.tipo === "juntadas" ? "Juntadas" : "Mantidas separadas"}</strong>
              {" · "}
              {d.a.orgao}, {identificacao(d.a)} e {identificacao(d.b)}
              <span className="block text-text-muted">
                {d.quem ?? "Sistema"} em {formatEventDateTime(d.em)}
              </span>
            </span>
            {pode ? (
              <button
                type="button"
                className={BOTAO}
                disabled={ocupado}
                onClick={() => desfazer(d.id)}
              >
                Desfazer
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ParesPage() {
  const pode = usePodeEscrever();
  const consulta = useAsyncData(listarPares, []);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const dados = consulta.data;

  async function agir(acao: () => Promise<unknown>) {
    setOcupado(true);
    setErro(null);
    try {
      await acao();
    } catch (err) {
      setErro(err instanceof ApiError ? err.message : "Não foi possível concluir. Tente de novo.");
    } finally {
      consulta.refetch();
      setOcupado(false);
    }
  }

  usePageChrome({
    title: "Licitações",
    subtitle: dados ? `${dados.pares.length} para decidir` : "Carregando…",
    actions: (
      <Link to="/app/leads/licitacoes" className={BOTAO}>
        Voltar às licitações
      </Link>
    ),
  });

  return (
    <div className="flex w-full flex-col gap-3.5 px-4 py-6 lg:px-6 lg:py-8">
      {erro ? <InlineError message={erro} variant="banner" /> : null}
      {consulta.error ? (
        <InlineError
          message={mensagemDeCarregamento(consulta.error, "os pares")}
          variant="banner"
        />
      ) : !dados ? (
        <div className="skeleton-line" style={{ width: "50%" }} />
      ) : (
        <>
          {dados.pares.length === 0 ? (
            <p className="rounded-lg border border-border bg-surface px-6 py-8 text-center type-aux text-text-soft">
              Nenhuma dúvida pendente. Quando duas licitações parecerem a mesma, elas aparecem aqui.
            </p>
          ) : (
            dados.pares.map((par) => (
              <Par
                key={par.id}
                par={par}
                pode={pode}
                ocupado={ocupado}
                decidir={(same) => void agir(() => decidirPar(par.id, same))}
              />
            ))
          )}
          <Decididos
            itens={dados.decididos}
            pode={pode}
            ocupado={ocupado}
            desfazer={(id) => void agir(() => desfazerPar(id))}
          />
        </>
      )}
    </div>
  );
}
