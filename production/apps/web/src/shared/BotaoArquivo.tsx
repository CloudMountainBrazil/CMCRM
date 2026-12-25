/**
 * Campo de arquivo da casa. O nativo segue o idioma do NAVEGADOR ("Choose File"); aqui o botão e o
 * nome do arquivo são do produto, em português. O `input` continua existindo, só não é desenhado.
 */
import { useState, type InputHTMLAttributes, type Ref } from "react";

export function BotaoArquivo({
  inputRef,
  onChange,
  disabled,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "className"> & {
  inputRef?: Ref<HTMLInputElement>;
}) {
  const [nome, setNome] = useState<string | null>(null);
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-2 font-sans text-xs">
      <label
        className={`relative inline-flex items-center rounded-lg border border-border-strong bg-surface px-3 py-1.5 type-button-sm text-text focus-within:outline focus-within:outline-2 focus-within:outline-accent ${disabled ? "cursor-not-allowed opacity-45" : "cursor-pointer hover:bg-neutral-100"}`}
      >
        Escolher arquivo
        <input
          {...props}
          ref={inputRef}
          type="file"
          disabled={disabled}
          className="sr-only"
          onChange={(event) => {
            setNome(event.target.files?.[0]?.name ?? null);
            onChange?.(event);
          }}
        />
      </label>
      <span className="min-w-0 break-all text-text-muted">
        {nome ?? "Nenhum arquivo escolhido"}
      </span>
    </span>
  );
}
