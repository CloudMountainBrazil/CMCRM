import { useEffect, useRef, useState } from "react";
import { ApiError } from "../../api/client.js";
import {
  findTeamLetters,
  type TeamHistoryDto,
  type TeamLetterDto,
  type TeamTarget,
} from "../../api/team-inbox.js";
import { formatEventDateTime } from "../../shared/datetime.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { control } from "./team-ui.js";

const REFRESH_MS = 8000;
const perdeuAcesso = (error: unknown) =>
  error instanceof ApiError && (error.status === 403 || error.status === 404);

/** No grupo cada fala diz de quem é; na conversa a dois, só a própria. */
function signature(letter: TeamLetterDto, showAuthor: boolean): string {
  if (letter.mine) return "Você · ";
  return showAuthor ? `${letter.author} · ` : "";
}

/** Histórico de uma conversa: atualiza sozinho quando se está no fim e sem busca. */
export function TeamHistory({
  target,
  query,
  version,
  showAuthor,
}: {
  target: TeamTarget;
  query: string;
  version: number;
  showAuthor: boolean;
}) {
  const [page, setPage] = useState<TeamHistoryDto>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  const scroll = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const sized = useRef(false);
  const key = "group" in target ? `g:${target.group}` : `p:${target.peer}`;

  useEffect(() => {
    let active = true;
    let timer = 0;
    async function read() {
      const id = ++generation.current;
      try {
        const res = await findTeamLetters(target, query);
        if (!active || id !== generation.current) return;
        setPage((old) => {
          if (!old?.rows.length || !res.rows.length) return res;
          // Mantém o que já foi carregado para trás.
          const from = old.rows.findIndex((row) => row.id === res.rows[0]?.id);
          if (from < 1) return res;
          return { rows: [...old.rows.slice(0, from), ...res.rows], before: old.before };
        });
        setError("");
      } catch (err) {
        if (!active || id !== generation.current) return;
        if (perdeuAcesso(err)) setPage(undefined);
        setError(mensagemDeCarregamento(err, "a conversa"));
      } finally {
        if (active && !query) schedule();
      }
    }
    function schedule() {
      timer = window.setTimeout(() => {
        if (!document.hidden && atEnd.current) void read();
        else schedule();
      }, REFRESH_MS);
    }
    void read();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
    // `target` é identificado por `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, query, version]);

  useEffect(() => {
    if (!page || !scroll.current) return;
    if (!sized.current || atEnd.current) scroll.current.scrollTop = scroll.current.scrollHeight;
    sized.current = true;
  }, [page]);

  async function older() {
    if (!page?.before || busy) return;
    const id = ++generation.current;
    setBusy(true);
    atEnd.current = false;
    const element = scroll.current;
    const height = element?.scrollHeight ?? 0;
    try {
      const prev = await findTeamLetters(target, query, page.before);
      if (id !== generation.current) return;
      setPage({ rows: [...prev.rows, ...page.rows], before: prev.before });
      setError("");
      requestAnimationFrame(() => {
        if (element) element.scrollTop += element.scrollHeight - height;
      });
    } catch (err) {
      if (id !== generation.current) return;
      if (perdeuAcesso(err)) setPage(undefined);
      setError(mensagemDeCarregamento(err, "a conversa"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-0 flex-col">
      {error && (
        <p role="alert" className="p-2 text-sm text-danger">
          {error}
        </p>
      )}
      <div
        ref={scroll}
        onScroll={(event) => {
          const el = event.currentTarget;
          atEnd.current = el.scrollHeight - el.clientHeight - el.scrollTop < 40;
        }}
        className="flex h-[42dvh] min-h-48 flex-col gap-2 overflow-auto rounded-xl border border-border p-3 md:h-[52dvh]"
        role="log"
        aria-label="Histórico da conversa"
      >
        {page?.before && (
          <button
            type="button"
            className={`${control} shrink-0 self-center`}
            disabled={busy}
            onClick={() => void older()}
          >
            {query ? "Mais resultados" : "Mensagens anteriores"}
          </button>
        )}
        {!page && !error && <span role="status">Carregando conversa…</span>}
        {page && !page.rows.length && (
          <p className="my-auto text-center text-sm text-text-soft">
            {query ? "Nenhuma mensagem com esse texto." : "Envie a primeira mensagem da conversa."}
          </p>
        )}
        {page?.rows.map((letter) => (
          <article
            key={letter.id}
            className={`max-w-[88%] shrink-0 rounded-2xl px-4 py-2 md:max-w-[70ch] ${
              letter.mine
                ? "self-end bg-brand-action text-brand-action-contrast"
                : "self-start border border-border bg-surface text-text"
            }`}
          >
            <p className="whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{letter.text}</p>
            <p className="text-xs opacity-90">
              {signature(letter, showAuthor)}
              <time dateTime={letter.sentAt}>{formatEventDateTime(letter.sentAt)}</time>
            </p>
          </article>
        ))}
      </div>
    </div>
  );
}
