/**
 * Simulação mínima de navegador via `fetch` (cookie jar manual + parsing de HTML por
 * regex) para provar de ponta a ponta o fluxo de enrollment de MFA do Keycloak, que não
 * tem endpoint de Admin REST equivalente (a Admin API não injeta segredo TOTP direto —
 * isso é uma restrição real do produto, documentada no ADR, não uma limitação deste
 * spike). Não é um framework de teste E2E de propósito geral — é o suficiente para provar
 * este fluxo específico com HTTP real, sessão real, HTML real devolvido pelo Keycloak.
 */
export class CookieJar {
  private readonly cookies = new Map<string, string>();

  absorb(res: Response): void {
    for (const setCookie of res.headers.getSetCookie?.() ?? []) {
      const [pair] = setCookie.split(";");
      const eq = pair?.indexOf("=") ?? -1;
      if (pair && eq > 0) this.cookies.set(pair.slice(0, eq), pair.slice(eq + 1));
    }
  }

  header(): string {
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
  }
}

function unescapeHtml(value: string): string {
  return value.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#42;/g, "*");
}

function extractFormAction(html: string): string {
  const match = /action="([^"]*)"/.exec(html);
  if (!match) throw new Error("form action não encontrado na página do Keycloak");
  return unescapeHtml(match[1]!);
}

function extractHiddenValue(html: string, id: string): string | null {
  // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- `id` vem de constante deste proprio arquivo, nunca de entrada externa; nao ha string de terceiro alcancando este construtor.
  const re = new RegExp(`id="${id}"[^>]*value="([^"]*)"`);
  return re.exec(html)?.[1] ?? null;
}

async function fetchAbsorbing(jar: CookieJar, url: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(url, {
    ...init,
    redirect: "manual",
    headers: { ...init.headers, Cookie: jar.header() },
  });
  jar.absorb(res);
  return res;
}

export interface BrowserLoginResult {
  authorizationCode: string;
  /** Presente só na primeira vez (enrollment); ausente em logins subsequentes já com MFA configurado. */
  enrolledTotpSecret?: string;
}

/**
 * Faz login via fluxo de navegador (Authorization Code) simulando os passos reais de
 * formulário do Keycloak (`identity-first`: usuário, depois senha, depois — na primeira
 * vez — o required action CONFIGURE_TOTP). Se `totpCode` não for passado e o Keycloak
 * pedir CONFIGURE_TOTP, este helper extrai o secret real da página, calcula o código
 * (`generateTotp`) e completa o enrollment sozinho — é assim que este spike prova o MFA
 * sem depender de um app autenticador humano.
 */
export async function browserLoginWithOptionalTotpEnrollment(params: {
  baseUrl: string;
  realm: string;
  clientId: string;
  redirectUri: string;
  username: string;
  password: string;
  state: string;
  computeTotp: (rawSecret: string) => string;
  /** Necessário quando o usuário já tem TOTP configurado: a página de login não expõe o
   *  secret de novo (só na tela de setup, na primeira vez), então o código precisa ser
   *  calculado a partir do secret já conhecido e persistido no .env. */
  knownTotpSecret?: string;
}): Promise<BrowserLoginResult> {
  const jar = new CookieJar();
  const authUrl = `${params.baseUrl}/realms/${params.realm}/protocol/openid-connect/auth?${new URLSearchParams({
    response_type: "code",
    client_id: params.clientId,
    redirect_uri: params.redirectUri,
    scope: "openid organization",
    state: params.state,
  })}`;

  const step1 = await fetchAbsorbing(jar, authUrl);
  const usernameStepHtml = await step1.text();
  const usernameAction = extractFormAction(usernameStepHtml);

  const step2 = await fetchAbsorbing(jar, usernameAction, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ username: params.username }),
  });
  const passwordStepHtml = await step2.text();
  const passwordAction = extractFormAction(passwordStepHtml);

  const step3 = await fetchAbsorbing(jar, passwordAction, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ password: params.password }),
  });

  const location3 = step3.headers.get("location");

  if (!location3 && step3.status === 200) {
    // Usuário já tem credencial TOTP: Keycloak pede o código existente (data-page-id
    // "login-login-otp") em vez de redirecionar para CONFIGURE_TOTP.
    const otpPageHtml = await step3.text();
    if (!otpPageHtml.includes("login-login-otp")) {
      throw new Error(`login de senha devolveu página inesperada (status 200, sem location, sem login-login-otp)`);
    }
    if (!params.knownTotpSecret) throw new Error("usuário já tem TOTP configurado, mas knownTotpSecret não foi informado");

    const otpAction = extractFormAction(otpPageHtml);
    const selectedCredentialId = extractHiddenValue(otpPageHtml, "selectedCredentialId");
    const code = params.computeTotp(params.knownTotpSecret);
    const otpRes = await fetchAbsorbing(jar, otpAction, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ otp: code, ...(selectedCredentialId ? { selectedCredentialId } : {}) }),
    });
    const otpLocation = otpRes.headers.get("location");
    if (!otpLocation) throw new Error(`envio do código OTP não redirecionou (status ${otpRes.status})`);
    const finalCode = new URL(otpLocation).searchParams.get("code");
    if (!finalCode) throw new Error(`redirect final sem parâmetro code: ${otpLocation}`);
    return { authorizationCode: finalCode };
  }

  if (!location3) throw new Error(`login de senha não redirecionou como esperado (status ${step3.status})`);

  if (location3.includes("execution=CONFIGURE_TOTP")) {
    const totpPageRes = await fetchAbsorbing(jar, location3);
    const totpPageHtml = await totpPageRes.text();
    const totpAction = extractFormAction(totpPageHtml);
    const secret = extractHiddenValue(totpPageHtml, "totpSecret");
    if (!secret) throw new Error("required action CONFIGURE_TOTP sem campo totpSecret — HTML do Keycloak mudou?");

    const code = params.computeTotp(secret);
    const enrollRes = await fetchAbsorbing(jar, totpAction, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ totp: code, totpSecret: secret, userLabel: "spike03-test-device" }),
    });
    const enrollLocation = enrollRes.headers.get("location");
    if (!enrollLocation) throw new Error(`enrollment TOTP não redirecionou (status ${enrollRes.status})`);

    const finalCode = new URL(enrollLocation).searchParams.get("code");
    if (!finalCode) throw new Error(`redirect final sem parâmetro code: ${enrollLocation}`);
    return { authorizationCode: finalCode, enrolledTotpSecret: secret };
  }

  const finalCode = new URL(location3).searchParams.get("code");
  if (!finalCode) throw new Error(`redirect final sem parâmetro code (status ${step3.status}, location ${location3})`);
  return { authorizationCode: finalCode };
}
