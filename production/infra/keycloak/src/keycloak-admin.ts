export interface KeycloakAdminConfig {
  baseUrl: string;
  adminUsername: string;
  adminPassword: string;
}

/**
 * Cliente fino sobre a Admin REST API do Keycloak via fetch nativo — copiado tal qual do
 * Gate E, Spike 3 (ADR 0004), não reinventado (doc 10 §2 item 5). O escopo de produção da
 * Fase 0 usa só os endpoints já provados lá: realms, clients, organizations, users,
 * protocol-mappers.
 */
export async function getAdminToken(cfg: KeycloakAdminConfig): Promise<string> {
  const res = await fetch(`${cfg.baseUrl}/realms/master/protocol/openid-connect/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "password",
      client_id: "admin-cli",
      username: cfg.adminUsername,
      password: cfg.adminPassword,
    }),
  });
  if (!res.ok) throw new Error(`falha ao obter admin token: ${res.status} ${await res.text()}`);
  const body = (await res.json()) as { access_token: string };
  return body.access_token;
}

export interface KeycloakServiceAccountConfig {
  baseUrl: string;
  realm: string;
  clientId: string;
  clientSecret: string;
}

/**
 * Fase 14 (doc 14 §8, item 58): `KeycloakAdminService` da API deixa de autenticar como o
 * superadmin do realm `master` (controle do servidor Keycloak inteiro) via `password` grant
 * e passa a usar `client_credentials` contra um client confidencial escopado só ao realm
 * `cmcrm` (`cmcrm-api-service`, roles `realm-management`: `manage-users`, `view-users`,
 * `query-users`, `manage-realm` — não existe role fina para `organizations` no Keycloak
 * 26.4, verificado ao vivo: `manage-realm` foi o mínimo que desbloqueou os endpoints
 * `/organizations`). Um vazamento desta credencial agora só dá controle do realm `cmcrm`,
 * não do servidor inteiro. `getAdminToken` (password grant do master) continua existindo —
 * `bootstrap-realm.ts` ainda precisa dele para provisionar o realm do zero (não dá para um
 * client do realm `cmcrm` se autenticar antes desse realm existir).
 */
export async function getServiceAccountToken(cfg: KeycloakServiceAccountConfig): Promise<string> {
  const res = await fetch(`${cfg.baseUrl}/realms/${cfg.realm}/protocol/openid-connect/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
    }),
  });
  if (!res.ok) throw new Error(`falha ao obter token de service account: ${res.status} ${await res.text()}`);
  const body = (await res.json()) as { access_token: string };
  return body.access_token;
}

export class AdminClient {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
  ) {}

  async request<T>(method: string, path: string, body?: unknown): Promise<{ status: number; json: T | null }> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.token}`,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    const json = text ? (JSON.parse(text) as T) : null;
    // 409 (conflito de criação idempotente) e 404 (GET de existência, ex. ensureRealm
    // contra um realm que ainda não existe) são resultados esperados dos métodos `ensure*`
    // — não erro. Achado real da Fase 0: no Spike 3 este caso nunca apareceu porque o
    // realm já vinha pré-importado via `--import-realm` + `realm-export.json`; contra um
    // Keycloak de produção genuinamente vazio, `GET /admin/realms/{realm}` 404 antes do
    // primeiro `ensureRealm` bem-sucedido.
    if (!res.ok && res.status !== 409 && res.status !== 404) {
      throw new Error(`${method} ${path} -> ${res.status}: ${text}`);
    }
    return { status: res.status, json };
  }

  /** "Ensure" real: se o recurso já existe, reaplica `extra`/`rep` via PUT (merge), não só verifica (achado do ADR 0004 §3.7). */
  async ensureRealm(realm: string, extra: Record<string, unknown>): Promise<void> {
    const existing = await this.request<Record<string, unknown>>("GET", `/admin/realms/${realm}`);
    if (existing.status === 200 && existing.json) {
      await this.request("PUT", `/admin/realms/${realm}`, { ...existing.json, ...extra });
      return;
    }
    await this.request("POST", "/admin/realms", { realm, enabled: true, ...extra });
  }

  async findClientId(realm: string, clientId: string): Promise<string | null> {
    const { json } = await this.request<Array<{ id: string }>>("GET", `/admin/realms/${realm}/clients?clientId=${clientId}`);
    return json && json.length > 0 ? json[0]!.id : null;
  }

  async ensureClient(realm: string, rep: Record<string, unknown> & { clientId: string }): Promise<string> {
    const found = await this.findClientId(realm, rep.clientId);
    if (found) {
      const { json: current } = await this.request<Record<string, unknown>>("GET", `/admin/realms/${realm}/clients/${found}`);
      await this.request("PUT", `/admin/realms/${realm}/clients/${found}`, { ...current, ...rep });
      return found;
    }
    await this.request("POST", `/admin/realms/${realm}/clients`, rep);
    const created = await this.findClientId(realm, rep.clientId);
    if (!created) throw new Error(`client ${rep.clientId} não encontrado após criação`);
    return created;
  }

  async getClientSecret(realm: string, internalClientId: string): Promise<string> {
    const { json } = await this.request<{ value: string }>("GET", `/admin/realms/${realm}/clients/${internalClientId}/client-secret`);
    if (!json) throw new Error("client secret ausente");
    return json.value;
  }

  /**
   * Achado real, Fase 3 (doc 10 §6): `GET .../organizations` sem `first`/`max` volta só a
   * PRIMEIRA página (limite default do Keycloak, 100 registros) — funcionou em todas as
   * Fases 0-2 porque o realm ainda tinha poucas dezenas de organizações de teste; passou a
   * falhar de verdade (`ensureOrganization` lançando "não encontrada após criação" mesmo
   * logo depois do POST 201) só quando o acúmulo de organizações de e2e ao longo das fases
   * ultrapassou 100 — a organização nova nem sempre cai na primeira página. Corrigido para
   * paginar de verdade (`first`/`max`) até encontrar o alias ou esgotar as páginas, em vez
   * de assumir que a lista inteira cabe numa chamada. `?search=` continua não servindo
   * (casa contra nome/domínio, não alias, achado do ADR 0004 §3.1.2).
   */
  async findOrganizationByAlias(realm: string, alias: string): Promise<{ id: string; alias: string } | null> {
    const pageSize = 100;
    for (let first = 0; ; first += pageSize) {
      const { json } = await this.request<Array<{ id: string; alias: string }>>(
        "GET",
        `/admin/realms/${realm}/organizations?first=${first}&max=${pageSize}`,
      );
      if (!json || json.length === 0) return null;
      const match = json.find((o) => o.alias === alias);
      if (match) return match;
      if (json.length < pageSize) return null;
    }
  }

  async ensureOrganization(realm: string, rep: { name: string; alias: string; domains: Array<{ name: string; verified: boolean }> }): Promise<string> {
    const found = await this.findOrganizationByAlias(realm, rep.alias);
    if (found) return found.id;
    await this.request("POST", `/admin/realms/${realm}/organizations`, { ...rep, enabled: true });
    const created = await this.findOrganizationByAlias(realm, rep.alias);
    if (!created) throw new Error(`organization alias=${rep.alias} não encontrada após criação`);
    return created.id;
  }

  async findUserId(realm: string, username: string): Promise<string | null> {
    const { json } = await this.request<Array<{ id: string }>>(
      "GET",
      `/admin/realms/${realm}/users?username=${encodeURIComponent(username)}&exact=true`,
    );
    return json && json.length > 0 ? json[0]!.id : null;
  }

  async ensureUser(realm: string, rep: Record<string, unknown> & { username: string }): Promise<string> {
    const found = await this.findUserId(realm, rep.username);
    if (found) return found;
    await this.request("POST", `/admin/realms/${realm}/users`, rep);
    const created = await this.findUserId(realm, rep.username);
    if (!created) throw new Error(`user ${rep.username} não encontrado após criação`);
    return created;
  }

  async addOrganizationMember(realm: string, orgId: string, userId: string): Promise<void> {
    await this.request("POST", `/admin/realms/${realm}/organizations/${orgId}/members`, userId);
  }

  async isOrganizationMember(realm: string, orgId: string, userId: string): Promise<boolean> {
    const { json } = await this.request<Array<{ id: string }>>("GET", `/admin/realms/${realm}/organizations/${orgId}/members`);
    return json?.some((m) => m.id === userId) ?? false;
  }

  /**
   * Fase 1 do doc 14 — ciclo de vida real de usuário. `enabled: false` impede EMISSÃO de
   * token novo, mas não invalida o access token já emitido (JWT é auto-contido): quem estava
   * logado continuaria trabalhando até o token expirar. Por isso desativar sempre combina os
   * dois lados — `setUserEnabled(false)` aqui e `logoutUser()` abaixo, mais a checagem de
   * `users.status` no `JwtAuthGuard` do CMCRM, que é a única barreira que age no mesmo
   * instante para um token já em circulação.
   */
  async setUserEnabled(realm: string, userId: string, enabled: boolean): Promise<void> {
    await this.request("PUT", `/admin/realms/${realm}/users/${userId}`, { enabled });
  }

  /** Revoga TODAS as sessões do usuário no realm (refresh tokens inclusive). */
  async logoutUser(realm: string, userId: string): Promise<void> {
    await this.request("POST", `/admin/realms/${realm}/users/${userId}/logout`);
  }

  async deleteUser(realm: string, userId: string): Promise<void> {
    await this.request("DELETE", `/admin/realms/${realm}/users/${userId}`);
  }

  /**
   * Organizations às quais a conta pertence. Achado ALTO da revisão de segurança da Fase 1 do
   * doc 14: a conta do Keycloak é GLOBAL do realm, enquanto `users` é por organização (o mesmo
   * e-mail existe legitimamente em dois tenants). Desabilitar ou apagar a conta a partir de um
   * tenant derrubava o login da pessoa em TODOS os outros. Quem for desligar precisa saber
   * antes se a conta é exclusiva daquela organização.
   */
  async listUserOrganizations(realm: string, userId: string): Promise<Array<{ id: string; alias?: string }>> {
    // Caminho verificado contra o Keycloak REAL desta instalação (26.4.7): é
    // `/organizations/members/{userId}/organizations`, não `/users/{userId}/organizations`
    // (esse responde 404). Como `request()` trata 404 como resultado válido, um caminho errado
    // aqui degradaria em silêncio para "usuário sem organização" — que é justamente o estado
    // que faria o código voltar a desabilitar a conta global. Por isso o 404 é tratado como
    // erro explícito abaixo.
    const { status, json } = await this.request<Array<{ id: string; alias?: string }>>(
      "GET",
      `/admin/realms/${realm}/organizations/members/${userId}/organizations`,
    );
    if (status === 404) {
      throw new Error(
        `Keycloak não expôs as organizations do usuário (404 em /organizations/members/${userId}/organizations) — verifique a versão do realm antes de desligar usuários`,
      );
    }
    return json ?? [];
  }

  async removeOrganizationMember(realm: string, orgId: string, userId: string): Promise<void> {
    await this.request("DELETE", `/admin/realms/${realm}/organizations/${orgId}/members/${userId}`);
  }
}
