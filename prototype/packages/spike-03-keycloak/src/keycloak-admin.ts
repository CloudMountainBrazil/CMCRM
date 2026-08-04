export interface KeycloakAdminConfig {
  baseUrl: string;
  adminUsername: string;
  adminPassword: string;
}

/**
 * Cliente fino sobre a Admin REST API do Keycloak via fetch nativo (Node 24) — sem SDK
 * externo. O escopo deste spike não justifica uma dependência dedicada (ex.: keycloak-admin-client)
 * quando os poucos endpoints usados (realms, clients, organizations, users, protocol-mappers,
 * admin-events) são simples o bastante para chamar direto.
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
    if (!res.ok && res.status !== 409) {
      throw new Error(`${method} ${path} -> ${res.status}: ${text}`);
    }
    return { status: res.status, json };
  }

  /**
   * "Ensure" de verdade: se o realm já existe, os campos de `extra` são reaplicados via
   * PUT (merge sobre a representação atual) — não só verificados. Achado real deste
   * spike: a primeira versão deste método só checava existência e retornava, então uma
   * config adicionada depois (ex.: `otpPolicyLookAheadWindow`) nunca era aplicada a um
   * realm criado numa rodada anterior — silenciosamente ignorada, sem erro nenhum.
   */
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

  /** Mesmo raciocínio de `ensureRealm`: reaplica `rep` sobre um client já existente. */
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

  async findOrganizationByAlias(realm: string, alias: string): Promise<{ id: string; alias: string } | null> {
    // `?search=` do endpoint de organizations casa contra nome/domínio, não contra alias
    // (achado deste spike) — lista tudo e filtra no cliente, aceitável na escala de teste.
    const { json } = await this.request<Array<{ id: string; alias: string }>>("GET", `/admin/realms/${realm}/organizations`);
    return json?.find((o) => o.alias === alias) ?? null;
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
}
