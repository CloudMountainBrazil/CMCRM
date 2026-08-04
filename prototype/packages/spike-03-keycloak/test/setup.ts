import { closeSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import type { OidcClientConfig } from "../src/oidc-client.js";
import { generateTotp } from "../src/totp.js";

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} ausente — copiar .env.example para .env`);
  return value;
}

export const baseUrl = requireEnv("KEYCLOAK_BASE_URL");
export const realm = requireEnv("KEYCLOAK_REALM");

export const oidcCfg: OidcClientConfig = {
  baseUrl,
  realm,
  clientId: "cmcrm-app",
  clientSecret: requireEnv("KEYCLOAK_APP_CLIENT_SECRET"),
};

export const testUser = {
  username: "admin@acme.test",
  password: requireEnv("KEYCLOAK_TEST_USER_PASSWORD"),
};

/**
 * TOTP é determinístico por janela de 30s — duas chamadas dentro da mesma janela devolvem
 * o MESMO código, e a suíte inteira roda em poucos segundos (várias janelas de 30s abaixo
 * do tempo real de execução). Como `otpPolicyCodeReusable=false` no realm, reusar o
 * "mesmo" código entre arquivos de teste diferentes seria rejeitado — achado real deste
 * spike, não um bug de teste isolado. Cada chamada avança um step (30s) síntetico a mais
 * que a anterior; `otpPolicyLookAheadWindow` (bootstrap-realm.ts) é o que faz o Keycloak
 * aceitar um código "do futuro" dentro dessa folga.
 *
 * O contador precisa ser compartilhado entre ARQUIVOS de teste, não só dentro de um — o
 * Vitest roda arquivos de teste em workers/processos separados mesmo com
 * `fileParallelism:false` (isso só serializa a *execução*, não a forma como os arquivos
 * são carregados/agendados), então uma variável de módulo comum não sobreviveria entre
 * arquivos, e um simples ler-depois-escrever em disco tem uma corrida real entre
 * processos (achado deste spike, reproduzido: sem lock, a suíte inteira falhava de forma
 * intermitente — dois workers liam o mesmo valor antes de qualquer um escrever). Por
 * isso o incremento usa um lock de arquivo (`open` com `wx`, que falha se o arquivo já
 * existe — é atômico no nível do SO) como mutex entre processos.
 */
const COUNTER_FILE = ".totp-step-counter";
const LOCK_FILE = ".totp-step-counter.lock";

function withFileLock<T>(fn: () => T): T {
  for (;;) {
    try {
      closeSync(openSync(LOCK_FILE, "wx"));
      break;
    } catch {
      // lock ocupado por outro processo — espera ativa curta e tenta de novo.
      const until = Date.now() + 5;
      while (Date.now() < until) {
        /* busy-wait síncrono curto — nextTotpStep() precisa ser síncrono, sem await */
      }
    }
  }
  try {
    return fn();
  } finally {
    unlinkSync(LOCK_FILE);
  }
}

function nextTotpStep(): number {
  return withFileLock(() => {
    let current = 0;
    try {
      current = Number(readFileSync(COUNTER_FILE, "utf8"));
    } catch {
      current = 0;
    }
    writeFileSync(COUNTER_FILE, String(current + 1));
    return current;
  });
}

export function testUserTotp(): string {
  const secret = requireEnv("KEYCLOAK_TEST_TOTP_SECRET");
  const timeSeconds = Date.now() / 1000 + nextTotpStep() * 30;
  return generateTotp(secret, timeSeconds);
}

/** UUIDs reais do Spike 2 (prototype/packages/spike-02-db), usados como alias das
 *  Keycloak Organizations por bootstrap-realm.ts — ver ADR 0003. */
export const ACME_ORG_ID = "882e72f5-7528-4c97-bc8d-e0d032d738cd";
export const CAFE_ORG_ID = "c4d83aa1-8ace-427b-914c-0690837c7f42";
