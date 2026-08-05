/**
 * Doc 06 §22 "shared mailbox" — critério que NÃO existe no Spike 8/Google (atenção explícita
 * pedida no handoff deste spike). Modelagem do problema: uma caixa compartilhada do Microsoft
 * 365 não tem identidade OAuth própria — ela é acessada NO CONTEXTO de outra identidade,
 * de duas formas estruturalmente diferentes:
 *
 * 1. **Delegada** (`mode: "delegated-shared"`): o usuário autenticado (dono do token, via
 *    Authorization Code flow) tem permissão "Full Access" (ou "Send As"/"Send on Behalf")
 *    concedida na caixa compartilhada, PELO Exchange Online — não por um escopo do Graph. O
 *    Graph aceita `Mail.ReadWrite.Shared` (delegado) e o caminho do recurso muda de `/me/...`
 *    para `/users/{upn-da-caixa-compartilhada}/...`, mas a AUTORIZAÇÃO de fundo (o usuário
 *    realmente ter acesso àquela caixa) é decidida no Exchange, não no Graph nem neste app —
 *    achado real: um app com o escopo certo mas um usuário sem a permissão do Exchange recebe
 *    403, não é algo que o app controla ou pode contornar.
 * 2. **App-only** (`mode: "application-shared"`): via admin consent (`buildAdminConsentUrl`,
 *    `src/oauth/client.ts`), a aplicação usa um token de aplicação (client credentials, sem
 *    usuário) com `Mail.ReadWrite` de aplicação. Isto NÃO fica automaticamente restrito à caixa
 *    compartilhada — por padrão alcança QUALQUER mailbox do tenant inteiro. É um achado de
 *    segurança real, não teórico (documentado pela própria Microsoft): sem uma
 *    **Application Access Policy** (configurada via Exchange Online PowerShell,
 *    `New-ApplicationAccessPolicy`, associando o `AppId` do App Registration a um grupo de
 *    distribuição contendo só as caixas permitidas), o app-only `Mail.ReadWrite` é efetivamente
 *    "ler/escrever e-mail de qualquer pessoa no tenant" — inaceitável para um CRM B2B multi-tenant
 *    onde o próprio CMCRM só deveria enxergar a caixa compartilhada de vendas contratada, nunca a
 *    caixa pessoal de um funcionário do cliente. Por isso `requiresApplicationAccessPolicy` é
 *    modelado como `true` sempre que `mode === "application-shared"` — não uma opção, uma
 *    exigência de configuração operacional do tenant do cliente.
 */
export type MailboxAccessMode = "own" | "delegated-shared" | "application-shared";

export interface MailboxScope {
  mode: MailboxAccessMode;
  /** UPN (User Principal Name, ex. `vendas@clientedomain.com`) da caixa compartilhada — exigido
   * para os dois modos "shared", ausente em "own" (a própria mailbox do usuário autenticado). */
  targetUserPrincipalName?: string;
}

export interface MailboxScopeDecision {
  scope: MailboxScope;
  requiresApplicationAccessPolicy: boolean;
  requiredScope: string;
}

/**
 * Lógica pura, sem I/O — decide o modo de acesso a partir da configuração operacional (não da
 * resposta de nenhuma API), testável sem nenhuma credencial real. `own` é o caso padrão
 * (mailbox individual do usuário, mesmo espírito do Spike 8); os dois modos "shared" cobrem o
 * critério deste spike que o Google não tem.
 */
export function resolveMailboxScope(input: { targetUserPrincipalName?: string; useApplicationPermissions: boolean }): MailboxScopeDecision {
  if (!input.targetUserPrincipalName) {
    return { scope: { mode: "own" }, requiresApplicationAccessPolicy: false, requiredScope: "Mail.ReadWrite" };
  }
  if (input.useApplicationPermissions) {
    return {
      scope: { mode: "application-shared", targetUserPrincipalName: input.targetUserPrincipalName },
      requiresApplicationAccessPolicy: true,
      requiredScope: "Mail.ReadWrite (aplicação, restrito por Application Access Policy)",
    };
  }
  return {
    scope: { mode: "delegated-shared", targetUserPrincipalName: input.targetUserPrincipalName },
    requiresApplicationAccessPolicy: false,
    requiredScope: "Mail.ReadWrite.Shared (delegado)",
  };
}

/**
 * Doc 06 §22 "shared mailbox" — monta o caminho do recurso Graph a partir do escopo já resolvido.
 * `/me/...` só é válido para `mode: "own"` (o token delegado já identifica o usuário); qualquer
 * caixa compartilhada — delegada ou de aplicação — usa `/users/{upn}/...`, porque um token de
 * aplicação não tem "eu" nenhum (`/me` não existe para client credentials) e um token delegado
 * apontando `/me` sempre resolveria para a caixa PRÓPRIA do usuário, nunca a compartilhada.
 */
export function resolveMailboxResourcePath(scope: MailboxScope, resourceSuffix: string): string {
  if (scope.mode === "own") {
    return `/me${resourceSuffix}`;
  }
  if (!scope.targetUserPrincipalName) {
    throw new Error(`targetUserPrincipalName obrigatório para o modo "${scope.mode}".`);
  }
  return `/users/${scope.targetUserPrincipalName}${resourceSuffix}`;
}
