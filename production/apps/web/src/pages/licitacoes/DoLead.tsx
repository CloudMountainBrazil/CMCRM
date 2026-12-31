import { Link } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { ApiError } from "../../api/client.js";
import { getLeadBid, linkLeadToOpportunity, type LeadDto } from "../../api/leads.js";
import { candidatosDoErro, vincularLicitacao } from "../../api/licitacoes.js";
import { listOpportunities, type OpportunityListItemDto } from "../../api/opportunities.js";
import { Acoes, Campo, FormDialog, Grade } from "../../shared/Formulario.js";
import { InlineError } from "../../shared/InlineError.js";
import { usePodeEscrever } from "../../shared/permissao.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import { BLOCO, BOTAO, identificacao } from "./comum.js";
import {
  CamposDaLicitacao,
  CandidatosDaLicitacao,
  faltaNaIdentidade,
  identidadeParaEnvio,
  identidadeVazia,
} from "./Identidade.js";

function InformarLicitacao({ leadId, aoLigar }: { leadId: string; aoLigar: () => void }) {
  const [aberto, setAberto] = useState(false);
  const [identidade, setIdentidade] = useState(identidadeVazia);
  const [erro, setErro] = useState<string | null>(null);
  const [recusa, setRecusa] = useState<ReturnType<typeof candidatosDoErro>>(null);

  async function ligar(distinctFrom?: string[]) {
    const falta = faltaNaIdentidade(identidade);
    setErro(falta);
    setRecusa(null);
    if (falta) return;
    try {
      await vincularLicitacao(leadId, identidadeParaEnvio(identidade), distinctFrom);
      setAberto(false);
      aoLigar();
    } catch (err) {
      setRecusa(candidatosDoErro(err));
      setErro(err instanceof ApiError ? err.message : "Não foi possível ligar a licitação.");
    }
  }

  return (
    <FormDialog
      trigger={
        <button type="button" className={BOTAO}>
          Informar a licitação
        </button>
      }
      title="Este lead é de uma licitação"
      description="Se ela já estiver registrada, o lead entra nela em vez de duplicar."
      tamanho="longo"
      open={aberto}
      onOpenChange={setAberto}
    >
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void ligar();
        }}
      >
        <Grade>
          <CamposDaLicitacao valor={identidade} aoMudar={setIdentidade} />
        </Grade>
        {erro ? <InlineError message={erro} /> : null}
        {recusa ? (
          <CandidatosDaLicitacao
            codigo={recusa.code}
            candidatos={recusa.candidates}
            saoOutras={() => void ligar(recusa.candidates.map((c) => c.bidId))}
          />
        ) : null}
        <Acoes rotulo="Ligar ao lead" />
      </form>
    </FormDialog>
  );
}

export function VincularOportunidade({
  vincular: executar,
  descricao,
}: {
  vincular: (opportunityId: string) => unknown;
  descricao: string;
}) {
  const [aberto, setAberto] = useState(false);
  const [lista, setLista] = useState<OpportunityListItemDto[]>([]);
  const [escolhida, setEscolhida] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const enviando = useRef(false);

  function abrir(novo: boolean) {
    setAberto(novo);
    setErro(null);
    setEscolhida("");
    if (novo)
      void listOpportunities().then(
        (todas) => setLista(todas.filter((o) => o.status === "aberta")),
        () => setErro("Não foi possível carregar as oportunidades."),
      );
  }

  async function vincular() {
    if (!escolhida) return setErro("Escolha a oportunidade.");
    if (enviando.current) return;
    enviando.current = true;
    try {
      await executar(escolhida);
      setAberto(false);
    } catch (err) {
      setErro(err instanceof ApiError ? err.message : "Não foi possível vincular.");
    } finally {
      enviando.current = false;
    }
  }

  return (
    <FormDialog
      trigger={
        <button type="button" className={BOTAO}>
          Vincular a uma oportunidade
        </button>
      }
      title="Vincular a uma oportunidade que já existe"
      description={descricao}
      open={aberto}
      onOpenChange={abrir}
    >
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void vincular();
        }}
      >
        <Grade>
          <Campo label="Oportunidade em aberto" htmlFor="vincular-oportunidade" largura="inteiro">
            <select
              id="vincular-oportunidade"
              value={escolhida}
              onChange={(event) => setEscolhida(event.target.value)}
              className="border-border-strong bg-surface text-text"
            >
              <option value="">Escolha</option>
              {lista.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </Campo>
        </Grade>
        {erro ? <InlineError message={erro} /> : null}
        <Acoes rotulo="Vincular" />
      </form>
    </FormDialog>
  );
}

/** Na ficha do lead: a licitação dele, a falta de empresa e o que fazer a respeito. */
export function LicitacaoDoLeadSecao({ lead, aoMudar }: { lead: LeadDto; aoMudar: () => void }) {
  const pode = usePodeEscrever();
  const consulta = useAsyncData(() => getLeadBid(lead.id), [lead.id]);
  if (!consulta.data) return null;
  const { bid } = consulta.data;
  const aberto = !lead.convertedOpportunityId && !lead.archivedAt;

  if (!bid) {
    if (!pode || lead.archivedAt) return null;
    return (
      <div>
        <InformarLicitacao leadId={lead.id} aoLigar={consulta.refetch} />
      </div>
    );
  }
  return (
    <section className={`${BLOCO} flex flex-wrap items-center gap-3`} aria-label="Licitação">
      <div className="min-w-0 flex-1 basis-60 type-aux text-text">
        <h3 className="type-eyebrow text-text-muted">Licitação</h3>
        <p className="font-semibold">
          {bid.orgao} · {identificacao(bid)}
          {bid.lote ? ` · Lote ${bid.lote}` : ""}
        </p>
        {bid.repetida ? (
          <p className="text-warning">
            Pode ser repetida: há outra publicação que parece a mesma compra.{" "}
            <Link to="/app/leads/licitacoes/pares" className="text-accent underline">
              Comparar e juntar
            </Link>
          </p>
        ) : null}
        {lead.convertedCompanyId && !lead.convertedOpportunityId ? (
          <p className="text-text-soft">Empresa: {lead.convertedCompanyName}</p>
        ) : null}
        {lead.convertedCompanyId ? null : (
          <p className="text-warning">
            Sem empresa vinculada. Escolha a do órgão ao converter, ou vincule a uma oportunidade.
          </p>
        )}
      </div>
      {bid.entradaId ? (
        <Link
          to="/app/leads/licitacoes/$entradaId"
          params={{ entradaId: bid.entradaId }}
          className={BOTAO}
        >
          Ver o edital
        </Link>
      ) : null}
      {pode && aberto ? (
        <VincularOportunidade
          descricao="O lead fica convertido nela. Nada novo entra na previsão."
          vincular={async (opportunityId) => {
            await linkLeadToOpportunity(lead.id, opportunityId);
            aoMudar();
          }}
        />
      ) : null}
    </section>
  );
}
