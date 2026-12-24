import { google, type Auth } from "googleapis";
import { ALL_GOOGLE_SCOPES } from "./scopes.js";

export type GoogleOAuth2Client = Auth.OAuth2Client;

export interface GoogleOAuthEnvConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

/**
 * Fail-fast real (doc 00 §5 regra 7, mesma disciplina de `loadWhatsappGraphConfig` da Fase 5):
 * nenhuma credencial de Google Workspace foi provisionada em nenhum lugar do ecossistema
 * (reconfirmado nesta fase — `cmcrm-dev-01`/`home-comercial-01`/`saasmanager-01`). Quem chama
 * isto (`IntegrationsService`) envolve em try/catch e relança como `BadRequestException` com a
 * mensagem real — nunca finge sucesso.
 */
export function loadGoogleOAuthEnvConfig(): GoogleOAuthEnvConfig {
  const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
  const redirectUri = process.env.GOOGLE_OAUTH_REDIRECT_URI;
  if (!clientId || !clientSecret || !redirectUri) {
    throw new Error(
      "O aplicativo de conexão com o Google não está configurado nesta instalação. Peça a quem instalou o sistema para fazer esse cadastro.",
    );
  }
  return { clientId, clientSecret, redirectUri };
}

/**
 * Portado de `spike-08-google-workspace/src/oauth/client.ts` (ADR 0008 §4.1). Reaproveita a
 * classe `OAuth2Client` já embutida no `googleapis` (via `google.auth.OAuth2`) em vez de
 * importar `google-auth-library` como dependência própria — mesmo achado real do spike
 * (versões incompatíveis da classe entre os dois pacotes).
 */
export function createGoogleOAuth2Client(config: GoogleOAuthEnvConfig): GoogleOAuth2Client {
  return new google.auth.OAuth2(config.clientId, config.clientSecret, config.redirectUri);
}

/**
 * Construção pura da URL de consentimento — sem chamada de rede. `access_type: "offline"` +
 * `prompt: "consent"` são obrigatórios para garantir que o Google devolva um `refresh_token`
 * mesmo fora do primeiro consentimento do usuário (integração de fundo precisa renovar token
 * sozinha, sem o usuário logado).
 */
export function buildGoogleAuthUrl(
  client: GoogleOAuth2Client,
  options: { state: string; loginHint?: string; scope?: readonly string[] },
): string {
  return client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    scope: [...(options.scope ?? ALL_GOOGLE_SCOPES)],
    state: options.state,
    login_hint: options.loginHint,
  });
}

/** Troca o `code` do redirect OAuth por tokens reais. PENDENTE de execução real: precisa de Client ID/Secret reais e de um `code` genuíno (ADR 0008 §4.1). */
export async function exchangeGoogleCodeForTokens(
  client: GoogleOAuth2Client,
  code: string,
): Promise<Auth.Credentials> {
  const { tokens } = await client.getToken(code);
  return tokens;
}

/** Troca um refresh token por um novo access token — chamado pela Activity de renovação do Temporal. */
export async function refreshGoogleAccessToken(
  client: GoogleOAuth2Client,
  refreshToken: string,
): Promise<Auth.Credentials> {
  client.setCredentials({ refresh_token: refreshToken });
  const { credentials } = await client.refreshAccessToken();
  return credentials;
}

/** A tela pergunta antes de oferecer "Conectar": sem o cadastro do aplicativo não há o que iniciar. */
export function googleOAuthConfigurado(): boolean {
  try {
    loadGoogleOAuthEnvConfig();
    return true;
  } catch {
    return false;
  }
}
