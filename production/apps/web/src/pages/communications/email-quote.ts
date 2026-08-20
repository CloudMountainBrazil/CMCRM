/**
 * Fase 3 do doc 19 ("E-mail com anatomia de cliente") — separação entre o que a pessoa
 * ESCREVEU agora e o histórico que o cliente de e-mail dela colou embaixo.
 *
 * Sem isto, uma resposta de duas linhas na quinta troca de uma thread aparece como uma parede
 * de texto com quatro cópias da conversa inteira dentro — que é exatamente o que qualquer
 * cliente de e-mail esconde atrás do "…" desde sempre.
 *
 * **O que sobrevive à sanitização importa aqui.** `sanitizeEmailHtml` (servidor, allowlist
 * estrita) NÃO permite o atributo `class` — então `class="gmail_quote"`, o marcador que a
 * maioria dos artigos sobre este problema recomenda, nunca chega ao banco. O que chega é:
 *
 * 1. `<blockquote>` (tag permitida, é o marcador estrutural real), e
 * 2. a linha de atribuição em texto — "Em … escreveu:", "On … wrote:",
 *    "-----Mensagem original-----", ou o bloco de cabeçalho do Outlook que começa em "De:".
 *
 * Por isso a detecção olha os dois, e não só o `<blockquote>`.
 */

/**
 * Aberturas de citação, testadas contra UMA linha por vez (não contra o texto inteiro): cada
 * uma é ancorada em `^`/`$` sobre uma linha já isolada, então não há backtracking sobre um
 * corpo de e-mail grande.
 */
const QUOTE_OPENERS: readonly RegExp[] = [
  // "Em qua., 12 de ago. de 2026 às 10:31, Fulano <f@x> escreveu:" / "On … wrote:"
  /^\s*(?:em|on)\b[^\n]{0,300}\b(?:escreveu|wrote)\s*:\s*$/i,
  // "-----Mensagem original-----", "--- Forwarded message ---"
  /^\s*-{2,}\s*(?:mensagem original|original message|forwarded message|mensagem encaminhada)\s*-{2,}\s*$/i,
  // Cabeçalho colado pelo Outlook ao responder/encaminhar.
  /^\s*(?:de|from)\s*:\s*\S[^\n]*$/i,
  /^\s*(?:enviada?\s+em|sent)\s*:\s*\S[^\n]*$/i,
];

function isQuoteOpenerLine(line: string): boolean {
  return QUOTE_OPENERS.some((pattern) => pattern.test(line));
}

/** Linha citada no estilo clássico de texto puro: `> alguma coisa`. */
function isQuotedTextLine(line: string): boolean {
  return /^\s*>/.test(line);
}

export interface QuoteSplit {
  /** O que a pessoa escreveu agora — sempre não vazio. */
  visible: string;
  /** O histórico citado, ou `null` quando não há nada a recolher. */
  quoted: string | null;
}

/**
 * Corta o texto puro na primeira linha que abre citação. Devolve `quoted: null` quando não
 * há citação OU quando a mensagem é SÓ citação — esconder a mensagem inteira atrás de um
 * botão deixaria o cartão vazio, que é pior do que mostrar demais.
 */
export function splitQuotedText(text: string): QuoteSplit {
  const lines = text.split("\n");
  const cutAt = lines.findIndex((line) => isQuoteOpenerLine(line) || isQuotedTextLine(line));
  if (cutAt < 0) return { visible: text, quoted: null };
  const visible = lines.slice(0, cutAt).join("\n");
  if (visible.trim().length === 0) return { visible: text, quoted: null };
  return { visible: visible.trimEnd(), quoted: lines.slice(cutAt).join("\n") };
}

/**
 * Encontra, entre os filhos DIRETOS do corpo, o primeiro que abre a citação — seja por ser
 * (ou conter) um `<blockquote>`, seja por começar com uma linha de atribuição. O corte é
 * sempre feito no nível de cima: cortar dentro de um nó aninhado quebraria a marcação.
 */
function findQuoteCutIndex(children: readonly Element[]): number {
  return children.findIndex((child) => {
    if (child.tagName === "BLOCKQUOTE" || child.querySelector("blockquote")) return true;
    const firstLine = (child.textContent ?? "").split("\n").find((line) => line.trim().length > 0);
    return firstLine !== undefined && isQuoteOpenerLine(firstLine);
  });
}

/**
 * Mesma regra da versão de texto, aplicada ao HTML já sanitizado. Usa o parser do próprio
 * navegador (o HTML aqui SEMPRE passou por `sanitizeEmailHtml` no servidor antes de ser
 * persistido) em vez de recortar string com regex, que erraria em qualquer marcação aninhada.
 */
export function splitQuotedHtml(html: string): QuoteSplit {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const children = Array.from(doc.body.children);
  if (children.length === 0) return { visible: html, quoted: null };
  const cutAt = findQuoteCutIndex(children);
  if (cutAt < 0) return { visible: html, quoted: null };
  const visibleNodes = children.slice(0, cutAt);
  const visible = visibleNodes.map((node) => node.outerHTML).join("");
  if (visibleNodes.every((node) => (node.textContent ?? "").trim().length === 0)) {
    return { visible: html, quoted: null };
  }
  return {
    visible,
    quoted: children
      .slice(cutAt)
      .map((node) => node.outerHTML)
      .join(""),
  };
}
