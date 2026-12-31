import { useEffect, useRef, useState } from "react";
import { Circle, CircleCheck } from "lucide-react";

import {
  continuarTrocaDeTexto,
  descartarDemandaRetida,
  encerrarTrocaDeTexto,
  listarDemandasRetidas,
  listarTrocasDeTexto,
  type TrocaDeTextoDto,
} from "../../api/privacy.js";
import { ApiError } from "../../api/client.js";
import { InlineError } from "../../shared/InlineError.js";
import { useAsyncData } from "../../shared/useAsyncData.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { formatDecimalBR } from "../../shared/number.js";
import { AcaoSemVolta } from "./AcaoSemVolta.js";
import { Button, Field, SectionCard, Textarea } from "./ui.js";
import { protocoloDoPedido } from "./AtenderPedidoDialog.js";

const INTERVALO_MS = 3000;

const ETAPAS = ["Cadastro anonimizado", "Troca do nome nos textos", "Conferência", "Concluído"];

/** Onde abrir cada lugar para decidir à mão. Sem entrada = não há uma tela só. */
const TELAS: Array<[string, string]> = [
  ["Tarefas", "/app/tasks"],
  ["Reuniões", "/app/meetings"],
  ["Agenda", "/app/calendar"],
  ["Negócios", "/app/opportunities"],
  ["Empresas", "/app/companies"],
  ["Grupos econômicos", "/app/groups"],
  ["Produtos", "/app/products"],
  ["Leads", "/app/leads"],
  ["Mensagens", "/app/messages"],
  ["Propostas", "/app/proposals"],
  ["Aprovações", "/app/approvals"],
];

const telaDo = (lugar: string) => TELAS.find(([nome]) => lugar.startsWith(nome))?.[1];
const numero = (n: number) => formatDecimalBR(n, 0);

/** Avisos que a troca conferida já mostra linha a linha. */
const repetido = (aviso: string) =>
  /pode ser de outra pessoa|outro cadastro também tem \(não|Nessas dúvidas|não entregues ao CMPCP/.test(
    aviso,
  );

function etapasFeitas(t: TrocaDeTextoDto): number {
  if (t.status === "concluido") return ETAPAS.length;
  return t.passo >= t.total / 2 ? 2 : 1;
}

function Lugar({ lugar, texto }: { lugar: string; texto: string }) {
  const tela = telaDo(lugar);
  return (
    <li>
      {lugar}: {texto}{" "}
      {tela ? (
        <a href={tela} className="underline">
          Abrir {lugar.split(" (")[0]}
        </a>
      ) : (
        "Procure pelo nome nas telas desse tipo de registro."
      )}
    </li>
  );
}

function NaoTrocado({ troca }: { troca: TrocaDeTextoDto }) {
  const avisos = troca.avisos.filter((a) => !repetido(a));
  const demandas = troca.aguardandoEntrega;
  if (!troca.duvidas.length && !avisos.length && !demandas) return null;
  return (
    <div className="flex flex-col gap-1">
      <h4 className="font-semibold text-text">O que não foi trocado, e por quê</h4>
      <ul className="list-disc pl-4">
        {troca.duvidas.map((d) => (
          <Lugar
            key={d.lugar}
            lugar={d.lugar}
            texto={`${numero(d.vezes)} vez(es) em que pode ser de outra pessoa (nome parecido, homônimo, ou e-mail ou telefone que outro cadastro também tem). Confira e edite o que for do titular.`}
          />
        ))}
        {demandas ? (
          <li>
            {numero(demandas)} demanda(s) que citam esta pessoa ainda não foram entregues ao CMPCP.
            A cópia daqui só muda na entrega; se não for entregue, o nome permanece.{" "}
            <a href="/app/opportunities" className="underline">
              Abrir os negócios para reenviar
            </a>
          </li>
        ) : null}
        {avisos.map((a) => (
          <li key={a}>{a}</li>
        ))}
      </ul>
    </div>
  );
}

/** Só para a troca presa em registro que não abre: fecha com motivo, sem conferir. */
function Encerrar({ troca, onFeito }: { troca: TrocaDeTextoDto; onFeito: () => void }) {
  const [aberto, setAberto] = useState(false);
  const [motivo, setMotivo] = useState("");
  const total = (troca.ilegiveis ?? []).reduce((n, r) => n + r.vezes, 0);
  return (
    <>
      <Button type="button" onClick={() => setAberto(true)}>
        Encerrar sem conferir
      </Button>
      {aberto ? (
        <AcaoSemVolta
          titulo="Encerrar sem conferir"
          rotulo="Encerrar (irreversível)"
          carregar={() => Promise.resolve(total)}
          podeExecutar={() => motivo.trim().length >= 10}
          executar={async (senha) => {
            await encerrarTrocaDeTexto(troca.id, { motivo: motivo.trim(), senha });
            onFeito();
          }}
          onFechar={() => setAberto(false)}
          resumo={(n) => (
            <>
              <p className="type-body text-text">
                Use só se a chave dos {numero(n)} registro(s) ilegível(is) não volta mais. Eles não
                serão conferidos e podem citar o titular. O sistema apaga o nome, o e-mail e o
                telefone que guardava para essa busca.
              </p>
              <Field label="Motivo (sem dados do titular)" htmlFor="motivo-encerrar">
                <Textarea
                  id="motivo-encerrar"
                  maxLength={500}
                  value={motivo}
                  onChange={(e) => setMotivo(e.target.value)}
                />
              </Field>
            </>
          )}
        />
      ) : null}
    </>
  );
}

function Falha({
  troca,
  continuando,
  continuar,
  onFeito,
}: {
  troca: TrocaDeTextoDto;
  continuando: boolean;
  continuar: () => void;
  onFeito: () => void;
}) {
  const soIlegivel =
    troca.status === "incompleto" && !troca.restam.length && Boolean(troca.ilegiveis?.length);
  const conferir = [
    ...troca.restam.map((r) => `${r.lugar} (${numero(r.vezes)} registro(s) ainda citam)`),
    ...(troca.ilegiveis ?? []).map(
      (r) => `${r.lugar} (${numero(r.vezes)} registro(s) ilegível(is), sem conferência)`,
    ),
  ];
  const falta = conferir.length
    ? conferir.join("; ")
    : ETAPAS.slice(etapasFeitas(troca)).join(", ").toLowerCase();
  return (
    <div className="flex flex-col items-start gap-2">
      <InlineError message={`A troca não acabou. Falta: ${falta}.`} />
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={continuar} disabled={continuando}>
          {continuando ? "Continuando…" : "Continuar a troca"}
        </Button>
        {soIlegivel ? <Encerrar troca={troca} onFeito={onFeito} /> : null}
      </div>
    </div>
  );
}

function Resultado({ troca }: { troca: TrocaDeTextoDto }) {
  return (
    <>
      {troca.encerrado ? (
        <p>
          Encerrada sem conferir{" "}
          {(troca.ilegiveis ?? []).map((r) => `${r.lugar}: ${numero(r.vezes)}`).join("; ")}. Motivo:{" "}
          {troca.encerrado.motivo}
        </p>
      ) : null}
      <div className="flex flex-col gap-1">
        <h4 className="font-semibold text-text">O que foi trocado e conferido</h4>
        {troca.trocas.length ? (
          <ul className="list-disc pl-4">
            {troca.trocas.map((t) => (
              <li key={t.lugar}>
                {t.lugar}: {numero(t.vezes)}
              </li>
            ))}
          </ul>
        ) : (
          <p>Nenhum texto precisou ser trocado.</p>
        )}
      </div>
      <NaoTrocado troca={troca} />
    </>
  );
}

/** Antes de o worker contar não há total: não se mostra "0 de 0". */
function andamentoDosRegistros(feitos: number, de: number) {
  if (de === 0) return "Os registros ainda estão sendo contados.";
  return `${numero(feitos)} de ${numero(de)} registros trocados.`;
}

function Troca({
  troca,
  continuando,
  continuar,
  onFeito,
}: {
  troca: TrocaDeTextoDto;
  continuando: boolean;
  continuar: () => void;
  onFeito: () => void;
}) {
  const feitas = etapasFeitas(troca);
  const concluida = troca.status === "concluido";
  const falhou = !concluida && troca.parado;
  const percentual = Math.round((feitas / ETAPAS.length) * 100);
  const de = Math.max(troca.registros, troca.feitos);
  const quem = troca.subjectKind === "usuario" ? "Usuário removido" : "Esquecimento de titular";
  const titulo = concluida
    ? `${quem}: concluído`
    : falhou
      ? `${quem}: não acabou`
      : `${quem}: em andamento`;

  return (
    <SectionCard bodyClassName="flex flex-col gap-3 font-sans type-aux text-text-soft">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold text-text">
          {titulo}
          {troca.pedidoId ? ` · protocolo ${protocoloDoPedido(troca.pedidoId)}` : ""}
        </h3>
        <span className="text-text-muted">
          {feitas} de {ETAPAS.length} etapas
        </span>
      </div>
      <div
        role="progressbar"
        aria-label={titulo}
        aria-valuemin={0}
        aria-valuemax={ETAPAS.length}
        aria-valuenow={feitas}
        className="h-2 overflow-hidden rounded-full bg-border"
      >
        <div
          className={`h-full rounded-full ${concluida ? "bg-success" : falhou ? "bg-danger" : "bg-primary"}`}
          style={{ width: `${percentual}%` }}
        />
      </div>
      <ul className="flex flex-col gap-1.5">
        {ETAPAS.map((etapa, i) => (
          <li key={etapa} className="flex items-center gap-2">
            {i < feitas ? (
              <CircleCheck
                className={`size-4 ${concluida ? "text-success" : "text-text-muted"}`}
                aria-label="feita"
              />
            ) : (
              <Circle className="size-4 text-text-muted" aria-label="pendente" />
            )}
            <span className={i <= feitas ? "text-text" : "text-text-muted"}>{etapa}</span>
          </li>
        ))}
      </ul>

      {!concluida ? <p>{andamentoDosRegistros(troca.feitos, de)}</p> : null}
      {!concluida && !falhou ? (
        <p>Você pode sair desta tela e voltar depois: a troca continua no servidor.</p>
      ) : null}
      {falhou ? (
        <Falha troca={troca} continuando={continuando} continuar={continuar} onFeito={onFeito} />
      ) : null}
      {concluida ? <Resultado troca={troca} /> : null}
    </SectionCard>
  );
}

/**
 * Demandas não entregues ao CMPCP que ainda guardam o nome de quem foi eliminado. A que falhou pode
 * ser descartada: a cópia passa a ser a sem o nome e ela não é mais reenviada.
 */
function DemandasRetidas({ versao }: { versao: string }) {
  const { data, error, refetch } = useAsyncData(listarDemandasRetidas, [versao]);
  const [confirmando, setConfirmando] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [falha, setFalha] = useState<string | null>(null);

  async function descartar(id: string) {
    setEnviando(true);
    setFalha(null);
    try {
      await descartarDemandaRetida(id);
      setConfirmando(null);
      refetch();
    } catch (err) {
      setFalha(err instanceof ApiError ? err.message : "Não foi possível descartar a demanda.");
    } finally {
      setEnviando(false);
    }
  }

  if (error) {
    const oQue = "as demandas que guardam nome";
    return <InlineError message={mensagemDeCarregamento(error, oQue)} onRetry={refetch} />;
  }
  if (!data?.length) return null;
  return (
    <SectionCard bodyClassName="flex flex-col gap-3 font-sans type-aux text-text-soft">
      <h3 className="font-semibold text-text">
        Demandas não entregues que ainda guardam o nome de pessoa eliminada
      </h3>
      <p>A cópia muda quando a demanda for entregue. Se não for entregue, o nome permanece.</p>
      {falha ? <InlineError message={falha} /> : null}
      <ul className="flex flex-col divide-y divide-border">
        {data.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span className="text-text">
              {d.demandRef} · {d.podeDescartar ? "falhou" : "a caminho"}{" "}
              <a href={`/app/opportunities/${d.opportunityId}`} className="underline">
                Abrir o negócio
              </a>
            </span>
            {!d.podeDescartar ? null : confirmando === d.id ? (
              <span className="flex flex-wrap items-center gap-2">
                Ela não será mais enviada ao CMPCP.
                <Button
                  type="button"
                  variant="danger"
                  disabled={enviando}
                  onClick={() => void descartar(d.id)}
                >
                  {enviando ? "Descartando…" : "Descartar de vez"}
                </Button>
                <Button type="button" disabled={enviando} onClick={() => setConfirmando(null)}>
                  Cancelar
                </Button>
              </span>
            ) : (
              <Button type="button" onClick={() => setConfirmando(d.id)}>
                Descartar demanda
              </Button>
            )}
          </li>
        ))}
      </ul>
    </SectionCard>
  );
}

/**
 * Andamento e resultado da troca de texto do esquecimento. Tudo é lido do servidor: sair e voltar
 * mostra o mesmo. Só aparece quando há trabalho em segundo plano.
 */
export function TrocasDeTexto({ versao, onMudou }: { versao: number; onMudou: () => void }) {
  const [falhaAoContinuar, setErro] = useState<string | null>(null);
  const [continuando, setContinuando] = useState<string | null>(null);
  const { data, error, refetch } = useAsyncData(listarTrocasDeTexto, [versao]);
  const trocas = data ?? [];
  const erro =
    falhaAoContinuar ??
    (error ? mensagemDeCarregamento(error, "o andamento do esquecimento") : null);

  const andando = trocas.some((t) => t.status !== "concluido" && !t.parado);
  useEffect(() => {
    if (!andando) return;
    const id = setInterval(refetch, INTERVALO_MS);
    return () => clearInterval(id);
  }, [andando, refetch]);

  // Acabou de andar: a lista de pedidos precisa reler o status.
  const antes = useRef(false);
  useEffect(() => {
    if (antes.current && !andando) onMudou();
    antes.current = andando;
  }, [andando, onMudou]);

  async function continuar(id: string) {
    setContinuando(id);
    try {
      await continuarTrocaDeTexto(id);
      refetch();
    } catch (err) {
      setErro(err instanceof ApiError ? err.message : "Não foi possível continuar a troca.");
    } finally {
      setContinuando(null);
    }
  }

  // Todas as abertas e as três concluídas mais recentes (o servidor manda as abertas primeiro).
  const concluidas = trocas.filter((t) => t.status === "concluido").slice(0, 3);
  const visiveis = [...trocas.filter((t) => t.status !== "concluido"), ...concluidas];

  return (
    <div className="mb-3 flex flex-col gap-3 empty:hidden">
      {erro ? <InlineError message={erro} onRetry={refetch} /> : null}
      <DemandasRetidas versao={`${versao}:${trocas.map((t) => t.status).join()}`} />
      {visiveis.map((t) => (
        <Troca
          key={t.id}
          troca={t}
          continuando={continuando === t.id}
          continuar={() => void continuar(t.id)}
          onFeito={() => {
            refetch();
            onMudou();
          }}
        />
      ))}
    </div>
  );
}
