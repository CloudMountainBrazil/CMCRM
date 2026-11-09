import { Fragment, type ReactNode } from "react";

/**
 * CMCRM-038: resposta de IA (Copiloto, Análise de IA) chega em markdown e saía como texto puro
 * — asteriscos visíveis, sem lista nem parágrafo. Este renderizador é RESTRITO de propósito:
 * só negrito, itálico, lista e quebra de linha. Nunca passa por `dangerouslySetInnerHTML` —
 * percorre o texto e monta `<strong>`/`<em>`/`<ul>`/`<li>`/`<p>` direto, então link, imagem e
 * HTML cru (`<script>`, `<img>`) não têm sintaxe própria aqui: saem como texto literal, igual
 * a qualquer outro caractere do modelo.
 */

const INLINE_PATTERN = /\*\*([^*]+)\*\*|\*([^*]+)\*|_([^_]+)_/g;

function renderInlineSegment(line: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let index = 0;
  for (const match of line.matchAll(INLINE_PATTERN)) {
    const start = match.index ?? 0;
    if (start > lastIndex) nodes.push(line.slice(lastIndex, start));
    const [, bold, italicStar, italicUnderscore] = match;
    if (bold !== undefined) {
      nodes.push(<strong key={`${keyPrefix}-${index++}`}>{bold}</strong>);
    } else {
      nodes.push(<em key={`${keyPrefix}-${index++}`}>{italicStar ?? italicUnderscore}</em>);
    }
    lastIndex = start + match[0].length;
  }
  if (lastIndex < line.length) nodes.push(line.slice(lastIndex));
  return nodes;
}

/** Quebra de linha simples (um `\n`) dentro de um bloco vira `<br/>`, nunca novo parágrafo. */
function renderInlineWithBreaks(text: string, keyPrefix: string): ReactNode {
  const lines = text.split("\n");
  return (
    <Fragment>
      {lines.map((line, index) => (
        <Fragment key={`${keyPrefix}-line-${index}`}>
          {index > 0 ? <br /> : null}
          {renderInlineSegment(line, `${keyPrefix}-${index}`)}
        </Fragment>
      ))}
    </Fragment>
  );
}

const LIST_ITEM_PATTERN = /^(?:[-*]|\d+\.) (.*)$/;

function isListBlock(lines: string[]): boolean {
  return lines.every((line) => LIST_ITEM_PATTERN.test(line.trim()));
}

/** Texto de IA inline (sem parágrafo/lista) — para quando a moldura de bloco já é de outro elemento (ex. item de lista próprio da tela). */
export function RestrictedMarkdownInline({ text }: { text: string }) {
  return <>{renderInlineWithBreaks(text, "inline")}</>;
}

/** Texto de IA completo, com parágrafo e lista — para uma resposta que pode vir em múltiplos blocos. */
export function RestrictedMarkdown({ text }: { text: string }) {
  const blocks = text
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter((block) => block.length > 0);
  if (blocks.length === 0) return null;
  return (
    <>
      {blocks.map((block, blockIndex) => {
        const lines = block.split("\n");
        if (isListBlock(lines)) {
          return (
            <ul key={blockIndex} className="list-disc pl-5">
              {lines.map((line, lineIndex) => {
                const trimmedLine = line.trim();
                const content = trimmedLine.match(LIST_ITEM_PATTERN)?.[1] ?? trimmedLine;
                return (
                  <li key={lineIndex}>
                    {renderInlineWithBreaks(content, `${blockIndex}-${lineIndex}`)}
                  </li>
                );
              })}
            </ul>
          );
        }
        return <p key={blockIndex}>{renderInlineWithBreaks(block, `${blockIndex}`)}</p>;
      })}
    </>
  );
}
