export interface SignatureFields {
  nome: string;
  cargo: string;
  telefone: string;
  email: string;
  empresa: string;
}

/**
 * Fase 12 ampliada (11/08/2026) — assinatura de e-mail padrão: o modelo (HTML, admin,
 * `organization.emailSignatureTemplate`) já vem SANITIZADO do servidor
 * (`sanitizeOutboundEmailHtml`, aplicado no `PATCH /organizations/me/email-signature-template`)
 * — as TAGS do modelo em si são confiáveis. Os VALORES substituídos (`{{nome}}` etc.) vêm de
 * campos editáveis pelo próprio usuário (`phone`/`job_title` em "Minha conta") — nunca
 * confiáveis como HTML. Escapar cada valor antes de substituir evita que alguém injete
 * `<img onerror=...>`/`<script>` no próprio `job_title`/`phone` e tenha isso executado como
 * HTML de verdade assim que o compose abre (o servidor sanitiza de novo no envio, mas o
 * risco aqui é client-side, na hora de montar o `innerHTML` do editor — defesa em
 * profundidade também deste lado).
 */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const PLACEHOLDER_KEYS: (keyof SignatureFields)[] = [
  "nome",
  "cargo",
  "telefone",
  "email",
  "empresa",
];

export function resolveEmailSignatureTemplate(template: string, fields: SignatureFields): string {
  let resolved = template;
  for (const key of PLACEHOLDER_KEYS) {
    resolved = resolved.replaceAll(`{{${key}}}`, escapeHtml(fields[key] ?? ""));
  }
  return resolved;
}
