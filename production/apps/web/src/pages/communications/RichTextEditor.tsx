import { useRef } from "react";

export interface RichTextEditorProps {
  onChangeHtml: (html: string) => void;
  ariaLabel?: string;
}

/**
 * Fase 12 ampliada (11/08/2026) — editor de rich text real para o compose de e-mail
 * (decisão do dono do produto: "precisamos ter um compose... não faz sentido [ser
 * conversa]"). Sem TipTap/Lexical/Quill no projeto hoje — em vez de puxar uma dependência
 * nova, `contentEditable` + `document.execCommand` (deprecated mas funcional em todos os
 * browsers reais; abordagem pragmática e comum para editores mínimos). Captura
 * `innerHTML` a cada input; o servidor sanitiza de qualquer forma antes de enviar/persistir
 * (`outbound-email-sanitize.ts`, defesa em profundidade), então o cliente não precisa
 * sanitizar antes de mandar.
 */
export function RichTextEditor({ onChangeHtml, ariaLabel }: RichTextEditorProps) {
  const editorRef = useRef<HTMLDivElement>(null);

  function exec(command: string, value?: string) {
    editorRef.current?.focus();
    document.execCommand(command, false, value);
    if (editorRef.current) onChangeHtml(editorRef.current.innerHTML);
  }

  function handleLink() {
    const url = window.prompt("URL do link:");
    if (!url) return;
    exec("createLink", url);
  }

  return (
    <div className="flex flex-col rounded-md border border-border bg-surface">
      <div className="flex flex-shrink-0 items-center gap-0.5 border-b border-border px-2 py-1.5">
        <button type="button" onClick={() => exec("bold")} title="Negrito" className="rounded px-2 py-1 font-sans text-[12px] font-bold text-text hover:bg-neutral-100">
          B
        </button>
        <button type="button" onClick={() => exec("italic")} title="Itálico" className="rounded px-2 py-1 font-sans text-[12px] italic text-text hover:bg-neutral-100">
          I
        </button>
        <button type="button" onClick={() => exec("underline")} title="Sublinhado" className="rounded px-2 py-1 font-sans text-[12px] text-text underline hover:bg-neutral-100">
          S
        </button>
        <span className="mx-1 h-4 w-px bg-border" />
        <button type="button" onClick={() => exec("insertUnorderedList")} title="Lista com marcadores" className="rounded px-2 py-1 font-sans text-[12px] text-text hover:bg-neutral-100">
          • Lista
        </button>
        <button type="button" onClick={handleLink} title="Inserir link" className="rounded px-2 py-1 font-sans text-[12px] text-text hover:bg-neutral-100">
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
        className="min-h-[140px] w-full overflow-y-auto px-3 py-2 font-sans text-[13px] text-text outline-none [&_a]:text-accent [&_a]:underline [&_ul]:list-disc [&_ul]:pl-5"
        suppressContentEditableWarning
      />
    </div>
  );
}
