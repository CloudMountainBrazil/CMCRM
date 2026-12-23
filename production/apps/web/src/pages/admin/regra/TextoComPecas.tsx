import { useLayoutEffect, useRef, type ClipboardEvent, type KeyboardEvent } from "react";
import { Plus } from "lucide-react";
import { marcar, PECA_LABEL, partes, semMarcadores } from "../../../shared/pecas.js";
import { Button } from "../ui.js";

/** O conteúdo editável de volta ao texto que se grava. */
function lerEditor(no: Node): string {
  if (no.nodeType === Node.TEXT_NODE) return semMarcadores(no.textContent ?? "");
  const el = no as HTMLElement;
  if (el.dataset.peca) return marcar(el.dataset.peca);
  if (el.tagName === "BR") return "\n";
  const dentro = [...el.childNodes].map(lerEditor).join("");
  return el.tagName === "DIV" && el.previousSibling ? `\n${dentro}` : dentro;
}

function criarPeca(peca: string): HTMLElement {
  const nome = PECA_LABEL[peca] ?? peca;
  const chip = document.createElement("span");
  chip.dataset.peca = peca;
  chip.setAttribute("contenteditable", "false");
  chip.className =
    "mx-0.5 inline-flex items-center gap-1 rounded-full bg-mist px-2 py-0.5 font-semibold text-text ring-1 ring-border-strong";
  chip.textContent = nome;
  const tirar = document.createElement("button");
  tirar.type = "button";
  tirar.dataset.tirar = "";
  tirar.setAttribute("aria-label", `Remover peça ${nome}`);
  tirar.className = "px-1 text-text-muted hover:text-text";
  // o "×" vem do CSS: não entra no texto do campo
  tirar.classList.add("after:content-['×']");
  chip.append(tirar);
  return chip;
}

function nosDoTexto(valor: string): Node[] {
  return partes(valor).flatMap<Node>((parte, i) => {
    if (i % 2) return [criarPeca(parte)];
    return parte ? [document.createTextNode(parte)] : [];
  });
}

/**
 * Campo de texto em que o dado do registro entra como PEÇA, por botão. O navegador é dono do
 * conteúdo; só se redesenha quando o valor muda por fora (modelo, regra aberta).
 */
export function TextoComPecas({
  id,
  rotulo,
  valor,
  pecas,
  linhas = 1,
  onChange,
}: {
  id: string;
  rotulo: string;
  valor: string;
  pecas: string[];
  linhas?: number;
  onChange: (valor: string) => void;
}) {
  const editor = useRef<HTMLDivElement>(null);
  const cursor = useRef<Range | null>(null);
  const escrito = useRef<string | null>(null);

  useLayoutEffect(() => {
    const el = editor.current!;
    if (valor === escrito.current) return;
    escrito.current = valor;
    cursor.current = null;
    el.replaceChildren(...nosDoTexto(valor));
  }, [valor]);

  const enviar = () => {
    const el = editor.current!;
    const novo = [...el.childNodes].map(lerEditor).join("");
    // apagar tudo deixa um <br> do navegador
    escrito.current = novo === "\n" ? "" : novo;
    onChange(escrito.current);
  };

  const guardarCursor = () => {
    const selecao = window.getSelection();
    if (!selecao?.rangeCount) return;
    const faixa = selecao.getRangeAt(0);
    if (editor.current!.contains(faixa.startContainer)) cursor.current = faixa.cloneRange();
  };

  /** No lugar do cursor; sem cursor no campo, no fim. */
  function inserir(no: Node) {
    const el = editor.current!;
    let faixa = cursor.current;
    if (!faixa || !el.contains(faixa.startContainer)) {
      faixa = document.createRange();
      faixa.selectNodeContents(el);
      faixa.collapse(false);
    }
    faixa.deleteContents();
    faixa.insertNode(no);
    faixa.setStartAfter(no);
    faixa.collapse(true);
    cursor.current = faixa;
    el.focus();
    const selecao = window.getSelection();
    selecao?.removeAllRanges();
    selecao?.addRange(faixa);
    enviar();
  }

  // com várias linhas, a quebra é do navegador (`plaintext-only` cuida do cursor)
  const teclar = (e: KeyboardEvent) => {
    if (e.key === "Enter" && linhas === 1) e.preventDefault();
  };

  const colar = (e: ClipboardEvent) => {
    e.preventDefault();
    const texto = semMarcadores(e.clipboardData.getData("text/plain"));
    const umaLinha = () =>
      texto
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .join(" ");
    inserir(document.createTextNode(linhas > 1 ? texto : umaLinha()));
  };

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div
        ref={editor}
        id={id}
        role="textbox"
        aria-label={rotulo}
        aria-multiline={linhas > 1}
        tabIndex={0}
        contentEditable="plaintext-only"
        suppressContentEditableWarning
        className={`w-full whitespace-pre-wrap break-words rounded-lg border border-border-strong bg-surface px-2.5 py-2 font-sans text-xs leading-8 text-text focus:border-accent ${linhas > 1 ? "min-h-16" : "min-h-[34px]"}`}
        onInput={enviar}
        onKeyDown={teclar}
        onPaste={colar}
        onDrop={(e) => e.preventDefault()}
        onKeyUp={guardarCursor}
        onMouseUp={guardarCursor}
        onBlur={guardarCursor}
        onClick={(e) => {
          const botao = (e.target as HTMLElement).closest("[data-tirar]");
          if (!botao) return;
          botao.parentElement!.remove();
          enviar();
        }}
      />
      <div
        className="flex flex-wrap items-center gap-1.5"
        role="group"
        aria-label={`Dado do registro em ${rotulo}`}
      >
        <span className="type-aux text-text-muted">Inserir:</span>
        {pecas.map((peca) => (
          <Button
            key={peca}
            variant="secondary"
            aria-label={`Inserir ${PECA_LABEL[peca]} em ${rotulo}`}
            // não rouba o foco: o cursor fica onde está
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => inserir(criarPeca(peca))}
          >
            <Plus size={12} aria-hidden="true" /> {PECA_LABEL[peca]}
          </Button>
        ))}
      </div>
    </div>
  );
}
