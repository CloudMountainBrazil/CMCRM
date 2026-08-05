/**
 * Doc 07 §2.19 "profundidade de sync de e-mail/calendário": inbox completo, não só agenda —
 * mesma decisão do Spike 8, aplicada aqui ao Microsoft Graph. `Mail.ReadWrite` (não
 * `Mail.Read`) porque refletir estado (lido/não lido, movido, categorizado) de volta ao Outlook
 * exige escrita, não só leitura — mesmo raciocínio do `gmail.modify` no Spike 8
 * (`spike-08-google-workspace/src/oauth/scopes.ts`). `Mail.ReadWrite.Shared` cobre o critério
 * "shared mailbox" (doc 06 §22, Spike 06) para o caso delegado (usuário com permissão de acesso
 * completo a uma caixa compartilhada no Exchange Online) — que NÃO existe no Spike 8/Google.
 */
export const DELEGATED_MAIL_SCOPES = ["Mail.ReadWrite", "Mail.Send", "Mail.ReadWrite.Shared"] as const;

/** Doc 06 §22 "calendar" — eventos, mesmo padrão do Spike 8. */
export const DELEGATED_CALENDAR_SCOPES = ["Calendars.ReadWrite"] as const;

/** `offline_access` é o equivalente funcional do `access_type=offline` do Google (Spike 8,
 * ADR 0008 §4.1): sem ele, a resposta do token não inclui `refresh_token`, e uma integração de
 * fundo não teria como renovar acesso sozinha, sem o usuário logado. */
export const DELEGATED_SCOPES = ["offline_access", "openid", "profile", ...DELEGATED_MAIL_SCOPES, ...DELEGATED_CALENDAR_SCOPES];

/**
 * Doc 06 §22 "shared mailbox" — via consentimento de administrador (ver `buildAdminConsentUrl`),
 * a aplicação pode operar com permissões DE APLICAÇÃO (app-only, client credentials flow) em vez
 * de delegadas: o token não representa nenhum usuário específico, representa a aplicação inteira
 * autorizada para o tenant inteiro. Isto é o que realmente viabiliza acessar uma caixa
 * compartilhada sem depender de um usuário individual ter "Full Access" delegado nela no Exchange
 * Online — mas, por padrão, um grant de aplicação `Mail.ReadWrite` alcança TODAS as caixas do
 * tenant, não só a compartilhada (achado de segurança real, não teórico — ver
 * `src/mailbox/sharedMailboxPolicy.ts` e o ADR §"shared mailbox"). Por isso o escopo de
 * aplicação é sempre acompanhado, no ADR, da exigência operacional de uma Application Access
 * Policy no Exchange Online restringindo esse grant só às caixas realmente necessárias.
 */
export const APPLICATION_MAIL_SCOPE = "https://graph.microsoft.com/.default";
