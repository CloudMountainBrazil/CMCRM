import { useEffect, useState } from "react";
import { ApiError } from "../api/client.js";
import {
  carregarFoto,
  enviarFoto,
  FOTO_ACEITA,
  removerFoto,
  type TipoComFoto,
} from "../api/photos.js";
import { InlineError } from "./InlineError.js";
import { useEscritaBloqueada } from "./licenca.js";

/** Quem mostra a mesma foto (cabeçalho e janela de edição) relê quando ela muda. */
const MUDOU = "cmcrm:foto-mudou";

const BOTAO =
  "inline-flex min-h-8 cursor-pointer items-center rounded-lg border border-border-strong bg-surface px-3 py-1.5 type-button-sm text-text hover:bg-neutral-100 focus-within:outline focus-within:outline-2 focus-within:outline-accent disabled:cursor-not-allowed disabled:opacity-45";

function useFoto(tipo: TipoComFoto, id: string) {
  const [url, setUrl] = useState<string | null>(null);
  const [versao, setVersao] = useState(0);
  useEffect(() => {
    const ouvir = () => setVersao((v) => v + 1);
    window.addEventListener(MUDOU, ouvir);
    return () => window.removeEventListener(MUDOU, ouvir);
  }, []);
  useEffect(() => {
    let vivo = true;
    let criada: string | null = null;
    // A foto é acessória: qualquer falha deixa o espaço com a inicial, sem derrubar a ficha.
    void (async () => {
      try {
        const blob = await carregarFoto(tipo, id);
        if (!vivo) return;
        criada = blob ? URL.createObjectURL(blob) : null;
        setUrl(criada);
      } catch {
        /* segue sem foto */
      }
    })();
    return () => {
      vivo = false;
      if (criada) URL.revokeObjectURL(criada);
    };
  }, [tipo, id, versao]);
  return url;
}

export function FotoDoCadastro({
  tipo,
  id,
  nome,
  editar = false,
}: {
  tipo: TipoComFoto;
  id: string;
  nome: string;
  editar?: boolean;
}) {
  const url = useFoto(tipo, id);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const escrita = useEscritaBloqueada();

  async function mudar(acao: () => Promise<unknown>) {
    setEnviando(true);
    setErro(null);
    try {
      await acao();
      window.dispatchEvent(new Event(MUDOU));
    } catch (err) {
      setErro(err instanceof ApiError ? err.message : "Não foi possível mudar a foto.");
    } finally {
      setEnviando(false);
    }
  }

  const imagem = url ? (
    <img
      src={url}
      alt={`Foto de ${nome}`}
      className="h-16 w-16 shrink-0 rounded-full border border-border object-cover"
    />
  ) : (
    <span
      aria-hidden="true"
      className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full border border-border bg-mist type-card-title text-text-muted"
    >
      {nome.trim().charAt(0).toUpperCase()}
    </span>
  );
  if (!editar) return imagem;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-3">
        {imagem}
        <label className={BOTAO}>
          {enviando ? "Enviando…" : url ? "Trocar foto" : "Enviar foto"}
          <input
            type="file"
            accept={FOTO_ACEITA}
            className="sr-only"
            disabled={enviando || escrita.desabilitado}
            onChange={(event) => {
              const arquivo = event.target.files?.[0];
              event.target.value = "";
              if (arquivo) void mudar(() => enviarFoto(tipo, id, arquivo));
            }}
          />
        </label>
        {url ? (
          <button
            type="button"
            className={BOTAO}
            disabled={enviando || escrita.desabilitado}
            onClick={() => void mudar(() => removerFoto(tipo, id))}
          >
            Remover foto
          </button>
        ) : null}
      </div>
      <p className="type-aux text-text-muted">
        Opcional. JPG, PNG ou WebP até 10 MB. A foto muda na hora, sem esperar o Salvar.
      </p>
      {erro ? <InlineError message={erro} /> : null}
    </div>
  );
}

export function CampoDeFoto({ onEscolher }: { onEscolher: (arquivo: File | null) => void }) {
  return (
    <label className="flex min-w-0 flex-col gap-1">
      <span className="font-mono text-xs font-bold text-text-soft">Foto (opcional)</span>
      <input
        type="file"
        accept={FOTO_ACEITA}
        className="min-h-8 w-full min-w-0 type-aux text-text file:mr-3 file:rounded-lg file:border file:border-border-strong file:bg-surface file:px-3 file:py-1.5 file:text-text"
        onChange={(event) => onEscolher(event.target.files?.[0] ?? null)}
      />
      <span className="type-aux text-text-muted">JPG, PNG ou WebP até 10 MB.</span>
    </label>
  );
}
