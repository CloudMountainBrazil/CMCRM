import { useEffect, useRef, useState } from "react";
import { Button, Dialog, Input } from "../admin/ui.js";

export interface RichTextEditorProps {
  onChangeHtml: (html: string) => void;
  ariaLabel?: string;
  /**
   * Fase 12 ampliada (11/08/2026) — conteúdo inicial (ex. assinatura de e-mail padrão já
   * resolvida, ver `EmailQueueView.tsx`). Aplicado só na MONTAGEM do componente
   * (`contentEditable` é não controlado, mesma decisão original) — o chamador precisa
   * remontar (`key`) quando quiser trocar o conteúdo inicial (ex. ao alternar entre
   * Responder/Encaminhar), nunca via re-render com prop nova.
   */
  initialHtml?: string;
}

const ICON_PROPS = {
  width: 14,
  height: 14,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2.2,
} as const;

/**
 * Fase 12 ampliada (11/08/2026) — editor de rich text real para o compose de e-mail
 * (decisão do dono do produto: "precisamos ter um compose... não faz sentido [ser
 * conversa]"). Sem TipTap/Lexical/Quill no projeto hoje — em vez de puxar uma dependência
 * nova, `contentEditable` + `document.execCommand` (deprecated mas funcional em todos os
 * browsers reais; abordagem pragmática e comum para editores mínimos). Captura
 * `innerHTML` a cada input; o servidor sanitiza de qualquer forma antes de enviar/persistir
 * (`outbound-email-sanitize.ts`, defesa em profundidade), então o cliente não precisa
 * sanitizar antes de mandar.
 *
 * Toolbar ampliada (11/08/2026, wireframe `c413b355-...` ESTADO 2): título/parágrafo,
 * tachado, alinhamento e lista numerada, além do que já existia — mesma técnica
 * (`execCommand`), nenhuma dependência nova.
 */
export function RichTextEditor({ onChangeHtml, ariaLabel, initialHtml }: RichTextEditorProps) {
  const editorRef = useRef<HTMLDivElement>(null);
  const selecaoRef = useRef<Range | null>(null);
  const [linkAberto, setLinkAberto] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");

  useEffect(() => {
    if (initialHtml && editorRef.current) {
      editorRef.current.innerHTML = initialHtml;
      onChangeHtml(initialHtml);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só na montagem, de propósito (ver doc do prop `initialHtml`)
  }, []);

  function exec(command: string, value?: string) {
    editorRef.current?.focus();
    document.execCommand(command, false, value);
    if (editorRef.current) onChangeHtml(editorRef.current.innerHTML);
  }

  function handleFormatBlock(event: React.ChangeEvent<HTMLSelectElement>) {
    exec("formatBlock", event.target.value);
  }

  /** O foco vai para a janela; a seleção do texto é guardada para o link cair onde estava. */
  function handleLink() {
    const selecao = window.getSelection();
    selecaoRef.current =
      selecao && selecao.rangeCount > 0 ? selecao.getRangeAt(0).cloneRange() : null;
    setLinkUrl("");
    setLinkAberto(true);
  }

  function confirmarLink() {
    const url = linkUrl.trim();
    setLinkAberto(false);
    if (!url) return;
    editorRef.current?.focus();
    const selecao = window.getSelection();
    if (selecao && selecaoRef.current) {
      selecao.removeAllRanges();
      selecao.addRange(selecaoRef.current);
    }
    exec("createLink", url);
  }

  return (
    <div className="flex flex-col rounded-md border border-border bg-surface">
      <div className="flex flex-shrink-0 flex-wrap items-center gap-0.5 border-b border-border bg-neutral-50 px-2 py-1.5">
        <select
          onChange={handleFormatBlock}
          defaultValue="p"
          title="Estilo de parágrafo"
          className="mr-1 min-h-6 rounded-lg border border-border-strong bg-surface px-1.5 py-1 font-sans text-xs text-text-soft"
        >
          <option value="p">Parágrafo</option>
          <option value="h1">Título 1</option>
          <option value="h2">Título 2</option>
        </select>
        <span className="mx-1 h-4 w-px bg-border" />
        <button
          type="button"
          onClick={() => exec("bold")}
          title="Negrito"
          className="min-h-6 min-w-6 rounded px-2 py-1 font-sans text-xs font-bold text-text hover:bg-neutral-100"
        >
          B
        </button>
        <button
          type="button"
          onClick={() => exec("italic")}
          title="Itálico"
          className="min-h-6 min-w-6 rounded px-2 py-1 font-sans text-xs italic text-text hover:bg-neutral-100"
        >
          I
        </button>
        <button
          type="button"
          onClick={() => exec("underline")}
          title="Sublinhado"
          className="min-h-6 min-w-6 rounded px-2 py-1 font-sans text-xs text-text underline hover:bg-neutral-100"
        >
          S
        </button>
        <button
          type="button"
          onClick={() => exec("strikeThrough")}
          title="Tachado"
          data-testid="rte-strikethrough"
          className="min-h-6 min-w-6 rounded px-2 py-1 font-sans text-xs text-text line-through hover:bg-neutral-100"
        >
          T
        </button>
        <span className="mx-1 h-4 w-px bg-border" />
        <button
          type="button"
          onClick={() => exec("justifyLeft")}
          title="Alinhar à esquerda"
          className="rounded p-1.5 text-text-soft hover:bg-neutral-100"
        >
          <svg {...ICON_PROPS}>
            <path d="M4 6h16M4 12h10M4 18h13" />
          </svg>
        </button>
        <button
          type="button"
          onClick={() => exec("justifyCenter")}
          title="Centralizar"
          className="rounded p-1.5 text-text-soft hover:bg-neutral-100"
        >
          <svg {...ICON_PROPS}>
            <path d="M4 6h16M7 12h10M5 18h14" />
          </svg>
        </button>
        <button
          type="button"
          onClick={() => exec("justifyRight")}
          title="Alinhar à direita"
          className="rounded p-1.5 text-text-soft hover:bg-neutral-100"
        >
          <svg {...ICON_PROPS}>
            <path d="M4 6h16M10 12h10M7 18h13" />
          </svg>
        </button>
        <span className="mx-1 h-4 w-px bg-border" />
        <button
          type="button"
          onClick={() => exec("insertUnorderedList")}
          title="Lista com marcadores"
          className="rounded px-2 py-1 font-sans text-xs text-text hover:bg-neutral-100"
        >
          • Lista
        </button>
        <button
          type="button"
          onClick={() => exec("insertOrderedList")}
          title="Lista numerada"
          data-testid="rte-ordered-list"
          className="rounded px-2 py-1 font-sans text-xs text-text hover:bg-neutral-100"
        >
          1. Lista
        </button>
        <button
          type="button"
          onClick={handleLink}
          title="Inserir link"
          className="rounded px-2 py-1 font-sans text-xs text-text hover:bg-neutral-100"
        >
          🔗 Link
        </button>
      </div>
      <div
        ref={editorRef}
        contentEditable
        role="textbox"
        aria-multiline="true"
        aria-label={ariaLabel ?? "Corpo do e-mail"}
        data-testid="email-compose-body"
        onInput={() => {
          if (editorRef.current) onChangeHtml(editorRef.current.innerHTML);
        }}
        className="min-h-[220px] w-full overflow-y-auto px-3 py-2 font-sans text-xs text-text outline-none [&_a]:text-accent [&_a]:underline [&_h1]:type-page-title [&_h2]:text-base [&_h2]:font-bold [&_ol]:list-decimal [&_ol]:pl-5 [&_ul]:list-disc [&_ul]:pl-5"
        suppressContentEditableWarning
      />
      <Dialog title="Inserir link" open={linkAberto} onOpenChange={setLinkAberto}>
        <label htmlFor="rte-link-url" className="type-aux text-text-soft">
          Endereço do link (URL)
        </label>
        <Input
          id="rte-link-url"
          value={linkUrl}
          placeholder="https://"
          onChange={(event) => setLinkUrl(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              confirmarLink();
            }
          }}
        />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setLinkAberto(false)}>
            Cancelar
          </Button>
          <Button onClick={confirmarLink}>Inserir</Button>
        </div>
      </Dialog>
    </div>
  );
}
