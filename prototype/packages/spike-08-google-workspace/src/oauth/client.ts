import { google, type Auth } from "googleapis";
import type { GoogleWorkspaceConfig } from "../config.js";
import { ALL_SCOPES } from "./scopes.js";

// Reaproveita a classe OAuth2Client já embutida no `googleapis` (via `google.auth.OAuth2`) em vez
// de importar `google-auth-library` como dependência própria: `googleapis` embute sua própria
// versão internamente (achado real — `google-auth-library@10.5.0` embutido, distinta de uma
// instalação direta em `11.0.0`), e as duas versões da classe não são estruturalmente
// compatíveis para TypeScript (propriedade privada `redirectUri` declarada em cada uma). Usar
// exclusivamente o que `googleapis` já expõe elimina o conflito de versão sem fixar uma versão
// paralela manualmente.
export type OAuth2Client = Auth.OAuth2Client;

export function createOAuth2Client(config: Pick<GoogleWorkspaceConfig, "oauthClientId" | "oauthClientSecret" | "oauthRedirectUri">): OAuth2Client {
  return new google.auth.OAuth2(config.oauthClientId, config.oauthClientSecret, config.oauthRedirectUri);
}

/**
 * Doc 06 §22 "OAuth (consentimento, escopos)". Construção pura da URL de consentimento — não faz
 * nenhuma chamada de rede, por isso é provável (`prove:oauth-url`) mesmo sem um OAuth Client real
 * configurado no Google Cloud. `access_type: "offline"` + `prompt: "consent"` são obrigatórios
 * para garantir que o Google devolva um `refresh_token` (sem isso, só na primeira autorização de
 * cada usuário o refresh token viria, o que é inaceitável para uma integração de fundo que
 * precisa renovar token sozinha, sem o usuário estar logado).
 */
export function buildAuthUrl(client: OAuth2Client, options: { state: string; loginHint?: string }): string {
  return client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    scope: [...ALL_SCOPES],
    state: options.state,
    login_hint: options.loginHint,
  });
}

/**
 * Doc 06 §22 "OAuth (...refresh)". Troca o `code` do redirect OAuth por tokens reais. Implementado
 * e pronto para rodar — PENDENTE de execução real: precisa de um Client ID/Secret real e de um
 * `code` genuíno emitido pela tela de consentimento do Google (não é gerável sinteticamente, é
 * inerente ao fluxo, mesma natureza de bloqueio do Embedded Signup no Spike 7, ADR 0007 §5).
 */
export async function exchangeCodeForTokens(client: OAuth2Client, code: string): Promise<Auth.Credentials> {
  const { tokens } = await client.getToken(code);
  return tokens;
}

/**
 * Doc 06 §22 "OAuth (refresh)". Troca um refresh token por um novo access token. A biblioteca
 * oficial (`google-auth-library`) já faz refresh automático sob o capô quando configurada com
 * `setCredentials`, mas expor isto como função própria permite provar o comportamento
 * explicitamente (e é o que a Activity de renovação do Temporal chama, ver
 * `src/workflows/activities.ts`) — PENDENTE de execução real pelo mesmo motivo de `code` acima:
 * precisa de um refresh token real, que só existe depois de um consentimento real.
 */
export async function refreshAccessToken(client: OAuth2Client, refreshToken: string): Promise<Auth.Credentials> {
  client.setCredentials({ refresh_token: refreshToken });
  const { credentials } = await client.refreshAccessToken();
  return credentials;
}
