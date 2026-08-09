import sanitizeHtml from "sanitize-html";

/** Assinaturas geradas pelo Word/Outlook embutem ícone/logo como `data:image/...;base64,` diretamente no HTML (não `cid:`) — achado real ao testar com um e-mail de verdade (doc 12, validação da Fase 12): sem isto, a imagem embutida vira `<img>` sem `src` nenhum (atributo removido pela allowlist de scheme), quebrando a leitura. ~300KB decodificado é generoso para ícone/logo de assinatura, baixo o bastante para não virar vetor de inflar `body_html` indefinidamente a cada e-mail (imagem embutida via `data:` não passa pelo pipeline de scan de anexo real — `storeAndScanAttachment`/ClamAV — por isso o limite de tamanho AQUI é o único controle real contra abuso desse caminho). */
const MAX_DATA_URI_BASE64_CHARS = 400_000;

/**
 * Fase 12 (doc 12), "interface de leitura" — HTML de e-mail é conteúdo de origem EXTERNA não
 * confiável (qualquer remetente pode mandar `<script>`/`onerror=`/`javascript:`/pixel de
 * rastreamento). Sanitiza no SERVIDOR, antes de qualquer persistência — defesa em profundidade
 * real (mesmo que o frontend tivesse um bug de renderização, o dado em repouso já está limpo).
 * Allowlist estrita: só tags de formatação básica + imagem (para exibir imagens embutidas
 * reais do e-mail), NENHUM `<script>`/`<style>`/`<iframe>`/`<object>`/`<embed>`/`<form>`,
 * NENHUM atributo `on*` (todo handler de evento é removido por padrão pelo `sanitize-html` —
 * a allowlist de atributos abaixo não inclui nenhum `on*`), e schemes de URL restritos a
 * http/https/mailto (nunca `javascript:`/`data:` em `href`); `<img src>` aceita http/https/
 * cid/data — `data:` só passa se `transformTags.img` (abaixo) confirmar `image/(png|jpeg|gif|
 * webp)` com payload base64 dentro do limite de tamanho; qualquer outro `data:` (ex.
 * `data:text/html`, tentativa real testada nesta fase) tem o `src` removido, não só o scheme
 * recusado — o `<img>` sobra sem atributo, inofensivo. `cid:` (imagem embutida referenciada
 * pelo `Content-ID` do anexo, usada por outros clientes de e-mail) passa direto — quem
 * consome troca pelo blob real do anexo já escaneado (frontend, `EmailBodyHtml`).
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
    allowedSchemesByTag: { img: ["http", "https", "cid", "data"] },
    transformTags: {
      a: sanitizeHtml.simpleTransform("a", { rel: "noopener noreferrer", target: "_blank" }),
      img: (tagName, attribs) => {
        const src = attribs.src ?? "";
        if (src.startsWith("data:")) {
          const match = /^data:image\/(png|jpe?g|gif|webp);base64,([a-zA-Z0-9+/=]+)$/.exec(src);
          if (!match || (match[2]?.length ?? 0) > MAX_DATA_URI_BASE64_CHARS) {
            const { src: _rejectedSrc, ...rest } = attribs;
            return { tagName, attribs: rest };
          }
        }
        return { tagName, attribs };
      },
    },
    disallowedTagsMode: "discard",
  });
}
