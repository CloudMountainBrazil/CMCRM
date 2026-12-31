import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ApiError } from "../../api/client.js";
import {
  atribuirEvento,
  decidirEvento,
  listarEventos,
  type EventoDeFornecedor,
} from "../../api/fornecedores.js";
import { listUsers, type UserDto } from "../../api/users-teams.js";
import { usePageChrome } from "../../shell/PageChromeContext.js";
import { InlineError } from "../../shared/InlineError.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { usePodeEscrever } from "../../shared/permissao.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import { VincularOportunidade } from "./DoLead.js";
import { BLOCO, BOTAO, BOTAO_PRINCIPAL, avisoDePrazo, quando } from "./comum.js";

const EVENTO: Record<EventoDeFornecedor["kind"], string> = {
  convite: "Convite",
  prazo: "Mudança de prazo",
  documentos: "Pedido de documentos",
  suspensao: "Suspensão",
  cancelamento: "Cancelamento",
  status: "Situação",
};
const TRIAGEM = {
  parecida: "Pode ser a mesma licitação de outra: confira os pares.",
  contas: "Há mais de uma empresa com este CNPJ.",
  "sem-responsavel": "Nenhum responsável pela oportunidade nem pela conta.",
};

function acao(e: EventoDeFornecedor) {
  if (e.kind === "convite" && !e.leadId) return "Criar lead e tarefa";
  return e.opportunityId ? "Criar tarefa na oportunidade" : "Criar tarefa";
}

function Triagem({
  e,
  usuarios,
  atribuir,
  ocupado,
}: {
  e: EventoDeFornecedor;
  usuarios: UserDto[];
  atribuir: (dono: string) => void;
  ocupado: boolean;
}) {
  const [dono, setDono] = useState("");
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select
        aria-label={`Responsável por ${e.title}`}
        value={dono}
        onChange={(event) => setDono(event.target.value)}
        className="h-[34px] min-w-0 rounded-lg border border-border-strong bg-surface px-2 font-sans text-xs text-text"
      >
        <option value="">Escolha o responsável</option>
        {usuarios.map((u) => (
          <option key={u.id} value={u.id}>
            {u.name}
          </option>
        ))}
      </select>
      <button
        type="button"
        className={BOTAO_PRINCIPAL}
        disabled={ocupado || !dono}
        onClick={() => atribuir(dono)}
      >
        Atribuir
      </button>
    </div>
  );
}

/** Texto puro: nada do remetente vira HTML, imagem ou link. */
function TextoDaMensagem({ texto }: { texto: string | null }) {
  if (!texto) return <p className="text-text-muted">O texto desta mensagem não foi guardado.</p>;
  return (
    <details>
      <summary className="cursor-pointer py-1 font-semibold text-accent">Ler a mensagem</summary>
      <p className="mt-1 max-h-72 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-border bg-mist p-3 text-text">
        {texto}
      </p>
    </details>
  );
}

function Evento({
  e,
  usuarios,
  triador,
  ocupado,
  executar,
}: {
  e: EventoDeFornecedor;
  usuarios: UserDto[];
  triador: boolean;
  ocupado: boolean;
  executar: (acao: () => Promise<unknown>) => void;
}) {
  const pode = usePodeEscrever();
  const navigate = useNavigate();
  const aviso = avisoDePrazo(e.deadline);

  /** Registra e abre a tarefa criada; a confirmação aparece lá. */
  function registrar(opportunityId?: string) {
    return executar(async () => {
      const { taskId } = await decidirEvento(e.id, true, opportunityId);
      if (taskId) await navigate({ to: "/app/tasks", search: { tarefa: taskId } });
    });
  }
  return (
    <li className={`${BLOCO} flex flex-col gap-2 type-aux text-text`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <span className="font-semibold">
          {EVENTO[e.kind]} · Processo {e.process} · Lote {e.lot}
        </span>
        {aviso ? (
          <span className="rounded-full border border-warning px-2 py-0.5 font-semibold text-warning">
            {aviso}
          </span>
        ) : null}
      </div>
      <h3 className="type-card-title break-words">{e.title}</h3>
      <p className="text-text-soft">
        {e.agency} · CNPJ {e.cnpj}
      </p>
      <TextoDaMensagem texto={e.body} />
      <dl className="grid gap-2 sm:grid-cols-3">
        <div>
          <dt className="text-text-muted">Prazo (Brasília)</dt>
          <dd className="font-semibold">{quando(e.deadline)}</dd>
        </div>
        <div>
          <dt className="text-text-muted">Fonte</dt>
          <dd className="break-words">
            Portal {e.domain} · versão {e.revision}
          </dd>
        </div>
        <div>
          <dt className="text-text-muted">Responsável</dt>
          <dd>{e.ownerName ?? "Em triagem"}</dd>
        </div>
      </dl>
      {e.triage ? (
        <p className="text-warning">
          {TRIAGEM[e.triage]}{" "}
          {e.triage === "parecida" ? (
            <Link to="/app/leads/licitacoes/pares" className="underline">
              Comparar
            </Link>
          ) : null}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {e.opportunityId ? (
          <Link
            to="/app/opportunities/$opportunityId"
            params={{ opportunityId: e.opportunityId }}
            className={BOTAO}
          >
            Abrir a oportunidade
          </Link>
        ) : e.leadId ? (
          <Link to="/app/leads/$leadId" params={{ leadId: e.leadId }} className={BOTAO}>
            Abrir o lead
          </Link>
        ) : null}
        {triador && !e.ownerName ? (
          <Triagem
            e={e}
            usuarios={usuarios}
            ocupado={ocupado}
            atribuir={(dono) => executar(() => atribuirEvento(e.id, dono))}
          />
        ) : null}
        {pode && e.mine ? (
          <button
            type="button"
            className={BOTAO_PRINCIPAL}
            disabled={ocupado}
            onClick={() => registrar()}
          >
            {acao(e)}
          </button>
        ) : null}
        {pode && e.mine && !e.leadId && !e.opportunityId ? (
          <VincularOportunidade
            descricao="A tarefa fica nesta oportunidade. Nenhum lead é criado."
            vincular={registrar}
          />
        ) : null}
        {pode && (e.mine || triador) ? (
          <button
            type="button"
            className={BOTAO}
            disabled={ocupado}
            onClick={() => executar(() => decidirEvento(e.id, false))}
          >
            Descartar
          </button>
        ) : null}
      </div>
    </li>
  );
}

export function FornecedoresPage() {
  const consulta = useAsyncData(listarEventos, []);
  const [usuarios, setUsuarios] = useState<UserDto[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const dados = consulta.data;
  const triar = Boolean(dados?.canTriage && dados.items.some((e) => !e.ownerName));

  useEffect(() => {
    if (triar)
      void listUsers({ eligibleOwner: true })
        .then(setUsuarios)
        .catch(() => setErro("Não foi possível carregar os responsáveis."));
  }, [triar]);

  async function executar(acaoPedida: () => Promise<unknown>) {
    setOcupado(true);
    setErro(null);
    try {
      await acaoPedida();
    } catch (err) {
      setErro(err instanceof ApiError ? err.message : "Não foi possível concluir. Tente de novo.");
    } finally {
      consulta.refetch();
      setOcupado(false);
    }
  }

  usePageChrome({
    title: "Fornecedores",
    subtitle: consulta.error ? "" : dados ? `${dados.items.length} a tratar` : "Carregando…",
    actions: (
      <Link to="/app/leads" className={BOTAO}>
        Voltar aos leads
      </Link>
    ),
  });

  return (
    <div className="flex w-full flex-col gap-3.5 px-4 py-6 lg:px-6 lg:py-8">
      {erro ? <InlineError message={erro} variant="banner" /> : null}
      {consulta.error ? (
        <InlineError
          message={mensagemDeCarregamento(consulta.error, "os eventos de fornecedores")}
          variant="banner"
        />
      ) : !dados ? (
        <div className="skeleton-line" style={{ width: "50%" }} />
      ) : dados.items.length === 0 ? (
        <p className="rounded-lg border border-border bg-surface px-6 py-8 text-center type-aux text-text-soft">
          Nenhum evento de portal para tratar.
        </p>
      ) : (
        <ul className="grid gap-3 xl:grid-cols-2">
          {dados.items.map((e) => (
            <Evento
              key={e.id}
              e={e}
              usuarios={usuarios}
              triador={dados.canTriage}
              ocupado={ocupado}
              executar={(a) => void executar(a)}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
