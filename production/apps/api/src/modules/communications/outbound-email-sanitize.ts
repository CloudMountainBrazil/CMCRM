import sanitizeHtml from "sanitize-html";

/**
 * Fase 12 ampliada (09/08/2026) — compose rich text real (frontend) manda HTML para o
 * servidor antes de enviar por SMTP e antes de persistir em `communication_messages.body_html`
 * (mesma coluna já usada para e-mail INBOUND, `email-sanitize.ts` em
 * `infra/temporal/src/integrations/`). O HTML aqui é gerado pelo NOSSO próprio editor rich
 * text (não é conteúdo externo não confiável como o inbound), mas ainda assim é sanitizado no
 * servidor antes de sair — defesa em profundidade real (um bug no editor do frontend, ou uma
 * chamada direta à API sem passar pela UI, não deve conseguir injetar HTML arbitrário no
 * e-mail enviado nem no que fica persistido).
 *
 * Allowlist DELIBERADAMENTE idêntica à de `email-sanitize.ts` (inbound) — mesma decisão de
 * design, evita duas políticas de sanitização divergentes para o mesmo tipo de conteúdo.
 * Duplicada aqui (não importada de `infra/temporal`) porque `apps/api` e
 * `infra/temporal` são pacotes pnpm separados sem dependência direta entre si — mover para um
 * pacote compartilhado é refatoração arquitetural fora do escopo deste fix (registrado como
 * follow-up, não escondido).
 */
export function sanitizeOutboundEmailHtml(rawHtml: string): string {
  return sanitizeHtml(rawHtml, {
    allowedTags: [
      "p",
      "br",
      "hr",
      "div",
      "span",
      "b",
      "strong",
      "i",
      "em",
      "u",
      "s",
      "small",
      "sub",
      "sup",
      "ul",
      "ol",
      "li",
      "h1",
      "h2",
      "h3",
      "h4",
      "h5",
      "h6",
      "blockquote",
      "pre",
      "code",
      "table",
      "thead",
      "tbody",
      "tr",
      "th",
      "td",
      "a",
    ],
    allowedAttributes: {
      a: ["href", "title", "target", "rel"],
      table: ["border", "cellpadding", "cellspacing"],
      td: ["colspan", "rowspan"],
      th: ["colspan", "rowspan"],
      "*": ["style"],
    },
    allowedStyles: {
      "*": {
        color: [/^#[0-9a-fA-F]{3,6}$/, /^rgb\(/],
        "background-color": [/^#[0-9a-fA-F]{3,6}$/, /^rgb\(/],
        "font-weight": [/^bold$/, /^normal$/, /^\d+$/],
        "text-align": [/^left$|^right$|^center$/],
      },
    },
    allowedSchemes: ["http", "https", "mailto"],
    transformTags: {
      a: sanitizeHtml.simpleTransform("a", { rel: "noopener noreferrer", target: "_blank" }),
    },
    disallowedTagsMode: "discard",
  });
}
