import sanitizeHtml from "sanitize-html";

/**
 * Fase 12 (doc 12), "interface de leitura" — HTML de e-mail é conteúdo de origem EXTERNA não
 * confiável (qualquer remetente pode mandar `<script>`/`onerror=`/`javascript:`/pixel de
 * rastreamento). Sanitiza no SERVIDOR, antes de qualquer persistência — defesa em profundidade
 * real (mesmo que o frontend tivesse um bug de renderização, o dado em repouso já está limpo).
 * Allowlist estrita: só tags de formatação básica + imagem (para exibir imagens embutidas
 * reais do e-mail), NENHUM `<script>`/`<style>`/`<iframe>`/`<object>`/`<embed>`/`<form>`,
 * NENHUM atributo `on*` (todo handler de evento é removido por padrão pelo `sanitize-html` —
 * a allowlist de atributos abaixo não inclui nenhum `on*`), e schemes de URL restritos a
 * http/https/mailto (nunca `javascript:`/`data:` em `href`); `<img src>` restrito a
 * http/https/cid — `data:` NÃO é liberado nem em `src` de imagem (achado real da revisão de
 * segurança: o código já era mais restritivo do que uma versão anterior deste comentário
 * descrevia — mantenha assim, liberar `data:` sem validar tamanho/tipo do payload base64
 * reabriria uma superfície real). `cid:` (imagem embutida do e-mail) é resolvido separadamente
 * por quem consumir — não implementado nesta fase, imagem embutida cai para o link original.
 */
export function sanitizeEmailHtml(rawHtml: string): string {
  return sanitizeHtml(rawHtml, {
    allowedTags: [
      "p", "br", "hr", "div", "span",
      "b", "strong", "i", "em", "u", "s", "small", "sub", "sup",
      "ul", "ol", "li",
      "h1", "h2", "h3", "h4", "h5", "h6",
      "blockquote", "pre", "code",
      "table", "thead", "tbody", "tr", "th", "td",
      "a", "img",
    ],
    allowedAttributes: {
      a: ["href", "title", "target", "rel"],
      img: ["src", "alt", "width", "height"],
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
    allowedSchemesByTag: { img: ["http", "https", "cid"] },
    transformTags: {
      a: sanitizeHtml.simpleTransform("a", { rel: "noopener noreferrer", target: "_blank" }),
    },
    disallowedTagsMode: "discard",
  });
}
