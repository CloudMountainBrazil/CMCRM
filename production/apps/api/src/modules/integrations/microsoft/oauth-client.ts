import {
  ConfidentialClientApplication,
  type AuthenticationResult,
  type Configuration,
} from "@azure/msal-node";
import { DELEGATED_SCOPES } from "./scopes.js";

const AUTHORITY_HOST = "https://login.microsoftonline.com";

export interface MicrosoftOAuthEnvConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

/**
 * Fail-fast real (doc 00 §5 regra 7): nenhuma credencial Microsoft 365/Entra ID foi
 * provisionada em nenhum lugar do ecossistema (reconfirmado nesta fase). `tenantId` NÃO faz
 * parte desta config — é fornecido pelo próprio Administrador da organização ao iniciar o
 * connect (Entra ID exige o tenant no authority, ADR 0009 §4.1 — diferente do Google, que tem
 * um authority único e fixo).
 */
export function loadMicrosoftOAuthEnvConfig(): MicrosoftOAuthEnvConfig {
  const clientId = process.env.MS_OAUTH_CLIENT_ID;
  const clientSecret = process.env.MS_OAUTH_CLIENT_SECRET;
  const redirectUri = process.env.MS_OAUTH_REDIRECT_URI;
  if (!clientId || !clientSecret || !redirectUri) {
    throw new Error(
      "O aplicativo de conexão com a Microsoft não está configurado nesta instalação. Peça a quem instalou o sistema para fazer esse cadastro.",
    );
  }
  return { clientId, clientSecret, redirectUri };
}

/** Portado de `spike-09-microsoft-365/src/oauth/client.ts` (ADR 0009 §4.1). SDK oficial (`@azure/msal-node`) — mesmo espírito de usar o SDK oficial do provedor já decidido no ADR 0008 para o `googleapis`. */
export function createMicrosoftConfidentialClient(
  config: MicrosoftOAuthEnvConfig,
  tenantId: string,
): ConfidentialClientApplication {
  const msalConfig: Configuration = {
    auth: {
      clientId: config.clientId,
      authority: `${AUTHORITY_HOST}/${tenantId}`,
      clientSecret: config.clientSecret,
    },
  };
  return new ConfidentialClientApplication(msalConfig);
}

/** Construção real da URL de autorização (Authorization Code flow, sem chamada de rede). */
export async function buildMicrosoftAuthUrl(
  client: ConfidentialClientApplication,
  options: { state: string; loginHint?: string; redirectUri: string },
): Promise<string> {
  return client.getAuthCodeUrl({
    scopes: DELEGATED_SCOPES,
    redirectUri: options.redirectUri,
    state: options.state,
    loginHint: options.loginHint,
    prompt: "consent",
  });
}

/** Troca o `code` do redirect OAuth por tokens reais. PENDENTE de execução real: precisa de App Registration real e de um `code` genuíno (ADR 0009 §4.1). */
export async function exchangeMicrosoftCodeForTokens(
  client: ConfidentialClientApplication,
  code: string,
  redirectUri: string,
): Promise<AuthenticationResult | null> {
  return client.acquireTokenByCode({ code, scopes: DELEGATED_SCOPES, redirectUri });
}

/** Troca um refresh token por um novo access token — chamado pela Activity de renovação do Temporal. */
export async function refreshMicrosoftAccessToken(
  client: ConfidentialClientApplication,
  refreshToken: string,
): Promise<AuthenticationResult | null> {
  return client.acquireTokenByRefreshToken({ refreshToken, scopes: DELEGATED_SCOPES });
}

/**
 * Achado real desta fase, não previsto no ADR 0009 (o scaffold do Spike 9 nunca chegou a
 * resolver isto — `AuthenticationResult` de `acquireTokenByCode` NÃO expõe `refreshToken`
 * como propriedade pública, diferente do que `refreshAccessToken` acima pressupõe ao
 * RECEBER um refresh token já existente). O `@azure/msal-node` guarda o refresh token só
 * dentro do seu Token Cache interno, por design (a biblioteca abstrai a rotação de token para
 * quem usa `acquireTokenSilent`) — para persistir o refresh token nós mesmos (necessário aqui:
 * o CMCRM precisa renovar acesso sozinho, via Temporal, sem o `ConfidentialClientApplication`
 * do processo original vivo), é preciso serializar o cache (`getTokenCache().serialize()`,
 * API pública documentada da MSAL para extensibilidade de cache) e extrair o segredo da
 * entrada `RefreshToken`.
 */
export function extractRefreshTokenFromCache(client: ConfidentialClientApplication): string {
  const serialized = client.getTokenCache().serialize();
  const parsed = JSON.parse(serialized) as { RefreshToken?: Record<string, { secret: string }> };
  const entries = parsed.RefreshToken ? Object.values(parsed.RefreshToken) : [];
  const refreshToken = entries[0]?.secret;
  if (!refreshToken) {
    throw new Error(
      "Microsoft não devolveu refresh token no cache MSAL (esperado com offline_access no escopo).",
    );
  }
  return refreshToken;
}

/** A tela pergunta antes de oferecer "Conectar": sem o cadastro do aplicativo não há o que iniciar. */
export function microsoftOAuthConfigurado(): boolean {
  try {
    loadMicrosoftOAuthEnvConfig();
    return true;
  } catch {
    return false;
  }
}
