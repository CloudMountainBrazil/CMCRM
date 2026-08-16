import DOMPurify from "dompurify";

/**
 * Fase 2 (doc 18 §2 item 7), achado da revisão de segurança dedicada: `DOMPurify.sanitize`
 * com `{ ADD_ATTR: ["target"] }` (usado aqui e em `communications-shared.tsx`, mesmo padrão)
 * permite `target="_blank"` sem forçar `rel="noopener noreferrer"` — a página aberta ganha
 * acesso a `window.opener` e pode redirecionar a aba original do CMCRM (reverse tabnabbing).
 * Vetor real aqui: um Admin de Organização grava `<a target="_blank">` no modelo de
 * assinatura de e-mail ou num e-mail sincronizado; outro usuário que visualizar/clicar fica
 * exposto. Hook registrado uma única vez no módulo (não a cada chamada) força `rel` sempre
 * que `target="_blank"` sobreviver à sanitização.
 */
DOMPurify.addHook("afterSanitizeAttributes", (node) => {
  if (node.tagName === "A" && node.getAttribute("target") === "_blank") {
    node.setAttribute("rel", "noopener noreferrer");
  }
});

/** Sanitiza HTML bruto permitindo `target` (com `rel` forçado pelo hook acima). Único ponto de entrada — não chame `DOMPurify.sanitize` direto em `apps/web`. */
export function sanitizeHtml(dirty: string): string {
  return DOMPurify.sanitize(dirty, { ADD_ATTR: ["target"] });
}
