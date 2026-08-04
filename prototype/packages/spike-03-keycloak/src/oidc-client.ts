export interface OidcClientConfig {
  baseUrl: string;
  realm: string;
  clientId: string;
  clientSecret: string;
}

export interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  id_token?: string;
  expires_in: number;
  refresh_expires_in?: number;
  token_type: string;
  scope: string;
}

export interface TokenErrorResponse {
  error: string;
  error_description?: string;
}

function tokenEndpoint(cfg: OidcClientConfig): string {
  return `${cfg.baseUrl}/realms/${cfg.realm}/protocol/openid-connect/token`;
}

async function postForm<T>(url: string, params: Record<string, string>): Promise<{ status: number; body: T }> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params),
  });
  return { status: res.status, body: (await res.json()) as T };
}

export async function passwordGrant(
  cfg: OidcClientConfig,
  username: string,
  password: string,
  totp?: string,
  scope = "openid organization",
): Promise<{ status: number; body: TokenResponse | TokenErrorResponse }> {
  return postForm(tokenEndpoint(cfg), {
    grant_type: "password",
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    username,
    password,
    scope,
    ...(totp !== undefined ? { totp } : {}),
  });
}

export async function authorizationCodeGrant(
  cfg: OidcClientConfig,
  code: string,
  redirectUri: string,
): Promise<{ status: number; body: TokenResponse | TokenErrorResponse }> {
  return postForm(tokenEndpoint(cfg), {
    grant_type: "authorization_code",
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    redirect_uri: redirectUri,
    code,
  });
}

export async function refreshGrant(
  cfg: OidcClientConfig,
  refreshToken: string,
): Promise<{ status: number; body: TokenResponse | TokenErrorResponse }> {
  return postForm(tokenEndpoint(cfg), {
    grant_type: "refresh_token",
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    refresh_token: refreshToken,
  });
}

export async function endSession(cfg: OidcClientConfig, refreshToken: string): Promise<number> {
  const res = await fetch(`${cfg.baseUrl}/realms/${cfg.realm}/protocol/openid-connect/logout`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, refresh_token: refreshToken }),
  });
  return res.status;
}

export async function revokeToken(cfg: OidcClientConfig, token: string, tokenTypeHint: "access_token" | "refresh_token"): Promise<number> {
  const res = await fetch(`${cfg.baseUrl}/realms/${cfg.realm}/protocol/openid-connect/revoke`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      token,
      token_type_hint: tokenTypeHint,
    }),
  });
  return res.status;
}

export async function introspect(
  cfg: OidcClientConfig,
  token: string,
): Promise<{ active: boolean; [key: string]: unknown }> {
  const res = await fetch(`${cfg.baseUrl}/realms/${cfg.realm}/protocol/openid-connect/token/introspect`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, token }),
  });
  return (await res.json()) as { active: boolean; [key: string]: unknown };
}

export async function userinfo(cfg: OidcClientConfig, accessToken: string): Promise<{ status: number }> {
  const res = await fetch(`${cfg.baseUrl}/realms/${cfg.realm}/protocol/openid-connect/userinfo`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  return { status: res.status };
}
