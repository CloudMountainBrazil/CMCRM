/**
 * Fase 4 do doc 14 — o `.env` do e2e passa a ser carregado **aqui**, uma vez, em vez de por um
 * `import "dotenv/config"` no topo de cada spec.
 *
 * Fecha a recomendação registrada no §4.3 item 14: 15 specs não carregavam o `.env` e só
 * funcionavam por efeito colateral da ordem de execução (outro spec importava `dotenv/config` no
 * mesmo processo e populava `CMCRM_API_URL_BASE` para os seguintes). A Fase 1 corrigiu os 15 um
 * a um; enquanto o carregamento dependesse de cada arquivo lembrar de fazê-lo, qualquer spec novo
 * reintroduziria o bug — inclusive os desta fase, que precisam de `ECONODATA_API_KEY`.
 *
 * `production/.env` entra junto porque é onde vive a credencial real da Econodata (D05 tira ela
 * do `.env` para o banco no runtime da aplicação; o e2e ainda precisa dela para CONFIGURAR a
 * integração pela API, que é justamente o que o teste prova).
 */
import { config as loadEnv } from "dotenv";
import { defineConfig } from "@playwright/test";

loadEnv();

/**
 * ⚠ Do `.env` de PRODUÇÃO entra **só** `ECONODATA_API_KEY` (Baixo B4 da revisão de segurança da
 * Fase 4). A primeira versão fazia `loadEnv({ path: "../.env" })`, que despejava o arquivo
 * inteiro — senha do Postgres, `INTEGRATIONS_TOKEN_ENCRYPTION_KEY`, segredos do Keycloak — no
 * ambiente do runner e de todo processo filho (webServer, browsers). Qualquer dump de
 * `process.env` num trace de falha levaria tudo junto.
 */
const production = loadEnv({
  path: new URL("../.env", import.meta.url).pathname,
  processEnv: {},
});
if (!process.env.ECONODATA_API_KEY && production.parsed?.ECONODATA_API_KEY) {
  process.env.ECONODATA_API_KEY = production.parsed.ECONODATA_API_KEY;
}

/**
 * Doc 18 Fase 3, item 5 — specs novos de MFA/Admin API real (mfa-totp.spec.ts,
 * keycloak-admin-api.spec.ts) precisam de credencial ADMIN do Keycloak para (a) marcar
 * requiredActions: ["CONFIGURE_TOTP"] no usuário de teste antes de dirigir o browser pelo
 * enrollment real (memória feedback_keycloak_totp_seed_via_api_nao_funciona: só o fluxo
 * real de browser produz credencial que autentica, mas ALGUÉM ainda precisa marcar a
 * required action primeiro) e (b) provar pelo menos 1 chamada direta à Admin REST API. Mesmo
 * cuidado de escopo do bloco acima: só as 4 chaves necessárias saem de apps/api/.env
 * (senha do Postgres, INTEGRATIONS_TOKEN_ENCRYPTION_KEY e os demais segredos desse arquivo
 * NUNCA entram no ambiente do runner).
 */
const apiEnv = loadEnv({
  path: new URL("../apps/api/.env", import.meta.url).pathname,
  processEnv: {},
});
for (const key of ["KEYCLOAK_BASE_URL", "KEYCLOAK_REALM", "KEYCLOAK_ADMIN_USER", "KEYCLOAK_ADMIN_PASSWORD"]) {
  if (!process.env[key] && apiEnv.parsed?.[key]) process.env[key] = apiEnv.parsed[key];
}

/**
 * Doc 19 Fase 2 — `login.spec.ts` se pulava sozinho, em toda execução, desde sempre.
 *
 * Ele começa com `test.skip(!email || !password, …)` sobre `DEV_USER_EMAIL`/`DEV_USER_PASSWORD`,
 * e essas duas variáveis vivem em `infra/keycloak/.env` — arquivo que este config nunca leu.
 * O resultado é o "1 skipped" que acompanha o relatório da suíte desde a Fase 0: um teste que
 * sai com código 0 e passa por verde sem ter exercitado nada. Justamente o spec que prova o
 * login real de ponta a ponta, e justamente o critério de fechamento desta fase.
 *
 * Mesmo cuidado de escopo dos dois blocos acima: só as duas chaves necessárias saem do
 * arquivo (a senha do banco do Keycloak e as credenciais de admin que também moram lá NÃO
 * entram no ambiente do runner por este caminho).
 */
const keycloakEnv = loadEnv({
  path: new URL("../infra/keycloak/.env", import.meta.url).pathname,
  processEnv: {},
});
/**
 * Fase 4 do doc 21 — `DEV_USER_OTP_SECRET` entrou nesta lista. Ele mora no mesmo
 * `infra/keycloak/.env` das outras duas e é o segredo que `login.spec.ts` usa para calcular o
 * código do segundo fator; sem ele no ambiente, o spec chega à tela do código e falha na
 * própria asserção que existe para dizer o que falta. Estava fora da lista desde que o spec
 * foi destravado, e não aparecia porque um segundo bug (a espera do campo `#otp`, corrigida
 * na mesma fase) fazia o teste nunca entrar no bloco que precisa dele.
 */
for (const key of ["DEV_USER_EMAIL", "DEV_USER_PASSWORD", "DEV_USER_OTP_SECRET"]) {
  if (!process.env[key] && keycloakEnv.parsed?.[key]) process.env[key] = keycloakEnv.parsed[key];
}

export default defineConfig({
  testDir: "./tests",
  timeout: 30_000,
  // Fase 7 (doc 10 §3): `integrations.spec.ts` mata e reinicia de verdade o processo
  // compartilhado do worker do Temporal (prova real de "renovação sobrevive a um restart") —
  // rodar mais de um arquivo de spec ao mesmo tempo arriscaria outro teste (ex.
  // `documents-and-meetings.spec.ts`, que também depende do worker) cair na janela em que o
  // worker está de propósito fora do ar. Suíte pequena o bastante (10 specs) para serial não
  // custar tempo relevante — determinismo vale mais que paralelismo aqui.
  workers: 1,
  use: {
    // Doc 12, Fase 0 (07/08/2026): produção passou a exigir HTTPS real (Keycloak+API via
    // 192.168.3.197, certificado autoassinado dev-cert.pem) para permitir acesso via LAN
    // durante testes manuais — não só localhost. `ignoreHTTPSErrors` é necessário porque
    // esse certificado é autoassinado (CN=cmcrm-dev) e não está em nenhuma cadeia de
    // confiança do sistema; aceitável aqui porque é ambiente de dev local, nunca produção
    // real. Chamadas diretas de API dentro dos specs usam `process.env.CMCRM_API_URL_BASE`
    // (mesmo padrão já usado por `sla-reassignment.spec.ts` desde a Fase 3) — exporte
    // CMCRM_API_URL_BASE=https://192.168.3.197:3000/api antes de `pnpm test`.
    baseURL: "https://192.168.3.197:5173",
    ignoreHTTPSErrors: true,
    trace: "retain-on-failure",
  },
});
