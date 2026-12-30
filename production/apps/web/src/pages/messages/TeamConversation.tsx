import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { ApiError } from "../../api/client.js";
import { sendTeamLetter, type TeamTarget } from "../../api/team-inbox.js";
import { useEscritaBloqueada } from "../../shared/licenca.js";
import { mensagemDeAcao } from "../../shared/mensagens.js";
import { TeamHistory } from "./TeamHistory.js";
import { action, control } from "./team-ui.js";

function Composer({ target, onSent }: { target: TeamTarget; onSent: () => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Reenviar o mesmo texto usa o mesmo pedido: a mensagem não sai em dobro.
  const pending = useRef<{ body: string; requestId: string } | null>(null);
  const license = useEscritaBloqueada();
  async function send(event: FormEvent) {
    event.preventDefault();
    const body = text.trim();
    if (busy || !body) return;
    setBusy(true);
    setError("");
    try {
      if (pending.current?.body !== body) {
        pending.current = { body, requestId: crypto.randomUUID() };
      }
      await sendTeamLetter(target, body, pending.current.requestId);
      pending.current = null;
      setText("");
      onSent();
    } catch (err) {
      setError(
        err instanceof ApiError && err.status < 500
          ? mensagemDeAcao(err, "enviar mensagens")
          : "Envio sem confirmação. Tente novamente para conferir a entrega.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <form
        onSubmit={(event) => void send(event)}
        className="sticky bottom-0 z-10 -mx-1 flex items-end gap-2 bg-surface px-1 py-2 md:static"
      >
        <textarea
          className={`${control} min-w-0 flex-1 resize-y py-2`}
          aria-label="Mensagem para a equipe"
          placeholder="Escrever mensagem"
          rows={2}
          disabled={busy}
          maxLength={4000}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <button
          className={action}
          type="submit"
          disabled={busy || license.desabilitado || !text.trim()}
        >
          {busy ? "Enviando…" : "Enviar"}
        </button>
      </form>
    </>
  );
}

export function TeamConversation({
  title,
  target,
  readOnly,
  canWrite,
  onSent,
  children,
}: {
  title: string;
  target: TeamTarget;
  readOnly: boolean;
  canWrite: boolean;
  onSent: () => void;
  children?: ReactNode;
}) {
  const [query, setQuery] = useState("");
  const [version, setVersion] = useState(0);
  return (
    <section className="flex min-w-0 flex-col gap-3" aria-label={`Conversa: ${title}`}>
      <h2 className="min-w-0 font-semibold [overflow-wrap:anywhere]">{title}</h2>
      {children}
      <form
        role="search"
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          setQuery(String(new FormData(event.currentTarget).get("q")).trim());
          setVersion((v) => v + 1);
        }}
      >
        <input
          className={`${control} min-w-0 flex-1`}
          type="search"
          name="q"
          maxLength={80}
          aria-label="Buscar nesta conversa"
          placeholder="Buscar nesta conversa"
          onChange={(event) => {
            if (!event.target.value) setQuery("");
          }}
        />
        <button type="submit" className={control}>
          Buscar
        </button>
      </form>
      <TeamHistory
        key={query}
        target={target}
        query={query}
        version={version}
        showAuthor={"group" in target}
      />
      {readOnly && (
        <p className="text-sm text-text-soft">
          Colega desativado: a conversa fica disponível só para leitura.
        </p>
      )}
      {!readOnly && !canWrite && (
        <p className="text-sm text-text-soft">Seu perfil permite ler, não enviar.</p>
      )}
      {!readOnly && canWrite && (
        <Composer
          target={target}
          onSent={() => {
            setQuery("");
            setVersion((v) => v + 1);
            onSent();
          }}
        />
      )}
    </section>
  );
}
