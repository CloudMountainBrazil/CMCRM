import { Link } from "@tanstack/react-router";
import type { MeetingRecordDto, MeetingSuggestionDto } from "../../api/meeting-record.js";
import { AvisoDeCustoDeIa, type CustoDeIa } from "../../shared/AvisoDeCustoDeIa.js";
import { Selecao } from "../../shared/Formulario.js";
import { formatEventDateTime } from "../../shared/datetime.js";
import { textoDaIA } from "../../shared/textoDaIA.js";
import type { Escolha } from "./rascunho.js";
import { Badge, Button, SectionCard } from "./ui.js";

export const SEM_RESPONSAVEL = "nenhum";
export const CAMPO =
  "w-full min-w-0 rounded border border-border-strong bg-surface px-2.5 py-1.5 font-sans text-sm text-text disabled:opacity-60";
export const ROTULO = "font-mono text-xs font-bold text-text-soft";

const normalizado = (t: string) => t.trim().toLocaleLowerCase("pt-BR");

export function escolhaInicial(s: MeetingSuggestionDto): Escolha {
  return {
    marcada: false,
    titulo: s.titulo,
    responsavel: s.responsavelUserId ?? SEM_RESPONSAVEL,
    prazo: s.prazo ?? "",
  };
}

export const tarefaDe = (record: MeetingRecordDto, s: MeetingSuggestionDto) =>
  record.tasks.find(
    (t) => t.suggestionId === s.id || normalizado(t.title) === normalizado(s.titulo),
  );

interface SugestaoProps {
  sugestao: MeetingSuggestionDto;
  escolha: Escolha;
  jaCriada: boolean;
  podeEditar: boolean;
  usuarios: { id: string; name: string }[];
  onEscolher: (parte: Partial<Escolha>) => void;
}

function Sugestao({ sugestao: s, escolha: e, jaCriada, podeEditar, ...resto }: SugestaoProps) {
  return (
    <li className="flex gap-3 py-3">
      <input
        type="checkbox"
        aria-label={`Criar tarefa: ${s.titulo}`}
        className="mt-1 h-5 w-5 shrink-0 accent-[var(--color-accent)]"
        checked={!jaCriada && e.marcada}
        disabled={!podeEditar || jaCriada}
        onChange={(ev) => resto.onEscolher({ marcada: ev.target.checked })}
      />
      <div className="grid min-w-0 flex-1 gap-2 2xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] 2xl:gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          {jaCriada || !podeEditar ? (
            <span className="font-sans text-sm font-semibold text-text">{textoDaIA(s.titulo)}</span>
          ) : (
            <input
              aria-label="Título da tarefa"
              className={`${CAMPO} font-semibold`}
              maxLength={200}
              value={e.titulo}
              onChange={(ev) => resto.onEscolher({ titulo: ev.target.value })}
            />
          )}
          <blockquote className="border-l-2 border-border-strong pl-2 font-sans type-aux text-text-soft">
            “{s.trecho}”
          </blockquote>
          <span className="font-sans text-xs text-text-muted">{s.fonte}</span>
        </div>
        {jaCriada ? (
          <div className="self-start">
            <Badge variant="success">Já é tarefa</Badge>
          </div>
        ) : (
          <div className="grid min-w-0 content-start gap-2 sm:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-1">
              <label htmlFor={`resp-${s.id}`} className={ROTULO}>
                Responsável
              </label>
              <div className="formulario">
                <Selecao
                  id={`resp-${s.id}`}
                  value={e.responsavel}
                  disabled={!podeEditar}
                  onValueChange={(v) => resto.onEscolher({ responsavel: v })}
                  options={[
                    { value: SEM_RESPONSAVEL, label: "A definir" },
                    ...resto.usuarios.map((u) => ({ value: u.id, label: u.name })),
                  ]}
                />
              </div>
              {s.responsavelDito ? (
                <span className="font-sans text-xs text-text-muted">
                  Citado: {s.responsavelDito}
                </span>
              ) : null}
            </div>
            <div className="flex min-w-0 flex-col gap-1">
              <label htmlFor={`prazo-${s.id}`} className={ROTULO}>
                Prazo
              </label>
              <input
                id={`prazo-${s.id}`}
                type="date"
                className={CAMPO}
                disabled={!podeEditar}
                value={e.prazo}
                onChange={(ev) => resto.onEscolher({ prazo: ev.target.value })}
              />
              <span className="font-sans text-xs text-text-muted">
                {s.prazoDito ? `Dito: ${s.prazoDito}` : "Sem prazo no texto"}
              </span>
            </div>
          </div>
        )}
      </div>
    </li>
  );
}

interface AcoesProps {
  record: MeetingRecordDto;
  escolhas: Record<string, Escolha>;
  usuarios: { id: string; name: string }[];
  podeEditar: boolean;
  alterado: boolean;
  custo: CustoDeIa;
  ocupado: string | null;
  onEscolher: (s: MeetingSuggestionDto, parte: Partial<Escolha>) => void;
  onAnalisar: () => void;
  onCriar: (marcadas: MeetingSuggestionDto[]) => void;
}

function Analise(props: AcoesProps) {
  const { record, escolhas, podeEditar } = props;
  const analise = record.analysis!;
  const nossas = analise.items.filter((s) => s.tipo === "nossa");
  const fora = analise.items.filter((s) => s.tipo !== "nossa");
  const abertas = nossas.filter((s) => !tarefaDe(record, s));
  const marcadas = abertas.filter((s) => escolhas[s.id]?.marcada);
  const rotuloCriar = marcadas.length > 1 ? `Criar ${marcadas.length} tarefas` : "Criar tarefa";
  return (
    <>
      <p className="font-sans text-xs text-text-muted">
        Análise de {formatEventDateTime(analise.generatedAt)}. Confira responsável e prazo antes de
        criar.{analise.stale ? " O texto mudou depois desta análise." : ""}
      </p>
      {nossas.length === 0 ? (
        <p className="font-sans type-aux text-text">
          Nenhuma ação nossa em aberto foi encontrada no texto.
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-border border-y border-border">
          {nossas.map((s) => (
            <Sugestao
              key={s.id}
              sugestao={s}
              escolha={escolhas[s.id] ?? escolhaInicial(s)}
              jaCriada={Boolean(tarefaDe(record, s))}
              podeEditar={podeEditar}
              usuarios={props.usuarios}
              onEscolher={(parte) => props.onEscolher(s, parte)}
            />
          ))}
        </ul>
      )}
      {podeEditar && abertas.length > 0 ? (
        <div>
          <Button
            disabled={marcadas.length === 0 || props.ocupado !== null}
            onClick={() => props.onCriar(marcadas)}
          >
            {props.ocupado === "criar" ? "Criando…" : rotuloCriar}
          </Button>
        </div>
      ) : null}
      {fora.length > 0 ? (
        <div className="flex flex-col gap-1">
          <span className={ROTULO}>Não vira tarefa nossa</span>
          <ul className="flex flex-col gap-1">
            {fora.map((s) => (
              <li key={s.id} className="font-sans type-aux text-text-soft">
                <span className="font-semibold text-text">
                  {s.tipo === "cliente" ? "Promessa do cliente" : "Já cumprida"}:
                </span>{" "}
                “{s.trecho}”
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </>
  );
}

function TarefasDaReuniao({ record }: { record: MeetingRecordDto }) {
  if (record.tasks.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      <span className={ROTULO}>Tarefas desta reunião</span>
      <ul className="flex flex-col gap-1">
        {record.tasks.map((t) => (
          <li key={t.id} className="font-sans type-aux text-text">
            <Link to="/app/tasks" className="text-accent underline">
              {t.title}
            </Link>
            <span className="text-text-muted">
              {" "}
              · {t.assigneeName ?? "sem responsável"} ·{" "}
              {t.dueAt
                ? new Date(t.dueAt).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })
                : "sem prazo"}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A IA sugere; a pessoa confere e escolhe o que vira tarefa. */
export function AcoesDaReuniao(props: AcoesProps) {
  const { record, podeEditar, alterado, custo, ocupado } = props;
  return (
    <SectionCard title="Ações da reunião">
      <div className="flex flex-col gap-3">
        {podeEditar ? (
          <div className="flex flex-col gap-2">
            <AvisoDeCustoDeIa custo={custo}>
              A IA sugere ações a partir do que está salvo. Você escolhe o que vira tarefa.
            </AvisoDeCustoDeIa>
            <div className="flex flex-wrap items-center gap-3">
              <Button
                variant="secondary"
                disabled={!record.hasText || alterado || custo.bloqueado || ocupado !== null}
                onClick={props.onAnalisar}
              >
                {ocupado === "analisar" ? "Analisando…" : "Sugerir ações com IA"}
              </Button>
              {!record.hasText || alterado ? (
                <span className="font-sans type-aux text-text-muted">
                  {alterado
                    ? "Salve o registro antes de analisar."
                    : "Salve um texto ou anexe um arquivo para analisar."}
                </span>
              ) : null}
            </div>
          </div>
        ) : null}
        {record.analysis ? <Analise {...props} /> : null}
        <TarefasDaReuniao record={record} />
      </div>
    </SectionCard>
  );
}
