import { ConfidentialClientApplication, type AuthenticationResult, type Configuration } from "@azure/msal-node";
import type { Microsoft365Config } from "../config.js";
import { DELEGATED_SCOPES } from "./scopes.js";

const AUTHORITY_HOST = "https://login.microsoftonline.com";

/**
 * Reaproveita a biblioteca oficial da Microsoft (`@azure/msal-node`, `ConfidentialClientApplication`)
 * para o Authorization Code flow — mesmo espírito de usar o SDK oficial do provedor em vez de
 * implementar OAuth à mão, já decidido no Spike 8 para o `googleapis`. Diferente do Google (um
 * único authority fixo, `accounts.google.com`), a Microsoft identity platform exige o `tenantId`
 * no próprio authority (`login.microsoftonline.com/{tenantId}`) — reflexo direto de multi-tenancy
 * ser um conceito de primeira classe na própria plataforma de identidade da Microsoft, não algo
 * que o app precisa modelar por cima (doc 06 §22 "OAuth" + "admin consent").
 */
export function createConfidentialClient(config: Pick<Microsoft365Config, "tenantId" | "oauthClientId" | "oauthClientSecret">): ConfidentialClientApplication {
  const msalConfig: Configuration = {
    auth: {
      clientId: config.oauthClientId,
      authority: `${AUTHORITY_HOST}/${config.tenantId}`,
      clientSecret: config.oauthClientSecret,
    },
  };
  return new ConfidentialClientApplication(msalConfig);
}

/**
 * Doc 06 §22 "OAuth (Authorization Code flow)". Construção pura da URL de consentimento — não
 * faz nenhuma chamada de rede, por isso é provável (`prove:oauth-url`) mesmo sem um App
 * Registration real no Entra ID. Consentimento aqui é POR USUÁRIO (delegated permissions) —
 * diferente do admin consent (`buildAdminConsentUrl`), que autoriza o tenant inteiro de uma vez.
 */
export async function buildAuthUrl(client: ConfidentialClientApplication, options: { state: string; loginHint?: string; redirectUri: string }): Promise<string> {
  return client.getAuthCodeUrl({
    scopes: DELEGATED_SCOPES,
    redirectUri: options.redirectUri,
    state: options.state,
    loginHint: options.loginHint,
    prompt: "consent",
  });
}

/**
 * Doc 06 §22 "admin consent" — critério que NÃO existe no Spike 8/Google (o Google Workspace não
 * tem um passo de consentimento de administrador do tenant equivalente e obrigatório para
 * permissões de aplicação; existe "domain-wide delegation" como conceito distinto, fora do
 * escopo deste spike). No Microsoft identity platform, o endpoint `/adminconsent` é separado do
 * endpoint `/authorize` usado por `buildAuthUrl`: um administrador global (ou de aplicação) do
 * tenant Microsoft 365 visita esta URL UMA VEZ e aprova as permissões declaradas no App
 * Registration para TODOS os usuários do tenant de uma vez — nenhum usuário individual vê mais
 * a tela de consentimento depois disso (para permissões delegadas), e é o único caminho possível
 * para permissões DE APLICAÇÃO (app-only, necessárias para caixa compartilhada sem depender de
 * um usuário specific — ver `src/oauth/scopes.ts` `APPLICATION_MAIL_SCOPE` e
 * `src/mailbox/sharedMailboxPolicy.ts`). Construção pura — não é exposta pelo `msal-node`
 * (a biblioteca só cobre os flows de token, não este endpoint de consentimento), por isso
 * montada manualmente, mesmo padrão de "URL pura, sem chamada de rede" de `buildAuthUrl`.
 */
export function buildAdminConsentUrl(config: Pick<Microsoft365Config, "tenantId" | "oauthClientId">, options: { state: string; redirectUri: string }): string {
  const params = new URLSearchParams({
    client_id: config.oauthClientId,
    state: options.state,
    redirect_uri: options.redirectUri,
  });
  return `${AUTHORITY_HOST}/${config.tenantId}/adminconsent?${params.toString()}`;
}

/**
 * Doc 06 §22 "OAuth (...refresh)". Troca o `code` do redirect OAuth por tokens reais. Implementado
 * e pronto para rodar — PENDENTE de execução real: precisa de um App Registration real e de um
 * `code` genuíno emitido pela tela de consentimento (não é sintetizável, mesma natureza de
 * bloqueio do `code` do Google no Spike 8, ADR 0008 §4.1).
 */
export async function exchangeCodeForTokens(client: ConfidentialClientApplication, code: string, redirectUri: string): Promise<AuthenticationResult | null> {
  return client.acquireTokenByCode({ code, scopes: DELEGATED_SCOPES, redirectUri });
}

/**
 * Doc 06 §22 "OAuth (refresh)". PENDENTE de execução real pelo mesmo motivo do `code` acima:
 * precisa de um refresh token real, que só existe depois de um consentimento real. Usada tanto
 * para renovar o acesso a uma mailbox individual quanto — via a mesma Activity de renovação de
 * subscription (`src/workflows/activities.ts`) — antes de recriar uma subscription do Graph
 * prestes a expirar.
 */
export async function refreshAccessToken(client: ConfidentialClientApplication, refreshToken: string): Promise<AuthenticationResult | null> {
  return client.acquireTokenByRefreshToken({ refreshToken, scopes: DELEGATED_SCOPES });
}
